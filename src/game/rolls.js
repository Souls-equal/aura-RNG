/* Gestion des tirages (RNG), file de rolls, auto-roll et équipement d'auras. */

import { PALETTE, RNG_CONFIG } from "../config.js";
import { AURAS } from "../data/auras.js";
import { getTierById } from "../data/tiers.js";
import { parseAuraFromItem } from "../core/inventory.js";
import { getEffectiveSellValue } from "../core/pricing.js";
import { computeRollCooldownMs, nextLuckStacks, rollAura } from "../core/rng.js";
import { getUpgradeCost, shouldAutoSellAura } from "../core/upgrades.js";
import { formatChance, formatNumber } from "../utils/format.js";
import { getNow, getOnlinePlayers, hasApi } from "../utils/safe.js";
import { bold, icon, sendError, sendInfo, sendSuccess, sendWarn, t, tag } from "../utils/text.js";
import { clearPlayerAuraMeshes, playRollCelebration, syncPlayerAuraMeshes } from "./auraShapes.js";
import * as events from "./events.js";
import * as hud from "./hud.js";
import * as market from "./market.js";
import * as inv from "./playerInventory.js";
import * as store from "./store.js";

/** Stacks de Luck (pity) en mémoire par joueur. */
const luckStacks = new Map();
/** File de demandes de roll en attente par joueur (compteur borné). */
const queuedRolls = new Map();
/** Horodatage ms du prochain roll autorisé par joueur. */
const nextRollAt = new Map();
/** Anti-spam avertissement inventaire plein (ms). */
const lastFullWarnAt = new Map();

export function getPlayerLuckStacks(playerId) {
  return luckStacks.get(playerId) || 0;
}

export function setPlayerLuckStacks(playerId, value) {
  luckStacks.set(playerId, Math.max(0, Math.min(RNG_CONFIG.maxLuckStacks, Number(value) || 0)));
}

/** Met en file une demande de roll pour un joueur. */
export function enqueueRoll(playerId) {
  if (!playerId) return false;
  const current = queuedRolls.get(playerId) || 0;
  if (current >= RNG_CONFIG.maxQueuePerPlayer) return false;
  queuedRolls.set(playerId, current + 1);
  return true;
}

/** Rafraîchit le HUD complet + leaderboard d'un joueur. */
export function refreshPlayerUi(playerId) {
  if (!playerId) return;
  const equippedAura = store.getEquippedAura(playerId);
  const summary = inv.getCachedSummary(playerId);
  const bestEver = store.getBestAuraEver(playerId);
  const rarestDisplay = summary.rarest || bestEver;
  const money = store.getPlayerMoney(playerId);
  const totalRolls = store.getTotalRolls(playerId);
  const discoveredCount = store.getDiscoveredCount(playerId);

  hud.updatePlayerHud(playerId, {
    equippedAura,
    rarestAura: rarestDisplay,
    money,
    luckStacks: getPlayerLuckStacks(playerId),
    upgradeLuckMultiplier: store.getUpgradeLuckMultiplier(playerId),
    autoRoll: store.isAutoRollEnabled(playerId),
    activeEvent: events.getActiveEvent(),
    eventSecondsLeft: events.getEventSecondsLeft(),
    eventDurationSec: events.getEventDurationSeconds(),
    marketSecondsLeft: market.getMarketSecondsLeft(),
    marketDurationSec: market.getMarketDurationSeconds(),
    discoveredCount,
    totalAuras: AURAS.length,
    totalRolls,
  });

  hud.updatePlayerLeaderboard(playerId, bestEver || summary.rarest, money, totalRolls);
}

/** Rafraîchit les effets 3D attachés + nametag d'un joueur. */
export function refreshPlayerVisuals(playerId) {
  const aura = store.getEquippedAura(playerId);
  const meshEnabled = store.isMeshFxEnabled(playerId);
  const sizeMult = store.getAuraSizeMultiplier(playerId);
  syncPlayerAuraMeshes(playerId, aura, meshEnabled, sizeMult);
  hud.updatePlayerNameTag(playerId, aura);
}

