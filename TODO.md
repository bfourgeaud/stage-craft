# TODO

Roadmap for StageCraft, from the current prototype (v0.1.0) to a stable, marketable **v1.0**.

The app, the Arduino firmware and the hardware (PCB and enclosure) ship together as one product, so many items touch several of them. Each item is tagged with the parts it affects: `[app]`, `[fw]` (firmware), `[hw]` (PCB / enclosure), `[ci]`, `[doc]`.

**Priorities**

- **P0**: required for v1.0. A show must never fail because of StageCraft.
- **P1**: makes the product marketable: install, update, documentation, support.
- **P2**: after v1.0: market reach and comfort features.

---

## Milestones (target: v1.0 on 31 December 2026)

| Date   | Milestone                 | Content                                                                      |
| ------ | ------------------------- | ---------------------------------------------------------------------------- |
| 22 Nov | **M1: Stable core**       | All "Known bugs" fixed, single repository, CI running on every push.         |
| 6 Dec  | **M2: Live-proof**        | P0 reliability items, autosave, versioned project files, firmware handshake. |
| 20 Dec | **M3: Release candidate** | Signed installers, auto-update, user manual, 8-hour soak test passed.        |
| 31 Dec | **v1.0**                  | Public release: app, firmware and hardware revision tagged together.         |

Anything not done by M3 moves to P2. Feature work (cues, sequences…) comes after reliability.

---

## 1. Known bugs (P0)

Found in a code review of `src-tauri/src/dmx.rs` and the live view.

- [x] `[app]` **Possible deadlock in the DMX engine.** `update_dmx_universe` holds the `universe` lock while it takes the `current_transition` lock, but the DMX thread takes them in the opposite order (`current_transition`, then `universe`). If a manual change arrives during a transition, both can block forever and the lights freeze. Fix: always take the locks in the same order, or merge the universe and transition state behind a single mutex.
- [x] `[app]` **Mutex poisoning stops the DMX thread.** Fixed in `dmx.rs` (`lock_or_recover` and `catch_unwind` around each frame) and in `audio.rs` (`lock_or_recover`). Both files now deny `unwrap` / `expect` with clippy, checked in CI. There were about 30 `.lock().unwrap()` / `.unwrap()` calls in the Rust code. If one panic poisons a mutex, the output thread dies silently and DMX output stops. Use `lock().unwrap_or_else(|e| e.into_inner())` or `parking_lot::Mutex` (it has no poisoning), and run the output loop inside `catch_unwind` with automatic restart.
- [x] `[app]` **A failed serial write never disconnects.** If the USB cable is pulled, `write_all` fails every 30 ms but the port stays "connected" in the UI. Detect the failure, close the port, notify the frontend and try to reconnect automatically.
- [x] `[app]` **`println!` on every frame during a transition** (`interpolate_state`). Remove it, or move it behind a debug log level.
- [x] `[app]` **Master intensity conflicts with playback.** The master fader sends a full universe with `update_dmx_universe`, which cancels any running transition, and the next preset then overwrites the master. Apply the master inside the Rust output thread, as a last stage just before sending.
- [x] `[app]` Interface messages (`[STATUS]`, `[ERROR]`) only go to the terminal. Emit them as Tauri events so the UI shows the real link state, not just "port open".
- [x] `[app]` **Playback engine bugs** (found in a review of `playback-store.ts`, fixed with the scene engine in [scene-run.ts](app/src/lib/playback/scene-run.ts)):
  - Pausing during a delay, or while a cue was starting, lost the rest of the scene: nothing went on after resume.
  - A cue that failed (missing sound file, deleted preset) stopped its branch, and the error went unreported.
  - A node with several incoming edges (a join, frequent in real projects) ran once per branch, so the cues after it were played several times.
  - Replaying the scene running, or a Stop just before an auto-follow, left two runs going in parallel; a trigger left waiting never released its promise.
  - A sound still opening when Stop was pressed started after the stop.
  - The Next button and `→` were disabled while a delay counted down on another branch; the delay progress bar assumed 10 s.
