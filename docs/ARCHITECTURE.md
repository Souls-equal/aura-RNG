# Architecture technique — Aura RNG v2

## Organisation des dossiers

- `src/config.js` — Constantes de gameplay, économie, timer Market, positions PNJ par défaut, palette CSS, clés DB.
- `src/data/`
  - `tiers.js` — 11 paliers de rareté (`Common` -> `Sovereign`), couleurs claires, icônes, sons, bordures et presets de feux d'artifice.
  - `auras.js` — 150 auras (58 originales + 92 nouvelles) associées à 36 formes 3D, une échelle automatique `getAuraScaleForChance` (`0.70x` -> `6.20x`) et des blocs Bloxd vérifiés.
  - `events.js` — 12 événements mondiaux pondérés (ciel, lumière, multiplicateurs de Luck, vitesse de roll et déplacement).
- `src/core/` (fonctions pures, sans dépendance à `api`)
  - `pricing.js` — Formules `getAuraSellValue` et `getAuraBuyValue` (`sell < buy` garanti).
  - `rng.js` — Luck multiplicative (`computeEffectiveLuck`), tirage pondéré `rollAura`, `nextLuckStacks`, tirage Fisher-Yates sans remise `pickRandomMarketAuras(6)`.
  - `inventory.js` — Création et lecture des items Aura (`customAttributes.auraName` + fallback rétrocompatible `"Aura <Nom> (1/<Chance>)"`).
- `src/utils/`
  - `format.js` — Nombres, notations compactes (`12.5K`, `10M`), durées `MM:SS`, chances `1 in X`.
  - `safe.js` — Garde-fous d'appels API, `isNearInterrupt()`, journalisation dédupliquée (`reportError`).
  - `text.js` — Helpers `CustomTextStyling` (icônes natives/FA, `ProgressBar`, zéro emoji, couleurs hex/rgba simples).
- `src/game/`
  - `store.js` — `PlayerDb` / `LobbyDb` + intégration Bloxd Currency API (`api.setCurrency` / `giveCurrencyAmount`) avec migration automatique depuis `playerDb("money")` et index de collection encodé en base36.
  - `playerInventory.js` — Scan instantané de l'inventaire, suppression **exacte par slot** via `api.setItemSlot` et drop automatique au sol (`api.createItemDrop`, `mergeItems: false`) quand l'inventaire est plein (`giveOrDropAuraItem`).
  - `music.js` — Lecture musicale ambiante **en boucle** par joueur (machine à états `null` → tick suivant `song` basée sur les durées officielles Bloxd, inspirée de `christmas-party`).
  - `auraShapes.js` — 36 formes 3D animées (dont 14 géométries avancées inspirées de `Bloxd-Particle-studio` en placement net `pos1 === pos2` + entrelacement multi-frames), couches de rareté monumentales automatiques (`Rare+` -> `Sovereign`), ornements `BloxdBlock` sur `HeadMesh` évolutifs (jusqu'à `0.84`) + 1 à 3 anneaux `ParticleEmitter` empilés suivis côté client (`Legendary+` / `Divine+` / `Transcendent+`) + célébrations de drops.
  - `hud.js` — `RightInfoText`, `middleTextTop`, `headerChips`, `middleTextLower`, `queueMiddleTextUpper`, `sendFlyingMiddleMessage`, `nameTagInfo`, `lobbyLeaderboardInfo/Values`, `dialogue` auto-effacé.
  - `events.js` — Cycle et persistance des événements mondiaux.
  - `market.js` — Rotation périodique de 6 auras totalement aléatoires et persistance `LobbyDb`.
  - `shop.js` — Catégories Bloxd Shop `sell`, `market` et `options`.
  - `npcs.js` — Gestion des PNJ interactifs `Aura Broker` et `Aura Merchant` (`Person` mesh entities).
  - `rolls.js` — File de tirages, cooldown, Auto-Roll et équipement/déséquipement.
  - `commands.js` — Parseur `/aura ...` (joueurs + propriétaire).
- `src/worldCode.js` — Point d'entrée unique assignant tous les callbacks Bloxd et exposant `globalThis.AuraRNG`.
- `tools/build-world-code.mjs` — Bundler `esbuild` -> `world-code/worldCode.js` (limite 512 000 caractères).
- `tests/` — Suite `node --test` vérifiant les assets officiels Bloxd (`assets-snapshot.json`), l'absence totale d'emojis, les 150 auras, les 36 formes 3D, la taille automatique croissante, l'économie et l'exécution E2E du bundle compilé dans un `vm` sandboxé.

## Formules clés

### Valorisation (Coins)

```text
sellValue(chance) = max(2, round(4 * chance^0.85))
buyValue(chance)  = roundNice(max(15, sellValue * 3.2))
```

| Rareté | Vente (Sell) | Achat (Aura Market) |
| --- | ---: | ---: |
| `1 in 2` | 7 | 25 |
| `1 in 10` | 28 | 90 |
| `1 in 50` | 111 | 375 |
| `1 in 100` | 200 | 650 |
| `1 in 500` | 787 | 2,600 |
| `1 in 1,000` | 1,419 | 4,600 |
| `1 in 10,000` | 10,048 | 32,500 |
| `1 in 100,000` | 71,131 | 230,000 |
| `1 in 1,000,000` | 503,570 | 1,625,000 |
| `1 in 10,000,000` | 3,565,004 | 11,425,000 |
| `1 in 100,000,000` | 25,238,294 | 80,775,000 |

### Luck (Pity + Événement)

```text
effectiveLuck = (1 + luckStacks * 0.08) * eventLuckMultiplier
```

- `luckStacks` varie de `0` à `25` (`x1.0` à `x3.0`).
- Chaque roll `< 1/50` augmente `luckStacks` de `clamp(eventLuckMultiplier, 0.5, 3)`.
- Chaque roll `>= 1/50` remet `luckStacks` à `0`.
- L'aura la plus rare testée gagne en probabilité : `adjustedChance = max(1.5, aura.chance / effectiveLuck)`.

## Corrections de bugs de l'ancien code

1. Suppression de la dépendance au global externe `S` (`S.run`, `S.loop`, `S.sleep`).
2. Remplacement de `"Deepslate"` (inexistant dans Bloxd) par `"Darkstone"`.
3. Correction du cumul d'inventaire (`counts[name] += amount` au lieu de `=`).
4. Correction de la vente destructrice (`api.setItemSlot` sur le slot exact au lieu de `api.removeItemName` qui supprimait par nom de bloc sans décrémenter `amount`).
5. Correction de `startRandomEvent` qui faisait `return` avant `saveEventState()`.
6. Suppression du `luckMultiplier: 0` punitif sur `Void Storm`.
7. Suppression du délai de 4.6 s (92 ticks) à l'ouverture du shop Sell.
8. Protection anti-placement des blocs d'aura (`onPlayerAttemptChangeBlock` / `onPlayerChangeBlock` -> `"preventChange"`).
9. Remplacement des images invalides `image: "info"` et `image: ""` par des items Bloxd valides (`"Book"`, `"Gold Clock"`, etc.).
