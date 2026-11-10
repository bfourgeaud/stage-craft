//! Format des messages Enttec DMX USB Pro, sans aucune entrée/sortie.
//! Contrat : `protocol/PROTOCOL.md`, sections 3 à 6.

// Pas de panique dans le moteur DMX : vérifié par clippy en CI.
#![deny(clippy::unwrap_used, clippy::expect_used)]

pub const START: u8 = 0x7E;
pub const END: u8 = 0xE7;
pub const MAX_DATA_LEN: usize = 600;
pub const DMX_START_CODE: u8 = 0x00;

pub const LABEL_GET_PARAMS: u8 = 3;
pub const LABEL_SEND_DMX: u8 = 6;
pub const LABEL_GET_SERIAL: u8 = 10;
/// Extension StageCraft : n'est envoyé qu'à un boîtier identifié comme tel.
pub const LABEL_STAGECRAFT_STATUS: u8 = 128;

/// Taille du bloc "user configuration" demandé lors de l'identification.
pub const STAGECRAFT_CONFIG_LEN: u16 = 8;
pub const STAGECRAFT_PROTOCOL: u8 = 1;
const STAGECRAFT_MAGIC: &[u8; 2] = b"SC";

const PARAMS_HEADER_LEN: usize = 5;
const NANOS_PER_TIMING_UNIT: u32 = 10_670;

pub fn encode(label: u8, data: &[u8]) -> Vec<u8> {
    let mut message = Vec::with_capacity(data.len() + 5);
    message.push(START);
    message.push(label);
    message.push((data.len() & 0xFF) as u8);
    message.push(((data.len() >> 8) & 0xFF) as u8);
    message.extend_from_slice(data);
    message.push(END);
    message
}

/// Trame DMX pour un widget : start code suivi des canaux.
pub fn dmx_message(universe: &[u8]) -> Vec<u8> {
    let mut message = Vec::with_capacity(universe.len() + 6);
    message.push(START);
    message.push(LABEL_SEND_DMX);
    let length = universe.len() + 1;
    message.push((length & 0xFF) as u8);
    message.push(((length >> 8) & 0xFF) as u8);
    message.push(DMX_START_CODE);
    message.extend_from_slice(universe);
    message.push(END);
    message
}

/// Octets DMX bruts d'une Open DMX, envoyés juste après le break.
pub fn raw_dmx_packet(universe: &[u8]) -> Vec<u8> {
    let mut packet = Vec::with_capacity(universe.len() + 1);
    packet.push(DMX_START_CODE);
    packet.extend_from_slice(universe);
    packet
}

pub fn get_params_request(user_config_len: u16) -> Vec<u8> {
    encode(LABEL_GET_PARAMS, &user_config_len.to_le_bytes())
}

#[derive(Debug, PartialEq, Eq)]
pub struct Frame {
    pub label: u8,
    pub data: Vec<u8>,
}

#[derive(Default)]
enum DecoderState {
    #[default]
    WaitStart,
    Label,
    LengthLsb,
    LengthMsb,
    Data,
    End,
}

/// Décode les messages octet par octet. Ignore tout ce qui les sépare, y
/// compris le texte d'un ancien firmware.
#[derive(Default)]
pub struct FrameDecoder {
    state: DecoderState,
    label: u8,
    length: usize,
    data: Vec<u8>,
}

impl FrameDecoder {
    pub fn reset(&mut self) {
        self.state = DecoderState::WaitStart;
        self.data.clear();
    }

