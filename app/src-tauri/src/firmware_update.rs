//! Installe le firmware embarqué sur un Arduino Nano, via son bootloader
//! (protocole STK500v1, le même qu'utilise avrdude).
//!
//! Une mise à jour interrompue ne peut pas abîmer la carte : le bootloader est
//! dans une zone protégée et il suffit de relancer l'opération.

// Pas de panique dans le moteur DMX : vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

use serde::{Deserialize, Serialize};
use serialport::SerialPort;
use std::fmt;
use std::io::{self, Read, Write};
use std::thread;
use std::time::Duration;

/// Générés par `app/scripts/bundle-firmware.mjs`.
const BUNDLED_HEX: &str = include_str!("../firmware/DMX_interface.hex");
const BUNDLED_MANIFEST: &str = include_str!("../firmware/firmware.json");

/// Les bootloaders récents (Optiboot) et anciens des Nano n'ont pas la même vitesse.
const BOOTLOADER_BAUD_RATES: [u32; 2] = [115_200, 57_600];
const BOOTLOADER_TIMEOUT: Duration = Duration::from_millis(200);
const SYNC_ATTEMPTS: u32 = 10;
const MAX_READS_PER_SYNC: u32 = 16;

const RESET_LOW_TIME: Duration = Duration::from_millis(250);
const RESET_SETTLE_TIME: Duration = Duration::from_millis(50);

const PAGE_SIZE: usize = 128;
/// Les 2 derniers Ko de la flash appartiennent au bootloader.
const APPLICATION_FLASH_SIZE: usize = 30_720;
const ATMEGA328P_SIGNATURE: [u8; 3] = [0x1E, 0x95, 0x0F];

const STK_OK: u8 = 0x10;
const STK_INSYNC: u8 = 0x14;
const CRC_EOP: u8 = 0x20;
const STK_GET_SYNC: u8 = 0x30;
const STK_ENTER_PROGMODE: u8 = 0x50;
const STK_LEAVE_PROGMODE: u8 = 0x51;
const STK_LOAD_ADDRESS: u8 = 0x55;
const STK_PROG_PAGE: u8 = 0x64;
const STK_READ_PAGE: u8 = 0x74;
const STK_READ_SIGN: u8 = 0x75;
const MEMORY_FLASH: u8 = b'F';

#[derive(Deserialize)]
struct Manifest {
    version: String,
}

fn parse_version(text: &str) -> Option<(u8, u8, u8)> {
    let mut parts = text.split('.').map(|part| part.parse::<u8>().ok());
    let version = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(version)
}

fn bundled_version_text() -> Option<String> {
    serde_json::from_str::<Manifest>(BUNDLED_MANIFEST)
        .ok()
        .map(|manifest| manifest.version)
}

/// Version du firmware embarqué dans l'application.
pub fn bundled_version() -> String {
    bundled_version_text().unwrap_or_else(|| "unknown".to_string())
}

/// `true` si `installed` est plus ancienne que le firmware embarqué.
pub fn is_older_than_bundled(installed: &str) -> bool {
    match (
        parse_version(installed),
        bundled_version_text().as_deref().and_then(parse_version),
    ) {
        (Some(installed), Some(bundled)) => installed < bundled,
        _ => false,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum FlashPhase {
    Connecting,
    Writing,
    Verifying,
    Restarting,
}

/// Charge utile de `dmx-firmware-progress`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct FlashProgress {
    pub phase: FlashPhase,
    pub percent: u8,
}

#[derive(Debug, PartialEq, Eq)]
enum FlashError {
    InvalidImage(String),
    NoBootloader,
    WrongChip([u8; 3]),
    Interrupted(String),
    VerifyFailed(usize),
    Port(String),
}

impl fmt::Display for FlashError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FlashError::InvalidImage(detail) => {
                write!(f, "The firmware embedded in the app is invalid: {}", detail)
            }
            FlashError::NoBootloader => write!(
                f,
                "No Arduino Nano bootloader answered. Check that this is a StageCraft interface, then try again."
            ),
            FlashError::WrongChip(signature) => write!(
                f,
                "This board is not an ATmega328P (signature {:02X} {:02X} {:02X}). Nothing was installed.",
                signature[0], signature[1], signature[2]
            ),
            FlashError::Interrupted(detail) => write!(
                f,
                "The update was interrupted ({}). This cannot damage the interface: keep it plugged in and try again.",
                detail
            ),
            FlashError::VerifyFailed(address) => write!(
                f,
                "Verification failed at address 0x{:04X}. Try again, with another USB cable if it keeps failing.",
                address
            ),
            FlashError::Port(detail) => write!(f, "{}", detail),
        }
    }
}

