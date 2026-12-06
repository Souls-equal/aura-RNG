/* Persistance PlayerDb / LobbyDb et intégration de la Currency API Bloxd.
 *
 * La Currency API (août 2026) permet d'afficher la monnaie sur le HUD natif
 * et de débiter automatiquement les achats dans le Shop (`currency: "money"`).
 * Les anciens soldes stockés dans `playerDb("money")` sont migrés sans perte
 * à la première connexion, et chaque modification met à jour un miroir DB.
 */

import { CURRENCY, DB_KEYS, MUSIC_TRACKS } from "../config.js";
import { AURAS, getAuraByName } from "../data/auras.js";
import {
  clampUpgradeLevel,
  getUpgradeValue,
  packUpgradeLevels,
  unpackUpgradeLevels,
} from "../core/upgrades.js";
import { hasApi, reportError } from "../utils/safe.js";

/** Joueurs pour lesquels `api.setCurrency` est actif dans cette session. */
const currencyActive = new Set();
/** Cache mémoire léger des collections découvertes (évite de re-parser à chaque roll). */
const discoveredCache = new Map();
/** Cache mémoire des soldes pour la synchro post-achat Shop. */
const moneyCache = new Map();
/** Cache mémoire des niveaux d'améliorations (`playerId -> { autoroll, luck, ... }`). */
const upgradesCache = new Map();
/** Cache mémoire du palier actif d'Auto-Sell (`0` = Off, sinon `1..unlocked`). */
const autoSellCapCache = new Map();
/** Cache mémoire du palier actif d'Aura Size (`0` = Normal x1.0, sinon `1..unlocked`). */
const auraSizeLevelCache = new Map();
/** Cache mémoire du filtre chat des drops rares (`true` = caché, `false` = affiché). */
const hideDropChatCache = new Map();
/** Cache des préférences en session. */
const autoRollSet = new Set();
/** Listeners optionnels appelés pour synchroniser les podiums serveur. */
let auraRecordedHook = null;
let moneyChangedHook = null;

export function registerAuraRecordedHook(fn) {
  auraRecordedHook = typeof fn === "function" ? fn : null;
}

export function registerMoneyChangedHook(fn) {
  moneyChangedHook = typeof fn === "function" ? fn : null;
}

function notifyMoneyChanged(playerId, amount) {
  if (!moneyChangedHook) return;
  try { moneyChangedHook(playerId, amount); } catch (_) {}
}

function readPlayerDb(playerId, key, fallback = null) {
  if (!hasApi("getPlayerDbValue")) return fallback;
  try {
    const value = api.getPlayerDbValue(playerId, key);
    return value === null || value === undefined ? fallback : value;
  } catch (error) {
    reportError("getPlayerDbValue:" + key, error);
    return fallback;
  }
}

function writePlayerDb(playerId, key, value) {
  if (!hasApi("setPlayerDbValue")) return false;
  try {
    api.setPlayerDbValue(playerId, key, value);
    return true;
  } catch (error) {
    reportError("setPlayerDbValue:" + key, error);
    return false;
  }
}

function removePlayerDb(playerId, key) {
  if (!hasApi("deletePlayerDbValue")) return false;
  try {
    api.deletePlayerDbValue(playerId, key);
    return true;
  } catch (error) {
    reportError("deletePlayerDbValue:" + key, error);
    return false;
  }
}

export function readLobbyDb(key, fallback = null) {
  if (!hasApi("getLobbyDbValue")) return fallback;
  try {
    const value = api.getLobbyDbValue(key);
    return value === null || value === undefined ? fallback : value;
  } catch (error) {
    reportError("getLobbyDbValue:" + key, error);
    return fallback;
  }
}

export function writeLobbyDb(key, value) {
  if (!hasApi("setLobbyDbValue")) return false;
  try {
    api.setLobbyDbValue(key, value);
    return true;
  } catch (error) {
    reportError("setLobbyDbValue:" + key, error);
    return false;
  }
}

