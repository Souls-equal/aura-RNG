/* Tests des 204 auras, compatibilité des 58 auras originales, pricing et parsing d'items. */

import assert from "node:assert/strict";
import test from "node:test";

import { AURAS, getAuraByName, getAuraScaleForChance, SHAPE_NAMES } from "../src/data/auras.js";
import { getTierById, TIERS } from "../src/data/tiers.js";
import { buildAuraItemAttributes, buildQuantityOptions, isAuraItem, parseAuraFromItem, parseQuantityInput } from "../src/core/inventory.js";
import { getAuraBuyValue, getAuraSellValue, roundNicePrice } from "../src/core/pricing.js";

const LEGACY_58_AURAS = [
  "Earth", "Water", "Wind", "Stone", "Sand", "Leaf", "Rain", "Dust", "Grass", "Ice",
  "Smoke", "Spark", "Frost", "Shadow", "Flame", "Glow", "Crystal", "Ember", "Mist", "Thunder",
  "Echo", "Lava", "Bloom", "Pulse", "Aurora", "Void", "Plasma", "Comet", "Storm", "Inferno",
  "Blaze", "Quantum", "Prism", "Celestial", "Cosmic", "Eclipse", "Lucky", "Starlight", "Ender", "Nebula",
  "Dimension", "Astral", "Gravity", "Singularity", "Supernova", "Fortune", "Eternity", "Phantom", "Divine", "Abyssal",
  "Transcendent", "Jackpot", "Eternal", "Origin", "Omnipotent", "Miracle", "Genesis", "Infinity",
];

test("Catalogue contient 204 auras uniques, toutes valides et triées par rareté croissante", () => {
  assert.equal(AURAS.length, 204);
  const names = new Set();
  const shapesSet = new Set(SHAPE_NAMES);
  const validTiers = new Set(TIERS.map((t) => t.id));
  assert.equal(SHAPE_NAMES.length, 60);

  for (let i = 0; i < AURAS.length; i++) {
    const a = AURAS[i];
    if (i > 0) {
      assert.ok(a.chance >= AURAS[i - 1].chance, `Ordre de chance invalide : ${AURAS[i - 1].name} (${AURAS[i - 1].chance}) > ${a.name} (${a.chance})`);
    }
    assert.ok(!names.has(a.name.toLowerCase()), `Nom dupliqué : ${a.name}`);
    names.add(a.name.toLowerCase());
    assert.ok(Number.isFinite(a.chance) && a.chance >= 2, `Chance invalide : ${a.name}`);
    assert.ok(shapesSet.has(a.shape), `Forme inconnue : ${a.name} -> ${a.shape}`);
    assert.ok(validTiers.has(a.tier), `Palier inconnu : ${a.name} -> ${a.tier}`);
    assert.equal(getTierById(a.tier).id, a.tier);
    assert.equal(a.color1.length, 3, `RGB color1 invalide : ${a.name}`);
    assert.equal(a.color2.length, 3, `RGB color2 invalide : ${a.name}`);
    assert.equal(a.color3.length, 3, `RGB color3 invalide : ${a.name}`);
    for (const c of [...a.color1, ...a.color2, ...a.color3]) {
      assert.ok(c >= 0 && c <= 255, `Composante RGB hors bornes : ${a.name}`);
    }
    assert.equal(getAuraByName(a.name.toUpperCase()), a);
  }
});

test("Les 58 auras originales sont toutes préservées (et Eternity n'utilise plus Deepslate)", () => {
  for (const name of LEGACY_58_AURAS) {
    const aura = getAuraByName(name);
    assert.ok(aura, `Aura originale manquante : ${name}`);
  }
  const eternity = getAuraByName("Eternity");
  assert.notEqual(eternity.block, "Deepslate");
  assert.equal(eternity.block, "Darkstone");
});

