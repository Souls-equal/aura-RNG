/* Configuration globale d'Aura RNG v2.
 *
 * Toutes les valeurs de gameplay, d'économie, de rotation du shop périodique,
 * de positions NPC par défaut et de palette visuelle sont regroupées ici pour
 * pouvoir ajuster le jeu sans fouiller dans la logique.
 */

export const GAME_TITLE = "Aura RNG";
export const TICKS_PER_SECOND = 20;

/** Devise native Bloxd (`api.setCurrency`) + clé miroir en PlayerDb. */
export const CURRENCY = {
  id: "money",
  dbKey: "money",
  icon: "coins",
  iconColour: "#FACC15",
  label: "Coins",
};

/** Paramètres du système de tirage (RNG) et de Luck / Pity. */
export const RNG_CONFIG = {
  maxRollsPerTick: 4,
  baseCooldownMs: 450,
  minCooldownMs: 180,
  maxQueuePerPlayer: 3,
  autoRollIntervalMs: 1500,
  /** Au-dessous de ce seuil (1/X), le joueur gagne de la Luck (pity). */
  pityThresholdChance: 50,
  maxLuckStacks: 25,
  /** Chaque stack de Luck ajoute +8% de multiplicateur (25 stacks = x3.0). */
  luckPerStackBonus: 0.08,
  /** A partir de 1/X, le drop est annoncé à tout le lobby. */
  broadcastChance: 500,
  /** A partir de 1/X, célébration majeure (écran + secousse caméra + feux). */
  majorCelebrationChance: 1000,
  /** A partir de 1/X, son diffusé à tout le lobby. */
  globalSoundChance: 5000,
  /** Capacité standard d'un inventaire Bloxd (slots 0..45). */
  inventorySlots: 46,
};

/** Paramètres de la formule de prix (src/core/pricing.js).
 *  sell = max(minSell, round(baseFactor * chance^exponent))
 *  buy  = roundNice(sell * buyMultiplier)  — toujours strictement > sell.
 */
export const PRICING_CONFIG = {
  baseFactor: 4,
  exponent: 0.85,
  minSellValue: 2,
  buyMultiplier: 3.2,
  minBuyValue: 15,
};

/** Paramètres des événements mondiaux. */
export const EVENT_CONFIG = {
  /** Pause entre deux événements (ticks : 1800 = 90 s). */
  cooldownTicks: 90 * TICKS_PER_SECOND,
  /** Délai initial avant le premier événement après démarrage (ticks : 45 s). */
  initialDelayTicks: 45 * TICKS_PER_SECOND,
  /** Rappel dans le chat toutes les X ticks (60 s). */
  announceIntervalTicks: 60 * TICKS_PER_SECOND,
  /** Sauvegarde périodique en LobbyDb (toutes les 10 s). */
  saveIntervalTicks: 10 * TICKS_PER_SECOND,
};

/** Paramètres du shop périodique (6 auras totalement aléatoires). */
export const MARKET_CONFIG = {
  slotCount: 6,
  /** Durée d'une rotation en secondes (300 s = 5 minutes). */
  rotationDurationSec: 300,
  /** Durée pendant laquelle les nouveaux articles portent le badge "NEW". */
  newBadgeWindowSec: 45,
  /** Préfixe des clés de persistance LobbyDb. */
  dbPrefix: "aura_market_",
};

/** Catégories du Shop Bloxd. */
export const SHOP_CATEGORIES = {
  sell: {
    key: "sell",
    title: "Sell",
    sortPriority: 100,
  },
  upgrades: {
    key: "upgrades",
    title: "Upgrades",
    sortPriority: 95,
  },
  market: {
    key: "market",
    title: "Aura Market",
    sortPriority: 90,
  },
  options: {
    key: "options",
    title: "Options",
    sortPriority: 50,
  },
};

/** Limite de tuiles de vente directe par joueur (en plus du sélecteur complet). */
export const MAX_DIRECT_SELL_TILES = 24;

/** Paramètres des particules d'auras et ornements 3D.
 *  La taille de base suit la rareté, multipliée par le niveau actif de
 *  l'amélioration `Aura Size` (réglable parmi les paliers débloqués). */