export function removeLobbyDb(key) {
  if (!hasApi("deleteLobbyDbValue")) return false;
  try {
    api.deleteLobbyDbValue(key);
    return true;
  } catch (error) {
    reportError("deleteLobbyDbValue:" + key, error);
    return false;
  }
}

// =========================================================================
// MONNAIE (Bloxd Currency API + migration & repli PlayerDb)
// =========================================================================

export function isNativeCurrencyActive(playerId) {
  return currencyActive.has(playerId);
}

/** Initialise la monnaie d'un joueur à son arrivée (avec migration v1 -> v2). */
export function initPlayerCurrency(playerId) {
  const legacyDb = Math.max(0, Math.floor(Number(readPlayerDb(playerId, DB_KEYS.money, 0)) || 0));
  const alreadyMigrated = readPlayerDb(playerId, DB_KEYS.currencyMigrated, 0) === 1;

  if (hasApi("setCurrency") && hasApi("getCurrencyAmount")) {
    try {
      let existing = api.getCurrencyAmount(playerId, CURRENCY.id);
      let startingAmount = legacyDb;
      if (typeof existing === "number" && Number.isFinite(existing)) {
        startingAmount = alreadyMigrated ? Math.max(0, Math.floor(existing)) : Math.max(existing, legacyDb);
      }
      api.setCurrency(playerId, CURRENCY.id, {
        amount: startingAmount,
        icon: CURRENCY.icon,
        iconColour: CURRENCY.iconColour,
        persistent: true,
      });
      currencyActive.add(playerId);
      moneyCache.set(playerId, startingAmount);
      writePlayerDb(playerId, DB_KEYS.money, startingAmount);
      if (!alreadyMigrated) writePlayerDb(playerId, DB_KEYS.currencyMigrated, 1);
      return startingAmount;
    } catch (error) {
      reportError("initPlayerCurrency", error);
      currencyActive.delete(playerId);
    }
  }

  moneyCache.set(playerId, legacyDb);
  writePlayerDb(playerId, DB_KEYS.money, legacyDb);
  return legacyDb;
}

export function getPlayerMoney(playerId) {
  if (currencyActive.has(playerId) && hasApi("getCurrencyAmount")) {
    try {
      const amt = api.getCurrencyAmount(playerId, CURRENCY.id);
      if (typeof amt === "number" && Number.isFinite(amt)) {
        const clean = Math.max(0, Math.floor(amt));
        moneyCache.set(playerId, clean);
        return clean;
      }
    } catch (error) {
      reportError("getCurrencyAmount", error);
    }
  }
  if (moneyCache.has(playerId)) return moneyCache.get(playerId);
  const stored = Math.max(0, Math.floor(Number(readPlayerDb(playerId, DB_KEYS.money, 0)) || 0));
  moneyCache.set(playerId, stored);
  return stored;
}

export function setPlayerMoney(playerId, amount) {
  const clean = Math.max(0, Math.floor(Number(amount) || 0));
  moneyCache.set(playerId, clean);
  if (currencyActive.has(playerId) && hasApi("setCurrencyAmount")) {
    try {
      api.setCurrencyAmount(playerId, CURRENCY.id, clean);
    } catch (error) {
      reportError("setCurrencyAmount", error);
    }
  }
  writePlayerDb(playerId, DB_KEYS.money, clean);
  notifyMoneyChanged(playerId, clean);
  return clean;
}

export function addPlayerMoney(playerId, delta, trackEarned = true) {
  const diff = Math.trunc(Number(delta) || 0);
  if (diff === 0) return getPlayerMoney(playerId);
  const current = getPlayerMoney(playerId);
  const next = Math.max(0, current + diff);
  const applied = next - current;

  moneyCache.set(playerId, next);
  if (currencyActive.has(playerId) && hasApi("giveCurrencyAmount")) {
    try {
      api.giveCurrencyAmount(playerId, CURRENCY.id, applied);
    } catch (error) {
      reportError("giveCurrencyAmount", error);
      if (hasApi("setCurrencyAmount")) {
        try { api.setCurrencyAmount(playerId, CURRENCY.id, next); } catch (_) {}
      }
    }
  }
  writePlayerDb(playerId, DB_KEYS.money, next);
  notifyMoneyChanged(playerId, next);

  if (trackEarned && applied > 0) {
    const prevEarned = getTotalEarned(playerId);
    writePlayerDb(playerId, DB_KEYS.totalEarned, prevEarned + applied);
  }
  return next;
}

