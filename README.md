# Tauri + React + Typescript

This template should help get you started developing with Tauri, React and Typescript in Vite.

pnpm tauri dev

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)

## TODO

Rename and dragDrop scene order

PlayBackMode
-> AutoFollow scenes (Create sequence object for autoFollows, and then play(scene | sequence))
-> Permit manual stop/pause/play of media
-> Handle end of video/music (Wait node -> Wait for previous ended)
-> Do not open Projection sceen if there is no video to be played in sequence.

Ask to select screen for projection : Only if some video.

Clear Console Logs + println!

Edit Fixturers (Name, adresses)
Edit Fixture Presets

---

Think of CUE system instead of wiring system.

- Create Light scenes
- Add medias (images sounds)
- Create Cues : Every line has a "auto-follow" OR "HINT to next". Every Added scene, media, ... has a fade-in possibility.

---

gemini --resume '09821453-f65f-40c2-8a26-f7efcd8861a7'