function executeSingleRoll(playerId, rng, isBonus) {
  const currentLuck = getPlayerLuckStacks(playerId);
  const activeEvent = events.getActiveEvent();
  const eventLuck = events.getEventLuckMultiplier();
  const upgLuck = store.getUpgradeLuckMultiplier(playerId);
  const goldMult = store.getGoldMultiplier(playerId);
  const pitySpeed = store.getPitySpeedMultiplier(playerId);
  const rolled = rollAura(currentLuck, eventLuck, rng, AURAS, upgLuck);

  const autoSellCap = store.getAutoSellActiveLevel(playerId);
  const autoSell = shouldAutoSellAura(rolled, autoSellCap);
  let autoSoldCoins = 0;

  if (autoSell) {
    autoSoldCoins = getEffectiveSellValue(rolled, goldMult);
    store.addPlayerMoney(playerId, autoSoldCoins, true);
  } else {
    const delivery = inv.giveOrDropAuraItem(playerId, rolled, 1);
    if (delivery.total <= 0) {
      const now = getNow();
      if (now - (lastFullWarnAt.get(playerId) || 0) >= 4000) {
        lastFullWarnAt.set(playerId, now);
        sendWarn(playerId, [
          t("Your bag is full! Sell auras at ", PALETTE.warn),
          bold("Aura Broker", PALETTE.gold),
          t(" or in the ", PALETTE.warn),
          bold("Sell", PALETTE.gold),
          t(" shop.", PALETTE.warn),
        ]);
        hud.playSound(playerId, "beep", 0.45, 0.7);
      }
      return null;
    }

    if (delivery.dropped > 0) {
      const now = getNow();
      // Prévient toujours pour les drops >= 1/50, sinon anti-spam toutes les 4 s
      if (rolled.chance >= 50 || now - (lastFullWarnAt.get(playerId) || 0) >= 4000) {
        lastFullWarnAt.set(playerId, now);
        sendWarn(playerId, [
          t("Bag full! Dropped ", PALETTE.warn),
          icon(rolled.block),
          t(" ", PALETTE.text),
          bold(rolled.name, rolled.nameColor),
          t(" on the ground.", PALETTE.warn),
        ]);
      }
    }
  }

  // Met à jour luck, stats & collection (même si vendue automatiquement)
  const updatedLuck = nextLuckStacks(currentLuck, rolled, eventLuck, pitySpeed);
  luckStacks.set(playerId, updatedLuck);
  store.incrementTotalRolls(playerId);
  const isNew = store.markAuraDiscovered(playerId, rolled);
  store.recordBestAuraIfHigher(playerId, rolled);
  if (!autoSell) inv.scanPlayerAuras(playerId, false);

  // Feedback visuel, sonore et célébration
  hud.showRollFeedback(playerId, rolled, isNew, updatedLuck, activeEvent, {
    upgradeLuckMultiplier: upgLuck,
    goldMultiplier: goldMult,
    autoSoldCoins,
    isBonus,
  });
  if (rolled.chance >= 50 && !autoSell) {
    playRollCelebration(playerId, rolled);
  }

  return rolled;
}

/** Exécute un roll complet pour un joueur (inclut Auto-Sell et chance de Double Roll).
 *  Si l'inventaire est plein et non auto-vendu, l'aura tirée est droppée au sol. */
export function processRoll(playerId, rng = Math.random) {
  if (!playerId) return null;

  const rolled = executeSingleRoll(playerId, rng, false);
  if (!rolled) return null;

  // Chance de tirage bonus gratuit (upgrade `Double Roll`)
  const doubleChance = store.getDoubleRollChance(playerId);
  if (doubleChance > 0 && rng() < doubleChance) {
    executeSingleRoll(playerId, rng, true);
  }

  // Barre de recharge discrète
  const totalSpeed = events.getEventRollSpeedMultiplier() * store.getManualRollSpeedMultiplier(playerId);
  const cooldownMs = computeRollCooldownMs(totalSpeed, 150);
  if (cooldownMs >= 220 && hasApi("initiateMiddleScreenBar") && !store.isAutoRollEnabled(playerId)) {
    try {
      api.initiateMiddleScreenBar(playerId, cooldownMs, true);
    } catch (_) {}
  }

  refreshPlayerUi(playerId);
  return rolled;
}