impl From<io::Error> for FlashError {
    fn from(error: io::Error) -> Self {
        FlashError::Interrupted(error.to_string())
    }
}

fn hex_byte(text: &str, offset: usize) -> Option<u8> {
    u8::from_str_radix(text.get(offset..offset + 2)?, 16).ok()
}

/// Lit un fichier Intel HEX et le complète à un nombre entier de pages.
fn parse_intel_hex(text: &str) -> Result<Vec<u8>, FlashError> {
    let invalid =
        |line: usize, why: &str| FlashError::InvalidImage(format!("line {}: {}", line + 1, why));
    let mut image: Vec<u8> = Vec::new();
    let mut reached_end = false;

    for (index, raw_line) in text.lines().enumerate() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let record = line
            .strip_prefix(':')
            .ok_or_else(|| invalid(index, "missing ':'"))?;
        let bytes = (0..record.len() / 2)
            .map(|i| hex_byte(record, i * 2))
            .collect::<Option<Vec<u8>>>()
            .filter(|bytes| record.len() % 2 == 0 && bytes.len() >= 5)
            .ok_or_else(|| invalid(index, "malformed record"))?;

        let length = usize::from(bytes[0]);
        if bytes.len() != length + 5 {
            return Err(invalid(index, "wrong length"));
        }
        if bytes.iter().fold(0u8, |sum, b| sum.wrapping_add(*b)) != 0 {
            return Err(invalid(index, "bad checksum"));
        }

        match bytes[3] {
            0x00 => {
                let address = usize::from(u16::from_be_bytes([bytes[1], bytes[2]]));
                let end = address + length;
                if end > image.len() {
                    image.resize(end, 0xFF);
                }
                image[address..end].copy_from_slice(&bytes[4..4 + length]);
            }
            0x01 => {
                reached_end = true;
                break;
            }
            _ => return Err(invalid(index, "unsupported record type")),
        }
    }

    if !reached_end || image.is_empty() {
        return Err(FlashError::InvalidImage("incomplete file".to_string()));
    }
    if image.len() > APPLICATION_FLASH_SIZE {
        return Err(FlashError::InvalidImage(
            "too large for the board".to_string(),
        ));
    }
    let pages = image.len().div_ceil(PAGE_SIZE);
    image.resize(pages * PAGE_SIZE, 0xFF);
    Ok(image)
}

fn is_timeout(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::TimedOut | io::ErrorKind::WriteZero
    )
}

fn command<P: Read + Write>(
    port: &mut P,
    request: &[u8],
    reply_len: usize,
) -> Result<Vec<u8>, FlashError> {
    let mut message = Vec::with_capacity(request.len() + 1);
    message.extend_from_slice(request);
    message.push(CRC_EOP);
    port.write_all(&message)?;

    let mut reply = vec![0u8; reply_len + 2];
    port.read_exact(&mut reply)?;
    let (first, last) = (reply[0], reply[reply_len + 1]);
    if first != STK_INSYNC || last != STK_OK {
        return Err(FlashError::Interrupted(format!(
            "unexpected reply {:02X}…{:02X}",
            first, last
        )));
    }
    Ok(reply[1..=reply_len].to_vec())
}

/// Vide ce qui reste à lire : d'anciennes réponses, ou du texte de l'application.
fn drain<P: Read>(port: &mut P) {
    let mut buffer = [0u8; 64];
    for _ in 0..MAX_READS_PER_SYNC {
        if !matches!(port.read(&mut buffer), Ok(count) if count > 0) {
            return;
        }
    }
}

