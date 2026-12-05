/* Lecture et manipulation fiables de l'inventaire joueur.
 *
 * Corrige deux bugs critiques de l'ancien code :
 *   1. Le scan cumulait mal (`counts[name] = item.amount` au lieu de `+=`)
 *      et prenait 92 ticks (4.6 s) avec `S.sleep(2)` par slot. Il est désormais
 *      instantané grâce aux limites runtime augmentées (avec garde `isNearInterrupt`).
 *   2. La vente appelait `api.removeItemName(playerId, item.name, amount)`, qui
 *      pouvait supprimer une AUTRE aura partageant le même bloc ou retirer
 *      plusieurs fois la quantité. On modifie désormais le slot EXACT via
 *      `api.setItemSlot`.
 */

import { RNG_CONFIG } from "../config.js";
import { getAuraByName } from "../data/auras.js";
import { buildAuraItemAttributes, parseAuraFromItem } from "../core/inventory.js";
import { getAuraSellValue, getEffectiveSellValue } from "../core/pricing.js";
import { hasApi, isNearInterrupt, reportError } from "../utils/safe.js";

/** Cache mémoire du dernier scan par joueur. */
const summaryCache = new Map();

/** Scanne l'inventaire complet du joueur et retourne `{ counts, slotsByAura, rarest, totalCount, totalValue, partial }`. */
export function scanPlayerAuras(playerId, allowInterrupt = false) {
  const counts = {};
  const slotsByAura = {};
  let rarest = null;
  let totalCount = 0;
  let totalValue = 0;
  let partial = false;

  if (!hasApi("getItemSlot")) {
    const empty = { counts, slotsByAura, rarest, totalCount, totalValue, partial };
    summaryCache.set(playerId, empty);
    return empty;
  }

  for (let slot = 0; slot < RNG_CONFIG.inventorySlots; slot++) {
    if (allowInterrupt && slot > 0 && slot % 16 === 0 && isNearInterrupt()) {
      partial = true;
      break;
    }
    let item = null;
    try {
      item = api.getItemSlot(playerId, slot);
    } catch (error) {
      reportError("getItemSlot", error);
      continue;
    }
    if (!item) continue;

    const aura = parseAuraFromItem(item);
    if (!aura) continue;

    const amt = typeof item.amount === "number" && item.amount > 0 ? Math.floor(item.amount) : 1;
    counts[aura.name] = (counts[aura.name] || 0) + amt;
    if (!slotsByAura[aura.name]) slotsByAura[aura.name] = [];
    slotsByAura[aura.name].push({ slot, item, amount: amt });
    totalCount += amt;
    totalValue += amt * getAuraSellValue(aura);

    if (!rarest || aura.chance > rarest.chance) {
      rarest = aura;
    }
  }

  const summary = { counts, slotsByAura, rarest, totalCount, totalValue, partial };
  if (!partial) {
    summaryCache.set(playerId, summary);
  }
  return summary;
}

export function getCachedSummary(playerId) {
  return summaryCache.get(playerId) || scanPlayerAuras(playerId, false);
}

export function getRarestCachedAura(playerId) {
  return getCachedSummary(playerId).rarest;
}

export function forgetInventoryCache(playerId) {
  summaryCache.delete(playerId);
}

/** Donne `amount` exemplaires d'une aura dans l'inventaire du joueur.
 *  Retourne la quantité effectivement ajoutée (0 si inventaire plein).
 */
export function giveAuraItem(playerId, aura, amount = 1) {
  if (!playerId || !aura || !hasApi("giveItem")) return 0;
  const qty = Math.max(1, Math.floor(Number(amount) || 1));
  try {
    const added = api.giveItem(playerId, aura.block, qty, buildAuraItemAttributes(aura));
    return typeof added === "number" ? added : qty;
  } catch (error) {
    reportError("giveAuraItem:" + aura.name, error);
    return 0;
  }
}

/** Durée avant despawn d'une aura lâchée au sol (5 minutes, valeur standard Bloxd). */
const DROP_DESPAWN_MS = 300_000;

/** Lâche `amount` exemplaires d'une aura au sol aux pieds du joueur.
 *  `mergeItems = false` garantit qu'une aura ne fusionne jamais par erreur avec
 *  une autre aura partageant le même bloc. Retourne la quantité lâchée.
 */
export function dropAuraItem(playerId, aura, amount = 1) {
  if (!playerId || !aura || !hasApi("createItemDrop") || !hasApi("getPosition")) return 0;
  const qty = Math.max(1, Math.floor(Number(amount) || 1));
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (error) {
    reportError("dropAuraItem:pos", error);
    return 0;
  }
  if (!Array.isArray(pos) || pos.length < 3) return 0;
  try {
    const dropId = api.createItemDrop(
      pos[0],
      pos[1] + 0.45,
      pos[2],
      aura.block,
      qty,
      false,
      buildAuraItemAttributes(aura),
      DROP_DESPAWN_MS,
      playerId,
    );
    return dropId !== null && dropId !== undefined ? qty : 0;
  } catch (error) {
    reportError("dropAuraItem:" + aura.name, error);
    return 0;
  }
}

