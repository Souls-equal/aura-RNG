/* Formules de valorisation des auras (vente & achat).
 *
 * Vente :
 *   sell = max(2, round(4 * chance ^ 0.85))
 *   - Strictement croissante avec la rareté ;
 *   - Récompense bien les doublons Common / Uncommon dès le début ;
 *   - Évite l'hyper-inflation sur les raretés 1/10M – 1/100M.
 *
 * Achat (Aura Market périodique) :
 *   buy = roundNice(sell * 3.2)
 *   - Toujours strictement supérieur à sell (aucun exploit d'achat/revente).
 *
 * Chaque aura peut aussi définir `valueOverride` pour un prix de vente fixe.
 */

import { PRICING_CONFIG } from "../config.js";

/** Arrondit un prix d'achat vers le haut à une valeur propre et lisible. */
export function roundNicePrice(raw) {
  const n = Math.ceil(Number(raw) || 0);
  if (n <= 100) return Math.ceil(n / 5) * 5;
  if (n <= 1_000) return Math.ceil(n / 25) * 25;
  if (n <= 10_000) return Math.ceil(n / 100) * 100;
  if (n <= 100_000) return Math.ceil(n / 500) * 500;
  if (n <= 1_000_000) return Math.ceil(n / 5_000) * 5_000;
  return Math.ceil(n / 25_000) * 25_000;
}

/** Valeur de vente unitaire d'une aura (en Coins). */
export function getAuraSellValue(aura) {
  if (!aura) return 0;
  if (typeof aura.valueOverride === "number" && aura.valueOverride > 0) {
    return Math.round(aura.valueOverride);
  }
  const chance = Math.max(1, Number(aura.chance) || 1);
  const computed = Math.round(PRICING_CONFIG.baseFactor * Math.pow(chance, PRICING_CONFIG.exponent));
  return Math.max(PRICING_CONFIG.minSellValue, computed);
}

/** Valeur de vente unitaire effective après bonus `Gold Income`. */
export function getEffectiveSellValue(aura, goldMultiplier = 1) {
  const base = getAuraSellValue(aura);
  if (base <= 0) return 0;
  const mult = Math.max(1, Number(goldMultiplier) || 1);
  return Math.max(base, Math.round(base * mult));
}

/** Prix d'achat unitaire d'une aura dans le shop périodique (Aura Market). */
export function getAuraBuyValue(aura) {
  if (!aura) return 0;
  const sell = getAuraSellValue(aura);
  const raw = Math.max(PRICING_CONFIG.minBuyValue, sell * PRICING_CONFIG.buyMultiplier);
  const nice = roundNicePrice(raw);
  return Math.max(sell + 1, nice);
}

/** Explication simple des prix affichée dans la carte Guide du shop Sell. */
export const SELL_FORMULA_LABEL = "Rarer aura = More Coins!";
