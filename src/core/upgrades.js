/* Catalogue et calculs purs des améliorations permanentes (aucun appel `api`).
 *
 * Toutes les améliorations d'un joueur sont stockées de façon compacte dans UNE
 * clé PlayerDb (`aura_upgrades_v1`) sous forme de tableau JSON d'entiers aligné
 * sur `UPGRADE_ORDER` (ex. `[1,3,2,1,0,1,0,0]`, ~20 caractères).
 *
 * Auto-Roll (`autoroll`) commence au niveau 0 (VERROUILLÉ) : le joueur doit
 * l'acheter dans le shop `Upgrades` avant de pouvoir activer `[F] Auto-Roll`.
 *
 * Équilibre anti-arbitrage :
 *   - Le multiplicateur max de `Gold Income` (`x2.50`) reste strictement
 *     inférieur au multiplicateur d'achat Market (`3.20x`), donc revendre une
 *     aura achetée au Market ne génère jamais de Coins infinis.
 */

import { getTierMaxChanceExclusive, TIERS } from "../data/tiers.js";

/** Ordre fixe de sérialisation PlayerDb (ne pas réordonner sans migration). */
export const UPGRADE_ORDER = [
  "autoroll",
  "luck",
  "autosell",
  "gold",
  "size",
  "rollspeed",
  "pity",
  "double",
  "hidedrops",
];

/** Paliers vendables par Auto-Sell (LVL 1 = Common -> LVL 7 = Celestial & under).
 *  S'arrête avant Cosmic / Divine / Transcendent / Sovereign par sécurité. */
export const AUTO_SELL_TIER_IDS = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
  "mythic",
  "celestial",
];

function autoSellLabel(level) {
  const lvl = Math.max(0, Math.min(AUTO_SELL_TIER_IDS.length, Math.floor(Number(level) || 0)));
  if (lvl <= 0) return "Off";
  const tierId = AUTO_SELL_TIER_IDS[lvl - 1];
  const tier = TIERS.find((entry) => entry.id === tierId);
  const name = tier ? tier.label : tierId;
  return lvl === 1 ? name : name + " & under";
}

function fmtMult(val) {
  return "x" + Number(val).toFixed(2).replace(/\.?0+$/, (m) => (m === ".00" ? ".0" : ""));
}

