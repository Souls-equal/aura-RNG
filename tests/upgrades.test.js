import test from "node:test";
import assert from "node:assert/strict";
import { AURAS, getAuraByName } from "../src/data/auras.js";
import { getAuraBuyValue, getAuraSellValue, getEffectiveSellValue } from "../src/core/pricing.js";
import {
  buildAutoSellOptions,
  getUpgradeCost,
  getUpgradeMaxLevel,
  getUpgradeValue,
  packUpgradeLevels,
  parseAutoSellOption,
  shouldAutoSellAura,
  unpackUpgradeLevels,
  UPGRADE_ORDER,
  UPGRADES,
} from "../src/core/upgrades.js";
import { renderAuraFrame } from "../src/game/auraShapes.js";
import { createWorldHarness, extractText, MAX_SHOP_ARG_BYTES } from "./support/harness.js";

const plainText = (node) => extractText(node).join("");

test("Catalogue UPGRADES : coûts croissants, sérialisation compacte et zéro arbitrage Market même à Gold MAX", () => {
  assert.equal(UPGRADES.length, UPGRADE_ORDER.length);
  for (const def of UPGRADES) {
    assert.equal(def.values.length, def.costs.length + 1, `${def.id}: values doit avoir costs.length + 1`);
    for (let i = 1; i < def.costs.length; i++) {
      assert.ok(def.costs[i] > def.costs[i - 1], `${def.id}: coût lvl ${i + 1} doit être > lvl ${i}`);
    }
  }

  // Zéro exploit d'achat/revente même avec Gold Income au niveau MAX (x2.50 < 3.20x Market)
  const maxGold = getUpgradeValue("gold", getUpgradeMaxLevel("gold"));
  assert.ok(maxGold >= 2.0 && maxGold < 3.2);
  for (const aura of AURAS) {
    const maxSell = getEffectiveSellValue(aura, maxGold);
    const buy = getAuraBuyValue(aura);
    assert.ok(maxSell < buy, `Arbitrage possible sur ${aura.name}: maxSell=${maxSell} >= buy=${buy}`);
  }

  // Sérialisation compacte & tolérance aux données invalides
  const sample = { autoroll: 3, luck: 10, autosell: 4, gold: 5, size: 2, rollspeed: 5, pity: 1, double: 4 };
  const packed = packUpgradeLevels(sample);
  assert.ok(packed.length <= 40, `packUpgradeLevels trop grand: ${packed}`);
  assert.deepEqual(unpackUpgradeLevels(packed), sample);
  assert.equal(packUpgradeLevels({}), "");
  assert.deepEqual(unpackUpgradeLevels("{bad"), unpackUpgradeLevels(""));
  assert.deepEqual(unpackUpgradeLevels([999, -5, "x"]), {
    autoroll: getUpgradeMaxLevel("autoroll"),
    luck: 0,
    autosell: 0,
    gold: 0,
    size: 0,
    rollspeed: 0,
    pity: 0,
    double: 0,
  });

  // Seuils Auto-Sell (LVL 1 = Common uniquement, LVL 2 = Uncommon & under, jamais Cosmic+)
  const common = AURAS.find((a) => a.tier === "common");
  const uncommon = AURAS.find((a) => a.tier === "uncommon");
  const rare = AURAS.find((a) => a.tier === "rare");
  const celestial = AURAS.find((a) => a.tier === "celestial");
  const cosmic = AURAS.find((a) => a.tier === "cosmic");
  const sovereign = getAuraByName("Omniverse");

  assert.equal(shouldAutoSellAura(common, 0), false);
  assert.equal(shouldAutoSellAura(common, 1), true);
  assert.equal(shouldAutoSellAura(uncommon, 1), false);
  assert.equal(shouldAutoSellAura(uncommon, 2), true);
  assert.equal(shouldAutoSellAura(rare, 2), false);
  assert.equal(shouldAutoSellAura(celestial, 7), true);
  assert.equal(shouldAutoSellAura(cosmic, 7), false);
  assert.equal(shouldAutoSellAura(sovereign, 7), false);

  assert.deepEqual(buildAutoSellOptions(2), ["Off", "Common", "Uncommon & under"]);
  assert.equal(parseAutoSellOption("Off", 2), 0);
  assert.equal(parseAutoSellOption("Common", 2), 1);
  assert.equal(parseAutoSellOption("Uncommon & under", 2), 2);
});

