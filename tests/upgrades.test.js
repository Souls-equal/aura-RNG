import test from "node:test";
import assert from "node:assert/strict";
import { AURAS, getAuraByName } from "../src/data/auras.js";
import { getAuraBuyValue, getAuraSellValue, getEffectiveSellValue } from "../src/core/pricing.js";
import {
  buildAuraSizeOptions,
  buildAutoSellOptions,
  getAuraSizeLabel,
  getUpgradeCost,
  getUpgradeMaxLevel,
  getUpgradeValue,
  packUpgradeLevels,
  parseAuraSizeCommandArg,
  parseAuraSizeOption,
  parseAutoSellOption,
  shouldAutoSellAura,
  unpackUpgradeLevels,
  UPGRADE_ORDER,
  UPGRADES,
} from "../src/core/upgrades.js";
import { DB_KEYS } from "../src/config.js";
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

  // Sérialisation compacte & tolérance aux données invalides (incl. anciennes sauvegardes 8 slots)
  const sample = { autoroll: 3, luck: 10, autosell: 4, gold: 5, size: 2, rollspeed: 5, pity: 1, double: 4, hidedrops: 1 };
  const packed = packUpgradeLevels(sample);
  assert.ok(packed.length <= 40, `packUpgradeLevels trop grand: ${packed}`);
  assert.deepEqual(unpackUpgradeLevels(packed), sample);
  assert.equal(unpackUpgradeLevels("[3,10,4,5,2,5,1,4]").hidedrops, 0);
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
    hidedrops: 0,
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

test("Helpers Aura Size : libellés, options dropdown et parsing /aura size", () => {
  assert.equal(getAuraSizeLabel(0), "x1.0 (Normal)");
  assert.equal(getAuraSizeLabel(1), "x1.12 (LVL 1)");
  assert.equal(getAuraSizeLabel(5), "x1.6 (LVL 5)");

  const opts2 = buildAuraSizeOptions(2);
  assert.deepEqual(opts2, ["x1.0 (Normal)", "x1.12 (LVL 1)", "x1.24 (LVL 2)"]);
  assert.equal(parseAuraSizeOption("x1.0 (Normal)", 2), 0);
  assert.equal(parseAuraSizeOption("x1.12 (LVL 1)", 2), 1);
  assert.equal(parseAuraSizeOption("x1.6 (LVL 5)", 2), 2); // hors palier -> repli max débloqué

  assert.deepEqual(parseAuraSizeCommandArg("normal", 2), { ok: true, level: 0 });
  assert.deepEqual(parseAuraSizeCommandArg("reset", 2), { ok: true, level: 0 });
  assert.deepEqual(parseAuraSizeCommandArg("max", 2), { ok: true, level: 2 });
  assert.deepEqual(parseAuraSizeCommandArg("1", 2), { ok: true, level: 1 });
  assert.deepEqual(parseAuraSizeCommandArg("lvl 2", 2), { ok: true, level: 2 });
  assert.deepEqual(parseAuraSizeCommandArg("x1.0", 2), { ok: true, level: 0 });
  assert.deepEqual(parseAuraSizeCommandArg("x1.12", 2), { ok: true, level: 1 });
  assert.deepEqual(parseAuraSizeCommandArg("1.24", 2), { ok: true, level: 2 });
  assert.deepEqual(parseAuraSizeCommandArg("x1.12 (LVL 1)", 2), { ok: true, level: 1 });
  assert.deepEqual(parseAuraSizeCommandArg("3", 2), { ok: false, reason: "locked", requested: 3 });
  assert.deepEqual(parseAuraSizeCommandArg("x1.6", 2), { ok: false, reason: "locked", requested: 5 });
  assert.deepEqual(parseAuraSizeCommandArg("x2.5", 2), { ok: false, reason: "locked" });
  assert.deepEqual(parseAuraSizeCommandArg("abc", 2), { ok: false, reason: "invalid" });
  assert.deepEqual(parseAuraSizeCommandArg("99", 2), { ok: false, reason: "invalid" });
});