- [x] `[app]` **Live view usable by a novice**: only a GO LIVE button before the live; one GO button (Space / →) that releases the trigger or starts the next scene; a "Now / Next" banner in plain words (the trigger's line, the Start node's instructions, which were never shown); running order that follows the show; the graph of the current scene with the steps in progress highlighted; "Now playing" (light, projection and sound side by side, with stage and projection previews, progress bars and Fade out); media by tabs with search; jumps between scenes confirmed; undo off during the live. Quick scenes removed (same content as the running order; 1-9 still jump).
- [x] `[app]` **A sound or a video played to its end stayed "Playing"** in the live view (media list and active processes). Rust now reports the end of every sound (`audio-ended`, with a play id so a late event never ends a newer playback), and the projection window reports the end of a video (`media-ended`). Sounds that ended are also removed from the Rust player list, which grew during the whole show.

---

## 2. Live reliability (P0)

- [x] `[app]` **Autosave and crash recovery**: save a recovery copy every N seconds and after every change; offer to restore it on the next launch. Done: while the project has unsaved changes, a copy is written to the app data folder 2 s after each change (at least every 15 s during continuous edits), removed on save or on an explicit discard, and offered back at the next launch (`project_file.rs`, `recovery.ts`).
- [x] `[app]` **Atomic saves**: write to a temporary file, then rename it, so a crash during a save can't corrupt the `.theatre` file. Keep the last 5 versions as backups. Done in `project_file.rs`; backups go to a `Backups/` folder next to the project, with media paths valid from there.
- [x] `[app]` **Pre-show check** before going live: DMX interface connected and answering, all media files found, projection screen present, audio output available. Show a clear go / no-go list. Done in the live preparation dialog: media, broken references, scenes without a Start node, the DMX interface connected and answering (not expected from an Open DMX), and the audio output (`check_audio_output`: no sound card, card unplugged since startup, or sounds going to another device than the current default). The app now also starts without any sound card. Not done: reopening the audio output without restarting the app.
- [x] `[app]` **USB hot-plug**: detect when the interface is unplugged or plugged back in (poll `available_ports`) and reconnect on its own to the same port (match by USB VID/PID or serial number).
- [x] `[app]` **Blackout and emergency stop in Rust**: the `B` / `Esc` path should call one dedicated backend command that sets every channel to 0 at once, without depending on the React state or the playback store. Done: the blackout is the last stage of the output thread (`set_dmx_blackout`), and `emergency_stop` also freezes the fade, stops every sound and the projection.
- [x] `[app]` Prevent the OS from sleeping, dimming the screen or starting the screensaver while live (Windows `SetThreadExecutionState`, macOS `IOPMAssertion`). Done in `power.rs` (macOS through `caffeinate`; nothing on Linux yet).
- [x] `[app]` Ask for confirmation before closing the window or the app while live. Closing then blacks out the stage before quitting; unsaved changes offer Save / Don't save.
- [x] `[app]` Global panic hook: write a crash report (Rust backtrace and frontend error) to the log folder; add a React error boundary so a UI crash never takes the live screen down. Done in `diagnostics.rs` and `error-boundary.tsx` (the fallback keeps blackout and emergency stop; the projection falls back to black and retries).
- [x] `[app]` Persistent log file with rotation (`tauri-plugin-log` targets), including interface messages with timestamps. Add a "Open logs folder" menu item for support. Local time, 5 files of 10 MB kept; button in the sidebar.
- [x] `[app]` Preload and decode audio when going live, so the first GO has no delay. Done in the live preparation dialog: network media copied to a local cache, sounds loaded in memory, images decoded in the projection window.
- [x] `[app]` **Leaving the course of the show safely**: Back (←) and "Go to" on every cue, always confirmed, put the lights, the looping sounds and the projection as they are just before the cue; "Go to" then plays it, Back makes it wait for GO again. A delay can be skipped (S). A GO within 500 ms of another is ignored.
- [x] `[app]` **Resume the show after a crash**: the position of the live is written to the disk at every cue, and offered at the next launch (`live_resume.rs`, `live-resume.ts`). Not kept: the light and sound masters, and the sounds played by hand.
- [x] `[app]` **Unreadable projection media**: the videos are tried before the live, and a media that fails during the show is reported to the operator (`media-failed`).
- [x] `[app]` Measure and display output health: real DMX frame rate, dropped frames, last message from the interface.
- [ ] `[app]` Test with a long show (100+ scenes, 50+ media, several fixtures) and fix any UI slowdown.

