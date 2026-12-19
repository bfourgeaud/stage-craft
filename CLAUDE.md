# StageCraft — régie technique tout-en-un pour le théâtre

## Scope du projet

Le projet est né d'un besoin : avoir **un seul outil** pour la régie technique d'un spectacle de théâtre, qui gère :

- **la lumière**, en DMX512 via un boîtier USB → DMX fait maison ;
- **le son**, en lisant des fichiers audio avec gestion du volume et des fondus ;
- **la projection vidéo**, sur un second écran (vidéo, image ou couleur unie).

Il couvre quatre briques qui doivent rester cohérentes entre elles :

| Brique | Emplacement | Techno |
|---|---|---|
| Application de régie | [app/](app/) | Tauri 2 (Rust) + React 19 / TypeScript |
| Firmware de l'interface DMX | [firmware/](firmware/) | Arduino Nano (C++), lib `DmxSimple` |
| Circuit imprimé | [hardware/pcb/](hardware/pcb/) | KiCad |
| Boîtier | [hardware/enclosure/](hardware/enclosure/) | FreeCAD (`.FCStd`) / impression 3D (`.3mf`) |

S'y ajoutent [protocol/](protocol/), avec la spécification du protocole série [PROTOCOL.md](protocol/PROTOCOL.md) et les documents de référence, et [TODO.md](TODO.md), la feuille de route du produit.

Le dossier racine est **un seul dépôt git** (remote `origin` : `bfourgeaud/stage-craft`) : app, firmware et hardware sont versionnés ensemble, et un tag décrit une version cohérente du produit. Les fichiers CAO binaires (`.FCStd`, `.3mf`, `.step`, `.stp`, `.zip`, `.pdf`) passent par **Git LFS** (voir [.gitattributes](.gitattributes)).

## Architecture d'ensemble

```
[StageCraft (PC)] --USB série 115200 bauds, trames type Enttec DMX USB Pro--> [Arduino Nano]
                                                                                  | DmxSimple (pin 8)
                                                                                  v
                                                                           [Module MAX485] --> XLR3 --> projecteurs DMX
[StageCraft] --rodio--> carte son
[StageCraft] --fenêtre webview "projection"--> second écran / vidéoprojecteur
```

### Protocole série PC ↔ Arduino (contrat à respecter des deux côtés)

**La spécification complète est dans [protocol/PROTOCOL.md](protocol/PROTOCOL.md) : c'est la source de vérité.** Lis-la avant toute question ou modification qui touche la liaison série, `dmx.rs` ou le firmware. Elle décrit le format des trames, les labels, les messages de l'Arduino, le timing, les écarts avec Enttec, les limites connues, les évolutions prévues (v1), les vecteurs de test et la matrice de compatibilité app ↔ firmware ↔ hardware.

Le protocole est l'API Enttec DMX USB Pro (doc de référence : [DMX_USB_PRO_API.pdf](protocol/reference/DMX_USB_PRO_API.pdf)) : le boîtier est un widget standard, utilisable par d'autres logiciels. L'app pilote aussi une vraie Enttec DMX USB Pro et une Enttec Open DMX. Résumé :

- Liaison du boîtier : **115200 bauds, 8N1**. Open DMX : 250000 bauds, 8N2, break et trame DMX brute produits par le PC.
- Trame PC → interface : `0x7E` | label `6` (sortie DMX) | longueur LSB | longueur MSB | start code `0x00` + 512 canaux | `0xE7`.
- Le thread Rust envoie en continu les canaux 1 à N, où N est le canal le plus haut du patch. La cadence dépend de l'interface et de N (pour le boîtier : **50 Hz** jusqu'à environ 200 canaux, 20 Hz à 512).
- Interface → PC : uniquement des trames binaires en réponse à une requête (labels 3, 10 et 128), **jamais de texte**.
- **Un port n'est considéré comme connecté qu'après identification** (label 3). L'Open DMX ne peut pas répondre : c'est un choix explicite de l'utilisateur, limité aux ports FTDI FT232.

