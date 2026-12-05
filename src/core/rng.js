/* Logique pure de tirage RNG, de Luck multiplicative et de sélection Market.
 *
 * Aucun appel `api` ici : le module est 100% déterministe quand on lui passe
 * une fonction `rng` dans les tests.
 */

import { RNG_CONFIG } from "../config.js";
import { AURAS } from "../data/auras.js";

/** Calcule le multiplicateur de chance effectif d'un joueur (pity x event x upgrade). */
export function computeEffectiveLuck(luckStacks, eventLuckMultiplier = 1, upgradeLuckMultiplier = 1) {
  const stacks = Math.max(0, Math.min(RNG_CONFIG.maxLuckStacks, Number(luckStacks) || 0));
  const pityMult = 1 + stacks * RNG_CONFIG.luckPerStackBonus;
  const eventMult = Math.max(0.1, Number(eventLuckMultiplier) || 1);
  const upgMult = Math.max(1, Number(upgradeLuckMultiplier) || 1);
  return Math.round(pityMult * eventMult * upgMult * 100) / 100;
}

/** Tire une aura depuis le catalogue trié (de la plus rare à la plus commune).
 *
 * Avec `effectiveLuck === 1`, chaque aura est testée à sa probabilité exacte
 * `1 / aura.chance`. Un multiplicateur `> 1` augmente proportionnellement la
 * probabilité des auras rares (`chance >= pityThresholdChance`), tout en
 * laissant une vraie place aux raretés intermédiaires.
 */
export function rollAura(
  luckStacks = 0,
  eventLuckMultiplier = 1,
  rng = Math.random,
  catalog = AURAS,
  upgradeLuckMultiplier = 1,
) {
  const effectiveLuck = computeEffectiveLuck(luckStacks, eventLuckMultiplier, upgradeLuckMultiplier);
  for (let i = catalog.length - 1; i >= 0; i--) {
    const aura = catalog[i];
    const applyLuck = aura.chance >= RNG_CONFIG.pityThresholdChance ? effectiveLuck : 1 + (effectiveLuck - 1) * 0.25;
    const adjustedChance = Math.max(1.5, aura.chance / Math.max(0.1, applyLuck));
    if (rng() < 1 / adjustedChance) {
      return aura;
    }
  }
  return catalog[0];
}

/** Calcule le nouveau nombre de stacks de Luck (pity) après un tirage. */
export function nextLuckStacks(currentStacks, rolledAura, eventLuckMultiplier = 1, pitySpeedMultiplier = 1) {
  const prev = Math.max(0, Number(currentStacks) || 0);
  if (rolledAura && rolledAura.chance >= RNG_CONFIG.pityThresholdChance) {
    return 0;
  }
  const baseGain = Math.max(0.5, Math.min(3, Number(eventLuckMultiplier) || 1));
  const speed = Math.max(1, Number(pitySpeedMultiplier) || 1);
  const updated = Math.min(RNG_CONFIG.maxLuckStacks, prev + baseGain * speed);
  return Math.round(updated * 10) / 10;
}

/** Calcule le délai entre deux rolls (ms) en tenant compte de l'événement et de Fast Click. */
export function computeRollCooldownMs(rollSpeedMultiplier = 1, minCooldownMs = RNG_CONFIG.minCooldownMs) {
  const speed = Math.max(0.25, Number(rollSpeedMultiplier) || 1);
  return Math.max(minCooldownMs, Math.round(RNG_CONFIG.baseCooldownMs / speed));
}

/** Tire `count` auras DISTINCTES de façon totalement aléatoire (Fisher-Yates partiel).
 *
 * Utilisé pour le shop périodique (`Aura Market`) : chaque aura du catalogue a
 * exactement la même probabilité d'apparaître dans les 6 slots de la rotation.
 */
export function pickRandomMarketAuras(count = 6, rng = Math.random, catalog = AURAS) {
  const pool = catalog.slice();
  const limit = Math.min(count, pool.length);
  const picked = [];
  for (let i = 0; i < limit; i++) {
    const swapIdx = i + Math.floor(rng() * (pool.length - i));
    const chosen = pool[swapIdx];
    pool[swapIdx] = pool[i];
    pool[i] = chosen;
    picked.push(chosen);
  }
  return picked;
}