---

## 3. Project files and data model (P0)

- [x] `[app]` Add a `schemaVersion` field to `.theatre` files and a migration chain (`v1 → v2 → …`) run on load. Keep `demo-v2.theatre` and `demo-v1.theatre` as migration test fixtures.
- [x] `[app]` **Validate files on load** with a zod schema (today the file is only `JSON.parse`d and cast to `Project`). Report clear errors instead of crashing on a broken file.
- [x] `[app]` **Portable projects**: store media paths relative to the project file, and add a "Collect and package" export (a zip with the project and all its media, `.theatrepack`) to move a show to another computer.
- [x] `[app]` Relink missing media: when a file isn't found, ask for its new location and fix the matching paths.

---

## 4. Firmware (P0 / P1)

- [x] `[fw][app]` **P0 – Version handshake**: add a request/response label (on the model of the Enttec "Get Widget Parameters" label 3) that returns the firmware version, hardware revision and serial number. The app refuses to go live with an incompatible firmware and says why. Update `dmx.rs` and `DMX_interface.ino` together.
- [x] `[fw]` **P0 – Standard widget**: the firmware behaves as an Enttec DMX USB Pro (start code, labels 3 / 4 / 6 / 10, binary replies only, frames validated before they reach the output).
- [x] `[fw][app]` **P0 – Raise the DMX refresh**: `DmxSimple` refreshes 512 channels at only 10 Hz. Send only the patched channels (a shorter label 6, already supported by the firmware) to raise it: see `PROTOCOL.md`, section 8.
- [ ] `[fw]` **P0 – Watchdog** (`avr/wdt.h`): reset the board if the loop hangs. Test on real boards first: the bootloader of older Nano boards can enter an endless reset loop after a watchdog reset.
- [ ] `[fw]` **P0 – Signal-loss behaviour**: after the 2-second timeout, hold the last frame (theatre default) or fade to black, as set by the app. Document the choice.
- [ ] `[fw]` Define the firmware version once (`#define FW_VERSION "1.0.0"`), filled in by CI from the git tag. Partly done: the three `FW_VERSION_*` constants are set by `node scripts/version.mjs set <version> --firmware`; filling them from the git tag waits for the tag release workflow (section 6).
- [x] `[fw][app]` **P1 – Firmware update from the app**: embed the compiled `.hex` in the app, detect an outdated board and offer a one-click update (built-in STK500 flasher, no `avrdude`).
- [x] `[fw]` Move the prototype sketches (`DMX_send`, `DMX_receive`) to a `tools/` folder. Keep `DMX_receive` as a DMX sniffer for automated hardware tests (see section 7).

---

## 5. Hardware (P1)

- [ ] `[hw]` Version the board: a revision number printed on the silkscreen (e.g. `Rev B`) and returned by the firmware handshake.
- [ ] `[hw]` **Opto-isolated DMX output** (isolated RS-485 transceiver, or optocouplers and an isolated DC-DC), the norm for professional DMX devices to protect the PC from ground loops and faults on the line.
- [ ] `[hw]` ESD and surge protection on the DMX lines (TVS diodes), and a footprint for an optional 120 Ω termination.
- [ ] `[hw]` Consider a **5-pin XLR** output (the DMX512 standard) next to, or instead of, the 3-pin XLR.
- [ ] `[hw]` Long-term: replace the Arduino Nano module with an on-board MCU and a native USB chip with its own VID/PID and serial number (needed for reliable auto-detection and professional manufacturing).
- [ ] `[hw][doc]` Bill of materials with supplier references and unit cost; assembly instructions.
- [ ] `[hw]` Version the enclosure together with the PCB revision; export STEP and 3MF files for each release.
- [ ] `[hw][doc]` Find out which certifications apply before selling (CE marking / EMC in the EU, WEEE, RoHS).