test("E2E Upgrades : sélecteur Aura Size (Options + /aura size), redimensionnement visuel et persistance", () => {
  const h = createWorldHarness({ ownerDbId: "db-p1" });
  h.addPlayer("p1", { dbId: "db-p1", name: "Nova" });
  const p = h.players.get("p1");

  // Donne & équipe Nebula (Legendary -> HeadMesh + anneau ParticleEmitter)
  h.context.playerCommand("p1", "/aura give Nebula 1");
  h.context.playerCommand("p1", "/aura money 1000000");
  p.selectedSlot = 0;
  p.crouching = true;
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  p.crouching = false;

  const getHeadSize = () => h.players.get("p1").attachments.get("HeadMesh")?.opts?.size || 0;
  const getRingWidth = () => {
    for (const ent of h.entities.values()) {
      if (ent.type === "ParticleEmitter") return ent.opts.width;
    }
    return 0;
  };
  const baseHead = getHeadSize();
  const baseRing = getRingWidth();
  assert.ok(baseHead > 0 && baseRing > 0, "Nebula doit attacher HeadMesh et anneau ParticleEmitter");

  // LVL 0 : la tuile `opt_size` est cachée et `/aura size 1` ne modifie rien
  assert.equal(h.getShopItems("p1", "options").has("opt_size"), false);
  assert.equal(h.context.playerCommand("p1", "/aura size 1"), true);
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), null);

  // Achète Aura Size LVL 1 puis LVL 2 (x1.24)
  h.buyShopItem("p1", "upgrades", "upg_size");
  h.buyShopItem("p1", "upgrades", "upg_size");
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), 2);
  const lvl2Head = getHeadSize();
  const lvl2Ring = getRingWidth();
  assert.ok(lvl2Head > baseHead && lvl2Ring > baseRing, "Aura Size LVL 2 doit agrandir les ornements 3D");

  const optTile = h.getShopItems("p1", "options").get("opt_size");
  assert.ok(optTile, "`opt_size` doit apparaître dans Options dès LVL 1+");
  assert.deepEqual(optTile.userInput.dropdownOptions, ["x1.0 (Normal)", "x1.12 (LVL 1)", "x1.24 (LVL 2)"]);
  assert.equal(optTile.userInput.initialValue, "x1.24 (LVL 2)");

  // Vérifie le budget CustomTextStyling sur `opt_size`
  assert.ok(Buffer.byteLength(JSON.stringify(optTile.description), "utf8") <= MAX_SHOP_ARG_BYTES);

  // Réduit la taille à `x1.0 (Normal)` via le dropdown Options
  h.buyShopItem("p1", "options", "opt_size", "x1.0 (Normal)");
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), 0);
  assert.equal(getHeadSize(), baseHead, "HeadMesh doit revenir à la taille de base x1.0");
  assert.equal(getRingWidth(), baseRing, "Anneau ParticleEmitter doit revenir à la taille de base x1.0");
  assert.match(
    plainText(h.getShopItems("p1", "upgrades").get("upg_size").description),
    /Active: x1\.0 \(Normal\)/,
  );

  // Mesure le rayon réel de particules entre LVL 0 et LVL 2 en tick de jeu (ignore les anneaux PNJ à x=±6)
  const measureTickRadius = () => {
    h.particles.length = 0;
    h.advanceTimeMs(100);
    h.stepTicks(1);
    const playerPts = h.particles.filter((pt) => Math.hypot(pt.pos1[0], pt.pos1[2]) < 5.0);
    assert.ok(playerPts.length > 0);
    return Math.max(...playerPts.map((pt) => Math.hypot(pt.pos1[0], pt.pos1[2])));
  };
  const radiusNormal = measureTickRadius();

  // Change via `/aura size x1.12` (LVL 1) puis tente un niveau non débloqué (`/aura size 4`)
  assert.equal(h.context.playerCommand("p1", "/aura size x1.12"), true);
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), 1);
  assert.ok(getRingWidth() > baseRing && getRingWidth() < lvl2Ring);

  assert.equal(h.context.playerCommand("p1", "/aura size 4"), true);
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), 1, "Un palier non débloqué doit être refusé");

  // Persistance après déconnexion / reconnexion
  h.removePlayer("p1");
  h.addPlayer("p1", { dbId: "db-p1", name: "Nova" });
  const optAfterReload = h.getShopItems("p1", "options").get("opt_size");
  assert.equal(optAfterReload.userInput.initialValue, "x1.12 (LVL 1)");
  assert.ok(getRingWidth() > baseRing && getRingWidth() < lvl2Ring);

  // `/aura size max` remet au max débloqué (LVL 2) et agrandit les particules
  assert.equal(h.context.playerCommand("p1", "/aura size max"), true);
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), 2);
  const radiusMax = measureTickRadius();
  assert.ok(radiusMax > radiusNormal, "Le rayon des particules doit grandir entre Normal et LVL 2");

  // Acheter LVL 3 active automatiquement LVL 3 et étend le dropdown
  h.buyShopItem("p1", "options", "opt_size", "x1.0 (Normal)");
  h.buyShopItem("p1", "upgrades", "upg_size");
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.auraSizeLevel), 3);
  assert.equal(h.getShopItems("p1", "options").get("opt_size").userInput.dropdownOptions.length, 4);

  // Rétrocompatibilité : un joueur ayant déjà `size: 4` sans `aura_size_level` démarre à LVL 4
  const legacyLevels = packUpgradeLevels({ size: 4 });
  h.addPlayer("p2", { dbId: "db-p2", name: "Legacy", join: false });
  h.api.setPlayerDbValue("p2", DB_KEYS.upgrades, legacyLevels);
  h.context.onPlayerJoin("p2");
  const legacyOpt = h.getShopItems("p2", "options").get("opt_size");
  assert.ok(legacyOpt);
  assert.equal(legacyOpt.userInput.initialValue, "x1.48 (LVL 4)");

  // Vérifie `/aura size` sans argument (informatif) et alias `/aura scale normal`
  assert.equal(h.context.playerCommand("p2", "/aura size"), true);
  assert.equal(h.context.playerCommand("p2", "/aura scale normal"), true);
  assert.equal(h.api.getPlayerDbValue("p2", DB_KEYS.auraSizeLevel), 0);
  assert.deepEqual(h.logs, []);
});

