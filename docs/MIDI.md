# Contrôleurs MIDI : plan

**État : planifié, rien n'est implémenté.** Ce document fixe les choix et le découpage, à valider avant de commencer.

## Objectif

Conduire le spectacle avec du matériel physique : un vrai bouton GO (ou une pédale) et des faders, sans quitter la scène des yeux. Un régisseur novice doit pouvoir brancher un contrôleur déjà configuré et jouer, sans savoir ce qu'est le MIDI.

Hors périmètre : jouer des fichiers MIDI, le MIDI Show Control (MSC), le timecode (MTC). L'OSC (tablette, QLab) vient après et réutilise les mêmes commandes (voir « Suite »).

## Matériel visé

| Type | Exemples | Ce qu'il envoie | Retour |
| --- | --- | --- | --- |
| Faders et boutons | Korg nanoKONTROL2, Behringer X-Touch Mini | CC 0 à 127, CC ou notes | LED des boutons |
| Grille et faders | Akai APC mini | Notes et CC | LED de couleur |
| Pédale ou bouton seul | Pédale MIDI USB, montage Arduino | Une note, un CC ou un Program Change | Aucun |
| Faders motorisés | Behringer X-Touch Compact | CC, et le toucher du fader | Position du fader |

Un clavier ou un contrôleur inconnu doit marcher aussi : rien ne dépend d'une liste de modèles, tout passe par l'apprentissage. Le boîtier DMX ne peut pas servir de contrôleur : son port série est réservé au DMX.

## Choix

1. **Le MIDI est lu côté Rust, jamais par le front.** Un appui sur GO va droit au moteur de lecture, même si React est figé. La Web MIDI API de la webview est écartée pour cette raison.
2. **Crate `midir`** (0.11.2, licence MIT), pour Windows, macOS et Linux. Elle ne signale pas les branchements : il faut surveiller la liste des ports.
3. **Le mapping appartient à l'ordinateur, pas au projet.** Il dépend du contrôleur branché ici. Il est enregistré dans les données de l'app, une entrée par contrôleur, et peut être exporté et importé. Conséquence : le format `.theatre` ne change pas.
4. **Mêmes commandes que le clavier et l'écran.** Le MIDI ne crée aucune règle de lecture : il appelle les mêmes fonctions que les raccourcis, avec le même filtre du double GO (`GO_GUARD`).

## Actions disponibles

| Action | Contrôle | Quand | Remarque |
| --- | --- | --- | --- |
| GO | Bouton | Live | Filtre du double GO déjà dans `cues.rs` |
| Pause / reprise | Bouton | Live | |
| Passer le délai | Bouton | Live | |
| Retour au dernier GO | Bouton | Live | Ouvre la confirmation ; un second appui confirme |
| Blackout | Bouton | Toujours | Bascule, ou maintenu (réglable) |
| Arrêt d'urgence | Bouton, **appui long (1 s)** | Toujours | Un appui par erreur arrêterait le spectacle |
| Master lumière | Fader | Toujours | |
| Master son | Fader | Toujours | |
| Volume du son en cours | Fader | Live | Le dernier son lancé |
| Intensité d'un projecteur | Fader | Hors live | Aide au réglage ; en live, il se battrait avec les cues |

« Aller à un cue » n'est volontairement pas proposé : un saut par erreur est trop coûteux en représentation.

## Sécurité en live

- **Prise en main des faders (« pickup »).** Un fader physique n'est pas à la position affichée au démarrage : sans précaution, le toucher ferait sauter la lumière. Il n'agit donc qu'après avoir croisé la valeur actuelle. L'écran montre où l'amener. Les faders motorisés n'en ont pas besoin.
- **Un seul GO par appui.** Seul l'appui compte, jamais le relâchement (note à vélocité 0, CC à 0). Un CC doit repasser sous 64 avant de compter à nouveau.
- **Débranché pendant le live :** le spectacle continue, les masters gardent leur valeur, un bandeau le dit et rappelle `Espace` pour GO. Rebranché, le contrôleur est repris tout seul et ses faders repassent par la prise en main.
- **Messages ignorés à l'ouverture du port** pendant 200 ms : certains contrôleurs envoient leur état au branchement, ce qui ne doit jamais déclencher un GO.
- **Boîte de dialogue ouverte :** GO est ignoré si une confirmation attend, comme au clavier.
- **Apprentissage impossible pendant le live.**
- **Afflux de messages :** un fader peut envoyer des centaines de valeurs par seconde. Seule la dernière compte ; les boutons, eux, ne sont jamais perdus ni retardés.

## Architecture

```
[contrôleur] -> thread midir (callback) -> midi.rs : message -> mapping -> action
                                              |-> PlaybackEngine (go, pause, skip_wait)
                                              |-> DmxManager (blackout, master), AudioHandler (volumes)
                                              |-> événement "midi-state" -> front (faders à l'écran, état, apprentissage)
```