/// Le bootloader n'écoute que peu de temps après le reset : on insiste.
fn synchronize<P: Read + Write>(port: &mut P) -> Result<(), FlashError> {
    let mut buffer = [0u8; 64];

    for _ in 0..SYNC_ATTEMPTS {
        if let Err(error) = port.write_all(&[STK_GET_SYNC, CRC_EOP]) {
            if !is_timeout(&error) {
                return Err(error.into());
            }
        }

        let mut received = Vec::new();
        for _ in 0..MAX_READS_PER_SYNC {
            match port.read(&mut buffer) {
                Ok(count) => received.extend_from_slice(&buffer[..count]),
                Err(error) if is_timeout(&error) => break,
                Err(error) => return Err(error.into()),
            }
            if received.windows(2).any(|w| w == [STK_INSYNC, STK_OK]) {
                drain(port);
                return command(port, &[STK_GET_SYNC], 0).map(|_| ());
            }
        }
    }
    Err(FlashError::NoBootloader)
}

fn load_page_address<P: Read + Write>(port: &mut P, address: usize) -> Result<(), FlashError> {
    // Le bootloader compte en mots de 16 bits.
    let word = (address / 2) as u16;
    let [low, high] = word.to_le_bytes();
    command(port, &[STK_LOAD_ADDRESS, low, high], 0).map(|_| ())
}

fn page_length_bytes() -> [u8; 2] {
    (PAGE_SIZE as u16).to_be_bytes()
}

fn program<P: Read + Write>(
    port: &mut P,
    image: &[u8],
    progress: &dyn Fn(FlashProgress),
) -> Result<(), FlashError> {
    let signature = command(port, &[STK_READ_SIGN], 3)?;
    if signature != ATMEGA328P_SIGNATURE {
        return Err(FlashError::WrongChip([
            signature[0],
            signature[1],
            signature[2],
        ]));
    }
    command(port, &[STK_ENTER_PROGMODE], 0)?;

    // `parse_intel_hex` complète l'image : il ne reste jamais de page partielle.
    let (image_pages, _) = image.as_chunks::<PAGE_SIZE>();
    let pages = image_pages.len();
    let [length_high, length_low] = page_length_bytes();
    let percent = |done: usize| (done * 100 / (pages * 2)) as u8;

    for (index, page) in image_pages.iter().enumerate() {
        load_page_address(port, index * PAGE_SIZE)?;
        let mut request = vec![STK_PROG_PAGE, length_high, length_low, MEMORY_FLASH];
        request.extend_from_slice(page);
        command(port, &request, 0)?;
        progress(FlashProgress {
            phase: FlashPhase::Writing,
            percent: percent(index + 1),
        });
    }

    for (index, page) in image_pages.iter().enumerate() {
        let address = index * PAGE_SIZE;
        load_page_address(port, address)?;
        let request = [STK_READ_PAGE, length_high, length_low, MEMORY_FLASH];
        let stored = command(port, &request, PAGE_SIZE)?;
        if let Some(offset) = stored.iter().zip(page).position(|(a, b)| a != b) {
            return Err(FlashError::VerifyFailed(address + offset));
        }
        progress(FlashProgress {
            phase: FlashPhase::Verifying,
            percent: percent(pages + index + 1),
        });
    }

    // Le bootloader redémarre l'application d'elle-même après cette commande,
    // ou dès qu'il reçoit les premiers octets de l'identification.
    command(port, &[STK_LEAVE_PROGMODE], 0).map(|_| ())
}

/// Même séquence qu'avrdude : DTR relié à RESET à travers un condensateur.
fn reset_board(port: &mut dyn SerialPort) -> Result<(), FlashError> {
    let failed = |e: serialport::Error| FlashError::Port(format!("Could not reset the board: {e}"));

    port.write_data_terminal_ready(false).map_err(failed)?;
    port.write_request_to_send(false).map_err(failed)?;
    thread::sleep(RESET_LOW_TIME);
    port.write_data_terminal_ready(true).map_err(failed)?;
    port.write_request_to_send(true).map_err(failed)?;
    thread::sleep(RESET_SETTLE_TIME);
    Ok(())
}

fn open_bootloader(path: &str) -> Result<Box<dyn SerialPort>, FlashError> {
    for baud_rate in BOOTLOADER_BAUD_RATES {
        let mut port = serialport::new(path, baud_rate)
            .timeout(BOOTLOADER_TIMEOUT)
            .open()
            .map_err(|e| FlashError::Port(format!("Could not open {}: {}", path, e)))?;

        // À chaque vitesse son reset : des octets mal lus font quitter le bootloader.
        reset_board(port.as_mut())?;
        match synchronize(&mut port) {
            Ok(()) => return Ok(port),
            Err(FlashError::NoBootloader) => continue,
            Err(error) => return Err(error),
        }
    }
    Err(FlashError::NoBootloader)
}