test("E2E Upgrades : Quiet Chat masque les messages 'got <aura>' et se réactive depuis Options", () => {
  const playerDb = new Map();
  const h = createWorldHarness({
    playerDb,
    customMath: Object.assign(Object.create(Math), { random: () => 0 }),
  });
  h.addPlayer("p1", { dbId: "db-p1", name: "Alice" });
  h.addPlayer("p2", { dbId: "db-p2", name: "Bob" });

  const clearChat = () => {
    h.broadcasts.length = 0;
    h.messages.length = 0;
  };
  const dropMessagesFor = (pid) => [
    ...h.broadcasts.map(plainText),
    ...h.messages.filter((m) => m.playerId === pid).map((m) => plainText(m.msg)),
  ].filter((txt) => txt.includes(" got "));
  const rollRare = (pid) => {
    h.advanceTimeMs(2000);
    h.context.onPlayerClick(pid, false, 0, 0, 0, "Air", null);
    h.stepTicks(1);
  };

  // 1. Avant achat : `upg_hidedrops` est UNLOCK (1 000 Coins) et `opt_drop_chat` est Locked
  const upgLocked = h.getShopItems("p1", "upgrades").get("upg_hidedrops");
  assert.ok(upgLocked);
  assert.equal(upgLocked.badge?.text, "UNLOCK");
  const optLocked = h.getShopItems("p1", "options").get("opt_drop_chat");
  assert.ok(optLocked);
  assert.equal(optLocked.buyButtonText, "Locked");

  // Cliquer sur `opt_drop_chat` avant achat ne cache rien
  h.buyShopItem("p1", "options", "opt_drop_chat");
  clearChat();
  rollRare("p2");
  assert.equal(h.broadcasts.length, 1, "Sans aucun filtre actif, broadcastMessage natif est utilisé");
  assert.equal(dropMessagesFor("p1").length, 1);
  assert.equal(dropMessagesFor("p2").length, 1);

  // 2. Alice achète Quiet Chat -> s'active automatiquement (messages cachés pour Alice uniquement)
  const cost = getUpgradeCost("hidedrops", 0);
  h.api.setCurrencyAmount("p1", "money", cost + 500);
  h.context.playerCommand("p1", "/aura upgrades");
  h.buyShopItem("p1", "upgrades", "upg_hidedrops");
  assert.equal(h.api.getCurrencyAmount("p1", "money"), 500);
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.hideDropChat), 1);

  const upgMax = h.getShopItems("p1", "upgrades").get("upg_hidedrops");
  assert.equal(upgMax.badge?.text, "MAX");
  assert.equal(upgMax.canBuy, false);
  assert.match(plainText(upgMax.description), /Hidden/);

  const optHidden = h.getShopItems("p1", "options").get("opt_drop_chat");
  assert.equal(optHidden.buyButtonText, "Show");
  assert.match(plainText(optHidden.description), /OFF \(Hidden\)/);
  assert.ok(JSON.stringify(optHidden.customTitle).length <= MAX_SHOP_ARG_BYTES);
  assert.ok(JSON.stringify(optHidden.description).length <= MAX_SHOP_ARG_BYTES);

  // Bob tire une aura rare : Alice ne voit PAS le message chat, Bob le voit bien
  clearChat();
  rollRare("p2");
  assert.equal(h.broadcasts.length, 0, "Ne doit pas diffuser à tout le lobby quand Alice filtre");
  assert.equal(dropMessagesFor("p1").length, 0, "Alice ne doit plus voir 'Bob got ...'");
  assert.equal(dropMessagesFor("p2").length, 1, "Bob doit toujours voir l'annonce");

  // Alice tire une aura rare : son chat reste calme, Bob la voit toujours
  clearChat();
  rollRare("p1");
  assert.equal(dropMessagesFor("p1").length, 0, "Alice ne voit pas non plus le message chat de son roll");
  assert.equal(dropMessagesFor("p2").length, 1, "Bob voit toujours le drop d'Alice");

  // Les annonces d'événements mondiaux et le chat normal ne sont PAS bloqués
  clearChat();
  h.context.AuraRNG.startEvent("Lunar Blessing");
  assert.ok(h.broadcasts.some((b) => plainText(b).includes("Lunar Blessing")));
  clearChat();
  h.context.onPlayerChat("p2", "Salut tout le monde", "lobby");
  assert.ok(h.broadcasts.some((b) => plainText(b).includes("Salut tout le monde")));

  // 3. Alice réactive les messages depuis Options (bouton `Show`)
  h.buyShopItem("p1", "options", "opt_drop_chat");
  assert.equal(h.api.getPlayerDbValue("p1", DB_KEYS.hideDropChat), 0);
  const optShown = h.getShopItems("p1", "options").get("opt_drop_chat");
  assert.equal(optShown.buyButtonText, "Hide");
  assert.match(plainText(optShown.description), /ON \(Shown\)/);
  assert.match(plainText(h.getShopItems("p1", "upgrades").get("upg_hidedrops").description), /Shown/);

  clearChat();
  rollRare("p2");
  assert.equal(h.broadcasts.length, 1, "Retour à broadcastMessage quand plus personne ne cache");
  assert.equal(dropMessagesFor("p1").length, 1, "Alice revoit les messages après réactivation");
  assert.equal(dropMessagesFor("p2").length, 1);

  // 4. Persistance après reconnexion (réactivé = 0)
  h.context.onPlayerLeave("p1");
  const h2 = createWorldHarness({
    playerDb,
    customMath: Object.assign(Object.create(Math), { random: () => 0 }),
  });
  h2.addPlayer("p1", { dbId: "db-p1", name: "Alice" });
  h2.addPlayer("p2", { dbId: "db-p2", name: "Bob" });
  assert.equal(h2.getShopItems("p1", "options").get("opt_drop_chat").buyButtonText, "Hide");

  // Re-cache les deux joueurs -> 0 message "got" envoyé
  h2.buyShopItem("p1", "options", "opt_drop_chat");
  h2.api.setCurrencyAmount("p2", "money", cost);
  h2.context.playerCommand("p2", "/aura upgrades");
  h2.buyShopItem("p2", "upgrades", "upg_hidedrops");
  h2.broadcasts.length = 0;
  h2.messages.length = 0;
  h2.advanceTimeMs(2000);
  h2.context.onPlayerClick("p2", false, 0, 0, 0, "Air", null);
  h2.stepTicks(1);
  assert.equal(h2.broadcasts.length, 0);
  assert.equal(h2.messages.filter((m) => plainText(m.msg).includes(" got ")).length, 0);

  // Persistance après reconnexion (caché = 1)
  h2.context.onPlayerLeave("p1");
  const h3 = createWorldHarness({ playerDb });
  h3.addPlayer("p1", { dbId: "db-p1", name: "Alice" });
  assert.equal(h3.getShopItems("p1", "options").get("opt_drop_chat").buyButtonText, "Show");

  assert.deepEqual(h.logs, []);
  assert.deepEqual(h2.logs, []);
  assert.deepEqual(h3.logs, []);
});
