/* Gestion des tirages (RNG), file de rolls, auto-roll et équipement d'auras. */

import { PALETTE, RNG_CONFIG } from "../config.js";
import { AURAS } from "../data/auras.js";
import { getTierById } from "../data/tiers.js";
import { parseAuraFromItem } from "../core/inventory.js";
import { computeRollCooldownMs, nextLuckStacks, rollAura } from "../core/rng.js";
import { formatChance } from "../utils/format.js";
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
  syncPlayerAuraMeshes(playerId, aura, meshEnabled);
  hud.updatePlayerNameTag(playerId, aura);
}

/** Exécute un roll complet pour un joueur. */
export function processRoll(playerId, rng = Math.random) {
  if (!playerId) return null;

  // Vérifie si l'inventaire a au moins un emplacement libre (évite de perdre un drop)
  let hasFreeSlot = true;
  if (hasApi("getInventoryFreeSlotCount")) {
    try {
      hasFreeSlot = api.getInventoryFreeSlotCount(playerId) > 0;
    } catch (_) {}
  } else if (hasApi("inventoryIsFull")) {
    try {
      hasFreeSlot = !api.inventoryIsFull(playerId);
    } catch (_) {}
  }

  const currentLuck = getPlayerLuckStacks(playerId);
  const activeEvent = events.getActiveEvent();
  const eventLuck = events.getEventLuckMultiplier();
  const rolled = rollAura(currentLuck, eventLuck, rng);

  if (!hasFreeSlot && !inv.canReceiveAura(playerId, rolled)) {
    const now = getNow();
    if (now - (lastFullWarnAt.get(playerId) || 0) >= 4000) {
      lastFullWarnAt.set(playerId, now);
      sendWarn(playerId, [
        t("Your inventory is full! Visit ", PALETTE.warn),
        bold("Aura Broker", PALETTE.gold),
        t(" or open ", PALETTE.warn),
        bold("Sell", PALETTE.gold),
        t(" in the Shop to clear space.", PALETTE.warn),
      ]);
      hud.playSound(playerId, "beep", 0.45, 0.7);
    }
    return null;
  }

  const added = inv.giveAuraItem(playerId, rolled, 1);
  if (added <= 0) {
    const now = getNow();
    if (now - (lastFullWarnAt.get(playerId) || 0) >= 4000) {
      lastFullWarnAt.set(playerId, now);
      sendWarn(playerId, [t("Inventory full — sell duplicate auras to keep rolling.", PALETTE.warn)]);
    }
    return null;
  }

  // Met à jour luck, stats & collection
  const updatedLuck = nextLuckStacks(currentLuck, rolled, eventLuck);
  luckStacks.set(playerId, updatedLuck);
  store.incrementTotalRolls(playerId);
  const isNew = store.markAuraDiscovered(playerId, rolled);
  store.recordBestAuraIfHigher(playerId, rolled);
  inv.scanPlayerAuras(playerId, false);

  // Feedback visuel, sonore et célébration
  hud.showRollFeedback(playerId, rolled, isNew, updatedLuck, activeEvent);
  if (rolled.chance >= 50) {
    playRollCelebration(playerId, rolled);
  }

  // Barre de recharge discrète
  const cooldownMs = computeRollCooldownMs(events.getEventRollSpeedMultiplier());
  if (cooldownMs >= 250 && hasApi("initiateMiddleScreenBar") && !store.isAutoRollEnabled(playerId)) {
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
  const cooldownMs = computeRollCooldownMs(events.getEventRollSpeedMultiplier());
  const autoCooldownMs = Math.max(cooldownMs, Math.round(RNG_CONFIG.autoRollIntervalMs / events.getEventRollSpeedMultiplier()));
  let processed = 0;

  for (const playerId of getOnlinePlayers()) {
    if (processed >= RNG_CONFIG.maxRollsPerTick) break;
    const dueAt = nextRollAt.get(playerId) || 0;
    if (now < dueAt) continue;

    const pending = queuedRolls.get(playerId) || 0;
    if (pending > 0) {
      queuedRolls.set(playerId, pending - 1);
      processRoll(playerId);
      nextRollAt.set(playerId, now + cooldownMs);
      processed++;
      continue;
    }

    if (store.isAutoRollEnabled(playerId)) {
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
      sendError(playerId, [t("Hold an aura block in your hand first, then press ", PALETTE.soft), bold("[F]", PALETTE.text), t(" or sneak + click.", PALETTE.soft)]);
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
    t("Equipped ", PALETTE.soft),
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
    hud.sendShopBanner(playerId, [icon("fa-solid fa-check", PALETTE.success), t(" Unequipped " + prev.name + ".", PALETTE.soft)]);
  } else {
    sendInfo(playerId, [t("Unequipped ", PALETTE.soft), bold(prev.name, prev.nameColor), t(".", PALETTE.soft)]);
  }
  return true;
}

/** Bascule l'Auto-Roll d'un joueur. */
export function toggleAutoRoll(playerId) {
  const next = !store.isAutoRollEnabled(playerId);
  store.setAutoRollEnabled(playerId, next);
  hud.playSound(playerId, "phoneTap", 0.5, next ? 1.2 : 0.85);
  sendInfo(playerId, [
    icon("fa-solid fa-arrows-rotate", next ? PALETTE.success : PALETTE.muted),
    t(" Auto-Roll ", PALETTE.soft),
    bold(next ? "ENABLED" : "DISABLED", next ? PALETTE.success : PALETTE.muted),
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