/** Synchronise le miroir DB après une déduction automatique effectuée par le Shop. */
export function syncMoneyAfterShopPurchase(playerId) {
  const current = getPlayerMoney(playerId);
  writePlayerDb(playerId, DB_KEYS.money, current);
  notifyMoneyChanged(playerId, current);
  return current;
}

// =========================================================================
// AURA ÉQUIPÉE & ÉCHELLE VISUELLE
// =========================================================================

export function getEquippedAuraName(playerId) {
  const raw = readPlayerDb(playerId, DB_KEYS.equippedAura, "");
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

export function getEquippedAura(playerId) {
  const name = getEquippedAuraName(playerId);
  return name ? getAuraByName(name) : null;
}

export function setEquippedAura(playerId, auraName) {
  if (!auraName) {
    removePlayerDb(playerId, DB_KEYS.equippedAura);
    return;
  }
  writePlayerDb(playerId, DB_KEYS.equippedAura, auraName);
}

export function getSellSelection(playerId) {
  const raw = readPlayerDb(playerId, DB_KEYS.sellSelected, "");
  return typeof raw === "string" && raw.length > 0 ? raw : null;
}

export function setSellSelection(playerId, auraName) {
  if (!auraName) {
    removePlayerDb(playerId, DB_KEYS.sellSelected);
    return;
  }
  writePlayerDb(playerId, DB_KEYS.sellSelected, auraName);
}

export function getSellMaxTierId(playerId) {
  const raw = readPlayerDb(playerId, DB_KEYS.sellMaxTier, "uncommon");
  return typeof raw === "string" && raw.length > 0 ? raw : "uncommon";
}

export function setSellMaxTierId(playerId, tierId) {
  const clean = typeof tierId === "string" && tierId.length > 0 ? tierId : "uncommon";
  writePlayerDb(playerId, DB_KEYS.sellMaxTier, clean);
  return clean;
}

// =========================================================================
// PRÉFÉRENCES JOUEUR
// =========================================================================

export function isMeshFxEnabled(playerId) {
  const raw = readPlayerDb(playerId, DB_KEYS.meshEnabled, 1);
  return raw !== 0 && raw !== "0";
}

export function setMeshFxEnabled(playerId, enabled) {
  const val = enabled ? 1 : 0;
  writePlayerDb(playerId, DB_KEYS.meshEnabled, val);
  return Boolean(enabled);
}

export function getMusicTrackId(playerId) {
  const raw = readPlayerDb(playerId, DB_KEYS.musicId, "off");
  const found = MUSIC_TRACKS.find((track) => track.id === raw);
  return found ? found.id : "off";
}

export function setMusicTrackId(playerId, trackId) {
  const found = MUSIC_TRACKS.find((track) => track.id === trackId) || MUSIC_TRACKS[0];
  writePlayerDb(playerId, DB_KEYS.musicId, found.id);
  return found;
}

export function isAutoRollEnabled(playerId) {
  return isAutoRollUnlocked(playerId) && autoRollSet.has(playerId);
}

export function setAutoRollEnabled(playerId, enabled) {
  if (enabled && !isAutoRollUnlocked(playerId)) {
    autoRollSet.delete(playerId);
    return false;
  }
  if (enabled) autoRollSet.add(playerId);
  else autoRollSet.delete(playerId);
  writePlayerDb(playerId, DB_KEYS.autoRoll, enabled ? 1 : 0);
  return Boolean(enabled);
}

export function loadAutoRollPreference(playerId) {
  if (!isAutoRollUnlocked(playerId)) {
    autoRollSet.delete(playerId);
    return false;
  }
  const saved = readPlayerDb(playerId, DB_KEYS.autoRoll, 0);
  if (saved === 1 || saved === "1") autoRollSet.add(playerId);
  else autoRollSet.delete(playerId);
  return autoRollSet.has(playerId);
}

// =========================================================================
// AMÉLIORATIONS PERMANENTES (`Upgrades` shop, PlayerDb)
// =========================================================================

export function getUpgradeLevels(playerId) {
  if (!upgradesCache.has(playerId)) {
    const raw = readPlayerDb(playerId, DB_KEYS.upgrades, "");
    upgradesCache.set(playerId, unpackUpgradeLevels(raw));
  }
  return { ...upgradesCache.get(playerId) };
}

export function getUpgradeLevel(playerId, upgradeId) {
  const levels = upgradesCache.get(playerId) || getUpgradeLevels(playerId);
  return clampUpgradeLevel(upgradeId, levels[upgradeId]);
}

export function setUpgradeLevel(playerId, upgradeId, nextLevel) {
  const current = getUpgradeLevels(playerId);
  const prevUnlocked = clampUpgradeLevel(upgradeId, current[upgradeId]);
  const clamped = clampUpgradeLevel(upgradeId, nextLevel);
  current[upgradeId] = clamped;
  upgradesCache.set(playerId, current);
  const packed = packUpgradeLevels(current);
  if (packed) writePlayerDb(playerId, DB_KEYS.upgrades, packed);
  else removePlayerDb(playerId, DB_KEYS.upgrades);
  if (upgradeId === "autoroll" && clamped <= 0) {
    autoRollSet.delete(playerId);
  }
  if (upgradeId === "autosell") {
    const prevCap = getAutoSellActiveLevel(playerId);
    if (clamped <= 0 || clamped > prevCap) {
      setAutoSellActiveLevel(playerId, clamped);
    }
  }
  if (upgradeId === "size") {
    if (clamped <= 0 || clamped > prevUnlocked || clamped < getAuraSizeActiveLevel(playerId)) {
      setAuraSizeActiveLevel(playerId, clamped);
    }
  }
  if (upgradeId === "hidedrops") {
    if (clamped <= 0) {
      hideDropChatCache.delete(playerId);
      removePlayerDb(playerId, DB_KEYS.hideDropChat);
    } else if (prevUnlocked <= 0) {
      setDropChatHidden(playerId, true);
    }
  }
  return clamped;
}

export function isAutoRollUnlocked(playerId) {
  return getUpgradeLevel(playerId, "autoroll") >= 1;
}

export function getAutoRollIntervalMs(playerId) {
  const lvl = getUpgradeLevel(playerId, "autoroll");
  return lvl >= 1 ? getUpgradeValue("autoroll", lvl) : 0;
}

export function getUpgradeLuckMultiplier(playerId) {
  return getUpgradeValue("luck", getUpgradeLevel(playerId, "luck"));
}

export function getGoldMultiplier(playerId) {
  return getUpgradeValue("gold", getUpgradeLevel(playerId, "gold"));
}

export function getAuraSizeMultiplier(playerId) {
  return getUpgradeValue("size", getAuraSizeActiveLevel(playerId));
}

export function getAuraSizeActiveLevel(playerId) {
  const unlocked = getUpgradeLevel(playerId, "size");
  if (unlocked <= 0) return 0;
  if (!auraSizeLevelCache.has(playerId)) {
    const raw = readPlayerDb(playerId, DB_KEYS.auraSizeLevel, null);
    const n = raw === null || raw === "" ? unlocked : Math.floor(Number(raw));
    const clean = Number.isFinite(n) ? Math.max(0, Math.min(unlocked, n)) : unlocked;
    auraSizeLevelCache.set(playerId, clean);
  }
  return Math.min(unlocked, auraSizeLevelCache.get(playerId));
}

export function setAuraSizeActiveLevel(playerId, level) {
  const unlocked = getUpgradeLevel(playerId, "size");
  const n = Math.floor(Number(level) || 0);
  const clean = Math.max(0, Math.min(unlocked, n));
  auraSizeLevelCache.set(playerId, clean);
  if (unlocked > 0) writePlayerDb(playerId, DB_KEYS.auraSizeLevel, clean);
  else removePlayerDb(playerId, DB_KEYS.auraSizeLevel);
  return clean;
}

export function getManualRollSpeedMultiplier(playerId) {
  return getUpgradeValue("rollspeed", getUpgradeLevel(playerId, "rollspeed"));
}

export function getPitySpeedMultiplier(playerId) {
  return getUpgradeValue("pity", getUpgradeLevel(playerId, "pity"));
}

export function getDoubleRollChance(playerId) {
  return getUpgradeValue("double", getUpgradeLevel(playerId, "double"));
}

export function getAutoSellActiveLevel(playerId) {
  const unlocked = getUpgradeLevel(playerId, "autosell");
  if (unlocked <= 0) return 0;
  if (!autoSellCapCache.has(playerId)) {
    const raw = readPlayerDb(playerId, DB_KEYS.autoSellCap, null);
    const n = raw === null || raw === "" ? unlocked : Math.floor(Number(raw));
    const clean = Number.isFinite(n) ? Math.max(0, Math.min(unlocked, n)) : unlocked;
    autoSellCapCache.set(playerId, clean);
  }
  return Math.min(unlocked, autoSellCapCache.get(playerId));
}

export function setAutoSellActiveLevel(playerId, level) {
  const unlocked = getUpgradeLevel(playerId, "autosell");
  const n = Math.floor(Number(level) || 0);
  const clean = Math.max(0, Math.min(unlocked, n));
  autoSellCapCache.set(playerId, clean);
  if (unlocked > 0) writePlayerDb(playerId, DB_KEYS.autoSellCap, clean);
  else removePlayerDb(playerId, DB_KEYS.autoSellCap);
  return clean;
}

export function isHideDropsUnlocked(playerId) {
  return getUpgradeLevel(playerId, "hidedrops") >= 1;
}

/** Retourne `true` si le joueur masque les annonces chat "<player> got <aura>". */
export function isDropChatHidden(playerId) {
  if (!isHideDropsUnlocked(playerId)) return false;
  if (!hideDropChatCache.has(playerId)) {
    const raw = readPlayerDb(playerId, DB_KEYS.hideDropChat, 1);
    hideDropChatCache.set(playerId, raw !== 0 && raw !== "0");
  }
  return hideDropChatCache.get(playerId);
}

export function setDropChatHidden(playerId, hidden) {
  if (!isHideDropsUnlocked(playerId)) {
    hideDropChatCache.delete(playerId);
    removePlayerDb(playerId, DB_KEYS.hideDropChat);
    return false;
  }
  const clean = Boolean(hidden);
  hideDropChatCache.set(playerId, clean);
  writePlayerDb(playerId, DB_KEYS.hideDropChat, clean ? 1 : 0);
  return clean;
}

// =========================================================================
// STATISTIQUES & COLLECTION (INDEX DES AURAS DÉCOUVERTES)
// =========================================================================

export function getTotalRolls(playerId) {
  return Math.max(0, Math.floor(Number(readPlayerDb(playerId, DB_KEYS.totalRolls, 0)) || 0));
}

export function incrementTotalRolls(playerId) {
  const next = getTotalRolls(playerId) + 1;
  writePlayerDb(playerId, DB_KEYS.totalRolls, next);
  return next;
}

export function getTotalEarned(playerId) {
  return Math.max(0, Math.floor(Number(readPlayerDb(playerId, DB_KEYS.totalEarned, 0)) || 0));
}

export function getBestAuraEver(playerId) {
  const name = readPlayerDb(playerId, DB_KEYS.bestName, "");
  if (typeof name === "string" && name) {
    const aura = getAuraByName(name);
    if (aura) return aura;
  }
  return null;
}

export function recordBestAuraIfHigher(playerId, aura) {
  if (!aura) return false;
  const prevChance = Math.max(0, Math.floor(Number(readPlayerDb(playerId, DB_KEYS.bestChance, 0)) || 0));
  let improved = false;
  if (aura.chance > prevChance) {
    writePlayerDb(playerId, DB_KEYS.bestChance, aura.chance);
    writePlayerDb(playerId, DB_KEYS.bestName, aura.name);
    improved = true;
  }
  if (auraRecordedHook) {
    try { auraRecordedHook(playerId, aura, improved); } catch (_) {}
  }
  return improved;
}

/** Charge le set d'index d'auras découvertes (encodé en base36 compact pour la DB). */
function getDiscoveredSet(playerId) {
  if (discoveredCache.has(playerId)) return discoveredCache.get(playerId);
  const raw = readPlayerDb(playerId, DB_KEYS.discovered, "");
  const set = new Set();
  if (typeof raw === "string" && raw.length > 0) {
    const parts = raw.split(",");
    for (let i = 0; i < parts.length; i++) {
      const idx = parseInt(parts[i], 36);
      if (Number.isInteger(idx) && idx >= 0 && idx < AURAS.length) {
        set.add(AURAS[idx].name);
      }
    }
  }
  discoveredCache.set(playerId, set);
  return set;
}

const AURA_INDEX_BY_NAME = Object.fromEntries(AURAS.map((aura, idx) => [aura.name, idx]));

function persistDiscoveredSet(playerId, set) {
  const codes = [];
  for (const name of set) {
    const idx = AURA_INDEX_BY_NAME[name];
    if (idx !== undefined) codes.push(idx.toString(36));
  }
  writePlayerDb(playerId, DB_KEYS.discovered, codes.join(","));
}

/** Marque une aura comme découverte. Retourne `true` si c'est une NOUVELLE découverte. */
export function markAuraDiscovered(playerId, aura) {
  if (!aura) return false;
  const set = getDiscoveredSet(playerId);
  if (set.has(aura.name)) return false;
  set.add(aura.name);
  persistDiscoveredSet(playerId, set);
  return true;
}

export function getDiscoveredCount(playerId) {
  return getDiscoveredSet(playerId).size;
}

export function getPlayerStats(playerId) {
  return {
    money: getPlayerMoney(playerId),
    totalRolls: getTotalRolls(playerId),
    totalEarned: getTotalEarned(playerId),
    bestEver: getBestAuraEver(playerId),
    discoveredCount: getDiscoveredCount(playerId),
    totalAuras: AURAS.length,
    meshFx: isMeshFxEnabled(playerId),
    musicId: getMusicTrackId(playerId),
    autoRoll: isAutoRollEnabled(playerId),
    autoRollUnlocked: isAutoRollUnlocked(playerId),
    autoRollIntervalMs: getAutoRollIntervalMs(playerId),
    autoSellUnlocked: getUpgradeLevel(playerId, "autosell"),
    autoSellActive: getAutoSellActiveLevel(playerId),
    auraSizeUnlocked: getUpgradeLevel(playerId, "size"),
    auraSizeActive: getAuraSizeActiveLevel(playerId),
    hideDropsUnlocked: isHideDropsUnlocked(playerId),
    dropChatHidden: isDropChatHidden(playerId),
    upgrades: getUpgradeLevels(playerId),
  };
}

/** Sauvegarde les données mémoire d'un joueur lors de `doPeriodicSave` ou départ. */
export function flushPlayer(playerId) {
  if (moneyCache.has(playerId)) {
    writePlayerDb(playerId, DB_KEYS.money, getPlayerMoney(playerId));
  }
  if (discoveredCache.has(playerId)) {
    persistDiscoveredSet(playerId, discoveredCache.get(playerId));
  }
}

export function forgetPlayer(playerId) {
  flushPlayer(playerId);
  currencyActive.delete(playerId);
  discoveredCache.delete(playerId);
  moneyCache.delete(playerId);
  upgradesCache.delete(playerId);
  autoSellCapCache.delete(playerId);
  auraSizeLevelCache.delete(playerId);
  hideDropChatCache.delete(playerId);
  autoRollSet.delete(playerId);
}