    pub fn push(&mut self, byte: u8) -> Option<Frame> {
        match self.state {
            DecoderState::WaitStart => {
                if byte == START {
                    self.state = DecoderState::Label;
                }
            }
            DecoderState::Label => {
                self.label = byte;
                self.state = DecoderState::LengthLsb;
            }
            DecoderState::LengthLsb => {
                self.length = usize::from(byte);
                self.state = DecoderState::LengthMsb;
            }
            DecoderState::LengthMsb => {
                self.length |= usize::from(byte) << 8;
                self.data.clear();
                self.state = if self.length > MAX_DATA_LEN {
                    DecoderState::WaitStart
                } else if self.length == 0 {
                    DecoderState::End
                } else {
                    DecoderState::Data
                };
            }
            DecoderState::Data => {
                self.data.push(byte);
                if self.data.len() == self.length {
                    self.state = DecoderState::End;
                }
            }
            DecoderState::End => {
                if byte == END {
                    self.state = DecoderState::WaitStart;
                    return Some(Frame {
                        label: self.label,
                        data: std::mem::take(&mut self.data),
                    });
                }
                // L'octet refusé peut être le début du message suivant.
                self.state = if byte == START {
                    DecoderState::Label
                } else {
                    DecoderState::WaitStart
                };
            }
        }
        None
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct StageCraftInfo {
    pub protocol: u8,
    pub firmware: (u8, u8, u8),
    pub hardware_revision: u8,
}

#[derive(Debug, PartialEq, Eq)]
pub struct WidgetParams {
    pub firmware: u16,
    pub break_us: u16,
    pub mab_us: u16,
    pub rate_hz: u8,
    pub stagecraft: Option<StageCraftInfo>,
}

fn timing_units_to_us(units: u8) -> u16 {
    ((u32::from(units) * NANOS_PER_TIMING_UNIT + 500) / 1000) as u16
}

pub fn parse_params(data: &[u8]) -> Option<WidgetParams> {
    let header = data.get(..PARAMS_HEADER_LEN)?;
    let user = &data[PARAMS_HEADER_LEN..];

    let stagecraft = match user {
        [m0, m1, protocol, major, minor, patch, revision, ..]
            if [*m0, *m1] == *STAGECRAFT_MAGIC =>
        {
            Some(StageCraftInfo {
                protocol: *protocol,
                firmware: (*major, *minor, *patch),
                hardware_revision: *revision,
            })
        }
        _ => None,
    };

    Some(WidgetParams {
        firmware: u16::from_le_bytes([header[0], header[1]]),
        break_us: timing_units_to_us(header[2]),
        mab_us: timing_units_to_us(header[3]),
        rate_hz: header[4],
        stagecraft,
    })
}

/// Numéro de série BCD, octet de poids faible en premier. `None` s'il n'a
/// jamais été programmé (`0xFFFFFFFF`, voir l'API Enttec).
pub fn parse_serial_number(data: &[u8]) -> Option<String> {
    let bytes: [u8; 4] = data.get(..4)?.try_into().ok()?;
    if bytes == [0xFF; 4] {
        return None;
    }
    Some(format!(
        "{:02X}{:02X}{:02X}{:02X}",
        bytes[3], bytes[2], bytes[1], bytes[0]
    ))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InterfaceCounters {
    pub uptime_s: u32,
    pub frames_ok: u32,
    pub frames_bad: u32,
}

pub fn parse_status(data: &[u8]) -> Option<InterfaceCounters> {
    let word = |offset: usize| -> Option<u32> {
        let bytes: [u8; 4] = data.get(offset..offset + 4)?.try_into().ok()?;
        Some(u32::from_le_bytes(bytes))
    };
    Some(InterfaceCounters {
        uptime_s: word(0)?,
        frames_ok: word(4)?,
        frames_bad: word(8)?,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    fn decode_all(bytes: &[u8]) -> Vec<Frame> {
        let mut decoder = FrameDecoder::default();
        bytes.iter().filter_map(|&b| decoder.push(b)).collect()
    }

    /// Vecteur de test de PROTOCOL.md, section 11.
    #[test]
    fn dmx_message_matches_protocol_vector() {
        let mut universe = vec![0; 512];
        universe[0] = 255;
        universe[511] = 128;
        let message = dmx_message(&universe);

        assert_eq!(message.len(), 518);
        assert_eq!(&message[..6], &[0x7E, 6, 0x01, 0x02, 0x00, 0xFF]);
        assert_eq!(&message[516..], &[0x80, 0xE7]);
    }

    #[test]
    fn raw_packet_starts_with_the_start_code() {
        let packet = raw_dmx_packet(&[7; 512]);
        assert_eq!(packet.len(), 513);
        assert_eq!(&packet[..2], &[0x00, 7]);
    }

    #[test]
    fn params_request_matches_protocol_vector() {
        assert_eq!(get_params_request(8), [0x7E, 3, 2, 0, 8, 0, 0xE7]);
    }

    #[test]
    fn a_frame_survives_being_surrounded_by_text() {
        let mut bytes = b"[STATUS] CONNECTED\r\n".to_vec();
        bytes.extend(encode(3, &[1, 2]));
        assert_eq!(
            decode_all(&bytes),
            vec![Frame {
                label: 3,
                data: vec![1, 2]
            }]
        );
    }

    #[test]
    fn a_bad_end_byte_can_start_the_next_frame() {
        let mut bytes = vec![START, 3, 1, 0, 9];
        bytes.extend(encode(10, &[4, 3, 2, 1]));
        let frames = decode_all(&bytes);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0].label, 10);
    }

    #[test]
    fn an_oversized_length_is_dropped() {
        let mut bytes = vec![START, 3, 0xFF, 0xFF];
        bytes.extend(encode(10, &[1]));
        assert_eq!(decode_all(&bytes).len(), 1);
    }

    #[test]
    fn parses_stagecraft_params() {
        let data = [0, 1, 9, 1, 10, b'S', b'C', 1, 2, 3, 4, 5, 0];
        let params = parse_params(&data).unwrap();
        assert_eq!(params.firmware, 0x0100);
        assert_eq!(params.break_us, 96);
        assert_eq!(params.mab_us, 11);
        assert_eq!(params.rate_hz, 10);
        assert_eq!(
            params.stagecraft,
            Some(StageCraftInfo {
                protocol: 1,
                firmware: (2, 3, 4),
                hardware_revision: 5
            })
        );
    }

    #[test]
    fn a_genuine_pro_has_no_stagecraft_block() {
        let data = [5, 1, 9, 1, 40, 0, 0, 0, 0, 0, 0, 0, 0];
        assert_eq!(parse_params(&data).unwrap().stagecraft, None);
        assert!(parse_params(&[1, 2, 3]).is_none());
    }

    #[test]
    fn parses_serial_numbers() {
        assert_eq!(
            parse_serial_number(&[0x78, 0x56, 0x34, 0x12]).as_deref(),
            Some("12345678")
        );
        assert_eq!(parse_serial_number(&[0xFF; 4]), None);
    }

    #[test]
    fn parses_status() {
        let data = [1, 0, 0, 0, 2, 0, 0, 0, 3, 0, 0, 0];
        assert_eq!(
            parse_status(&data),
            Some(InterfaceCounters {
                uptime_s: 1,
                frames_ok: 2,
                frames_bad: 3
            })
        );
        assert_eq!(parse_status(&[0; 11]), None);
    }
}