export const AURA_FX_CONFIG = {
  /** Cadence d'émission des formes 3D en ms réelles (100 ms = 10 Hz ; chaque
   *  particule vit ~0.45-0.60 s -> 5-6 couches actives sans saturer QuickJS). */
  emitIntervalMs: 100,
  /** Cadence adoucie quand le lobby est peuplé (150 ms ≈ 6.7 Hz). */
  crowdedEmitIntervalMs: 150,
  /** Multiplicateur de durée de vie des particules d'auras (calibré pour garder
   *  toutes les sous-frames entrelacées visibles ensemble sans longue traînée, <= 0.67 s). */
  particleLifeScale: 0.56,
  /** Bornes automatiques de taille selon la rareté (`1/2` -> `1/100,000,000`). */
  minRarityScale: 0.7,
  maxRarityScale: 6.2,
  /** Réduit le budget particules par joueur si le lobby est peuplé. */
  crowdedLobbyThreshold: 8,
  /** Plafond d'émetteurs ParticleEmitter persistants (limite moteur = 400 meshes). */
  maxPersistentEmitters: 80,
  /** Distances d'affichage des particules selon la rareté (les auras géantes se voient de très loin). */
  baseHideDist: 26,
  rareHideDist: 54,
  legendaryHideDist: 76,
  mythicHideDist: 96,
  divineHideDist: 124,
  sovereignHideDist: 165,
};

/** Positions par défaut des PNJ interactifs (modifiables en jeu via `/aura npc`). */
export const DEFAULT_NPCS = {
  sell: {
    id: "sell",
    name: "Aura Broker",
    subtitle: "Sell auras for Coins",
    promptLabel: "Sell Auras",
    promptIcon: "Gold Coin",
    promptColor: "#FDE047",
    skin: "piggy_banker",
    pose: "standing",
    position: [6, 1, 0],
    lookAt: [0, 1, 0],
    categoryKey: SHOP_CATEGORIES.sell.key,
    tagColor: "#FDE047",
    borderColor: "#FACC15",
    ringColor: [250, 204, 21],
    voice: "lively",
    dialogueLines: [
      "Hi! Want to sell extra auras for [[Gold Coin]] Coins?",
      "Rarer auras give you more Coins!",
      "Tip: Use Sell Extras to keep 1 of each aura.",
    ],
  },
  market: {
    id: "market",
    name: "Aura Merchant",
    subtitle: "6 random auras",
    promptLabel: "Open Market",
    promptIcon: "Astral Shard",
    promptColor: "#C4B5FD",
    skin: "portal_mage",
    pose: "standing",
    position: [-6, 1, 0],
    lookAt: [0, 1, 0],
    categoryKey: SHOP_CATEGORIES.market.key,
    tagColor: "#C4B5FD",
    borderColor: "#A78BFA",
    ringColor: [167, 139, 250],
    voice: "posh",
    dialogueLines: [
      "I sell 6 random auras! Even super rare ones can show up.",
      "Come back when the timer ends for 6 new auras!",
      "Spend your [[Gold Coin]] Coins on cool auras here!",
    ],
  },
};

export const NPC_CONFIG = {
  /** Fréquence de vérification d'existence/chunk des PNJ (ticks). */
  ensureIntervalTicks: 20,
  /** Fréquence de l'anneau ambiant discret autour des PNJ (ticks). */
  ringIntervalTicks: 10,
  /** Cooldown anti-spam pour l'interaction PNJ (ms). */
  interactCooldownMs: 350,
  /** Durée d'affichage du dialogue PNJ (ms). */
  dialogueDurationMs: 4200,
  dbPrefix: "aura_npc_",
};

/** Podiums 3D par serveur (calqués sur `christmas-party/src-v2/game/podium.js`,
 *  simplifiés en `LobbyDb` seul — aucune synchro inter-serveurs).
 *  Chaque podium est ordonné du plus haut au plus bas (Gold > Silver > Bronze). */
export const PODIUM_COLORS = {
  gold: "#FFD76A",
  silver: "#DDE8F2",
  bronze: "#FFC493",
  bg: "rgba(12, 31, 48, 0.85)",
  subBg: "rgba(12, 31, 48, 0.75)",
};