Toute modification du protocole doit être faite **en même temps** dans [PROTOCOL.md](protocol/PROTOCOL.md), [enttec.rs](app/src-tauri/src/enttec.rs), [dmx.rs](app/src-tauri/src/dmx.rs) et [DMX_interface.ino](firmware/DMX_interface/DMX_interface.ino), en suivant la checklist de la section 14 de PROTOCOL.md (version du protocole, matrice de compatibilité, vecteurs de test).

## 1. Application — `app/`

### Commandes (depuis `app/`, gestionnaire **pnpm**)

```bash
pnpm install
pnpm tauri dev      # lance l'app complète (Vite sur :1420 + Rust)
pnpm check          # vérification TypeScript (tsc --noEmit)
pnpm lint           # ESLint, aucun avertissement toléré (pnpm lint:fix pour corriger)
pnpm format         # Prettier (pnpm format:check pour vérifier seulement)
pnpm build          # build du front
pnpm tauri build    # build de l'exécutable
```

Pour le Rust seul : `cargo check` dans `src-tauri/`, et `cargo test` pour les tests Rust. Les tests front utilisent **Vitest** (`pnpm test`, fichiers `*.test.ts` à côté du code, Tauri mocké avec `vi.mock`).

**Version du produit** : le fichier [VERSION](VERSION) à la racine est la source de vérité. Ne jamais modifier la version à la main dans `package.json`, `Cargo.toml`, `Cargo.lock` ou `tauri.conf.json` : lancer `node scripts/version.mjs set <x.y.z>` depuis la racine (`show` pour lister, `check` est lancé par la CI). Le firmware garde sa propre version, sauf avec `--firmware` (le monter propose une mise à jour à tous les boîtiers ; il ne peut pas baisser).

### Intégration continue

**Branches** : toute PR vise **`preview`**, jamais `main`. `main` ne reçoit `preview` (par une PR avec merge commit) que sur une action ou une demande explicite de l'utilisateur, pour publier une pré-release ou une version stable.

[.github/workflows/ci.yml](.github/workflows/ci.yml) tourne à chaque PR et à chaque push sur `main` ou `preview`, et ne lance que les jobs des briques modifiées. Une branche sans PR n'est pas vérifiée (ouvrir une PR en brouillon, ou lancer le workflow à la main). Pour qu'un changement passe la CI :

- **App** : `pnpm check`, `pnpm lint`, `pnpm format:check`, `pnpm test`, `vite build`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` et `cargo test` (Linux et Windows). Lance `cargo fmt` avant de committer du Rust.
- `dmx.rs` et `audio.rs` interdisent `unwrap` / `expect` (`#![deny(clippy::unwrap_used, clippy::expect_used)]`) : utiliser `lock_or_recover` pour les mutex et propager les erreurs. Une exception doit être justifiée par un `#[allow]` commenté.
- **Firmware** : `arduino-cli compile` pour `arduino:avr:nano`, avec un plafond de 90 % de flash et 75 % de RAM pour `DMX_interface`.
- **Hardware** : ERC et DRC KiCad 9 (les erreurs font échouer le job), plus export des Gerbers, du perçage, de la BOM et du schéma PDF en artefacts.
- Le check à rendre obligatoire dans la protection de branche est `CI OK`.
- **Release** : chaque push sur `main` qui touche l'app (et dont les checks app passent) publie l'installeur Windows NSIS en pré-release GitHub `app-v<version>-build.<n>` et le propose aux apps du canal pré-release. Tout ce qui est mergé dans `main` part donc chez les utilisateurs des pré-releases. De même, chaque push sur `preview` publie `app-v<version>-build.<n>.dev` pour le canal Developer. Une version stable se publie à la main (Run workflow sur `main`, release `stable`). `VERSION` est la version **à venir** ; les numéros sont calculés par [release.mjs](scripts/release.mjs). Détails, dont la clé de signature : « Releases and automatic updates » dans [app/README.md](app/README.md).

### Backend Rust — [src-tauri/src/](app/src-tauri/src/)

