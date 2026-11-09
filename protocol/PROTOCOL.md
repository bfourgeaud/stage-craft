# StageCraft serial protocol

The serial link between the StageCraft app (PC) and the StageCraft DMX interface (Arduino Nano + MAX485).

This file is **the single source of truth** for that link. The two implementations must follow it:

| Side | File |
|---|---|
| Host (app) | [app/src-tauri/src/dmx.rs](../app/src-tauri/src/dmx.rs) |
| Interface (firmware) | [firmware/DMX_interface/DMX_interface.ino](../firmware/DMX_interface/DMX_interface.ino) |

The protocol is modelled on the Enttec DMX USB Pro API. The vendor document is kept in [reference/DMX_USB_PRO_API.pdf](reference/DMX_USB_PRO_API.pdf) (API v1.44). Section 9 lists where StageCraft differs from it.

The keywords **MUST**, **SHOULD** and **MAY** are used in the RFC 2119 sense.

---

## 1. Versions

| Protocol | Status | Summary |
|---|---|---|
| **v0** | **Current**, in production | DMX output only (label 6), text status lines from the interface. No version number is exchanged on the wire. |
| v1 | Draft, see section 10 | Version handshake, signal-loss setting, Enttec-compliant start code. |

Because v0 has no handshake, the host cannot tell which firmware it talks to. Any change to the frame format, a label, a message or a timing value in sections 2 to 8 is a **protocol change**: it needs a new protocol version, a matching change on both sides, and a new line in the compatibility matrix (section 12).

---

## 2. Physical link

| Setting | Host (`dmx.rs`) | Interface (`.ino`) |
|---|---|---|
| Transport | USB virtual COM port, provided by the Nano's USB-serial chip | Hardware UART of the ATmega328P |
| Baud rate | 115200 | 115200 |
| Format | 8 data bits, no parity, **2 stop bits** | `Serial.begin(115200)`: 8 data bits, no parity, **1 stop bit** (Arduino default) |
| Flow control | None | None |
| Read timeout | 10 ms | n/a |

The stop-bit mismatch works in practice, because a UART receiver only checks the first stop bit. It is still a difference between the two sides: v1 SHOULD align them (section 10.4).

**Board reset when the port opens.** On most Nano boards, opening the COM port toggles DTR, which resets the ATmega328P. The firmware then needs some time before it reads frames: the bootloader wait, plus about 400 ms in `setup()` (3 LED blinks of 100 ms, then `delay(100)`). Frames sent during that time are lost. The end of the boot is reported by `[SYSTEM] BOOT_SUCCESS` (section 6).

---

## 3. Frame format (host → interface)

Every message from the host is one binary frame:

| Offset | Size | Field | Value |
|---|---|---|---|
| 0 | 1 | Start delimiter | `0x7E` |
| 1 | 1 | Label | message type (section 4) |
| 2 | 1 | Data length, LSB | `len & 0xFF` |
| 3 | 1 | Data length, MSB | `(len >> 8) & 0xFF` |
| 4 | `len` | Data | depends on the label |
| 4 + `len` | 1 | End delimiter | `0xE7` |

The total size is `len + 5` bytes. Multi-byte integers are **little-endian**. There is no checksum: integrity relies on the end delimiter only.

---

## 4. Labels

| Label | Direction | Enttec meaning | StageCraft v0 |
|---|---|---|---|
| 1 | host → interface | Reprogram firmware | Not supported |
| 2 | both | Program flash page | Not supported |
| 3 | both | Get widget parameters | Not supported (planned for v1, section 10.1) |
| 4 | host → interface | Set widget parameters | Not supported (planned for v1, section 10.2) |
| 5 | interface → host | Received DMX packet | Not supported (the board has no DMX input) |
| **6** | host → interface | Output only send DMX packet | **Supported**, section 5 |
| 7 | host → interface | Send RDM packet | Not supported |
| 8, 9 | both | Receive DMX on change / change of state | Not supported |
| 10 | both | Get widget serial number | Not supported (planned for v1, section 10.1) |
| 11 | host → interface | Send RDM discovery request | Not supported |