- `midi_map.rs` : décodage des messages, mapping, prise en main, appui long, anti-rebond. **Sans entrée/sortie ni horloge**, comme `cues.rs`, donc entièrement testable.
- `midi.rs` : ports, connexion, surveillance (toutes les 2 s), envoi des retours. Mêmes règles que `dmx.rs` : pas de `unwrap` ni de `expect`, erreurs remontées, jamais bloquant.
- Front : un store miroir `midi-store.ts`, et un panneau « Controller » à côté de « Connect DMX ».

**Préalable : les masters doivent vivre dans Rust.** Aujourd'hui, le master lumière est un état local de `master-controls.tsx` et le master son un champ de `playback-store.ts`. Le MIDI, l'écran et plus tard l'OSC doivent partager une seule valeur : Rust la garde et l'annonce, le front l'affiche. C'est aussi ce qui permettra de la retrouver en reprenant un live après un crash.

### Mapping enregistré

```json
{
  "version": 1,
  "devices": [
    {
      "name": "nanoKONTROL2",
      "bindings": [
        { "on": { "type": "cc", "channel": 1, "number": 41 }, "action": "go" },
        { "on": { "type": "cc", "channel": 1, "number": 0 }, "action": "master-light" }
      ]
    }
  ]
}
```

Le contrôleur est reconnu par son nom. Windows peut ajouter un numéro au nom selon le port USB : la comparaison devra l'ignorer (à vérifier avec du vrai matériel).

## Interface

1. Un contrôleur est branché : une notification le dit. Connu, il est actif tout de suite. Inconnu, elle propose « Set up ».
2. **Set up** : la liste des actions en clair (« GO », « Light master »…). On clique sur « Learn », on actionne le bouton ou le fader, c'est fait. Un contrôle déjà utilisé est signalé avant d'être remplacé.
3. Pour les modèles courants, un mapping de départ est proposé (à partir d'un contrôleur que l'on a pu tester).
4. Un témoin montre les messages reçus, pour vérifier le matériel sans rien déclencher.
5. Le contrôle avant spectacle (pre-show check) ajoute une ligne : contrôleur attendu présent ou absent. Absent, c'est un avertissement, pas un blocage.
6. En live, l'écran montre les faders en attente de prise en main.

## Découpage

Chaque lot est une PR utilisable seule.

| Lot | Contenu | Terminé quand |
| --- | --- | --- |
| 1. Masters dans Rust | Une seule valeur pour chaque master, événement vers le front, valeur gardée pour la reprise du live | Rien ne change à l'écran, les tests couvrent les deux masters |
| 2. Boutons | `midi_map.rs`, `midi.rs`, connexion et reconnexion, apprentissage, GO, pause, délai, retour, blackout, arrêt d'urgence | Un spectacle entier se joue au bouton, câble débranché et rebranché au milieu |
| 3. Faders | Prise en main, masters, volume du son en cours, intensité d'un projecteur | Aucun saut de lumière ni de son en touchant un fader |
| 4. Retour et confort | LED (GO prêt, pause, blackout), faders motorisés, mappings de départ, export et import | Testé sur au moins un contrôleur réel à LED |

Le lot 2 suffit pour un bouton GO physique. Le lot 4 dépend du matériel disponible.

## Tests

- **Automatiques** : suites de messages rejouées dans `midi_map.rs` (note à vélocité 0, rebonds, appui long, prise en main dans les deux sens, état envoyé au branchement, deux contrôleurs).
- **Sans matériel** : un port MIDI virtuel (loopMIDI sous Windows) et un petit script qui envoie des messages.
- **Avec matériel** : débranchement pendant un fondu, pendant un GO, mise en veille de l'ordinateur, concentrateur USB.

## Risques

| Risque | Réponse |
| --- | --- |
| Sous Windows, un port MIDI peut être réservé par une autre application | Message clair (« utilisé par une autre application »), nouvel essai automatique |
| Fermer un port débranché peut bloquer selon le pilote | Fermeture dans un thread à part, jamais depuis le moteur |
| Deux contrôleurs identiques | Même nom, donc même mapping : les deux agissent. Acceptable, à documenter |
| Pas de contrôleur pour tester | Lots 1 à 3 testables avec un port virtuel ; lot 4 à repousser |

## Suite : OSC

L'OSC (crate `rosc`) ajoutera une autre entrée vers les **mêmes actions** : `/go`, `/pause`, `/blackout`, `/master/light 0.8`. Il faudra en plus un choix d'interface réseau, une désactivation par défaut et une liste d'appareils autorisés, car n'importe qui sur le réseau pourrait sinon lancer un cue.

## À décider avant de commencer

1. **Quel contrôleur ?** Le modèle que tu as, ou que tu comptes acheter, fixe le premier mapping de départ et les tests. Sans matériel, un modèle simple à faders et boutons suffit pour les lots 1 à 3.
2. **Arrêt d'urgence en appui long** (proposé), ou immédiat comme `Échap` ?
3. **Master lumière à 0 en fin de fader :** équivalent à un noir progressif, en plus du blackout. Proposé : oui.
