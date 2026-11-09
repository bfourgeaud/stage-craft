# StageCraft serial protocol

The serial link between the StageCraft app (PC) and a DMX interface.

This file is **the single source of truth** for that link. The implementations must follow it:

| Side | File |
|---|---|
| Host (app), message format | [app/src-tauri/src/enttec.rs](../app/src-tauri/src/enttec.rs) |
| Host (app), connection and output engine | [app/src-tauri/src/dmx.rs](../app/src-tauri/src/dmx.rs) |
| Interface (firmware) | [firmware/DMX_interface/DMX_interface.ino](../firmware/DMX_interface/DMX_interface.ino), [EnttecParser.h](../firmware/DMX_interface/EnttecParser.h) |

The protocol is the Enttec DMX USB Pro API. The vendor document is kept in [reference/DMX_USB_PRO_API.pdf](reference/DMX_USB_PRO_API.pdf) (API v1.44). The StageCraft box is a standard widget: any software that speaks this API on a COM port can drive it. Section 9 lists what it does not implement.

The keywords **MUST**, **SHOULD** and **MAY** are used in the RFC 2119 sense.

---

## 1. Versions and supported interfaces

| Protocol | Status | Summary |
|---|---|---|
| v0 | **Retired** | Label 6 without start code, text status lines. The app recognises this firmware and refuses it, asking for a firmware update. |
| **v1** | **Current** | Enttec-compliant label 6, binary replies only, handshake by Get Widget Parameters. |

| Interface | How it is recognised | Output | Reports its state |
|---|---|---|---|
| StageCraft box | Label 3 reply containing the StageCraft block (section 5.2) | Label 6 | Yes: heartbeat and counters |
| Enttec DMX USB Pro | Label 3 reply without that block | Label 6 | Yes: heartbeat |
| Enttec Open DMX | Cannot be recognised. **Explicit user choice**, on an FTDI FT232 port (USB `0403:6001`) only | Raw DMX, section 5.5 | No |

The host MUST NOT report a connection on a port that did not pass this identification. A port that gives no valid reply is refused. Any change to the frame format, a label or a timing value is a **protocol change**: it needs a new protocol version, a matching change on both sides, and a new line in the compatibility matrix (section 12).

---

## 2. Physical link

| Setting | StageCraft box | Enttec DMX USB Pro | Enttec Open DMX |
|---|---|---|---|
| Transport | USB virtual COM port of the Nano's USB-serial chip | FTDI virtual COM port | FTDI virtual COM port |
| Baud rate | 115200 (real) | 115200 (dummy value, see the Enttec API) | 250000 (the DMX line itself) |
| Format | 8N1 | 8N1 | 8N2 |
| Flow control | None | None | None |
| Port timeout | 100 ms, read and write | 100 ms | 100 ms |

The port timeout is shared by reads and writes, and MUST stay above the time a frame takes on the wire (45 ms), or frames get cut short.

**The host MUST NOT leave a read pending on an idle port.** On Windows the port is opened for synchronous I/O, so a read waiting for data blocks the writes until its timeout. The host checks that bytes have arrived before it reads.

**Board reset when the port opens.** Opening the COM port can toggle DTR, which resets the ATmega328P. The firmware then answers after the bootloader wait plus about 300 ms of LED blinks. The host handshake (section 5.2) retries for 3.5 s to cover this.

---

## 3. Frame format

Every message, in both directions, is one binary frame:

| Offset | Size | Field | Value |
|---|---|---|---|
| 0 | 1 | Start delimiter | `0x7E` |
| 1 | 1 | Label | message type (section 4) |
| 2 | 1 | Data length, LSB | `len & 0xFF` |
| 3 | 1 | Data length, MSB | `(len >> 8) & 0xFF` |
| 4 | `len` | Data | depends on the label |
| 4 + `len` | 1 | End delimiter | `0xE7` |

The total size is `len + 5` bytes, with `len` from 0 to 600. Multi-byte integers are **little-endian**. There is no checksum: integrity relies on the delimiters and the length checks.

---

## 4. Labels

| Label | Direction | Meaning | StageCraft box |
|---|---|---|---|
| 1, 2 | both | Reprogram firmware, program flash page | Ignored |
| **3** | both | Get Widget Parameters | **Supported**, section 5.2 |
| 4 | host → interface | Set Widget Parameters | Accepted and ignored: DmxSimple timings are fixed |
| 5 | interface → host | Received DMX packet | Never sent (no DMX input) |
| **6** | host → interface | Output Only Send DMX | **Supported**, section 5.1 |
| 7, 8, 9, 11 | both | RDM, receive on change | Ignored |
| **10** | both | Get Widget Serial Number | **Supported**, section 5.3 |
| **128** | both | StageCraft status (extension) | **Supported**, section 5.4 |

