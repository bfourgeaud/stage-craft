# TODO

Roadmap and ideas for StageCraft. Items are roughly grouped by area.

## Scene management

- [ ] Rename scenes and reorder them with drag and drop.

## Playback engine

- [ ] Auto-follow across scenes: add a _sequence_ object that groups auto-follow scenes, then `play(scene | sequence)`.
- [ ] Handle the end of a video or music track: a wait node that waits for the previous media to finish.
- [ ] Don't open the projection screen if the sequence has no video to play.

## Media

- [ ] Apply the `transition` field of audio and video nodes (fade-in / fade-out). It exists in the data model but playback ignores it for now.

## Projection

- [ ] Only ask the user to pick a projection screen when the project actually contains video.

## Fixtures

- [ ] Allow editing fixture presets (fixture library definitions).

## Code hygiene

- [ ] Clean up console logs and `println!` calls.
- [ ] Add auto-update feature to push updates to clients

## Exploration: a cue-based system

Consider replacing the node-wiring system with a **cue list**, closer to what lighting and sound operators already use:

- Create light scenes.
- Add media (images, sounds).
- Create cues: each line is either **auto-follow** or **wait for GO** (with a hint for the operator). Every scene or media added to a cue can have its own fade-in.