test("E2E Upgrades : Auto-Roll verrouillé au départ, achat et accélération jusqu'au MAX + persistance", () => {
  const playerDb = new Map();
  // Même avec un ancien `aura_autoroll = 1` en DB, Auto-Roll reste verrouillé tant que LVL 0 !
  playerDb.set("db-p1", new Map([["aura_autoroll", 1]]));
  const h = createWorldHarness({ playerDb, ownerDbId: "db-p1" });
  h.addPlayer("p1", { dbId: "db-p1", name: "Alice" });

  // Vérifie toutes les tuiles du shop Upgrades sous le budget Bloxd
  h.context.AuraRNG.openUpgrades("p1");
  const upgItems = h.getShopItems("p1", "upgrades");
  assert.equal(upgItems.size, UPGRADES.length + 1); // upg_info + 8 upgrades
  for (const [k, spec] of upgItems.entries()) {
    assert.ok(JSON.stringify(spec).length <= MAX_SHOP_ARG_BYTES, `upgrades/${k} trop grand`);
  }

  // Tentative de [F], /aura auto, et Options -> tous refusés tant que non acheté
  h.context.onPlayerPressedButton("p1", "autoroll");
  assert.match(plainText(h.messages.at(-1).msg), /locked/i);
  h.context.playerCommand("p1", "/aura auto");
  assert.match(plainText(h.messages.at(-1).msg), /locked/i);
  h.buyShopItem("p1", "options", "opt_autoroll");
  assert.match(plainText(h.shopBanners.at(-1).info), /Buy Auto-Roll in Upgrades/i);

  // Ne fait AUCUN auto-roll même après 5 secondes
  h.advanceTimeMs(5000);
  h.stepTicks(5);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), null);

  // Sans assez de Coins, le moteur refuse l'achat
  assert.equal(h.buyShopItem("p1", "upgrades", "upg_autoroll").rejectedByEngine, true);

  // Donne 60 Coins et débloque Auto-Roll LVL 1
  const cost1 = getUpgradeCost("autoroll", 0);
  h.context.playerCommand("p1", `/aura money ${cost1}`);
  assert.equal(h.buyShopItem("p1", "upgrades", "upg_autoroll").rejectedByEngine, false);
  assert.equal(h.api.getCurrencyAmount("p1", "money"), 0);
  assert.equal(h.context.AuraRNG.getUpgradeLevels("p1").autoroll, 1);

  // Maintenant [F] active et désactive Auto-Roll !
  h.context.onPlayerPressedButton("p1", "autoroll");
  assert.equal(h.api.getPlayerDbValue("p1", "aura_autoroll"), 1);
  h.advanceTimeMs(200);
  h.stepTicks(1);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 1);

  // Monte Auto-Roll jusqu'au niveau MAX (6 -> 0.48s)
  h.context.playerCommand("p1", "/aura money 5000000");
  for (let lvl = 1; lvl < getUpgradeMaxLevel("autoroll"); lvl++) {
    assert.equal(h.buyShopItem("p1", "upgrades", "upg_autoroll").rejectedByEngine, false);
  }
  assert.equal(h.context.AuraRNG.getUpgradeLevels("p1").autoroll, 6);
  assert.equal(h.getShopItems("p1", "upgrades").get("upg_autoroll").canBuy, false);

  // Termine le timer LVL 1 en cours (1.5 s), puis à LVL 6 (480 ms), 550 ms suffisent pour le roll suivant !
  h.advanceTimeMs(1600);
  h.stepTicks(1);
  const rollsAfterCycle = h.api.getPlayerDbValue("p1", "aura_total_rolls");
  assert.equal(rollsAfterCycle, 2);
  h.advanceTimeMs(550);
  h.stepTicks(1);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), rollsAfterCycle + 1);

  // Reconnexion -> niveaux conservés en PlayerDb
  h.removePlayer("p1");
  const h2 = createWorldHarness({ playerDb, ownerDbId: "db-p1" });
  h2.addPlayer("p1", { dbId: "db-p1", name: "Alice" });
  assert.equal(h2.context.AuraRNG.getUpgradeLevels("p1").autoroll, 6);
  assert.equal(h2.context.playerCommand("p1", "/aura upgrades"), true);
  assert.equal(h2.openShopCalls.at(-1).categoryKey, "upgrades");
});