An interface MUST ignore a label it does not support, without sending anything back, as the Enttec API requires. Label 128 MUST only be sent to an interface identified as a StageCraft box. A genuine widget may use the high labels for its own purposes.

---

## 5. Messages

### 5.1 Label 6: DMX output

| Field | Value |
|---|---|
| Length | 1 to 513 (the host sends 25 to 513) |
| Data | DMX start code (`0x00`), then the channels. `data[i]` is the value of channel `i`. |

Host rules:

- The host sends channels 1 to N, where N is the highest channel of the project's patch (512 when nothing is patched, 24 at least). Internally the universe is always 512 channels.
- When N goes down, the host keeps sending the previous size for 500 ms with the removed channels at 0. A channel that stops being transmitted holds its last value on the fixture, so a fixture removed from the patch would otherwise stay lit.
- The host sends the current universe **continuously**, even when nothing changes, at the period given in section 8.
- Transitions and the intensity master are computed on the host. The interface only ever receives final values.
- The host closes the port after **3 hard write errors in a row**, or after **2 s without a successful write** when the writes only stall (`TimedOut`, or `WriteZero` on Windows). It then tries to find the same device every second (section 7). The universe keeps being updated in the meantime, so the first frame after reconnecting carries the current state.

Interface rules:

- A frame is applied **only once its end delimiter has been checked**, and only if its start code is `0x00`. The interface buffers the data before applying it.
- A frame with a length outside 1..513 is rejected as soon as its header is read.
- As on an Enttec widget, the frame size sets the universe size: 24 channels at least, the rest of the universe is not transmitted.
- On loss of the host, `DmxSimple` keeps sending the last values, forever.

### 5.2 Label 3: Get Widget Parameters (handshake)

Request data: the size of the user configuration wanted (2 bytes, 0 to 508). The reply has that many user configuration bytes after a 5-byte header:

| Offset | Size | Field | StageCraft box |
|---|---|---|---|
| 0 | 1 | Firmware version LSB | Firmware minor version |
| 1 | 1 | Firmware version MSB | `1`, "Normal DMX firmware" in the Enttec API |
| 2 | 1 | Break time, in 10.67 µs units | `9` |
| 3 | 1 | Mark After Break, in 10.67 µs units | `1` |
| 4 | 1 | Output rate, packets per second, 1 to 40 | Computed from the universe size, section 8 |
| 5 | n | User configuration | StageCraft block, then zeros |

The StageCraft block is 8 bytes, so the handshake asks for 8. It identifies the box:

| Offset | Size | Field |
|---|---|---|
| 0 | 2 | Magic: `'S'`, `'C'` |
| 2 | 1 | Protocol version (`1`) |
| 3 | 3 | Firmware version: major, minor, patch |
| 6 | 1 | Hardware revision |
| 7 | 1 | Reserved, `0` |

Handshake on the host, in `probe_widget`:

1. Send label 3 with a size of 8, again every 300 ms, for up to **3.5 s**.
2. Text containing `[SYSTEM]`, `[STATUS]` or `[ERROR]` means a v0 firmware: refuse the port and ask for a firmware update.
3. No valid label 3 reply: refuse the port.
4. Valid reply with the StageCraft block: refuse the port if the protocol version is not the one the app needs.
5. Ask for the serial number (label 10, 300 ms). A missing answer is not an error.

### 5.3 Label 10: Get Widget Serial Number

The request has no data. The reply has 4 BCD bytes, LSB first. The Nano has no unique ID: the StageCraft box replies `FF FF FF FF`, which the Enttec API defines as "not programmed".

### 5.4 Label 128: StageCraft status

The request has no data. The reply has 12 bytes:

| Offset | Size | Field |
|---|---|---|
| 0 | 4 | Seconds since boot |
| 4 | 4 | Valid label 6 frames received since boot |
| 8 | 4 | Frames rejected since boot (bad length, bad end byte, cut short) |

### 5.5 Enttec Open DMX

An Open DMX is a passive FT232 connected to an RS-485 driver. It has no firmware, so the host produces the DMX signal: break (`set_break`, 1 ms, then `clear_break`), then 513 raw bytes (start code `0x00` and 512 channels) at 250000 bauds. Nothing is ever received. The break length depends on the OS timer, which the DMX512 standard allows.

### 5.6 Silence

The interface MUST NOT send anything except a reply to a request: no boot banner, no status text.

---

## 6. Liveness and link states (host)