/// Installe le firmware embarqué sur la carte branchée à `path`. Bloquant : ne
/// jamais l'appeler depuis le thread principal.
pub fn flash_bundled_firmware(path: &str, progress: &dyn Fn(FlashProgress)) -> Result<(), String> {
    let run = || -> Result<(), FlashError> {
        let image = parse_intel_hex(BUNDLED_HEX)?;
        progress(FlashProgress {
            phase: FlashPhase::Connecting,
            percent: 0,
        });
        let mut port = open_bootloader(path)?;
        program(&mut port, &image, progress)
    };
    run().map_err(|error| error.to_string())
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::VecDeque;

    /// Faux bootloader : applique les commandes STK500 à une flash simulée.
    struct BootloaderSim {
        flash: Vec<u8>,
        address: usize,
        rx: Vec<u8>,
        tx: VecDeque<u8>,
        signature: [u8; 3],
        left_progmode: bool,
        pages_written: usize,
        fail_after_pages: Option<usize>,
        corrupt_reads: bool,
    }

    impl Default for BootloaderSim {
        fn default() -> Self {
            BootloaderSim {
                flash: vec![0xFF; APPLICATION_FLASH_SIZE],
                address: 0,
                rx: Vec::new(),
                tx: VecDeque::new(),
                signature: ATMEGA328P_SIGNATURE,
                left_progmode: false,
                pages_written: 0,
                fail_after_pages: None,
                corrupt_reads: false,
            }
        }
    }

    impl BootloaderSim {
        fn reply(&mut self, data: &[u8]) {
            self.tx.push_back(STK_INSYNC);
            self.tx.extend(data);
            self.tx.push_back(STK_OK);
        }

        /// Longueur de la commande en tête de `rx`, si elle est complète.
        fn pending_len(&self) -> Option<usize> {
            let length = match *self.rx.first()? {
                STK_LOAD_ADDRESS => 4,
                STK_READ_PAGE => 5,
                STK_PROG_PAGE => {
                    5 + usize::from(u16::from_be_bytes([*self.rx.get(1)?, *self.rx.get(2)?]))
                }
                _ => 2,
            };
            (self.rx.len() >= length).then_some(length)
        }

        fn run_commands(&mut self) {
            while let Some(length) = self.pending_len() {
                let message: Vec<u8> = self.rx.drain(..length).collect();
                assert_eq!(message[length - 1], CRC_EOP, "CRC_EOP manquant");
                match message[0] {
                    STK_READ_SIGN => {
                        let signature = self.signature;
                        self.reply(&signature);
                    }
                    STK_LOAD_ADDRESS => {
                        self.address =
                            usize::from(u16::from_le_bytes([message[1], message[2]])) * 2;
                        self.reply(&[]);
                    }
                    STK_PROG_PAGE => {
                        if self.fail_after_pages == Some(self.pages_written) {
                            return;
                        }
                        let data = &message[4..length - 1];
                        self.flash[self.address..self.address + data.len()].copy_from_slice(data);
                        self.pages_written += 1;
                        self.reply(&[]);
                    }
                    STK_READ_PAGE => {
                        let mut page = self.flash[self.address..self.address + PAGE_SIZE].to_vec();
                        if self.corrupt_reads {
                            page[3] ^= 0xFF;
                        }
                        self.reply(&page);
                    }
                    STK_LEAVE_PROGMODE => {
                        self.left_progmode = true;
                        self.reply(&[]);
                    }
                    _ => self.reply(&[]),
                }
            }
        }
    }

    impl Read for BootloaderSim {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if self.tx.is_empty() {
                return Err(io::ErrorKind::TimedOut.into());
            }
            let count = buf.len().min(self.tx.len());
            for slot in buf.iter_mut().take(count) {
                *slot = self.tx.pop_front().unwrap();
            }
            Ok(count)
        }
    }

    impl Write for BootloaderSim {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.rx.extend_from_slice(buf);
            self.run_commands();
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    /// Un port muet : aucun bootloader derrière.
    struct SilentPort;

    impl Read for SilentPort {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::ErrorKind::TimedOut.into())
        }
    }

    impl Write for SilentPort {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            Ok(buf.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    fn test_image() -> Vec<u8> {
        (0..PAGE_SIZE * 3).map(|i| (i % 251) as u8).collect()
    }

    fn silent_progress(_: FlashProgress) {}

    #[test]
    fn the_embedded_firmware_is_valid() {
        let image = parse_intel_hex(BUNDLED_HEX).unwrap();
        assert!(image.len() <= APPLICATION_FLASH_SIZE);
        assert_eq!(image.len() % PAGE_SIZE, 0);
        assert!(parse_version(&bundled_version()).is_some());
    }

    #[test]
    fn parses_intel_hex_and_pads_to_a_page() {
        let image = parse_intel_hex(":0200000455AAFB\n:00000001FF\n");
        assert_eq!(
            image,
            Err(FlashError::InvalidImage(
                "line 1: unsupported record type".to_string()
            ))
        );

        let image = parse_intel_hex(":0200000055AAFF\r\n:00000001FF\r\n").unwrap();
        assert_eq!(image.len(), PAGE_SIZE);
        assert_eq!(&image[..3], &[0x55, 0xAA, 0xFF]);
    }

    #[test]
    fn rejects_a_corrupted_or_truncated_file() {
        assert!(parse_intel_hex(":0200000055AA00\n:00000001FF\n").is_err());
        assert!(parse_intel_hex(":0200000055AAFF\n").is_err());
        assert!(parse_intel_hex("garbage\n").is_err());
    }

    #[test]
    fn writes_verifies_and_leaves_the_bootloader() {
        let image = test_image();
        let mut sim = BootloaderSim::default();
        let updates = RefCell::new(Vec::new());

        synchronize(&mut sim).unwrap();
        program(&mut sim, &image, &|p| updates.borrow_mut().push(p)).unwrap();

        assert_eq!(&sim.flash[..image.len()], &image[..]);
        assert_eq!(sim.flash[image.len()], 0xFF);
        assert!(sim.left_progmode);

        let updates = updates.borrow();
        assert_eq!(updates.len(), 6);
        assert_eq!(updates[2].phase, FlashPhase::Writing);
        assert_eq!(updates[5].phase, FlashPhase::Verifying);
        assert_eq!(updates[5].percent, 100);
    }

    #[test]
    fn sync_ignores_text_left_by_the_application() {
        let mut sim = BootloaderSim::default();
        sim.tx.extend(b"[STATUS] CONNECTED\r\n");
        synchronize(&mut sim).unwrap();
        assert!(sim.tx.is_empty());
    }

    #[test]
    fn a_port_without_bootloader_is_refused() {
        assert_eq!(synchronize(&mut SilentPort), Err(FlashError::NoBootloader));
    }

    #[test]
    fn another_chip_is_left_untouched() {
        let mut sim = BootloaderSim {
            signature: [0x1E, 0x94, 0x0B],
            ..BootloaderSim::default()
        };
        let result = program(&mut sim, &test_image(), &silent_progress);
        assert_eq!(result, Err(FlashError::WrongChip([0x1E, 0x94, 0x0B])));
        assert_eq!(sim.pages_written, 0);
    }

    #[test]
    fn a_failed_verification_is_reported_with_its_address() {
        let mut sim = BootloaderSim {
            corrupt_reads: true,
            ..BootloaderSim::default()
        };
        let result = program(&mut sim, &test_image(), &silent_progress);
        assert_eq!(result, Err(FlashError::VerifyFailed(3)));
        assert!(!sim.left_progmode);
    }

    #[test]
    fn an_interrupted_transfer_tells_the_user_to_retry() {
        let mut sim = BootloaderSim {
            fail_after_pages: Some(1),
            ..BootloaderSim::default()
        };
        let error = program(&mut sim, &test_image(), &silent_progress).unwrap_err();
        assert!(matches!(error, FlashError::Interrupted(_)));
        assert!(error.to_string().contains("try again"));
    }

    #[test]
    fn compares_versions_numerically() {
        assert_eq!(parse_version("1.10.0"), Some((1, 10, 0)));
        assert_eq!(parse_version("1.0"), None);
        assert_eq!(parse_version("1.0.0.0"), None);
        assert!(parse_version("1.9.0") < parse_version("1.10.0"));
    }
}