- [lib.rs](app/src-tauri/src/lib.rs) : point d'entrée Tauri, état partagé (`DmxManager`, `AudioHandler`), plugins (fs, dialog, log, opener) et **enregistrement de toutes les commandes `invoke`**. Une nouvelle commande doit être ajoutée dans `generate_handler!`.
- [dmx.rs](app/src-tauri/src/dmx.rs) : univers de 512 canaux, identification des interfaces, thread d'émission cadencé selon l'interface, transitions interpolées côté Rust (`start_dmx_transition`, avec l'easing linear, ease-in, ease-out ou ease-in-out), lecture des réponses, reconnexion et surveillance (événements `dmx-link` et `dmx-health`).
- [enttec.rs](app/src-tauri/src/enttec.rs) : format des messages Enttec, sans entrée/sortie.
- [firmware_update.rs](app/src-tauri/src/firmware_update.rs) : installation du firmware embarqué via le bootloader du Nano (STK500v1).
- [audio.rs](app/src-tauri/src/audio.rs) : lecture audio avec `rodio` (play, pause, resume, stop par asset, volume par piste et volume master). `play_audio` renvoie un identifiant de lecture ; un thread retire les sons joués jusqu'au bout et émet `audio-ended` (`assetId`, `playId`, `reason` : `finished` ou `stopped`, aussi pour les stops). La fenêtre de projection émet de même `media-ended` à la fin d'une vidéo. Le front ([use-app-events.ts](app/src/hooks/use-app-events.ts)) retire alors le média de la liste des processus actifs. Sans carte son, l'app démarre quand même (`play_audio` renvoie une erreur) ; `check_audio_output` sert au pre-show check (sortie absente, perdue, ou différente de la sortie par défaut actuelle).
- [cues.rs](app/src-tauri/src/cues.rs) : **règles de lecture** (`Runner`) : ordre des cues, GO, délais, pause qui gèle les délais, filtre du double GO (`GO_GUARD`, 500 ms), délai passé (`skip_wait`), aller à un cue (`go_to` : « Go to » le joue tout de suite, « Back » et la reprise après un crash le font attendre GO) et état de la scène juste avant un cue (`stage_before`). Sans entrée/sortie ni horloge, donc entièrement testable.
- [playback.rs](app/src-tauri/src/playback.rs) : moteur de lecture (`PlaybackEngine`). Un thread fait avancer le `Runner` et agit sur le DMX, le son et la projection ; les sons ont leur propre thread (un fichier lent ne bloque ni les lumières ni GO) ; un cue en échec est signalé sans arrêter la scène. Commandes `playback_*`, événements `playback-state` et `playback-action` (schémas zod dans [use-app-events.ts](app/src/hooks/use-app-events.ts), à modifier en même temps). L'arrêt d'urgence n'attend jamais le moteur. Aller à un cue (`restore_stage`) remet en 1 s la lumière, les sons en boucle et la projection comme les cues précédents les laissent ; un son ou une vidéo joué une seule fois ne redémarre pas, mais continue s'il est encore là. Ce que le cue visé règle lui-même n'est pas remis avant, pour qu'il parte de la scène actuelle. Les fondus des sons sont dans `audio.rs` (thread `audio-fader`, figés pendant la pause) ; ceux de la projection dans [projection-layers.ts](app/src/lib/projection-layers.ts) (couches empilées : le nouveau média apparaît par-dessus l'ancien). Les courbes sont les mêmes que pour la lumière (`apply_easing`). Un son ou une vidéo mis en pause par un cue ou à la main ne repart pas avec la reprise générale.
- [levels.rs](app/src-tauri/src/levels.rs) : masters lumière et son. **Une seule valeur, dans Rust**, partagée par l'écran et le MIDI (événement `levels`), gardée pour la reprise du live.
- [midi.rs](app/src-tauri/src/midi.rs) et [midi_map.rs](app/src-tauri/src/midi_map.rs) : contrôleurs MIDI. Les règles (décodage, prise en main des faders, appui long, apprentissage) sont dans `midi_map.rs`, sans entrée/sortie ni horloge ; `midi.rs` surveille les ports et agit directement sur le moteur, sans passer par React. Le mapping appartient à l'ordinateur (`midi.json` dans les données de l'app), pas au projet. Choix, limites et essais sans matériel : [docs/MIDI.md](docs/MIDI.md).
- [video.rs](app/src-tauri/src/video.rs) : liste des écrans, ouverture et fermeture de la fenêtre `projection` sur l'écran choisi.
- [media.rs](app/src-tauri/src/media.rs) : vérification en arrière-plan de la présence des médias, avec délai maximal (partages réseau).
- [live_media.rs](app/src-tauri/src/live_media.rs) : avant le live, copie des médias situés sur un partage réseau ou un support amovible dans un cache local (réutilisé tant que le fichier source ne change pas). Les sons sont ensuite chargés en mémoire (`preload_audio` dans `audio.rs`) et les images décodées, les vidéos essayées, dans la fenêtre de projection ([projection-media.ts](app/src/lib/projection-media.ts)) ; pendant le live, un média illisible est signalé par `media-failed`. Tout passe par le modal de préparation ([live-prep-store.ts](app/src/lib/stores/live-prep-store.ts)).
- [project_pack.rs](app/src-tauri/src/project_pack.rs) : export et import des `.theatrepack` (zip non compressé : un `.theatre` à la racine et les médias sous `Media/`).
- [live_resume.rs](app/src-tauri/src/live_resume.rs) : position du live (`recovery/live.json` dans les données de l'app), écrite à chaque cue par un thread à part et effacée à la fin du live ou à la fermeture normale. Si elle est là au lancement, [live-resume.ts](app/src/lib/live-resume.ts) propose de reprendre : projet rouvert, interface DMX reconnectée, préparation, puis `playback_go_to`.
- [project_file.rs](app/src-tauri/src/project_file.rs) : sauvegarde atomique des `.theatre` (fichier temporaire puis renommage), 5 versions dans `Backups/` à côté du projet, et copie de récupération (autosave, voir [recovery.ts](app/src/lib/recovery.ts)) proposée au lancement suivant après un crash.
- [diagnostics.rs](app/src-tauri/src/diagnostics.rs) : hook de panique et rapports de crash (Rust et front, via `report_frontend_error`) dans le dossier de logs, commande `open_logs_folder`. Les messages Rust passent par la crate `log` (fichier de log horodaté), pas par `println!`.
- [app_update.rs](app/src-tauri/src/app_update.rs) : mise à jour de l'app depuis GitHub, par canal (`stable`, `prerelease` ou `preview`, affiché « Developer »), signature vérifiée, **refusée pendant le live**. Recherche au démarrage et installation sur demande ([update-store.ts](app/src/lib/stores/update-store.ts), [update-dialog.tsx](app/src/components/blocks/update-dialog.tsx)). Les tags et les manifestes doivent rester les mêmes que dans `release.mjs` et `ci.yml`.
- [power.rs](app/src-tauri/src/power.rs) : empêche la veille, l'atténuation de l'écran et l'économiseur pendant le live (`set_keep_awake`).

### Frontend React — [src/](app/src/)

- [main.tsx](app/src/main.tsx) : deux routes. `/` affiche l'app de régie, `/projection` affiche ce que voit le public (fenêtre séparée, pilotée par des événements Tauri, voir `Events` dans [constants.ts](app/src/lib/constants.ts)).
- [App.tsx](app/src/App.tsx) : barre latérale avec les vues Projects, Fixtures, Scenes, Media et Live, plus l'état de la connexion DMX. La navigation est verrouillée pendant le live.
- [lib/types.ts](app/src/lib/types.ts) : **modèle de données central** (Project, DMXFixture, FixtureChannel, DMXUniversePreset, Scene, SceneNode, MediaAsset, Transition…). C'est le point de départ de toute évolution fonctionnelle.
- Stores Zustand ([lib/stores/](app/src/lib/stores/)) :
  - `project-store/` : le projet courant, découpé en *slices* (fixture, preset, scene, sceneNode, media, default), avec immer et un undo/redo `zundo` (100 niveaux) ;
  - `dmx-store.ts` : connexion série, univers et informations sur l'interface. L'univers est toujours envoyé à Rust, même sans interface connectée ;
  - `playback-store.ts` : **miroir du moteur de lecture Rust**. Il envoie les commandes `playback_*`, affiche l'état reçu (`playback-state` → `applySnapshot`) et liste ce qui joue (`playback-action` → `applyAction`). Aucune règle de lecture ici : elles sont dans `cues.rs`. Le compte à rebours d'un délai est interpolé côté front ([delay-countdown.tsx](app/src/components/blocks/delay-countdown.tsx)). Il lance aussi les médias à la main (`playMedia`…) ;
  - `midi-store.ts` : miroir des contrôleurs MIDI (état, apprentissage, liste des actions) et ce que seul l'écran peut faire (confirmer un retour, régler le projecteur choisi) ;
  - `fixture-library-store.ts` : modèles de fixtures de l'utilisateur (les modèles génériques viennent du code).
- Vues : [components/views/](app/src/components/views/). La vue Live ([live-mode.tsx](app/src/components/views/live-mode.tsx) et [live/](app/src/components/views/live/)) est pensée pour un régisseur **novice** : avant le live, un seul bouton GO LIVE ; pendant le live, un bouton GO unique (`goNext` dans `playback-store.ts`, `go_action` dans `cues.rs` : joue toujours le prochain cue, même dans la scène suivante), un bandeau « Maintenant / Ensuite » qui dit en clair quoi faire (réplique du cue, instructions de la scène), l'ordre des scènes et la liste de tous les cues du spectacle (cue en scène et prochain cue mis en avant ; `current` et `next` dans `Snapshot`, [cue-list.tsx](app/src/components/views/live/cue-list.tsx)), les médias par onglets, « Now playing » avec aperçu de la scène (lumières) et de la projection, progression des sons (`get_audio_progress`) et des vidéos (événement `media-progress` de la fenêtre de projection) et fondu de sortie (`fade_out_audio`). La page ne défile pas sur grand écran : chaque carte défile à l'intérieur, avec `FillScrollArea` (le `ScrollArea` Radix pose `position: relative` en inline, une classe `absolute` sur lui est sans effet). Raccourcis : Espace / → = GO, ← = annuler le dernier GO (confirmé), S = passer le délai, P = pause, 1-9 = saut de scène confirmé, B = blackout, Échap = arrêt d'urgence (sauf dans une boîte de dialogue, qu'il ferme) ; undo / redo désactivés pendant le live. Éditeur de cues : [cue-editor.tsx](app/src/components/views/cue-editor.tsx) (tout le spectacle sur une page, scènes repliables), réglages d'une action dans [cue-action-dialog.tsx](app/src/components/forms/cue-action-dialog.tsx).
- **Vue de la scène** : elle montre ce que les projecteurs font vraiment. [dmx-output.ts](app/src/lib/dmx-output.ts) lit la sortie réelle de Rust (`get_dmx_output` : fondus, master et blackout compris), [fixture-state.ts](app/src/lib/fixture-state.ts) en déduit l'état de chaque lampe (couleur, strobe, pan/tilt, zoom, gobo…), [stage-light.ts](app/src/lib/stage-light.ts) le place sur la scène (vue de dessus, public en bas) et [stage-render.ts](app/src/lib/stage-render.ts) calcule en chaque point la lumière reçue, au sol ou à hauteur de visage (1,5 m), selon l'angle au faisceau, la distance et l'incidence ; le contour est l'ouverture nominale (la moitié de la lumière). Il additionne les lampes en linéaire, puis convertit pour l'écran en gardant la teinte. La puissance des appareils n'est pas connue : leur niveau relatif est égalisé. Ni ombre ni décor n'arrêtent la lumière. Composant : [stage-lights.tsx](app/src/components/blocks/stage-lights.tsx).
- **Open Fixture Library** ([lib/ofl/](app/src/lib/ofl/)) : une copie de la bibliothèque est livrée avec l'app ([public/open-fixture-library/](app/public/open-fixture-library/)), car son format peut changer sans préavis et un théâtre n'a pas toujours Internet. Elle se met à jour avec `node scripts/bundle-fixtures.mjs <clone d'OFL>`, puis `pnpm test` (qui convertit tous les modes de tous les appareils). Un appareil plus récent s'importe depuis son fichier JSON OFL.
- UI : composants **shadcn/ui** (style `radix-nova`) dans [components/ui/](app/src/components/ui/), Tailwind v4, icônes `lucide-react`, formulaires `react-hook-form` + `zod`. Alias d'import : `@/` pointe vers `src/`.

### Concepts métier

- **Mesures** : tout est en mètres (`Place` dans [types.ts](app/src/lib/types.ts)), depuis le milieu du bord de scène : `x` vers la droite vue du public, `y` vers le public (négatif sur scène), `z` au-dessus du plateau (pas du sol de la salle). `Project.stage` donne la largeur et la profondeur de la scène, et la place montrée autour (coulisses, salle). Les fichiers jusqu'au format 5 étaient en % : [stage-measure.ts](app/src/lib/stage-measure.ts).
- **Set piece** : un élément de décor (table, chaise, praticable…), un seul décor pour tout le spectacle. Une lampe visée dessus prend sa hauteur ([set-pieces.ts](app/src/lib/set-pieces.ts)).
- **Fixture** : un appareil DMX (adresse de départ et canaux typés intensity, rgb, pan, tilt…). Un canal peut décrire ce que fait chaque plage de valeurs (`ranges` et leur `effect`, `ChannelEffect` dans `types.ts`) ; sans `ranges`, il a le comportement habituel de son type (`rangesOf` dans [fixture-channels.ts](app/src/lib/fixture-channels.ts)). `standing` dit qu'une lyre est posée tête en haut ; `aim` est le point visé sur la scène (avec sa hauteur), partagé par toutes les lampes sauf avec `physical.separateLamps` (spots sur une barre, catégorie « Stand » d'Open Fixture Library, ou interrupteur « Aim each lamp separately ») : chaque lampe a alors son point (`lampAims`) et la barre sa `rotation` ; `source` l'appareil et le mode d'Open Fixture Library d'où viennent les canaux (non modifiables dans ce cas). Les canaux peuvent être groupés et répétés (`FixtureChannelGroup`, par exemple pour les barres LED multi-segments).
- **Preset** : un état d'univers DMX enregistré (`Record<canal, valeur>`).
- **Conduite** : **une seule liste de cues** pour tout le spectacle. GO joue le cue suivant, quelle que soit sa scène.
- **Scene** : un titre dans cette liste (`name`, `instructions`, `cues`, et `stopMedia`, appliqué quand son premier cue part). Elle n'a pas de départ à elle : le `trigger` de son premier cue dit comment elle commence. Le premier cue du spectacle attend toujours GO (`triggerOf` dans [cue-nav.ts](app/src/lib/cue-nav.ts)).
- **Cue** : un `trigger` (`go`, avec la réplique attendue, ou `follow`, avec un délai en secondes après le cue précédent) et des `actions` simultanées (preset lumière, son, projection). Un fondu (`transition`, durée et courbe) vaut en entrée pour « play » et « resume », en sortie pour « pause » et « stop ». **Une option visible dans l'éditeur doit toujours avoir un effet** : celles qui n'en ont pas pour l'action choisie sont masquées et retirées à l'enregistrement (`withoutUnusedSettings`). Un cue sans action marque seulement une attente. Numéro affiché : `scène.cue` (2.3).
- **Projet** : un fichier JSON avec l'extension **`.theatre`**. Exemples fictifs dans les anciens formats, gardés comme fixtures de test : [demo-v1.theatre](app/tests/fixtures/demo-v1.theatre) et [demo-v2.theatre](app/tests/fixtures/demo-v2.theatre) (jamais de vrai spectacle : le dépôt est public). Toute modification du modèle doit rester compatible avec ces fichiers, ou prévoir une migration (`schemaVersion`, 6 actuellement, et `MIGRATIONS` dans [project-file.ts](app/src/lib/project-file.ts), schéma zod dans [project-schema.ts](app/src/lib/project-schema.ts)). Les chemins des médias sont relatifs au `.theatre` dans le fichier (absolus seulement s'ils sont sur un autre lecteur ou partage) et toujours absolus en mémoire : la conversion se fait uniquement à la lecture et à l'écriture du fichier.
- **Anciens projets (graphes de nœuds, `schemaVersion` ≤ 2)** : convertis à l'ouverture par [scene-graph.ts](app/src/lib/scene-graph.ts), avec un compte rendu à l'utilisateur ([project-conversion.ts](app/src/lib/project-conversion.ts)) qui signale ce qui ne peut pas être joué à l'identique (GO possible pendant un délai, nœuds non reliés). Les scènes du format 3, qui avaient chacune leur départ (`autoFollow`), passent ensuite dans la liste unique ([scene-chain.ts](app/src/lib/scene-chain.ts)) : le GO vide qui finissait une scène devient le départ de la suivante. Le fichier ne change qu'à la sauvegarde, et `project_file.rs` garde alors l'original sous `<nom> (format N).theatre`.
- La feuille de route et les idées sont dans [TODO.md](TODO.md).