---

## 6. Repository and CI/CD (P0 / P1)

### Single repository (P0)

Everything now lives in one repository (the former app repository, history kept), so that one tag describes one consistent product:

```
stagecraft/
├── app/            # Tauri + React (current Interface/stage-craft)
├── firmware/       # Arduino sketch, with the version filled in by CI
├── hardware/
│   ├── pcb/        # KiCad project
│   ├── enclosure/  # FreeCAD sources + 3MF / STEP exports
│   └── models/     # 3D models of third-party components (shared by pcb and enclosure)
├── protocol/       # Serial protocol spec: the single reference for app and firmware
├── docs/           # User manual, website
└── .github/workflows/
```

- [x] `[ci]` Create the repository; use Git LFS for binary files (`.FCStd`, `.3mf`, `.step`, Gerber zip).
- [x] `[ci][doc]` Write `protocol/PROTOCOL.md` (frame formats, labels, messages, version) as the single source of truth, plus a **compatibility matrix**: app version ↔ firmware version ↔ hardware revision.
- [x] `[ci]` One version number for the whole product (`1.0.0`), set in `package.json`, `Cargo.toml`, `tauri.conf.json` and the firmware by a single script. Done: the `VERSION` file at the root, [scripts/version.mjs](scripts/version.mjs) (`show`, `check`, `set <version> [--firmware]`) and a CI check. The firmware only follows with `--firmware` (raising it offers a firmware update to every box), and never goes back.
- [ ] `[ci]` Conventional commits and an automatic changelog (`release-please` or `changesets`).

### Continuous integration on every push / pull request (P0)

Run only the jobs for the folders that changed (path filters).

All jobs are in [.github/workflows/ci.yml](.github/workflows/ci.yml). Require only the `CI OK` check in branch protection.

- [x] `[ci]` **App**: `pnpm install --frozen-lockfile`, `pnpm check`, ESLint, Prettier, Vitest; `cargo fmt --check`, `cargo clippy -- -D warnings` (with a lint that forbids `unwrap` in `dmx.rs` and `audio.rs`), `cargo test`. ESLint (`pnpm lint`, no warning allowed) and Prettier (`pnpm format:check`) are set up in `app/`. typescript-eslint uses its own TypeScript 6 until it supports TypeScript 7 (`.pnpmfile.cjs`), so there are no type-aware rules yet.
- [x] `[ci]` **Firmware**: build with `arduino-cli compile` for the Nano, fail if flash or RAM use goes over a threshold (the Nano has 2 KB of RAM), publish the `.hex` file as an artifact.
- [x] `[ci]` **Hardware**: `kicad-cli sch erc` and `kicad-cli pcb drc` must pass; export Gerbers, drill files, BOM, PDF schematic as artifacts.
  - [x] `[hw]` Fix the 30 ERC errors so the job goes green: no-connect flags on the unused Nano pins (D0/RX, D1/TX, D4–D6, D9–D13, A0–A7, AREF, RESET, 3V3, VIN) and `PWR_FLAG` symbols on the power nets.
  - [x] `[hw]` Point the 3D models of the Nano, the MAX485 module and the XLR at `${KIPRJMOD}/../models/…` (they still use absolute paths to the old `Projects/DMX` folder), then add the STEP export to CI.