In v0, any label other than 6 is rejected with `[ERROR] BAD_HEADER_LABEL_<label>_LEN_<len>` and the receive buffer is flushed (section 7).

---

## 5. Label 6: DMX output

### 5.1 Content

| Field | Value sent by the host in v0 |
|---|---|
| Label | `6` |
| Length | `512` (`0x0200`, so LSB `0x00`, MSB `0x02`) |
| Data | 512 bytes. `data[i]` is the value (0–255) of DMX channel `i + 1`. |

**No DMX start code.** In the Enttec API, the data of label 6 begins with the DMX start code (`0x00`), followed by up to 512 channels (25 to 513 bytes). StageCraft v0 sends the 512 channel values **without** the start code. A genuine Enttec DMX USB Pro would read channel 1 as the start code, and every channel would be shifted by one. See section 9.

### 5.2 Host rules

- The host MUST always send a full universe of 512 channels. `set_universe` and `begin_transition` pad shorter arrays with zeros.
- The host sends the current universe **continuously**, even when nothing changes. The output thread builds a frame, writes it with `write_all`, then sleeps 30 ms. The target is about 33 frames per second. Section 8 explains why the real rate is lower.
- Transitions (fades) are computed on the host. The interface only ever receives finished universes.
- A failed write is logged (`[DMX] Erreur d'écriture`) and the next frame is tried 30 ms later. The host closes the port after **3 hard errors in a row**, or after **2 s without a successful write** when the writes only stall (`TimedOut`, or `WriteZero` on Windows, which can happen briefly on a healthy link). It then tries to reopen the same port every second, until it succeeds or the user disconnects. The universe keeps being updated in the meantime, so the first frame after reopening carries the current state. Reopening usually resets the board (section 2).
- The intensity master is applied by the host to each outgoing frame. The interface only ever receives final values.

### 5.3 Interface rules

- The interface accepts **any** length for label 6. It writes the first 512 data bytes to channels 1–512 (`DmxSimple.write(i + 1, value)`) and reads and drops the rest.
- Channels are written **as they arrive**, before the end delimiter is checked. A frame with a bad end byte has already changed the DMX output (section 9).
- `DmxSimple` refreshes the DMX line on its own, from a timer interrupt, with the last values written. The DMX output never stops, even when no frame arrives.

---

## 6. Messages (interface → host)

The interface sends **ASCII text lines**, never binary frames, in v0.

```
[TYPE] MESSAGE\r\n
```

- `TYPE` is one of `SYSTEM`, `STATUS`, `ERROR`.
- Lines end with `\r\n` (`Serial.println`).
- Numbers inside messages are written in **decimal**.
- No message contains `~` (`0x7E`). This leaves room to send binary frames on the same stream later (section 10.1).

| Line | When |
|---|---|
| `[SYSTEM] BOOT_SUCCESS` | End of `setup()`, once after each reset. |
| `[STATUS] CONNECTED` | First byte received after a boot or after a `DISCONNECTED`. Any byte counts, not only a valid frame. |
| `[STATUS] DISCONNECTED` | No byte received for more than **2000 ms** while connected. |
| `[ERROR] BAD_END_BYTE_<n>` | A label 6 frame ended with `<n>` instead of `231` (`0xE7`). The receive buffer is then flushed. |
| `[ERROR] BAD_HEADER_LABEL_<label>_LEN_<len>` | A frame started with an unsupported label. The receive buffer is then flushed. |

Examples: `[ERROR] BAD_END_BYTE_0`, `[ERROR] BAD_HEADER_LABEL_3_LEN_2`.

**Host handling in v0** (`read_tick` in `dmx.rs`): lines are read with a 10 ms timeout, sorted by substring (`[ERROR]`, `[STATUS]`, anything else) and printed to the terminal. New message types MUST keep the `[TYPE] MESSAGE` shape so that this sorting keeps working.

The host also reports them to the UI, with `app-notification` and `dmx-link` Tauri events:

| Line | Link state (`dmx-link`) | Notification |
|---|---|---|
| `[STATUS] DISCONNECTED` | `no-signal` | Warning |
| `[STATUS] CONNECTED` | `ok`, after a `no-signal` only | Success, after a `no-signal` only. This line follows every boot, so it stays silent otherwise. |
| `[ERROR] …` | unchanged | Warning, at most one every 2 s |
| `[SYSTEM] …` and others | unchanged | None |

