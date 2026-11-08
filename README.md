# StageCraft

All-in-one technical control for theatre: DMX lighting, sound and video projection, with a home-made USB → DMX interface.

The app, the firmware and the hardware ship together as one product, so they live in one repository: a single tag describes one consistent version of all three.

| Folder | Content |
|---|---|
| [`app/`](app/) | Desktop app: Tauri 2 (Rust) + React / TypeScript. See [app/README.md](app/README.md). |
| [`firmware/`](firmware/) | Arduino Nano firmware of the DMX interface (`DMX_interface/`) and test sketches (`tools/`). |
| [`hardware/pcb/`](hardware/pcb/) | KiCad project of the interface board, Gerber files and STEP export. |
| [`hardware/enclosure/`](hardware/enclosure/) | FreeCAD source and 3MF file of the 3D-printed enclosure. |
| [`hardware/models/`](hardware/models/) | 3D models of third-party components (Nano, MAX485, XLR…), used by the PCB and the enclosure. |
| [`protocol/`](protocol/) | Serial protocol between the app and the firmware, plus reference documents. |

Roadmap: [TODO.md](TODO.md).

Binary CAD files (`.FCStd`, `.3mf`, `.step`, `.stp`, `.zip`, `.pdf`) are stored with **Git LFS**: run `git lfs install` once before cloning.