- [ ] `[ci]` **Protocol contract test**: a Rust test builds frames with the same code as `dmx.rs` and checks them against `protocol/` test vectors; the firmware decoding logic is compiled for the host and tested against the same vectors.
- [x] `[ci]` Branch protection on `main`: CI must pass before merging.
- [x] `[ci]` Dependabot or Renovate for npm, Cargo and GitHub Actions updates ([.github/dependabot.yml](.github/dependabot.yml)).

### Release (P1)

- [x] `[ci]` **Continuous pre-releases**: every push to `main` that changes the app, once the app checks pass, builds the Windows NSIS installer and publishes it as a GitHub pre-release `app-v<version>-build.<n>` (`release` job in [ci.yml](.github/workflows/ci.yml)). Each one has its own version (`0.2.0-build.98`).

- [ ] `[ci]` Release workflow triggered by a `v*` tag: build Windows (and macOS if targeted) installers with `tauri-action`, bundle the firmware `.hex`, attach the hardware fabrication files, publish a GitHub release with the changelog.
- [ ] `[ci]` **Code signing**: Windows Authenticode certificate (without it, SmartScreen warns every user); Apple Developer ID and notarization for macOS.
- [x] `[app][ci]` **Auto-update** with `tauri-plugin-updater`: check at startup, install only on demand and never while live, stable, pre-release and developer channels ([app_update.rs](app/src-tauri/src/app_update.rs), [release.mjs](scripts/release.mjs)).
- [x] `[ci]` Firmware update included in the app update (see section 4).

---

## 7. Tests (P0 / P1)

Start with the parts where a bug shows on stage.

- [x] `[app]` **P0 – Rust unit tests**: easing and interpolation, frame building (start byte, label, length, 512 bytes, end byte), lock behaviour under concurrent calls (regression test for the deadlock). Easing and interpolation are tested in `dmx.rs` (bounds, monotony, rounding, end on target, zero duration, short universes).
- [x] `[app]` **P0 – Playback engine tests** (Vitest): scene graph traversal, auto-follow, delays, manual triggers, stop, blackout, with Tauri `invoke` mocked. Done in `scene-run.test.ts` and `playback-store.test.ts` (with a real scene of `demo-v2.theatre`), then moved to Rust with the engine (`cues.rs`, `playback.rs`); the blackout itself is tested in Rust.
- [x] `[app]` **P0 – Project file tests**: load, migrate and save the real `.theatre` files; save → load must give back the same project. Done in `project-file.test.ts`, with relative media paths, backups and damaged files.
- [ ] `[app]` P1 – End-to-end tests of the main user flows with WebdriverIO and `tauri-driver`.
- [ ] `[fw][ci]` P1 – **Hardware-in-the-loop bench**: a self-hosted runner with an interface board connected to a second Nano running `DMX_receive`; CI sends known universes and checks what comes out on the DMX line.
- [ ] `[app]` P0 – **Soak test** before every release: an 8-hour automatic show loop with the real interface, checking memory, frame rate and logs.
- [ ] `[app]` P1 – Test matrix: Windows 10 / 11, several USB ports and hubs, single screen and dual screen, high-DPI screens.

---

## 8. Using AI in development (P0, ongoing)

- [ ] `[ci]` Keep a `CLAUDE.md` at the repository root and one per part (`app/`, `firmware/`, `hardware/`) with the rules that matter: protocol contract, live-safety rules, RAM limits of the Nano, which files must never be edited by hand.
- [ ] `[ci]` **AI code review on every pull request** (Claude Code GitHub Action) with a checklist dedicated to this project: protocol changes made on both sides, no `unwrap` in hot paths, no blocking work in the DMX thread or the UI, compatibility of `.theatre` files.
- [ ] `[ci]` Local hooks that run `pnpm check` / `cargo check` / `arduino-cli compile` after every AI edit, so broken code is caught at once.
- [ ] `[ci]` Use AI to write the missing tests first (sections 7 and 1), then to refactor with the tests as a safety net.
- [ ] `[ci]` Ground rule: any AI change to live-critical code (`dmx.rs`, `audio.rs`, playback store, firmware) needs a human review **and** a test on the real interface before release.
- [ ] `[doc]` Generate and keep the user manual and the protocol docs up to date with AI, from the code and the spec.
- [ ] `[hw]` Connect claude to KiCad and FreeCAD to authorize 3D Model creation and Circuit Board creation.

