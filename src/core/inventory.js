/* Construction et lecture pures des items d'aura dans l'inventaire.
 *
 * Compatibilité ascendante garantie :
 *   - Nouveau format : `customAttributes.auraName` (+ nom lisible avec virgules)
 *   - Ancien format  : `customDisplayName: "Aura Earth (1/2)"` sans `customAttributes`
 */

import { getAuraByName } from "../data/auras.js";
import { getAuraSellValue } from "./pricing.js";
import { formatChanceShort, formatNumber } from "../utils/format.js";
import { toPlainText } from "../utils/text.js";

const LEGACY_DISPLAY_RE = /^Aura\s+(.+?)(?:\s*\(1\/[\d,]+\))?$/;

/** Crée les `ItemAttributes` stockés sur un item d'aura donné au joueur. */
export function buildAuraItemAttributes(aura) {
  const sellVal = getAuraSellValue(aura);
  return {
    customDisplayName: `Aura ${aura.name} (${formatChanceShort(aura.chance)})`,
    customDescription: `${aura.tierLabel} | Value: ${formatNumber(sellVal)} Coins | Sneak + click or press F to equip`,
    customAttributes: {
      isAura: true,
      auraName: aura.name,
      auraChance: aura.chance,
      auraTier: aura.tier,
    },
  };
}

/** Extrait l'aura associée à un `InvenItem`, ou `null` si ce n'est pas une aura. */
export function parseAuraFromItem(item) {
  if (!item || !item.attributes) return null;
  const attrs = item.attributes;

  if (attrs.customAttributes && typeof attrs.customAttributes.auraName === "string") {
    const byAttr = getAuraByName(attrs.customAttributes.auraName);
    if (byAttr) return byAttr;
  }

  const rawDisplay = attrs.customDisplayName;
  const displayName = typeof rawDisplay === "string" ? rawDisplay : toPlainText(rawDisplay);
  if (!displayName || !displayName.startsWith("Aura ")) return null;
  const match = displayName.match(LEGACY_DISPLAY_RE);
  if (!match) return null;
  return getAuraByName(match[1]);
}

/** Retourne vrai si l'item est une aura (évite de le poser comme un bloc normal). */
export function isAuraItem(item) {
  return parseAuraFromItem(item) !== null;
}

/** Construit les options de quantité propres pour un dropdown de vente. */
export function buildQuantityOptions(maxQty) {
  const max = Math.max(0, Math.floor(Number(maxQty) || 0));
  if (max <= 0) return ["0"];
  const presets = [1, 2, 3, 5, 10, 25, 50, 100];
  const list = presets.filter((n) => n < max).map(String);
  list.push(`All (${max})`);
  return list;
}

/** Parse la sélection d'un dropdown de quantité (`"5"` ou `"All (12)"`). */
export function parseQuantityInput(raw, maxQty) {
  const max = Math.max(0, Math.floor(Number(maxQty) || 0));
  if (max <= 0) return 0;
  if (typeof raw !== "string" || !raw.trim()) return 1;
  const trimmed = raw.trim();
  if (trimmed.toLowerCase().startsWith("all")) return max;
  const parsed = parseInt(trimmed, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(max, parsed);
}
