# Aura RNG v2 (Bloxd.io)

Refonte complète d'**Aura RNG** pour l'API **Bloxd.io 2026** (World Code 512k, Currency API, Mesh Entities `Person` & `ParticleEmitter`, Shop API, `ProgressBar`, `headerChips`, `middleTextTop`, `customButtons`, `dialogue`, `interactable` NPCs).

## Nouveautés principales

- **150 auras réparties sur 11 paliers de rareté** (de `1 in 2` `Earth` jusqu'à `1 in 100,000,000` `Omniverse`). Les **58 auras d'origine** sont toutes conservées pour la compatibilité avec les anciens inventaires et sauvegardes (avec `"Deepslate"` remplacé par `"Darkstone"`, bloc Bloxd valide).
- **36 formes d'auras 3D animées** (avec géométries nettes `pos1 === pos2` inspirées de `Bloxd-Particle-studio`) :
  - **22 formes de base** : `groundRing`, `risingOrbit`, `doubleHelix`, `tripleHelix`, `vortex`, `haloCrown`, `angelWings`, `demonWings`, `phoenixWings` (orientées selon le regard), `runeCircle`, `orbitalSpheres`, `lightningStorm`, `rainCanopy`, `flamePillar`, `blackHole`, `crystalCage`, `shockwavePulse`, `starburst`, `petalSwirl`, `cosmicGalaxy`, `divineCross`, `infinityLemniscate`.
  - **14 formes avancées pour les auras rares** : `hexagramSeal`, `spirographMandala`, `torusKnot`, `tesseractCage`, `swordRing`, `lotusShield`, `clockworkSeal`, `seraphimWings` (6 ailes!), `chainRing`, `butterflyAura`, `sunEclipseSeal`, `yinYangSeal`, `armillarySphere`, `snowCrystal`.
- **Taille & couches automatiques selon la rareté** : la taille manuelle est désactivée — plus une aura est rare, plus elle est **imposante** (`0.70x` discrète pour `1/2` jusqu'à **`6.20x`** pour `1/100M`, soit ~**30 blocs de diamètre** et ~**16.7 blocs de hauteur**, visible jusqu'à `165` blocs !), avec particules épaissies et **couches empilées automatiques** (anneau extérieur **Rare/Epic+**, jets ascendants **Legendary+**, pentagramme + halo haut **Mythic+**, anneau tressé ample **Exotic+**, hexagramme + 4 piliers verticaux + couronne **Divine+**, heptagramme + lunes géantes **Celestial+**, dôme cathédrale d'arcs méridiens + faisceau céleste **Transcendent+**, Sanctuaire Cosmique à 6 monolithes **Sovereign**).
- **Effets 3D natifs** : bloc/relique rotatif flottant au-dessus de la tête (`updateEntityNodeMeshAttachment`, jusqu'à `0.84` sur **Sovereign**) pour **Epic+**, anneau `ParticleEmitter` persistant au sol (`addFollowingEntityToPlayer`, jusqu'à `12.5` blocs de large) pour **Legendary+**, **2e anneau céleste surélevé** pour **Divine+**, **3e anneau zénithal** pour **Transcendent+**, feux d'artifice, sceau hexagramme de drop (**Mythic+**), colonne hélicoïdale (**Divine+**, double hélice **Transcendent+**) et secousse caméra.
- **Zéro emoji, 100 % icônes & style propre** : `CustomTextStyling` amélioré avec couleurs CSS claires et lisibles, icônes natives Bloxd (blocs, items, icônes in-game) et Font Awesome vérifiées, `ProgressBar` dans le HUD (`RightInfoText`), bandeau `middleTextTop`, puces `headerChips`, nametags avec bordure selon rareté et leaderboard lobby.
- **Shop complet (3 catégories)** :
  - **Sell** : vente d'auras selon la formule proportionnelle `4 x (rarity ^ 0.85)`, tuiles de vente directe (1 clic + quantité), sélecteur complet, **Sell All Duplicates**, **Sell By Rarity** (menu déroulant `"Common"`, `"Uncommon and under"`, `"Rare and under"`, … jusqu'à `"Sovereign and under"`, en protégeant l'aura équipée). Retrait **exact par slot** (`api.setItemSlot`) sans risque de supprimer une autre aura.
  - **Aura Market** : shop périodique vendant **6 auras totalement aléatoires** à la fois, renouvelé toutes les **5 minutes** (persisté en `LobbyDb`), achetable en `Coins` via la Currency API (drop automatique au sol si l'inventaire est plein, avec remboursement garanti si le drop échoue).
  - **Options** : Auto-Roll, ornements 3D, déséquiper, musique d'ambiance **en boucle** et index de collection (`X / 150`). La taille d'aura est automatique selon la rareté.
- **Drop automatique au sol** : lorsque l'inventaire du joueur est plein, les auras tirées (roll manuel ou Auto-Roll), achetées au Market ou données via `/aura give` sont lâchées au sol aux pieds du joueur (`api.createItemDrop`, sans fusion entre auras différentes).
- **2 PNJ interactifs (`Person` mesh entities)** :
  - **Aura Broker** (`piggy_banker`) — ouvre la catégorie **Sell** (clic gauche, clic droit, touche `E` ou tap mobile).
  - **Aura Merchant** (`portal_mage`) — ouvre **Aura Market**, avec compte à rebours affiché en sous-titre.
- **12 événements mondiaux** (les 6 originaux rééquilibrés + 6 nouveaux) et **Luck multiplicative** (`x1.0` à `x3.0` via pity, multipliée par l'événement actif).
- **100 % autonome** : plus besoin de librairie externe `S`. Code source modulaire dans `src/`, bundlé dans `world-code/worldCode.js`.

## Installation dans Bloxd.io

1. Copie l'intégralité du fichier [`world-code/worldCode.js`](world-code/worldCode.js).
2. Dans ton monde Bloxd.io, appuie sur **F8** (World Code), colle le script et enregistre.
3. Place les PNJ où tu le souhaites en te tenant à l'emplacement voulu puis en tapant :
   - `/aura npc sell` pour **Aura Broker** (vente)
   - `/aura npc market` pour **Aura Merchant** (shop périodique de 6 auras)

Les positions sont sauvegardées automatiquement dans `LobbyDb`.

## Contrôles & Commandes

| Action | Touche / Commande |
| --- | --- |
| Lancer un roll | Clic normal |
| Activer / désactiver l'Auto-Roll (1 roll / 1.5 s) | `F` ou `/aura autoroll` |
| Équiper l'aura tenue en main | `Sneak + Clic` ou `/aura equip` |
| Ouvrir le Shop (Sell / Market / Options) | Touche Shop par défaut de Bloxd, `/aura sell`, `/aura market` ou `/aura options` |
| Ouvrir Sell Shop via PNJ | Cliquer **Aura Broker** |
| Ouvrir Aura Market via PNJ | Cliquer **Aura Merchant** |
| Voir la valeur d'une aura | `/aura value <nom>` |
| Déséquiper | `/aura unequip` |
| Statistiques | `/aura stats` |

### Commandes propriétaire (`ownerDbId`)

- `/aura npc sell` / `/aura npc market` / `/aura npc reset` / `/aura npc respawn`
- `/aura restock` — force une nouvelle rotation de 6 auras aléatoires
- `/aura event <nom|random|end>` — lance ou arrête un événement mondial
- `/aura give <nom> [quantité]` — donne une aura
- `/aura money <montant>` — ajoute des Coins

## Développement local

```bash
npm install
npm run build   # génère world-code/worldCode.js depuis src/
npm run check   # vérifie syntaxe + synchronisation du bundle
npm test        # lance les tests unitaires, d'assets (zéro emoji) et E2E
npm run watch   # reconstruit automatiquement à chaque sauvegarde
```

Voir [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) pour le détail technique des modules et formules.