---

## 7. Interface receive logic

`loop()` in `DMX_interface.ino` works like this:

1. **Nothing received**: the signal LED is off. If the board was connected and nothing has arrived for more than 2000 ms, it sends `[STATUS] DISCONNECTED`.
2. **Bytes available**: if not yet connected, it sends `[STATUS] CONNECTED`. The last-packet time is updated.
3. **Resync**: if the next byte is not `0x7E`, it is dropped, and the loop starts again.
4. **Header**: the parser waits until 4 bytes are available (start, label, length LSB, length MSB), then reads them.
5. **Label 6**: the signal LED turns on. The `len` data bytes are read one by one, waiting for each byte with no timeout. The first 512 go to `DmxSimple`.
6. **End byte**: the parser waits for one more byte. If it is `0xE7`, the signal LED turns off. Otherwise, it sends `BAD_END_BYTE_<n>` and flushes the receive buffer.
7. **Other label**: it sends `BAD_HEADER_LABEL_…` and flushes the receive buffer.

**Firmware constraints** (also in [CLAUDE.md](../CLAUDE.md)): the Nano has 2 KB of RAM and a 64-byte serial receive buffer. At 115200 bauds a byte arrives about every 95 µs, so the loop MUST read the incoming bytes faster than that on average. Do not add long `delay()` calls, large `String`s or slow work inside the receive path.

---

## 8. Timing

| Value | Where | Number |
|---|---|---|
| Host frame period | `spawn_dmx_thread`, `thread::sleep` | 30 ms **after** each write |
| Frame size | | 517 bytes |
| Time to carry one frame | 115200 bauds, 8N2 = 11 bits per byte | 517 × 11 / 115200 ≈ **49.4 ms** |
| Disconnection timeout | firmware `TIMEOUT_MS` | 2000 ms |
| Host read timeout | `open_dmx_port` | 10 ms |
| Host read polling | logger thread | every 5 ms |

**The link is slower than the target rate.** One frame needs about 49 ms on the wire (about 45 ms on the UART with 1 stop bit). The real rate is therefore **at most about 20 frames per second**, not 33. The extra frames queue up in the OS and USB-serial driver buffers until `write_all` blocks. Consequences:

- Fades are smooth enough for theatre, but they reach the stage at about 20 steps per second.
- A change can wait behind frames already queued in the driver, which adds latency.

Ways to fix this in a future version: raise the baud rate (250000 or 500000 are exact on a 16 MHz AVR), send only the channels in use (a shorter `len`), or pace the host on the real link capacity. Any of these is a protocol change (section 1).

---

## 9. Known limitations and differences from Enttec (v0)

1. **No start code** in label 6 data (section 5.1). The app cannot drive a genuine Enttec DMX USB Pro without a change.
2. **No version handshake.** The host cannot detect an outdated or foreign firmware (TODO, section 4).
3. **No length check.** Label 6 accepts any length up to 65535. After a resync on a `0x7E` byte that is really a DMX value (126) followed by a `0x06` value, the parser can read a random length and swallow several real frames before it fails on the end byte.
4. **Blocking reads with no timeout** (steps 5 and 6 of section 7). If a frame is cut short (cable pulled, host stops), the firmware waits for the missing bytes. When data comes back, the start of the next frame is read as the end of the old one, which gives a `BAD_END_BYTE` and a flush. While it waits, the 2 s `DISCONNECTED` check does not run.
5. **Channels are applied before the end byte is checked.** A corrupt frame can reach the projectors for one DMX refresh.
6. **`CONNECTED` means "bytes are arriving"**, not "valid frames are arriving".
7. **Signal loss: the last frame is held forever.** After `DISCONNECTED`, `DmxSimple` keeps sending the last values. This is the usual theatre choice, but it cannot be configured (TODO, section 4).
8. **Stop bits differ** between host (2) and firmware (1). Harmless today (section 2).
9. **The real frame rate is about 20 Hz**, not 33 Hz (section 8).
10. **No checksum.** Only the end delimiter protects the frame.

---