export const PODIUM_CONFIG = {
  /** Fréquence de vérification/réessai sur tick (identique à `christmas-party`). */
  tickInterval: 100,
  aura: {
    id: "aura",
    title: "Rarest Aura",
    dbKey: "aura_podium_top_v1",
    yawKey: "aura_podium_yaw",
    markerPrefix: "AuraRNGPodium:",
    /** Aligné sur X (`z = 1087`) : tourné de 180° (de `Math.PI` à `0`). */
    defaultYaw: 0,
    slots: [
      { position: [1123, 1016, 1087], rank: "1st", label: "GOLD", color: PODIUM_COLORS.gold },
      { position: [1121, 1015, 1087], rank: "2nd", label: "SILVER", color: PODIUM_COLORS.silver },
      { position: [1125, 1014, 1087], rank: "3rd", label: "BRONZE", color: PODIUM_COLORS.bronze },
    ],
  },
  rich: {
    id: "rich",
    title: "Richest Players",
    dbKey: "aura_podium_rich_v1",
    yawKey: "aura_podium_rich_yaw",
    markerPrefix: "AuraRNGRichPodium:",
    /** Aligné sur Z (`x = 1150`) : orienté vers `-X` (vers le centre du lobby). */
    defaultYaw: Math.PI * 1.5,
    slots: [
      { position: [1150, 1016, 1087], rank: "1st", label: "GOLD", color: PODIUM_COLORS.gold },
      { position: [1150, 1015, 1085], rank: "2nd", label: "SILVER", color: PODIUM_COLORS.silver },
      { position: [1150, 1014, 1089], rank: "3rd", label: "BRONZE", color: PODIUM_COLORS.bronze },
    ],
  },
};

/** Pistes musicales officielles proposées dans le menu Options (durées issues de
 *  `SOUNDS_AND_MUSIC.md` pour le bouclage automatique via `src/game/music.js`). */
export const MUSIC_TRACKS = [
  { id: "off", label: "Off", song: null, durationMs: 0 },
  { id: "dreamless", label: "Dreamless Sleep", song: "Adigold - Dreamless Sleep", durationMs: 118_000 },
  { id: "ethereal", label: "Ethereal Space", song: "snowflake-Ethereal-Space", durationMs: 76_000 },
  { id: "wonder", label: "The Wonder", song: "Adigold - The Wonder", durationMs: 129_000 },
  { id: "frozen", label: "Frozen Skies", song: "Adigold - Frozen Skies", durationMs: 165_000 },
  { id: "town", label: "Town Theme", song: "TownTheme", durationMs: 97_000 },
];

/** Boutons rapides natifs (`customButtons`).
 *  Roll = clic normal, Equip = Sneak + clic, Shop = touche Bloxd par défaut. */
export const CUSTOM_BUTTONS = [
  { id: "autoroll", icon: "arrows-rotate", keycode: "KeyF", description: "Auto-Roll" },
];

/** Palette de couleurs CSS claires, propres et lisibles (strictement hex/rgba). */
export const PALETTE = {
  brand: "#7DD3FC",
  brandStrong: "#38BDF8",
  text: "#F1F5F9",
  soft: "#CBD5E1",
  muted: "#94A3B8",
  divider: "#475569",
  gold: "#FDE047",
  goldStrong: "#FACC15",
  success: "#4ADE80",
  luck: "#6EE7B7",
  warn: "#FBBF24",
  error: "#F87171",
  market: "#C4B5FD",
  marketStrong: "#A78BFA",
  event: "#93C5FD",
  panelDark: "#0F172AD6",
  panelSub: "#0F172AB8",
  barBg: "#1E293BD9",
};

/** Clés PlayerDb (compatibles avec les anciennes sauvegardes `equippedAura`, `money`). */
export const DB_KEYS = {
  equippedAura: "equippedAura",
  money: "money",
  sellSelected: "sell_selected_aura",
  sellMaxTier: "aura_sell_max_tier",
  totalRolls: "aura_total_rolls",
  totalEarned: "aura_total_earned",
  bestChance: "aura_best_chance",
  bestName: "aura_best_name",
  discovered: "aura_discovered_v2",
  meshEnabled: "aura_mesh_fx",
  musicId: "aura_music_id",
  autoRoll: "aura_autoroll",
  upgrades: "aura_upgrades_v1",
  autoSellCap: "aura_autosell_cap",
  auraSizeLevel: "aura_size_level",
  hideDropChat: "aura_hide_drop_chat",
  currencyMigrated: "aura_currency_migrated_v1",
};