/** Définition des 9 améliorations du shop `Upgrades`. */
export const UPGRADES = [
  {
    id: "autoroll",
    name: "Auto-Roll",
    image: "Gold Clock",
    icon: "fa-solid fa-arrows-rotate",
    color: "#4ADE80",
    sortPriority: 990,
    shortDesc: "Unlock and speed up auto-rolling ([F] key).",
    /** Délai en ms par niveau (0 = verrouillé). LVL 1 = 1500 ms. */
    values: [0, 1500, 1250, 1000, 800, 620, 480],
    costs: [500, 2_500, 12_000, 60_000, 300_000, 1_500_000],
    formatValue: (lvl, val) => (lvl <= 0 ? "Locked" : (val / 1000).toFixed(2).replace(/0$/, "") + "s"),
  },
  {
    id: "luck",
    name: "Luck Boost",
    image: "Lucky Clover",
    icon: "fa-solid fa-star",
    color: "#38BDF8",
    sortPriority: 970,
    shortDesc: "Permanent luck bonus on every roll.",
    values: [1.0, 1.2, 1.4, 1.65, 1.95, 2.3, 2.75, 3.3, 4.0, 4.9, 6.0],
    costs: [400, 1_500, 5_500, 20_000, 75_000, 280_000, 1_000_000, 3_500_000, 10_000_000, 25_000_000],
    formatValue: (_lvl, val) => fmtMult(val),
  },
  {
    id: "autosell",
    name: "Auto-Sell",
    image: "Block of Gold",
    icon: "fa-solid fa-recycle",
    color: "#FBBF24",
    sortPriority: 950,
    shortDesc: "Auto-sell low rolled auras right away for Coins.",
    values: [0, 1, 2, 3, 4, 5, 6, 7],
    costs: [1_000, 6_000, 30_000, 150_000, 800_000, 4_000_000, 20_000_000],
    formatValue: (lvl) => autoSellLabel(lvl),
  },
  {
    id: "gold",
    name: "Gold Income",
    image: "Gold Coin",
    icon: "fa-solid fa-coins",
    color: "#FDE047",
    sortPriority: 930,
    shortDesc: "Earn more Coins when selling or auto-selling.",
    values: [1.0, 1.15, 1.3, 1.45, 1.6, 1.75, 1.9, 2.05, 2.2, 2.35, 2.5],
    costs: [600, 2_200, 8_000, 28_000, 100_000, 360_000, 1_200_000, 4_200_000, 12_000_000, 30_000_000],
    formatValue: (_lvl, val) => fmtMult(val),
  },
  {
    id: "size",
    name: "Aura Size",
    image: "Beacon",
    icon: "fa-solid fa-expand",
    color: "#C4B5FD",
    sortPriority: 910,
    shortDesc: "Grow your aura and pick any unlocked size in Options.",
    values: [1.0, 1.12, 1.24, 1.36, 1.48, 1.6],
    costs: [1_500, 9_000, 50_000, 350_000, 2_500_000],
    formatValue: (_lvl, val) => fmtMult(val),
  },
  {
    id: "rollspeed",
    name: "Fast Click",
    image: "Diamond",
    icon: "fa-solid fa-bolt",
    color: "#7DD3FC",
    sortPriority: 890,
    shortDesc: "Click to roll faster with shorter wait.",
    values: [1.0, 1.2, 1.45, 1.75, 2.05, 2.4],
    costs: [750, 4_000, 20_000, 110_000, 600_000],
    formatValue: (_lvl, val) => fmtMult(val),
  },
  {
    id: "pity",
    name: "Lucky Streak",
    image: "Aura XP Orb",
    icon: "fa-solid fa-fire",
    color: "#FB923C",
    sortPriority: 870,
    shortDesc: "Fill your Luck bar faster on low rolls.",
    values: [1.0, 1.3, 1.6, 2.0, 2.5, 3.0],
    costs: [900, 5_000, 28_000, 160_000, 900_000],
    formatValue: (_lvl, val) => fmtMult(val),
  },
  {
    id: "double",
    name: "Double Roll",
    image: "Astral Shard",
    icon: "fa-solid fa-angles-up",
    color: "#F472B6",
    sortPriority: 850,
    shortDesc: "Chance to get a free bonus aura every roll!",
    values: [0, 0.06, 0.12, 0.2, 0.28, 0.38],
    costs: [2_500, 15_000, 90_000, 600_000, 4_000_000],
    formatValue: (_lvl, val) => Math.round(val * 100) + "%",
  },
  {
    id: "hidedrops",
    name: "Quiet Chat",
    image: "Book",
    icon: "fa-solid fa-eye-slash",
    color: "#A5B4FC",
    sortPriority: 830,
    shortDesc: "Hide \"player got aura\" alerts in chat (toggle in Options).",
    values: [0, 1],
    costs: [1_000],
    formatValue: (lvl) => (lvl <= 0 ? "Locked" : "Unlocked"),
  },
];

const UPGRADE_BY_ID = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

export function getUpgradeDef(id) {
  return UPGRADE_BY_ID[id] || null;
}

export function getUpgradeMaxLevel(id) {
  const def = getUpgradeDef(id);
  return def ? def.costs.length : 0;
}

export function clampUpgradeLevel(id, level) {
  const max = getUpgradeMaxLevel(id);
  const n = Number(level);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.floor(n)));
}

export function getUpgradeCost(id, currentLevel) {
  const def = getUpgradeDef(id);
  if (!def) return null;
  const lvl = clampUpgradeLevel(id, currentLevel);
  if (lvl >= def.costs.length) return null;
  return def.costs[lvl];
}

export function getUpgradeValue(id, level) {
  const def = getUpgradeDef(id);
  if (!def) return 0;
  const lvl = clampUpgradeLevel(id, level);
  return def.values[lvl];
}

export function defaultUpgradeLevels() {
  const out = {};
  for (const id of UPGRADE_ORDER) out[id] = 0;
  return out;
}

export function packUpgradeLevels(levels) {
  const arr = UPGRADE_ORDER.map((id) => clampUpgradeLevel(id, levels ? levels[id] : 0));
  if (arr.every((v) => v === 0)) return "";
  return JSON.stringify(arr);
}

export function unpackUpgradeLevels(raw) {
  const out = defaultUpgradeLevels();
  if (raw === null || raw === undefined || raw === "") return out;
  let parsed = null;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (_) {
    return out;
  }
  if (Array.isArray(parsed)) {
    for (let i = 0; i < UPGRADE_ORDER.length; i++) {
      out[UPGRADE_ORDER[i]] = clampUpgradeLevel(UPGRADE_ORDER[i], parsed[i]);
    }
  } else if (parsed && typeof parsed === "object") {
    for (const id of UPGRADE_ORDER) {
      out[id] = clampUpgradeLevel(id, parsed[id]);
    }
  }
  return out;
}

export function getAutoSellLabel(level) {
  return autoSellLabel(level);
}