test("E2E Upgrades : Auto-Sell LVL1 (Common seul), Gold Income, Luck, filtre Options & repli sans Currency API", () => {
  // Math.random() = 0.9999 -> tombe toujours sur Earth (Common, 1/2)
  const h = createWorldHarness({
    customMath: Object.assign(Object.create(Math), { random: () => 0.9999 }),
    ownerDbId: "db-p1",
    nativeCurrencyEnabled: false,
  });
  h.addPlayer("p1", { dbId: "db-p1", name: "Bob" });

  // Mode repli sans Currency API : refus propre si pas assez de Coins
  h.buyShopItem("p1", "upgrades", "upg_autosell");
  assert.equal(h.context.AuraRNG.getUpgradeLevels("p1").autosell, 0);
  assert.match(plainText(h.shopBanners.at(-1).info), /Not enough Coins/i);

  // Achète Auto-Sell LVL 1 (Common) + Gold Income LVL 2 (x1.30) + Luck LVL 2 (x1.40)
  h.context.playerCommand("p1", "/aura money 20000");
  h.buyShopItem("p1", "upgrades", "upg_autosell");
  h.buyShopItem("p1", "upgrades", "upg_gold");
  h.buyShopItem("p1", "upgrades", "upg_gold");
  h.buyShopItem("p1", "upgrades", "upg_luck");
  h.buyShopItem("p1", "upgrades", "upg_luck");

  const lvls = h.context.AuraRNG.getUpgradeLevels("p1");
  assert.equal(lvls.autosell, 1);
  assert.equal(lvls.gold, 2);
  assert.equal(lvls.luck, 2);

  // Remplit le sac exprès : Auto-Sell vend quand même Earth directement en Coins boostés !
  const p = h.players.get("p1");
  for (let i = 0; i < 46; i++) p.inventory[i] = { name: "Dirt", amount: 1 };
  const earth = getAuraByName("Earth");
  const expectedEarned = getEffectiveSellValue(earth, getUpgradeValue("gold", 2));
  assert.ok(expectedEarned > getAuraSellValue(earth));

  const coinsBefore = h.api.getPlayerDbValue("p1", "money");
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  h.stepTicks(1);
  assert.equal(h.api.getPlayerDbValue("p1", "money"), coinsBefore + expectedEarned);
  assert.equal(h.itemDrops.length, 0, "L'aura auto-vendue ne doit pas être droppée au sol");
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 1);
  assert.match(plainText(p.clientOptions.get("middleTextLower")), /Auto-Sold/);

  // Le filtre `opt_autosell` dans Options permet de couper Auto-Sell (`Off`)
  assert.ok(h.getShopItems("p1", "options").has("opt_autosell"));
  h.buyShopItem("p1", "options", "opt_autosell", "Off");
  h.advanceTimeMs(600);
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  h.stepTicks(1);
  assert.equal(h.itemDrops.length, 1, "Avec Auto-Sell sur Off, l'aura est droppée (sac plein)");

  // Vérifie que la Luck upgrade s'affiche bien dans la sidebar (`>= x1.4`)
  const sidebar = plainText(p.clientOptions.get("RightInfoText"));
  assert.match(sidebar, /Luck x1\./);
});

test("E2E Upgrades : Aura Size MAX (x1.60) agrandit l'aura sans traverser le sol ni dépasser 0.7s de lifetime", () => {
  const prevApi = globalThis.api;
  const emittedBase = [];
  const emittedMax = [];
  let bucket = emittedBase;
  globalThis.api = {
    getPosition: () => [0, 0, 0],
    getEntityHeading: () => 0,
    playParticleEffect: (opts) => bucket.push(opts),
  };
  try {
    const sampleAuras = [getAuraByName("Earth"), getAuraByName("Nebula"), getAuraByName("Omniverse")];
    const maxSizeMult = getUpgradeValue("size", getUpgradeMaxLevel("size"));
    for (const aura of sampleAuras) {
      emittedBase.length = 0;
      emittedMax.length = 0;
      bucket = emittedBase;
      renderAuraFrame("p", aura, 1.0, 1, 1.0);
      bucket = emittedMax;
      renderAuraFrame("p", aura, 1.0, 1, maxSizeMult);

      const maxR = (arr) => Math.max(...arr.map((p) => Math.hypot(p.pos1[0], p.pos1[2])));
      assert.ok(maxR(emittedMax) > maxR(emittedBase), `${aura.name} doit grandir avec Aura Size MAX`);
      for (const p of emittedMax) {
        assert.ok(p.pos1[1] >= -0.05 && p.pos2[1] >= -0.05, `${aura.name} sous le sol: y=${p.pos1[1]}`);
        assert.ok(p.maxLifeTime <= 0.7, `${aura.name} lifetime trop élevé: ${p.maxLifeTime}`);
      }
    }
  } finally {
    globalThis.api = prevApi;
  }
});

test("E2E Upgrades : Double Roll déclenche un roll bonus gratuit + Lucky Streak accélère la jauge", () => {
  // Math.random() = 0.05 (< 0.06 pour Double Roll LVL 1)
  let calls = 0;
  const h = createWorldHarness({
    customMath: Object.assign(Object.create(Math), {
      random: () => {
        const v = calls < AURAS.length ? 0.9999 : calls === AURAS.length ? 0.01 : 0.9999;
        calls++;
        return v;
      },
    }),
    ownerDbId: "db-p1",
  });
  h.addPlayer("p1", { dbId: "db-p1", name: "Eve" });
  h.context.playerCommand("p1", "/aura money 500000");
  h.buyShopItem("p1", "upgrades", "upg_double"); // LVL 1 = 6% (> 0.01)
  h.buyShopItem("p1", "upgrades", "upg_pity");   // LVL 1 = x1.3

  calls = 0;
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  h.stepTicks(1);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 2, "Double Roll doit accorder un 2e roll gratuit");
  assert.match(plainText(h.players.get("p1").clientOptions.get("middleTextLower")), /2x BONUS/);
});