test("Chacune des 60 formes 3D est utilisée par au moins 2 auras", () => {
  const counts = new Map(SHAPE_NAMES.map((s) => [s, 0]));
  for (const aura of AURAS) counts.set(aura.shape, (counts.get(aura.shape) || 0) + 1);
  for (const [shape, count] of counts.entries()) {
    assert.ok(count >= 2, `Forme sous-utilisée : ${shape} (${count})`);
  }
});

test("Taille d'aura automatique : strictement croissante et très imposante sur les rares (0.70x -> 6.20x)", () => {
  const sorted = [...AURAS].sort((a, b) => a.chance - b.chance);
  assert.equal(sorted[0].scale, 0.7);
  assert.equal(sorted[sorted.length - 1].scale, 6.2);
  let prev = 0;
  for (const aura of sorted) {
    assert.ok(aura.scale >= prev, `Échelle non monotone sur ${aura.name}: ${aura.scale} < ${prev}`);
    assert.equal(aura.scale, getAuraScaleForChance(aura.chance));
    prev = aura.scale;
  }
  // Vérifie un contraste fort entre paliers (Common discret -> rares monumentales)
  assert.ok(getAuraByName("Nebula").scale >= 2.0);
  assert.ok(getAuraByName("Chronos").scale >= 4.0);
  assert.ok(getAuraByName("Omniverse").scale >= 6.0);
});

test("Pricing proportionnel à la rareté : monotone et sell < buy (zéro exploit d'arbitrage)", () => {
  const sorted = [...AURAS].sort((a, b) => a.chance - b.chance);
  let prevSell = 0;
  for (const aura of sorted) {
    const sell = getAuraSellValue(aura);
    const buy = getAuraBuyValue(aura);
    assert.ok(sell >= 2, `Sell trop faible : ${aura.name} (${sell})`);
    assert.ok(sell >= prevSell, `Sell non monotone sur ${aura.name}: ${sell} < ${prevSell}`);
    assert.ok(buy > sell * 2.5, `Marge achat/vente trop faible sur ${aura.name}: buy=${buy}, sell=${sell}`);
    prevSell = sell;
  }
  assert.equal(getAuraSellValue({ chance: 100, valueOverride: 999 }), 999);
  assert.equal(roundNicePrice(23), 25);
  assert.equal(roundNicePrice(340), 350);
  assert.equal(roundNicePrice(1420), 1500);
});

test("Parsing d'items : supporte les items v2 (customAttributes) et les anciens items v1 (regex)", () => {
  const infinity = getAuraByName("Infinity");
  const attrs = buildAuraItemAttributes(infinity);
  const v2Item = { name: infinity.block, amount: 2, attributes: attrs };
  assert.equal(parseAuraFromItem(v2Item), infinity);
  assert.equal(isAuraItem(v2Item), true);

  const legacyItem = {
    name: "Diamond Block",
    amount: 1,
    attributes: { customDisplayName: "Aura Starlight (1/2,500)" },
  };
  assert.equal(parseAuraFromItem(legacyItem)?.name, "Starlight");

  const styledLegacy = {
    name: "Dirt",
    amount: 1,
    attributes: { customDisplayName: [{ str: "Aura " }, { str: "Earth" }, { str: " (1/2)" }] },
  };
  assert.equal(parseAuraFromItem(styledLegacy)?.name, "Earth");

  assert.equal(parseAuraFromItem({ name: "Dirt", amount: 64, attributes: {} }), null);
  assert.equal(isAuraItem({ name: "Dirt", amount: 64 }), false);
});

test("Dropdown de quantités : borne et parsing sûrs", () => {
  assert.deepEqual(buildQuantityOptions(1), ["All (1)"]);
  assert.deepEqual(buildQuantityOptions(12), ["1", "2", "3", "5", "10", "All (12)"]);
  assert.equal(parseQuantityInput("All (12)", 12), 12);
  assert.equal(parseQuantityInput("5", 3), 3);
  assert.equal(parseQuantityInput("10", 25), 10);
  assert.equal(parseQuantityInput("invalid", 5), 0);
});
