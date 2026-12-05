/* Tests RNG, Luck multiplicative et tirage uniforme des 6 auras du Market. */

import assert from "node:assert/strict";
import test from "node:test";

import { AURAS } from "../src/data/auras.js";
import {
  computeEffectiveLuck,
  computeRollCooldownMs,
  nextLuckStacks,
  pickRandomMarketAuras,
  rollAura,
} from "../src/core/rng.js";

function makeSeededRng(seed = 42) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test("computeEffectiveLuck est multiplicatif et borné", () => {
  assert.equal(computeEffectiveLuck(0, 1), 1);
  assert.equal(computeEffectiveLuck(25, 1), 3);
  assert.equal(computeEffectiveLuck(999, 1), 3);
  assert.equal(computeEffectiveLuck(25, 2), 6);
  assert.ok(computeEffectiveLuck(0, 0) > 0);
});

test("nextLuckStacks incrémente sous 1/50, reset dès >= 1/50 et ne dépasse pas 25", () => {
  assert.equal(nextLuckStacks(0, { chance: 10 }, 1), 1);
  assert.equal(nextLuckStacks(2, { chance: 20 }, 2), 4);
  assert.equal(nextLuckStacks(24.5, { chance: 2 }, 2), 25);
  assert.equal(nextLuckStacks(20, { chance: 50 }, 1), 0);
  assert.equal(nextLuckStacks(25, { chance: 1000000 }, 2), 0);
});

test("rollAura retourne toujours une aura valide et la luck augmente le taux de drops rares", () => {
  const baseRng = makeSeededRng(1001);
  const luckyRng = makeSeededRng(1001);
  const N = 6000;
  let baseRare = 0;
  let luckyRare = 0;

  for (let i = 0; i < N; i++) {
    const a = rollAura(0, 1, baseRng);
    const b = rollAura(25, 2, luckyRng);
    assert.ok(a && a.name);
    assert.ok(b && b.name);
    if (a.chance >= 50) baseRare++;
    if (b.chance >= 50) luckyRare++;
  }
  assert.ok(luckyRare > baseRare * 2, `Luck devrait fortement booster les rares (${luckyRare} vs ${baseRare})`);
});

test("computeRollCooldownMs s'adapte à la vitesse d'événement avec un plancher sûr", () => {
  const base = computeRollCooldownMs(1);
  assert.equal(base, 450);
  assert.ok(computeRollCooldownMs(2) < base);
  assert.ok(computeRollCooldownMs(100) >= 120);
});

test("pickRandomMarketAuras choisit exactement 6 auras distinctes de toutes raretés", () => {
  const rng = makeSeededRng(777);
  const seenNames = new Set();
  let sawHighRarity = false;

  for (let r = 0; r < 250; r++) {
    const pick = pickRandomMarketAuras(6, rng);
    assert.equal(pick.length, 6);
    const unique = new Set(pick.map((a) => a.name));
    assert.equal(unique.size, 6, "Le stock du Market doit contenir 6 auras distinctes");
    for (const aura of pick) {
      seenNames.add(aura.name);
      if (aura.chance >= 10_000_000) sawHighRarity = true;
    }
  }
  assert.equal(seenNames.size, AURAS.length, "Toutes les 150 auras doivent pouvoir apparaître dans le Market");
  assert.ok(sawHighRarity, "Des auras très rares doivent pouvoir apparaître aléatoirement");
});
