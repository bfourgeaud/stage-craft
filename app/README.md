# StageCraft

**All-in-one show control for theatre: lighting, sound and video projection in a single desktop app.**

StageCraft lets a single operator run the full technical side of a theatre performance from one screen. Lighting is driven over DMX512 through a USB → DMX interface, audio is played back with per-track and master volume, and images, videos or solid colours are projected on a second screen. The whole show is prepared ahead of time as a set of scenes and then played back live, step by step, with the operator keeping control at every moment.

> Version 0.2.0. Built with Tauri 2 (Rust) and React 19 / TypeScript.

---

## Table of contents

- [Features](#features)
- [How it works](#how-it-works)
- [Hardware](#hardware)
- [Getting started](#getting-started)
- [Usage](#usage)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Project files](#project-files)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Roadmap](#roadmap)

---

## Features

### Lighting (DMX512)

- Full 512-channel DMX universe, sent continuously to the interface at about 33 Hz.
- **Fixture patching**: start address, typed channels (intensity, red, green, blue, white, pan, tilt, strobe, mode, custom) and repeated channel groups for multi-segment LED bars.
- **Fixture library**: more than 600 real fixtures from the [Open Fixture Library](https://open-fixture-library.org) (MIT), available offline, with their modes and channels; generic models; and your own custom models, saved across projects.
- **Stage view**: a plan of the stage seen from above that shows the real DMX output: colours, dimmers, strobes, moving heads, zoom and gobos, with the colours mixed where beams overlap, and fades, master and blackout included. Gobos are drawn as a generic pattern, and the built-in programs of a fixture are only named.
- **Presets**: record the state of the universe and recall it later.
- **Smooth transitions** computed on the Rust side, with configurable duration and easing (linear, ease-in, ease-out, ease-in-out).
- **Mock mode** to prepare a show without the DMX interface plugged in.

### Sound

- Play audio files natively (play, pause, resume, stop), several tracks at once.
- Volume per track plus a master volume.
- Looping playback.

### Video projection

- A dedicated projection window opens fullscreen and borderless on the screen of your choice (second monitor or video projector). With only one screen, it opens as a regular window for rehearsal.
- Three modes: **video**, **image** or **solid colour**.

### Show design

- **Visual scene editor** (node graph): chain light presets, sounds, projections, delays and manual triggers.
- Each scene has a **start** node that sets whether it follows on automatically and whether running media should be stopped when it begins.
- **Manual triggers** carry a cue text for the operator ("wait for the actor to sit down…").
- **Undo / redo** (100 levels) in every editing view.

### Live mode

- Transport controls: **Go Live**, Play, Pause, Stop, **Next**.
- Status bar with the current scene, the current step, what the show is waiting for (manual GO, timer, end of media) and the next steps.
- **Quick scene** buttons to jump straight to any scene.
- **Master controls**: master intensity, master volume and an intensity fader for each fixture.
- Media panel to start, pause or stop any media on the fly and adjust its volume.
- **Blackout** and **emergency stop** always one key away.
- Navigation is locked while live, so a misclick can't take the operator out of the show.
- MIDI controller: a physical GO button, pause, blackout, emergency stop (hold 1 s), and faders for the light and sound masters. Click **Set up controller** in the sidebar, choose an action, touch the control. A fader acts only once it has reached the level on screen, so nothing jumps. Set the buttons to "momentary" in the manufacturer's tool.

---

## How it works

```
┌─────────────────┐  USB serial 115200 baud   ┌──────────────┐  DMX512  ┌───────────┐
│   StageCraft    │ ────────────────────────▶ │ Arduino Nano │ ───────▶ │  MAX485   │──▶ XLR ──▶ fixtures
│   (desktop app) │  Enttec-style DMX frames  │  (DmxSimple) │  pin 8   │  module   │
└─────────────────┘                           └──────────────┘          └───────────┘
        │
        ├──▶ sound card (audio playback)
        └──▶ second screen / projector (projection window)
```

1. **Prepare**: create a project, patch your fixtures, record presets, import media and build scenes.
2. **Rehearse**: run the scenes in live mode, with or without the DMX interface (mock mode).
3. **Perform**: go live and move through the show with **Next** or the keyboard.

---

## Hardware

StageCraft is designed to work with a home-made, open USB → DMX interface built around an **Arduino Nano** and a **MAX485** module. Its firmware, PCB (KiCad) and 3D-printed enclosure live in the same repository: [`firmware/`](../firmware/), [`hardware/pcb/`](../hardware/pcb/) and [`hardware/enclosure/`](../hardware/enclosure/).

Serial protocol (inspired by the Enttec DMX USB Pro API):

| Setting              | Value                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------- |
| Link                 | 115200 baud, 8 data bits, no parity, 2 stop bits                                                          |
| PC → interface frame | `0x7E` · label `6` · length LSB · length MSB · 512 data bytes · `0xE7`                                    |
| Refresh rate         | Full universe every 30 ms (~33 Hz)                                                                        |
| Interface → PC       | Text lines `[TYPE] MESSAGE`, e.g. `[SYSTEM] BOOT_SUCCESS`, `[STATUS] CONNECTED`, `[ERROR] BAD_END_BYTE_x` |

The interface reports `[STATUS] DISCONNECTED` if it receives no frame for 2 seconds. StageCraft writes these messages to its log.

---

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) (LTS) and [pnpm](https://pnpm.io/)
- [Rust](https://www.rust-lang.org/tools/install) (stable)
- The [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform

### Install and run

```bash
pnpm install
pnpm tauri dev
```

This starts the Vite dev server on `http://localhost:1420` and launches the desktop app.

### Build

```bash
pnpm tauri build
```

The installer and executable are generated in `src-tauri/target/release/bundle/`.

### Releases and automatic updates

The app looks for an update at startup, on the channel chosen in **Updates** (sidebar). It only installs on a click, and never during a live.

| Channel     | What it offers                                            | Published by                                                            |
| ----------- | --------------------------------------------------------- | ----------------------------------------------------------------------- |
| Stable      | `0.2.0`                                                   | Hand: GitHub → Actions → CI → Run workflow on `main`, release: `stable` |
| Pre-release | `0.2.0-build.98`, and the stable versions when they exist | Every push to `main` that changes the app                               |
| Developer   | `0.2.0-build.99.dev`                                      | Every push to `preview` that changes the app                            |

Every pull request targets `preview`. `main` only receives `preview` when a pre-release is wanted: open a pull request from `preview` to `main`, and merge it with a merge commit (a squash would make the next one conflict).

The build number is shared by the two branches. So an app on a developer version can go back to the pre-release channel: it is offered the next build of `main`.

[`VERSION`](../VERSION) is the version to come: the pre-releases lead to it. Once it is published as stable, the next pre-releases are numbered after it (`0.2.1-build.99`) and the next stable version needs `node scripts/version.mjs set <x.y.z>`. The CI computes these numbers in [`scripts/release.mjs`](../scripts/release.mjs).

The app reads one manifest per channel (`stable.json`, `prerelease.json`, `preview.json`) on the fixed GitHub release `updates`. The repository must be public: the files of a private one cannot be downloaded without a token.

**Signing key.** The app refuses an update that is not signed with the private key matching `plugins.updater.pubkey` in [`tauri.conf.json`](src-tauri/tauri.conf.json). The private key is only in the GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and in a backup out of the repository. If it is lost, the installed apps can never update again: each one must be reinstalled by hand. Without a key, the CI still publishes the installers, but they are not offered as updates.

To try an update locally, a debug build (`pnpm tauri build --debug`) reads its manifests from the folder in the `STAGECRAFT_UPDATE_URL` environment variable.

### Other commands

| Command                         | Description                            |
| ------------------------------- | -------------------------------------- |
| `pnpm check`                    | TypeScript type check (`tsc --noEmit`) |
| `pnpm build`                    | Build the frontend only                |
| `cargo check` (in `src-tauri/`) | Check the Rust backend                 |

### Recommended IDE setup

[VS Code](https://code.visualstudio.com/) with the [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) and [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer) extensions.

---

## Usage

The sidebar gives access to five views, in the order you'll usually use them:

| View         | Purpose                                                                         |
| ------------ | ------------------------------------------------------------------------------- |
| **Projects** | Create, open and save `.theatre` projects.                                      |
| **Fixtures** | Patch fixtures, place them on the stage plan, test channels and record presets. |
| **Scenes**   | Build each scene as a node graph in the visual editor.                          |
| **Media**    | Import the audio, video and image files used in the show.                       |
| **Live**     | Run the show.                                                                   |

The DMX connection status is always visible in the sidebar. Pick the serial port of your interface to connect, or keep working in mock mode.

### Scene nodes

| Node             | Role                                                                             |
| ---------------- | -------------------------------------------------------------------------------- |
| **Start**        | Entry point of the scene. Sets auto-follow and whether running media is stopped. |
| **Light preset** | Recalls a preset, with an optional transition (duration and easing).             |
| **Audio**        | Plays, pauses or stops a sound, with volume and loop.                            |
| **Video**        | Shows a video, an image or a solid colour on the projection screen.              |
| **Delay**        | Waits for a set time before moving on.                                           |
| **Trigger**      | Waits for the operator to press **Next**, showing a cue text.                    |

---

## Keyboard shortcuts

### Everywhere

| Shortcut               | Action                                  |
| ---------------------- | --------------------------------------- |
| `Ctrl + S`             | Save the project                        |
| `Ctrl + Z`             | Undo                                    |
| `Ctrl + Y`             | Redo                                    |
| `Delete` / `Backspace` | Delete the selected node (scene editor) |

### Live mode

| Key           | Action                                         |
| ------------- | ---------------------------------------------- |
| `Space` / `→` | GO                                             |
| `←`           | Undo the last GO (asks first)                  |
| `S`           | Skip the wait                                  |
| `P`           | Pause / resume                                 |
| `1` – `9`     | Jump to scene 1 to 9                           |
| `B`           | **Blackout** (playback keeps running)          |
| `Esc`         | **Emergency stop**: blackout and stop playback |

---

## Project files

A show is saved as a single JSON file with the **`.theatre`** extension. It contains:

- the fixtures and their patch;
- the DMX presets;
- the scenes (nodes and connections);
- references to the media files.

Media files are referenced by path, not embedded. Keep them alongside the project when moving it to another computer.

---

## Architecture

```
stage-craft/
├── src/                      # React frontend
│   ├── main.tsx              # Routes: "/" (control app) and "/projection" (audience window)
│   ├── App.tsx               # Layout, sidebar navigation, DMX status
│   ├── components/
│   │   ├── views/            # Projects, Fixtures, Scenes, Media, Live, Projection
│   │   ├── nodes/            # Scene editor nodes (React Flow)
│   │   └── ui/               # shadcn/ui components
│   ├── hooks/                # Keyboard shortcuts, etc.
│   └── lib/
│       ├── types.ts          # Central data model
│       ├── constants.ts      # Fixture templates, event names
│       └── stores/           # Zustand stores (project, dmx, playback, fixture library)
└── src-tauri/                # Rust backend
    └── src/
        ├── lib.rs            # Tauri entry point, shared state, command registration
        ├── dmx.rs            # DMX universe, serial output thread, transitions, interface logs
        ├── audio.rs          # Audio playback (rodio)
        └── video.rs          # Monitor list, projection window management
```

- **Rust backend**: owns everything that must stay real-time. A dedicated thread sends the DMX universe at a fixed rate, light transitions are interpolated there, and audio is played natively, so a busy UI can never stall the lights or the sound.
- **React frontend**: holds the project state in Zustand stores (split into slices, with immer and undo/redo). It drives the backend through Tauri commands and controls the projection window through Tauri events.
- **Projection window**: a separate webview opened on the selected monitor. It only renders what the control app tells it to show.

---

## Tech stack

| Layer         | Technologies                                                      |
| ------------- | ----------------------------------------------------------------- |
| Desktop shell | [Tauri 2](https://v2.tauri.app/)                                  |
| Backend       | Rust, `serialport`, `rodio`                                       |
| Frontend      | React 19, TypeScript, Vite                                        |
| State         | Zustand, immer, zundo (undo/redo)                                 |
| Scene editor  | React Flow (`@xyflow/react`)                                      |
| UI            | Tailwind CSS v4, shadcn/ui, Radix UI, lucide-react, Framer Motion |
| Forms         | react-hook-form, zod                                              |

---

## Roadmap

Planned features and ideas, including a possible move from node wiring to a **cue list** system, are tracked in [TODO.md](../TODO.md) at the repository root.