/** Retourne le seuil exclusif `chance < maxChance` pour Auto-Sell (`0` si désactivé). */
export function getAutoSellMaxChanceExclusive(activeLevel) {
  const lvl = Math.max(0, Math.min(AUTO_SELL_TIER_IDS.length, Math.floor(Number(activeLevel) || 0)));
  if (lvl <= 0) return 0;
  return getTierMaxChanceExclusive(AUTO_SELL_TIER_IDS[lvl - 1]);
}

/** Teste si une aura fraîchement tirée doit être vendue automatiquement. */
export function shouldAutoSellAura(aura, activeLevel) {
  if (!aura) return false;
  const maxExcl = getAutoSellMaxChanceExclusive(activeLevel);
  return maxExcl > 0 && aura.chance < maxExcl;
}

/** Options dropdown pour régler le niveau actif d'Auto-Sell dans Options. */
export function buildAutoSellOptions(unlockedLevel) {
  const max = clampUpgradeLevel("autosell", unlockedLevel);
  const out = ["Off"];
  for (let i = 1; i <= max; i++) {
    out.push(autoSellLabel(i));
  }
  return out;
}

export function parseAutoSellOption(label, unlockedLevel) {
  const opts = buildAutoSellOptions(unlockedLevel);
  const idx = opts.indexOf(String(label ?? ""));
  return idx >= 0 ? idx : clampUpgradeLevel("autosell", unlockedLevel);
}

/** Libellé d'un palier de taille d'aura (`0` = Normal x1.0, `1..5` = x1.12..x1.6). */
export function getAuraSizeLabel(level) {
  const lvl = clampUpgradeLevel("size", level);
  const val = getUpgradeValue("size", lvl);
  const mult = fmtMult(val);
  return lvl <= 0 ? mult + " (Normal)" : mult + " (LVL " + lvl + ")";
}

/** Options dropdown pour régler la taille active d'aura dans Options. */
export function buildAuraSizeOptions(unlockedLevel) {
  const max = clampUpgradeLevel("size", unlockedLevel);
  const out = [];
  for (let i = 0; i <= max; i++) {
    out.push(getAuraSizeLabel(i));
  }
  return out;
}

export function parseAuraSizeOption(label, unlockedLevel) {
  const opts = buildAuraSizeOptions(unlockedLevel);
  const idx = opts.indexOf(String(label ?? ""));
  return idx >= 0 ? idx : clampUpgradeLevel("size", unlockedLevel);
}

/** Parse l'argument de `/aura size <arg>` parmi les paliers `0..unlockedLevel`. */
export function parseAuraSizeCommandArg(raw, unlockedLevel) {
  const maxLevel = getUpgradeMaxLevel("size");
  const unlocked = clampUpgradeLevel("size", unlockedLevel);
  const cleaned = String(raw ?? "").trim().toLowerCase();
  if (!cleaned) return { ok: false, reason: "empty" };

  if (cleaned === "normal" || cleaned === "default" || cleaned === "base" || cleaned === "reset" || cleaned === "off") {
    return { ok: true, level: 0 };
  }
  if (cleaned === "max") {
    return { ok: true, level: unlocked };
  }

  for (let i = 0; i <= maxLevel; i++) {
    if (getAuraSizeLabel(i).toLowerCase() === cleaned) {
      return i <= unlocked ? { ok: true, level: i } : { ok: false, reason: "locked", requested: i };
    }
  }

  const lvlMatch = cleaned.match(/^(?:lvl|level)\s*(\d+)$/);
  if (lvlMatch) {
    const n = Number(lvlMatch[1]);
    if (!Number.isInteger(n) || n < 0 || n > maxLevel) return { ok: false, reason: "invalid" };
    return n <= unlocked ? { ok: true, level: n } : { ok: false, reason: "locked", requested: n };
  }

  if (/^\d+$/.test(cleaned)) {
    const n = Number(cleaned);
    if (n < 0 || n > maxLevel) return { ok: false, reason: "invalid" };
    return n <= unlocked ? { ok: true, level: n } : { ok: false, reason: "locked", requested: n };
  }

  const multMatch = cleaned.match(/^x?(\d+(?:\.\d+)?)$/);
  if (multMatch) {
    const num = Number(multMatch[1]);
    if (!Number.isFinite(num)) return { ok: false, reason: "invalid" };
    const values = getUpgradeDef("size").values;
    for (let i = 0; i < values.length; i++) {
      if (Math.abs(values[i] - num) < 0.005) {
        return i <= unlocked ? { ok: true, level: i } : { ok: false, reason: "locked", requested: i };
      }
    }
    if (num > values[unlocked]) return { ok: false, reason: "locked" };
  }

  return { ok: false, reason: "invalid" };
}