The host sends one request per second: label 128 to a StageCraft box, label 3 with a size of 0 to a genuine Pro (the only request that does not stop the widget's DMX output, see the Enttec API). Nothing is sent to an Open DMX.

| State (`dmx-link`) | Meaning |
|---|---|
| `ok` | The port is open and the interface answered within the last 3 s. For an Open DMX: the port is open. |
| `no-signal` | The port is open, but no reply for **3 s**. Warning notification, once. |
| `reconnecting` | The port was lost. Error notification, once. |

| Event | Notification |
|---|---|
| Reply after `no-signal` | Success, state back to `ok` |
| Uptime goes down between two status replies | Warning, "interface restarted" |
| Rejected frames increase | Warning, at most one every 2 s |

The `dmx-health` event carries the measurements once per second during a session: real output rate, frames sent, write errors, time since the last reply, and the counters of section 5.4.

---

## 7. Reconnection (host)

The USB identity of the port (VID, PID, serial number) is kept when the session starts. Every second during `reconnecting`:

1. A port with the same VID, PID and serial number (when there is one) is looked for. The original path is preferred. A different path is only used when exactly one port matches: the host does not guess between identical devices.
2. It goes through the normal identification (section 5.2), so a different device cannot receive DMX by mistake.
3. The interface kind MUST be the same as before.

---

## 8. Timing

| Value | Where | Number |
|---|---|---|
| Frame size | | N + 6 bytes, 518 at most |
| Time to carry one frame | 115200 bauds, 8N1 | (N + 6) × 10 / 115200, so **45 ms** at 512 channels and 2.9 ms at 27 |
| Host frame period, StageCraft box | `stagecraft_output_period` | Wire time + 10 %, 20 ms at least: **20 Hz** at 512 channels, **50 Hz** up to about 200 |
| Host frame period, Enttec Pro | `ENTTEC_PRO_OUTPUT_PERIOD` | 30 ms, 33 Hz |
| Host frame period, Open DMX | `OPEN_DMX_OUTPUT_PERIOD` | 33 ms, 30 Hz |
| Heartbeat | `HEARTBEAT_PERIOD` | 1 s |
| Heartbeat timeout | `HEARTBEAT_TIMEOUT` | 3 s |
| Interrupted frame dropped after | firmware `FRAME_TIMEOUT_MS` | 100 ms |

The host paces on an absolute schedule: the time spent writing counts in the period, so frames do not pile up in the driver.

**DMX refresh of the StageCraft box.** `DmxSimple` runs on a 2.04 ms timer tick and sends 11 channels per tick, or 8 in the tick that carries the break. A universe of `n` channels takes `1 + ceil((n - 8) / 11)` ticks:

| Universe | Refresh on the DMX line |
|---|---|
| 512 channels | **10 Hz** |
| 200 channels | 25 Hz |
| 100 channels | 49 Hz |
| 27 channels | 163 Hz |

What reaches the fixtures is the lower of this rate and the host frame rate. The label 3 reply only describes the universe at that moment (40 at most, the Enttec maximum), and the handshake happens before the first frame: the host computes the real rate itself from N.

**Firmware constraints** (also in [CLAUDE.md](../CLAUDE.md)): the Nano has 2 KB of RAM and a 64-byte serial receive buffer. At 115200 bauds a byte arrives about every 87 µs, so the loop MUST read faster than that on average. Do not add long `delay()` calls, `String`s or slow work inside the receive path.

---

## 9. Known limitations

1. **Use with other software.** The box follows the Enttec API, but software that looks for a genuine Enttec device through the FTDI D2XX driver (rather than a COM port) will not see a Nano using a CH340 chip. Software that opens a COM port MUST use 115200 bauds.
2. **The DMX refresh depends on the highest patched channel**: 10 Hz at 512 channels (section 8). A fixture patched at the end of the universe slows down the whole rig, so patch from channel 1 without large gaps.
3. **Not implemented:** DMX input, RDM, changing the break and MAB times (label 4 is ignored), serial number (always "not programmed").
4. **An Open DMX cannot be verified.** Any FT232 cable passes the check, once the user confirms. Its timing also depends on the OS.
5. **Signal loss: the last frame is held forever.** It cannot be configured (TODO, section 4).
6. **No checksum.** The delimiters and the length checks protect the frame.
7. **Resync on a false start.** After a resync on a `0x7E` byte that is really a DMX value, the parser can read a plausible header and swallow up to one real frame before it fails on the end byte.

---

## 10. Planned changes

### 10.1 Signal-loss behaviour (TODO, section 4, P0)

- Set by the host with a StageCraft label from 129 upward.
- Choices: hold the last frame (default) or fade to black over N ms.
- The interface stores the choice in EEPROM so it applies even if the PC is gone.

### 10.2 Watchdog

The receive path no longer has any blocking wait. A watchdog (`avr/wdt.h`) is still planned, but MUST be tested first on the real boards: the bootloader of older Nano boards does not clear the watchdog after a reset, which leaves the board in an endless reset loop.

---

## 11. Test vectors

The Rust side of these vectors is in the unit tests of `enttec.rs` and `dmx.rs`. The firmware parser has no Arduino dependency, so it can be compiled for the PC and run against the same bytes (TODO, section 6).

**All channels at 0** (518 bytes):

```
7E 06 01 02  00  00 … 00 (512 bytes)  E7
             ^start code
```

**Channel 1 = 255, channel 512 = 128, all others 0**:

```
7E 06 01 02  00  FF 00 … 00 80  E7
                 ^ch1      ^ch512
```

**Handshake request, and reply of a StageCraft box** (firmware 1.0.0, protocol 1, hardware revision 1, 512 channels):

```
7E 03 02 00  08 00  E7
7E 03 0D 00  00 01 09 01 0A  53 43 01 01 00 00 01 00  E7
```

**Status request**:

```
7E 80 00 00  E7
```

**Universe of 27 channels, all at 0** (33 bytes):

```
7E 06 1C 00  00  00 … 00 (27 bytes)  E7
```

**Bad end byte**: the interface MUST NOT change its DMX output, and adds one to the rejected frames:

```
7E 06 01 02  00 … 00 (513 bytes)  00
```

**Bad length** (label 6, length 514): rejected as soon as the header is read:

```
7E 06 02 02
```

**Unsupported label** (label 11, length 2): the interface MUST ignore it and send nothing:

```
7E 0B 02 00  00 00  E7
```

---

## 12. Compatibility matrix

One line per tagged product release. App, firmware and hardware are released together (see [CLAUDE.md](../CLAUDE.md)).

| Product release | App | Firmware | Hardware (PCB) | Protocol | Notes |
|---|---|---|---|---|---|
| *untagged* (Nov 2026) | 0.1.0 | no version number (`DMX_interface.ino` at commit `8b8ff79`) | no revision marked on the board | v0 | Retired prototype. |
| *untagged* (Nov 2026) | 0.1.0 | 1.0.0 | revision 1 in the firmware, not yet on the silkscreen | v1 | Boards on v0 must be flashed. |
| v1.0 (target 31 Dec 2026) | 1.0.0 | 1.0.0 | Rev to be set | v1 | |

When a line is added: tag the repository, fill in the firmware version constants, the board revision printed on the silkscreen, and the protocol version returned by the handshake.

---

## 13. Firmware update from the app

The app embeds the compiled firmware in `app/src-tauri/firmware/`, generated by `node app/scripts/bundle-firmware.mjs`. CI fails if it no longer matches the sources.

This does not use the protocol above: the host resets the board and talks to the Nano's bootloader in STK500v1, in [firmware_update.rs](../app/src-tauri/src/firmware_update.rs).

1. Pulse DTR low for 250 ms to reset the board, then send `GET_SYNC` up to 10 times. Try 115200 bauds (Optiboot), then reset and try 57600 bauds (older bootloader).
2. Refuse the board unless its signature is `1E 95 0F` (ATmega328P).
3. Write the image page by page (128 bytes), read every page back and compare it, then leave the bootloader.
4. Run the normal identification (section 5.2), for up to 8 s, and open the session.

The bootloader lives in a protected flash section, so an interrupted update cannot brick the board. It is only offered when no session is open, never in live mode, and never during an automatic reconnection.

| Firmware found at connection | What the app does |
|---|---|
| v0 (text lines), or an older protocol | Asks for an update, and cannot connect without it |
| Same protocol, older than the embedded version | Offers the update, or to connect without updating |
| No answer, on a USB port | Connection refused, with a manual "Install firmware" option |

---

## 14. Changing the protocol: checklist

1. Update this file first: sections 3 to 8, then section 9 or 10 as needed.
2. Change `enttec.rs`, `dmx.rs` **and** the firmware in the same commit.
3. Raise the protocol version (section 1) and add a line to the compatibility matrix (section 12).
4. Update the test vectors (section 11).
5. Check the impact on the hardware (pins, baud rate, transceiver) and on [CLAUDE.md](../CLAUDE.md).
6. Regenerate the embedded firmware: `node app/scripts/bundle-firmware.mjs`.
7. Test on the real interface before a release. A Rust unit test alone is not enough.