---

## 9. Product and marketing (P1)

- [ ] `[doc]` **Check that the name "StageCraft" is available** (trademarks, domain, existing software) before investing in branding.
- [ ] `[doc]` Choose the licences: app (proprietary, open source, or open core), firmware, and hardware (e.g. CERN-OHL if open hardware). Add `LICENSE` files.
- [ ] `[app]` **French and English interface** (i18n): the first market is French-speaking theatres, but the UI is in English only.
- [ ] `[app]` First-launch onboarding and a demo project you can play without any hardware.
- [ ] `[doc]` User manual (setup, patching, building a show, live), FAQ, short video tutorials.
- [ ] `[doc]` Product website: features, download, hardware purchase, contact.
- [ ] `[app]` Opt-in crash reports (e.g. Sentry) to fix problems seen by users. Nothing sent without consent (GDPR).
- [ ] `[app]` "About" window with the app, firmware and hardware versions; "Export diagnostics" button for support.
- [ ] `[doc]` Pricing and sales model: software alone, interface sold assembled or as a kit, bundle.

---

## 10. Features

### Existing backlog

- [ ] `[app]` Reorder scenes with drag and drop (done with buttons).
- [ ] `[app]` Handle the end of a video or music track: a cue that starts when the previous media finishes.
- [ ] `[app]` Don't open the projection screen if the sequence has no video to play.
- [ ] `[app]` Only ask the user to pick a projection screen when the project actually contains video.
- [x] `[app]` Apply every fade of the sounds and of the projection (fade-in, fade-out, curve), and a "resume" action for what a cue paused.
- [ ] `[app]` Allow editing fixture presets (fixture library definitions).
- [ ] `[app]` Clean up console logs and `println!` calls.
- [ ] `[app]` Collapse the app sidebar to an icon rail on smaller windows, to give every view more room (the project info and DMX status blocks need a compact version).

### Cue lists and the Rust migration

- [x] `[app]` **Cue lists** replace the node graphs: a scene is a list of cues, each played on GO (with the operator's line) or on its own after a delay. Older projects are converted when opened, with a report of what to check; the original file is kept.
- [x] `[app]` **One list of cues for the whole show**: a scene is a heading, and the trigger of its first cue says how it starts. No more empty GO at the end of a scene, nor "starts after the scene before it" (format 4).
- [x] `[app]` **Playback engine in Rust** (`cues.rs`, `playback.rs`): the show no longer depends on the timers of the interface.
- [ ] `[app]` Prototype of the projection without a webview (GPUI or libmpv), one week at most, to decide on the next step.
- [ ] `[app]` Interface in Rust (GPUI Kit), if the prototype is conclusive.
- [ ] `[app]` Reorder cues with drag and drop, and duplicate a cue.

### Market reach (P2)

- [x] `[app]` Support other USB DMX interfaces: real **Enttec DMX USB Pro** and **Enttec Open DMX**.
- [ ] `[app]` Support the network protocols **Art-Net** and **sACN**.
- [ ] `[app]` Several DMX universes.
- [x] `[app]` MIDI controller support (physical GO button, faders). See [docs/MIDI.md](docs/MIDI.md).
- [ ] `[app]` Try the MIDI support with a real controller, then button LEDs, motor faders, starting mappings, export and import (lot 4 of [docs/MIDI.md](docs/MIDI.md)).
- [ ] `[app]` OSC for remote control from a tablet or another app (QLab…), on top of the MIDI actions.
- [x] `[app]` Import fixture definitions from the Open Fixture Library (a copy ships with the app, newer fixtures import from a file).
- [ ] `[app]` Print or export the cue sheet as PDF for the stage manager.