## 10. Planned changes (v1 draft, not implemented)

These items come from [TODO.md](../TODO.md). They are a starting point and will be fixed when the work is done. Implement each one in `dmx.rs` and `DMX_interface.ino` together, then move it into sections 2 to 8.

### 10.1 Version handshake (TODO, section 4, P0)

- The host sends **label 3, Get Widget Parameters** after `[SYSTEM] BOOT_SUCCESS`, or after opening the port if no boot line comes within a timeout.
- The interface answers with a **binary label 3 frame**, laid out like the Enttec reply: firmware version LSB and MSB, break time, MAB time, output rate, then StageCraft data in the "user configuration" part: protocol version, firmware version (major, minor, patch), hardware revision.
- **Label 10** returns a 4-byte serial number, as in Enttec.
- Recommended: binary Enttec-style replies, not text lines. The same host code can then recognise both a StageCraft box and a genuine Enttec Pro (P2 goal). The host reader must then separate binary frames (they start with `0x7E`) from text lines (they never contain `0x7E`, section 6).
- The app refuses to go live with an unknown or incompatible protocol version, and tells the user why.

### 10.2 Signal-loss behaviour (TODO, section 4, P0)

- Set by the host with **label 4, Set Widget Parameters**, or with a StageCraft-specific label from 128 upward (Enttec does not use them).
- Choices: hold the last frame (default) or fade to black over N ms.
- The interface stores the choice in EEPROM so it applies even if the PC is gone.

### 10.3 Robust receive

- Reject a label 6 frame whose `len` is not in `25..=513` before reading the data.
- Add a timeout of a few ms per byte in the data and end-byte waits.
- Write channels to a buffer, and copy it to `DmxSimple` only once the end byte is valid.
- Add a watchdog (`avr/wdt.h`).

### 10.4 Enttec alignment

- Send a start code (`0x00`) first in label 6 data, so a frame is 518 bytes. The firmware skips it, or ignores the frame if it is not `0x00`.
- Use the same stop bits on both sides.

---

## 11. Test vectors

These frames are also meant for the planned contract test (TODO, section 6): a Rust test checks the frame built by `dmx.rs`, and the firmware parser, compiled for the PC, decodes the same bytes.

**All channels at 0** (517 bytes):

```
7E 06 00 02  00 00 … 00 (512 bytes)  E7
```

**Channel 1 = 255, channel 512 = 128, all others 0**:

```
7E 06 00 02  FF 00 … 00 80  E7
            ^ch1        ^ch512
```

**Bad end byte**: the interface MUST send `[ERROR] BAD_END_BYTE_0` and flush its buffer:

```
7E 06 00 02  00 … 00 (512 bytes)  00
```

**Unsupported label** (label 3, length 2): in v0 the interface MUST send `[ERROR] BAD_HEADER_LABEL_3_LEN_2` and flush its buffer:

```
7E 03 02 00  00 00  E7
```

---

## 12. Compatibility matrix

One line per tagged product release. App, firmware and hardware are released together (see [CLAUDE.md](../CLAUDE.md)).

| Product release | App | Firmware | Hardware (PCB) | Protocol | Notes |
|---|---|---|---|---|---|
| *untagged* (Nov 2026) | 0.1.0 | no version number (`DMX_interface.ino` at commit `7fce14b`) | no revision marked on the board | v0 | Current prototype. |
| v1.0 (target 31 Dec 2026) | 1.0.0 | 1.0.0 | Rev to be set | v1 | Needs the handshake (section 10.1). |

When a line is added: tag the repository, fill in the firmware `FW_VERSION`, the board revision printed on the silkscreen, and the protocol version returned by the handshake.

---

## 13. Changing the protocol: checklist

1. Update this file first: sections 3 to 8, then section 9 or 10 as needed.
2. Change `dmx.rs` **and** `DMX_interface.ino` in the same commit.
3. Raise the protocol version (section 1) and add a line to the compatibility matrix (section 12).
4. Update the test vectors (section 11).
5. Check the impact on the hardware (pins, baud rate, transceiver) and on [CLAUDE.md](../CLAUDE.md).
6. Test on the real interface before a release. A Rust unit test alone is not enough.