/** Traite la file de rolls + l'auto-roll à chaque tick (borné par `maxRollsPerTick`). */
export function tickRolls() {
  const now = getNow();
  const eventSpeed = events.getEventRollSpeedMultiplier();
  let processed = 0;

  for (const playerId of getOnlinePlayers()) {
    if (processed >= RNG_CONFIG.maxRollsPerTick) break;
    const dueAt = nextRollAt.get(playerId) || 0;
    if (now < dueAt) continue;

    const manualCooldownMs = computeRollCooldownMs(eventSpeed * store.getManualRollSpeedMultiplier(playerId), 150);
    const pending = queuedRolls.get(playerId) || 0;
    if (pending > 0) {
      queuedRolls.set(playerId, pending - 1);
      processRoll(playerId);
      nextRollAt.set(playerId, now + manualCooldownMs);
      processed++;
      continue;
    }

    if (store.isAutoRollEnabled(playerId)) {
      const baseAutoMs = store.getAutoRollIntervalMs(playerId) || RNG_CONFIG.autoRollIntervalMs;
      const autoCooldownMs = Math.max(manualCooldownMs, Math.round(baseAutoMs / eventSpeed));
      const result = processRoll(playerId);
      nextRollAt.set(playerId, now + (result ? autoCooldownMs : 2000));
      processed++;
    }
  }
}

/** Équipe l'aura tenue en main par le joueur. */
export function tryEquipHeldAura(playerId, verboseIfInvalid = false) {
  if (!playerId || !hasApi("getHeldItem")) return false;
  let held = null;
  try {
    held = api.getHeldItem(playerId);
  } catch (_) {
    return false;
  }
  const aura = parseAuraFromItem(held);
  if (!aura) {
    if (verboseIfInvalid) {
      sendError(playerId, [t("Hold an aura first, then Sneak + Click to wear it.", PALETTE.soft)]);
    }
    return false;
  }

  store.setEquippedAura(playerId, aura.name);
  store.markAuraDiscovered(playerId, aura);
  store.recordBestAuraIfHigher(playerId, aura);
  refreshPlayerVisuals(playerId);
  refreshPlayerUi(playerId);

  const tier = getTierById(aura.tier);
  hud.playSound(playerId, "equip_leather1", 0.65, 1.1);
  sendSuccess(playerId, [
    t("Now wearing ", PALETTE.soft),
    icon(aura.block),
    t(" ", PALETTE.text),
    bold(aura.name, aura.nameColor),
    t(" ", PALETTE.text),
    ...tag(tier.label, tier.color),
    t(" (" + formatChance(aura.chance) + ")", PALETTE.soft),
  ]);
  return true;
}

/** Déséquipe l'aura actuelle du joueur. */
export function unequipAura(playerId, fromShop = false) {
  const prev = store.getEquippedAura(playerId);
  if (!prev) return false;
  store.setEquippedAura(playerId, null);
  clearPlayerAuraMeshes(playerId);
  hud.updatePlayerNameTag(playerId, null);
  refreshPlayerUi(playerId);
  if (fromShop) {
    hud.sendShopBanner(playerId, [icon("fa-solid fa-check", PALETTE.success), t(" Took off " + prev.name + ".", PALETTE.soft)]);
  } else {
    sendInfo(playerId, [t("Took off ", PALETTE.soft), bold(prev.name, prev.nameColor), t(".", PALETTE.soft)]);
  }
  return true;
}

/** Bascule l'Auto-Roll d'un joueur (verrouillé tant que non acheté dans Upgrades). */
export function toggleAutoRoll(playerId) {
  if (!store.isAutoRollUnlocked(playerId)) {
    const unlockCost = getUpgradeCost("autoroll", 0) || 500;
    hud.playSound(playerId, "beep", 0.45, 0.8);
    sendWarn(playerId, [
      icon("fa-solid fa-lock", PALETTE.warn),
      t(" Auto-Roll is locked! Buy it in the ", PALETTE.warn),
      bold("Upgrades", PALETTE.gold),
      t(" shop (" + formatNumber(unlockCost) + " Coins).", PALETTE.warn),
    ]);
    return false;
  }
  const next = !store.isAutoRollEnabled(playerId);
  store.setAutoRollEnabled(playerId, next);
  hud.playSound(playerId, "phoneTap", 0.5, next ? 1.2 : 0.85);
  sendInfo(playerId, [
    icon("fa-solid fa-arrows-rotate", next ? PALETTE.success : PALETTE.muted),
    t(" Auto-Roll: ", PALETTE.soft),
    bold(next ? "ON" : "OFF", next ? PALETTE.success : PALETTE.muted),
  ]);
  refreshPlayerUi(playerId);
  return next;
}

export function forgetPlayerRolls(playerId) {
  luckStacks.delete(playerId);
  queuedRolls.delete(playerId);
  nextRollAt.delete(playerId);
  lastFullWarnAt.delete(playerId);
}

export function resetRollStateForTest() {
  luckStacks.clear();
  queuedRolls.clear();
  nextRollAt.clear();
  lastFullWarnAt.clear();
}