## 2. Firmware Arduino — `firmware/`

- [DMX_interface/DMX_interface.ino](firmware/DMX_interface/DMX_interface.ino) : **le firmware en production**. Il se comporte comme un widget Enttec DMX USB Pro et émet en DMX via `DmxSimple` sur la pin 8. LED de signal sur la pin 2 (activité), LED d'alimentation sur la pin 3. Le décodage des trames est dans [EnttecParser.h](firmware/DMX_interface/EnttecParser.h), sans dépendance Arduino.
- [tools/DMX_send/](firmware/tools/DMX_send/) et [tools/DMX_receive/](firmware/tools/DMX_receive/) : sketches de test et de prototypage (test canal par canal, sniffer DMX). `OldCode.txt` est une archive.
- Carte cible : Arduino Nano (ATmega328P). Dépendance : bibliothèque `DmxSimple`. Compilation et téléversement avec l'IDE Arduino ou `arduino-cli`, ou depuis l'app.
- **Après toute modification du firmware**, régénérer la copie embarquée dans l'app avec `node app/scripts/bundle-firmware.mjs` et la committer (la CI échoue sinon). Pour proposer la mise à jour aux utilisateurs, augmenter `FW_VERSION_*` (avec `node scripts/version.mjs set <x.y.z> --firmware`, qui régénère aussi la copie embarquée).
- Contraintes : 2 Ko de RAM, et le firmware ne doit **jamais rien écrire sur le port série hors réponse à une requête** (ni log, ni texte de démarrage) pour rester compatible avec les autres logiciels. Il faut éviter les `String` et les `delay()` dans `loop()`, et ne rien ajouter qui casse le timing de réception d'une trame de 518 octets.
- Les pins utilisées doivent correspondre au schéma KiCad (voir ci-dessous).