/** Donne `amount` exemplaires dans l'inventaire et droppe automatiquement le
 *  surplus au sol si l'inventaire est plein.
 *  Retourne `{ added, dropped, total, remaining }`.
 */
export function giveOrDropAuraItem(playerId, aura, amount = 1) {
  const qty = Math.max(1, Math.floor(Number(amount) || 1));
  const added = Math.min(qty, Math.max(0, giveAuraItem(playerId, aura, qty)));
  let dropped = 0;
  if (added < qty) {
    dropped = dropAuraItem(playerId, aura, qty - added);
  }
  const total = added + dropped;
  return { added, dropped, total, remaining: qty - total };
}

/** Vérifie rapidement si le joueur peut recevoir au moins 1 item de cette aura. */
export function canReceiveAura(playerId, aura) {
  if (!aura) return false;
  if (hasApi("getInventoryFreeSlotCount")) {
    try {
      if (api.getInventoryFreeSlotCount(playerId) > 0) return true;
    } catch (_) {}
  } else if (hasApi("inventoryIsFull")) {
    try {
      if (!api.inventoryIsFull(playerId)) return true;
    } catch (_) {}
  }
  // Sinon, vérifie s'il existe une pile non pleine de la même aura (< 999).
  const summary = scanPlayerAuras(playerId, false);
  const entries = summary.slotsByAura[aura.name];
  if (entries) {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].amount < 999) return true;
    }
  }
  return false;
}

/** Retire exactement jusqu'à `requestedAmount` exemplaires d'une aura précise
 *  via `api.setItemSlot`. Retourne la quantité réellement retirée.
 */
export function removeExactAuraAmount(playerId, auraName, requestedAmount) {
  const aura = getAuraByName(auraName);
  const target = Math.max(0, Math.floor(Number(requestedAmount) || 0));
  if (!aura || target <= 0 || !hasApi("getItemSlot") || !hasApi("setItemSlot")) return 0;

  let remaining = target;
  let removed = 0;

  // Parcourt de la fin vers le début afin de préserver les slots hotbar si possible.
  for (let slot = RNG_CONFIG.inventorySlots - 1; slot >= 0 && remaining > 0; slot--) {
    let item = null;
    try {
      item = api.getItemSlot(playerId, slot);
    } catch (_) {
      continue;
    }
    if (!item) continue;
    const found = parseAuraFromItem(item);
    if (!found || found.name !== aura.name) continue;

    const stackAmt = typeof item.amount === "number" && item.amount > 0 ? Math.floor(item.amount) : 1;
    const take = Math.min(stackAmt, remaining);
    const left = stackAmt - take;

    try {
      if (left > 0) {
        api.setItemSlot(playerId, slot, item.name, left, item.attributes, true);
      } else {
        api.setItemSlot(playerId, slot, "Air", null, undefined, true);
      }
      remaining -= take;
      removed += take;
    } catch (error) {
      reportError("setItemSlot:removeAura", error);
      break;
    }
  }

  if (removed > 0) {
    scanPlayerAuras(playerId, false);
  }
  return removed;
}

/** Vend tous les doublons en gardant exactement 1 exemplaire de chaque aura.
 *  Retourne `{ soldCount, totalEarned, soldTypes }`.
 */
export function removeDuplicateAuras(playerId, goldMultiplier = 1) {
  const summary = scanPlayerAuras(playerId, false);
  let soldCount = 0;
  let totalEarned = 0;
  let soldTypes = 0;

  for (const auraName of Object.keys(summary.counts)) {
    const qty = summary.counts[auraName];
    if (qty <= 1) continue;
    const aura = getAuraByName(auraName);
    if (!aura) continue;
    const removed = removeExactAuraAmount(playerId, auraName, qty - 1);
    if (removed > 0) {
      soldCount += removed;
      totalEarned += removed * getEffectiveSellValue(aura, goldMultiplier);
      soldTypes++;
    }
  }

  return { soldCount, totalEarned, soldTypes };
}

/** Vend toutes les auras dont `chance < maxChanceExclusive`, en protégeant
 *  1 exemplaire de l'aura actuellement équipée si `protectedAuraName` est fourni.
 */
export function removeAurasBelowChance(playerId, maxChanceExclusive, protectedAuraName = null, goldMultiplier = 1) {
  const summary = scanPlayerAuras(playerId, false);
  let soldCount = 0;
  let totalEarned = 0;
  let soldTypes = 0;

  for (const auraName of Object.keys(summary.counts)) {
    const aura = getAuraByName(auraName);
    if (!aura || aura.chance >= maxChanceExclusive) continue;
    const keep = protectedAuraName && aura.name === protectedAuraName ? 1 : 0;
    const toSell = summary.counts[auraName] - keep;
    if (toSell <= 0) continue;
    const removed = removeExactAuraAmount(playerId, auraName, toSell);
    if (removed > 0) {
      soldCount += removed;
      totalEarned += removed * getEffectiveSellValue(aura, goldMultiplier);
      soldTypes++;
    }
  }

  return { soldCount, totalEarned, soldTypes };
}