## 3. Hardware — `hardware/`

- **PCB** (KiCad) : [circuit.kicad_pro](hardware/pcb/circuit.kicad_pro), avec le schéma [circuit.kicad_sch](hardware/pcb/circuit.kicad_sch) et le routage [circuit.kicad_pcb](hardware/pcb/circuit.kicad_pcb).
  - Composants : Arduino Nano v3, module MAX485 (TTL vers RS-485), connecteurs XLR 3 broches, LEDs avec résistances. Pas de trous de fixation : le PCB est tenu par le boîtier.
  - Bibliothèques locales : [Modules.kicad_sym](hardware/pcb/Modules.kicad_sym) pour les symboles et [Library.pretty/](hardware/pcb/Library.pretty/) pour les empreintes.
  - Fabrication : [Gerber/](hardware/pcb/Gerber/) (et `Gerber.zip`). Export 3D : `circuit.step`.
- **Boîtier** : deux coques jointes dans le plan horizontal de l'axe du nez du XLR. La base (fond et 4 parois) porte la moitié basse du trou rond du XLR et la vis du bas ; sa paroi arrière, à ras du PCB, monte jusqu'à l'axe de l'USB-C, enfiché dans l'épaisseur de la paroi (face au ras du boîtier) et tenu par un trou ajusté à sa coque, en deux moitiés comme le XLR ; le couvercle (dessus et 4 parois) porte la moitié haute des deux trous, la vis du haut et les trous des LEDs (petite fenêtre chanfreinée, logement qui épouse le dôme). Le PCB se pose sur des nervures de la base, le loquet du XLR reste devant la façade ; le couvercle se clipse sur des lèvres de la base, et chaque vis du XLR traverse une coque, ce qui les tient aussi ensemble à l'avant. La **source de vérité** est le modèle paramétrique [Modele3D.FCStd](hardware/enclosure/Modele3D.FCStd), construit en squelette :
  - le PCB importé depuis KiCad avec le workbench **KiCad StepUp** (App::Part `circuit`, dessus de la carte à z = 0) ;
  - le groupe `Skeleton` : `PCB_Binder` (toute la carte), un SubShapeBinder par composant dont dépend le boîtier (`Bind_Board`, `Bind_XLR`, `Bind_USB`, `Bind_NanoPcb`, `Bind_Headers`, `Bind_LED1`, `Bind_LED2`) et la feuille `Params` (paramètres de conception et cotes lues sur les binders) ;
  - les Bodies PartDesign `Base` et `Couvercle`, faits uniquement de primitives attachées à l'origine du body et pilotées par des expressions sur `Params` (aucune référence à une face ou une arête, donc pas de problème de nommage topologique).
  - Après un changement du PCB : le mettre à jour avec StepUp, puis recalculer (Ctrl+R) ; le boîtier suit. Si StepUp recrée la carte avec d'autres noms d'objets, repointer les binders ou relancer [enclosure.py](hardware/enclosure/enclosure.py), qui reconstruit `Skeleton`, `Base` et `Couvercle` en retrouvant les composants par référence (J1, A1, D3, D4) et garde l'import du PCB. Ce script doit tourner **avec l'interface FreeCAD** (`"<FreeCAD>/bin/FreeCAD.exe" hardware/enclosure/enclosure.py` depuis la racine, ou Macro > Macros… > Exécuter) : enregistré par `freecadcmd`, le document perd ses données d'affichage (visibilité, couleurs StepUp). Les modifications de conception se font dans `Params`, pas dans les features.
  - [export_print.py](hardware/enclosure/export_print.py) produit [Boitier3D.3mf](hardware/enclosure/Boitier3D.3mf) (les deux pièces orientées pour l'impression) : `"<FreeCAD>/bin/freecadcmd.exe" -c "exec(open('hardware/enclosure/export_print.py').read())"` depuis la racine. Le relancer après chaque modification du modèle.
  - Les fichiers `*.FCBak` sont des sauvegardes automatiques, ignorées par git.
- **Modèles 3D de composants** : [hardware/models/](hardware/models/) (Nano, MAX485, XLR Neutrik NC3FD-V…), utilisés par le PCB et pour ajuster le boîtier au PCB.
- Ce sont des fichiers binaires ou générés : ne pas les éditer à la main. Pour une évolution hardware, décrire le changement (schéma, cotes) et le laisser faire dans KiCad ou FreeCAD. Les fichiers texte KiCad (`.kicad_sch`, `.kicad_pcb`) peuvent être **lus** pour répondre à des questions (brochage, net, composant).

## Règles de travail pour Claude

- **Langue** : l'utilisateur échange en français. Les commentaires de code existants mélangent français et anglais ; les noms dans le code (variables, types, UI) sont en anglais.
- **Cohérence inter-briques** : un changement de protocole, de pin ou de nombre de canaux touche souvent l'app, le firmware **et** le PCB. Signale toujours l'impact sur les autres briques.
- **Fiabilité avant tout** : l'outil sert en représentation, devant le public. Il faut privilégier la robustesse (pas de panique Rust avec `unwrap` dans les chemins chauds si on peut l'éviter, pas de blocage du thread DMX ni de l'UI pendant le live) et garder le blackout et l'arrêt d'urgence (`B` et `Échap` en mode live) fonctionnels.
- Après une modification du front, lancer `pnpm format`, `pnpm lint`, `pnpm check` et `pnpm test`. TypeScript 7 n'a pas encore d'API JS : typescript-eslint reçoit son propre TypeScript 6 via [.pnpmfile.cjs](app/.pnpmfile.cjs), à retirer quand il supportera TypeScript 7. Après une modification du Rust, lancer `cargo check` dans `src-tauri/`.
- Suivre les conventions existantes : les slices Zustand pour l'état du projet, les composants shadcn plutôt que du HTML brut, les commandes Tauri déclarées dans `lib.rs`.
- **UI, shadcn d'abord** : avant de créer un composant d'interface, vérifier s'il existe déjà dans [components/ui/](app/src/components/ui/), puis dans le registre shadcn/ui. S'il existe, l'installer avec `pnpm dlx shadcn@latest add <composant>` (depuis `app/`) et l'utiliser. Ne créer un composant sur mesure que si shadcn/ui n'en propose pas.
