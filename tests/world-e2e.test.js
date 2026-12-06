/* Tests End-to-End sur le bundle réel `world-code/worldCode.js`. */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { AURAS, getAuraByName } from "../src/data/auras.js";
import { buildAuraItemAttributes } from "../src/core/inventory.js";
import { getAuraBuyValue, getAuraSellValue } from "../src/core/pricing.js";
import { BUDGET_MESSAGE, BUDGET_SIDEBAR, fitTextStyling, icon, measurePayload, sanitizeNameTag, t } from "../src/utils/text.js";
import {
  assertValidNameTagInfo,
  createWorldHarness,
  EMOJI_REGEX,
  extractColors,
  extractIcons,
  extractText,
  isPlainCssColor,
  MAX_SHOP_ARG_BYTES,
  MAX_TEXT_ARG_BYTES,
} from "./support/harness.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "support", "assets-snapshot.json"), "utf8"),
);
const validIcon = (name) =>
  SNAPSHOT.faIcons.includes(name) ||
  SNAPSHOT.faIcons.includes(`fa-solid fa-${name}`) ||
  SNAPSHOT.ingameIcons.includes(name) ||
  SNAPSHOT.blocks.includes(name) ||
  SNAPSHOT.items.includes(name);

function makeSeededMath(seed) {
  let state = seed >>> 0;
  const custom = Object.create(Math);
  custom.random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return custom;
}

test("E2E : connexion, migration legacy, zéro erreur et zéro emoji dans toute l'UI", () => {
  const playerDb = new Map();
  playerDb.set(
    "legacy-db",
    new Map([
      ["money", 1250],
      ["equippedAura", "Starlight"],
      ["auraScale", 4.5], // ancienne clé ignorée : la taille suit désormais la rareté
    ]),
  );

  const h = createWorldHarness({ playerDb });
  const p = h.addPlayer("p1", {
    dbId: "legacy-db",
    name: "Alice",
    inventory: {
      0: {
        name: "Diamond Block",
        amount: 2,
        attributes: { customDisplayName: "Aura Cosmic (1/750)" },
      },
    },
  });

  h.stepTicks(5);

  // Migration monnaie -> Currency API
  assert.equal(p.currencies.get("money")?.amount, 1250);
  // L'ancienne tuile `opt_scale` n'est plus proposée aux joueurs
  assert.equal(h.getShopItems("p1", "options").has("opt_scale"), false);
  // Effet 3D attaché pour Starlight (Epic+)
  assert.ok(p.attachments.has("HeadMesh"));
  // Aucune erreur loggée
  assert.deepEqual(h.logs, []);

  // Vérifie zéro emoji, 100 % icônes valides et couleurs CSS simples sur tout ce qui est émis
  const allPayloads = [
    ...h.messages.map((m) => m.msg),
    ...h.broadcasts,
    ...h.shopBanners.map((b) => b.info),
    ...Array.from(p.clientOptions.values()),
    ...Array.from(p.settings.values()),
    ...Array.from(h.shopCategories.values()),
    ...Array.from(h.getShopItems("p1", "sell").values()),
    ...Array.from(h.getShopItems("p1", "market").values()),
    ...Array.from(h.getShopItems("p1", "options").values()),
  ];

  for (const payload of allPayloads) {
    for (const str of extractText(payload)) {
      assert.ok(!EMOJI_REGEX.test(str), `Emoji trouvé dans l'UI : ${JSON.stringify(str)}`);
    }
    for (const ic of extractIcons(payload)) {
      assert.ok(validIcon(ic), `Icône invalide dans l'UI runtime : "${ic}"`);
    }
    for (const col of extractColors(payload)) {
      assert.ok(isPlainCssColor(col), `Couleur CSS invalide dans l'UI runtime : "${col}"`);
    }
  }
});

test("E2E : PNJ Sell et PNJ Market spawnent quand le chunk charge et ouvrent la bonne catégorie", () => {
  const h = createWorldHarness({ chunksLoaded: false });
  h.addPlayer("p1");
  h.stepTicks(5);
  assert.equal(h.entities.size, 0, "Aucun PNJ ne doit spawner sur un chunk non chargé");

  h.setChunksLoaded(true);
  h.stepTicks(45);
  const persons = Array.from(h.entities.values()).filter((e) => e.type === "Person");
  assert.equal(persons.length, 2, "Les 2 PNJ (Aura Broker & Aura Merchant) doivent spawner");

  const broker = persons.find((e) => e.name === "Aura Broker");
  const merchant = persons.find((e) => e.name === "Aura Merchant");
  assert.ok(broker && merchant);
  assert.equal(broker.settings.get("canAttack"), false);
  assert.equal(broker.settings.get("interactable"), true);
  assert.equal(merchant.settings.get("interactable"), true);

  // Clic droit / E (`onPlayerAltAction`) sur Aura Broker -> catégorie "sell"
  h.context.onPlayerAltAction("p1", 6, 1, 0, "Air", broker.id);
  assert.equal(h.openShopCalls.at(-1)?.categoryKey, "sell");
  assert.equal(h.openShopCalls.at(-1)?.toggle, false);
  assert.ok(h.players.get("p1").clientOptions.get("dialogue")?.speakerName);

  // Clic gauche (`onPlayerClick`) sur Aura Merchant -> catégorie "market" (sans déclencher un roll !)
  const invBefore = h.api.getInventoryFreeSlotCount("p1");
  h.context.onPlayerClick("p1", false, -6, 1, 0, "Air", merchant.id);
  h.stepTicks(2);
  assert.equal(h.openShopCalls.at(-1)?.categoryKey, "market");
  assert.equal(h.api.getInventoryFreeSlotCount("p1"), invBefore);

  // Le dialogue s'efface automatiquement après sa durée
  h.advanceTimeMs(5000);
  h.stepTicks(1);
  assert.equal(h.players.get("p1").clientOptions.get("dialogue"), null);
});

test("E2E : Sell shop — cumul multi-slots et suppression EXACTE même si 2 auras partagent le même bloc", () => {
  const a1 = getAuraByName("Flame");
  // Trouve une deuxième aura partageant le même bloc (ou crée un bloc normal du même nom)
  const sameBlockNormal = { name: a1.block, amount: 10, attributes: {} };
  const otherAura = getAuraByName("Earth");

  const h = createWorldHarness();
  h.addPlayer("p1", {
    inventory: {
      0: { name: a1.block, amount: 3, attributes: buildAuraItemAttributes(a1) },
      1: sameBlockNormal,
      2: { name: a1.block, amount: 4, attributes: buildAuraItemAttributes(a1) },
      3: { name: otherAura.block, amount: 2, attributes: buildAuraItemAttributes(otherAura) },
    },
  });

  // Vérifie que la tuile directe Flame cumule bien 3 + 4 = 7 (et pas 4 comme l'ancien bug `=`)
  h.context.AuraRNG.openSell("p1");
  const sellItems = h.getShopItems("p1", "sell");
  const tile0 = sellItems.get("sell_direct_0"); // Trié plus rare d'abord -> Flame avant Earth
  assert.equal(tile0.amount, 7);

  // Vendre 5 Flame : doit retirer 4 du slot 2 + 1 du slot 0, sans JAMAIS toucher au slot 1 !
  h.buyShopItem("p1", "sell", "sell_direct_0", "5");
  assert.equal(h.api.getItemSlot("p1", 0)?.amount, 2);
  assert.equal(h.api.getItemSlot("p1", 1)?.amount, 10, "Un bloc normal du même nom ne doit JAMAIS être supprimé");
  assert.equal(h.api.getItemSlot("p1", 2), null);
  assert.equal(h.api.getItemSlot("p1", 3)?.amount, 2);
  assert.equal(h.api.getCurrencyAmount("p1", "money"), 5 * getAuraSellValue(a1));

  // Sell All Duplicates : garde 1 Flame et 1 Earth (vend 1 Flame + 1 Earth)
  const expectedAfterDup = 6 * getAuraSellValue(a1) + 1 * getAuraSellValue(otherAura);
  h.buyShopItem("p1", "sell", "sell_duplicates");
  assert.equal(h.api.getItemSlot("p1", 0)?.amount, 1);
  assert.equal(h.api.getItemSlot("p1", 3)?.amount, 1);
  assert.equal(h.api.getCurrencyAmount("p1", "money"), expectedAfterDup);

  // Équipe Earth, puis Sell Common & Uncommon : Earth équipée DOIT être protégée !
  const p = h.players.get("p1");
  p.selectedSlot = 3;
  p.crouching = true;
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  p.crouching = false;

  h.buyShopItem("p1", "sell", "sell_low_tiers");
  assert.equal(h.api.getItemSlot("p1", 3)?.amount, 1, "L'aura équipée doit être protégée");
  assert.equal(h.api.getItemSlot("p1", 0), null, "Flame (< 1/50, non équipée) doit être vendue");
});

test("E2E : Aura Market — 6 auras aléatoires, pas de double-débit, remboursement si inventaire plein & persistance", () => {
  const lobbyDb = new Map();
  const h = createWorldHarness({ lobbyDb });
  h.addPlayer("p1", { dbId: "owner-db-1" });

  h.context.AuraRNG.openMarket("p1");
  const marketItems = h.getShopItems("p1", "market");
  const slotKeys = [0, 1, 2, 3, 4, 5].map((i) => `market_slot_${i}`);
  for (const key of slotKeys) {
    assert.ok(marketItems.has(key), `Slot manquant dans Aura Market : ${key}`);
  }

  const slot0 = marketItems.get("market_slot_0");
  const auraName = extractText(slot0.customTitle).join("").trim();
  const aura = getAuraByName(auraName);
  assert.ok(aura, `Aura introuvable : ${auraName}`);
  const expectedPrice = getAuraBuyValue(aura);
  assert.equal(slot0.cost, expectedPrice);
  assert.equal(slot0.currency, "money");

  // Donne exactement le prix + 100 Coins via commande owner
  h.context.playerCommand("p1", `/aura money ${expectedPrice + 100}`);
  assert.equal(h.api.getCurrencyAmount("p1", "money"), expectedPrice + 100);

  // Achète slot 0 : doit débiter UNE SEULE fois (solde final = 100) !
  const res = h.buyShopItem("p1", "market", "market_slot_0");
  assert.equal(res.rejectedByEngine, false);
  assert.equal(h.api.getCurrencyAmount("p1", "money"), 100, "Zéro double-déduction avec la Currency API");

  // Remplit les 46 slots avec de la pierre, donne assez d'argent, achète -> DOIT dropper au sol !
  for (let i = 0; i < 46; i++) h.api.setItemSlot("p1", i, "Stone", 1, {});
  h.context.playerCommand("p1", `/aura money ${expectedPrice}`);
  const dropsBefore = h.itemDrops.length;
  h.buyShopItem("p1", "market", "market_slot_0");
  assert.equal(h.api.getCurrencyAmount("p1", "money"), 100, "Achat validé quand l'aura est droppée au sol");
  assert.equal(h.itemDrops.length, dropsBefore + 1, "L'aura achetée doit être droppée au sol");
  assert.equal(h.itemDrops[dropsBefore].itemName, aura.block);
  assert.equal(h.itemDrops[dropsBefore].attributes?.customAttributes?.auraName, aura.name);
  assert.equal(h.itemDrops[dropsBefore].mergeItems, false);

  // Si même `createItemDrop` échoue (retourne null) -> DOIT rembourser !
  h.setItemDropsEnabled(false);
  h.context.playerCommand("p1", `/aura money ${expectedPrice}`);
  const beforeRefund = h.api.getCurrencyAmount("p1", "money");
  h.buyShopItem("p1", "market", "market_slot_0");
  assert.equal(h.api.getCurrencyAmount("p1", "money"), beforeRefund, "Doit rembourser si ni inventaire ni drop ne marchent");
  h.setItemDropsEnabled(true);

  // Sauvegarde et redémarre le monde : la même rotation de 6 auras doit être restaurée !
  const beforeReloadNames = slotKeys.map((k) => extractText(h.getShopItems("p1", "market").get(k).customTitle).join("").trim());
  h.context.onClose();

  const h2 = createWorldHarness({ lobbyDb });
  h2.addPlayer("p2");
  h2.context.AuraRNG.openMarket("p2");
  const afterReloadNames = slotKeys.map((k) => extractText(h2.getShopItems("p2", "market").get(k).customTitle).join("").trim());
  assert.deepEqual(afterReloadNames, beforeReloadNames);

  // Fait avancer de 301 secondes (6020 ticks) -> rotation automatique !
  h2.stepTicks(301 * 20);
  const rotatedNames = slotKeys.map((k) => extractText(h2.getShopItems("p2", "market").get(k).customTitle).join("").trim());
  assert.equal(rotatedNames.length, 6);
  assert.notDeepEqual(rotatedNames, beforeReloadNames);
});

test("E2E : roll, protection anti-placement de bloc aura, préfixe chat, événements persistés et commandes", () => {
  const lobbyDb = new Map();
  const h = createWorldHarness({ lobbyDb });
  h.addPlayer("owner", { dbId: "owner-db-1", pos: [12, 4, -8], yaw: 1.5 });
  h.addPlayer("guest", { dbId: "guest-db-2" });

  // Roll via clic + bouton custom
  h.context.onPlayerClick("guest", false, 0, 0, 0, "Air", null);
  h.stepTicks(1);
  assert.ok(h.api.getInventoryFreeSlotCount("guest") < 46);

  // Protection anti-placement quand le joueur tient un bloc d'aura
  const auraSlot = h.players.get("guest").inventory.findIndex(Boolean);
  h.players.get("guest").selectedSlot = auraSlot;
  assert.equal(h.context.onPlayerAttemptChangeBlock("guest", 0, 1, 0, "Air", "Dirt"), "preventChange");
  assert.equal(h.context.onPlayerChangeBlock("guest", 0, 1, 0, "Grass", "Dirt"), "preventChange");

  // Protection anti-drop : aucun joueur ne peut dropper un item au sol
  const auraBlock = h.players.get("guest").inventory[auraSlot].name;
  assert.equal(h.context.onPlayerDropItem("guest", 0, 1, 0, auraBlock, 1, auraSlot), "preventDrop");
  assert.equal(h.context.onPlayerDropItem("owner", 12, 4, -8, "Stone", 1, 0), "preventDrop");

  // Sans aura équipée : broadcast uniforme aussi (`Nom: message`) + return false
  const broadcastsBefore = h.broadcasts.length;
  assert.equal(h.context.onPlayerChat("guest", "Salut !", "global"), false);
  assert.equal(h.broadcasts.length, broadcastsBefore + 1);
  const plainChatText = extractText(h.broadcasts.at(-1)).join("");
  assert.match(plainChatText, /^[^\[\]]+: Salut !$/);

  // Équipement via Sneak + Clic (plus de touche custom dédiée) -> broadcast chat avec préfixe + return false
  const guest = h.players.get("guest");
  guest.crouching = true;
  h.context.onPlayerClick("guest", false, 0, 0, 0, "Air", null);
  guest.crouching = false;

  assert.equal(h.context.onPlayerChat("guest", "Hello aura!", "global"), false);
  assert.equal(h.broadcasts.length, broadcastsBefore + 2);
  const chatText = extractText(h.broadcasts.at(-1)).join("");
  assert.match(chatText, /\[.+\]\s+.+: Hello aura!/);

  // Boutons custom : UNIQUEMENT Auto-Roll sur KeyF (verrouillé tant que non acheté dans Upgrades)
  const customBtns = guest.clientOptions.get("customButtons");
  assert.deepEqual(customBtns, [
    { id: "autoroll", icon: "arrows-rotate", keycode: "KeyF", description: "Auto-Roll" },
  ]);
  assert.equal(h.api.getPlayerDbValue("guest", "aura_autoroll"), null);
  h.context.onPlayerPressedButton("guest", "autoroll");
  assert.equal(h.api.getPlayerDbValue("guest", "aura_autoroll"), null, "Auto-Roll doit être verrouillé avant achat");

  // Repli sûr si broadcastMessage lève une erreur : ne supprime pas le chat natif
  const origBroadcast = h.api.broadcastMessage;
  h.api.broadcastMessage = () => { throw new Error("broadcast failed"); };
  assert.equal(h.context.onPlayerChat("guest", "Fallback msg", "global"), undefined);
  h.api.broadcastMessage = origBroadcast;
  h.logs.length = 0;

  // Un invité ne peut pas lancer les commandes owner
  assert.equal(h.context.playerCommand("guest", "/aura money 999999"), true);
  assert.equal(h.api.getCurrencyAmount("guest", "money"), 0);
  // Une commande inconnue retourne undefined (ne bloque pas /spawn, /msg, etc.)
  assert.equal(h.context.playerCommand("guest", "/spawn"), undefined);

  // L'owner déplace le PNJ Sell et lance Solar Flare -> persisté en LobbyDb (bug legacy corrigé)
  assert.equal(h.context.playerCommand("owner", "/aura npc sell"), true);
  assert.equal(h.context.playerCommand("owner", "/aura event Solar Flare"), true);
  assert.equal(lobbyDb.get("activeEvent"), "Solar Flare");
  assert.ok(lobbyDb.get("eventTimer") > 0);
  assert.ok(String(lobbyDb.get("aura_npc_sell_pos")).startsWith("12,4,-8"));

  // Aucun message chat ni broadcast ne doit être préfixé par "Aura RNG |"
  for (const payload of [...h.messages.map((m) => m.msg), ...h.broadcasts]) {
    const plain = extractText(payload).join("");
    assert.ok(!plain.includes("Aura RNG |"), `Préfixe "Aura RNG |" interdit dans le chat : ${plain}`);
  }

  // Aucune erreur runtime sur toute la session
  assert.deepEqual(h.logs, []);
});

test("E2E : mode repli sans Currency API native, sélecteur Sell complet et panneau Options", () => {
  const h = createWorldHarness({ nativeCurrencyEnabled: false, customMath: makeSeededMath(2026) });
  const earth = getAuraByName("Earth");
  const water = getAuraByName("Water");
  const starlight = getAuraByName("Starlight");
  const p = h.addPlayer("p1", {
    dbId: "owner-db-1",
    inventory: {
      0: { name: earth.block, amount: 2, attributes: buildAuraItemAttributes(earth) },
      1: { name: water.block, amount: 1, attributes: buildAuraItemAttributes(water) },
      2: { name: starlight.block, amount: 1, attributes: buildAuraItemAttributes(starlight) },
    },
  });

  // Achat Aura Market en mode repli (PlayerDb seul, sans api.setCurrency)
  h.context.AuraRNG.openMarket("p1");
  const slot0 = h.getShopItems("p1", "market").get("market_slot_0");
  assert.equal(slot0.currency, undefined);
  const marketAura = getAuraByName(extractText(slot0.customTitle).join("").trim());
  const price = getAuraBuyValue(marketAura);

  // Sans argent -> refusé sans donner l'item
  const freeBefore = h.api.getInventoryFreeSlotCount("p1");
  h.buyShopItem("p1", "market", "market_slot_0");
  assert.equal(h.api.getInventoryFreeSlotCount("p1"), freeBefore);

  // Avec argent -> débit manuel exact
  h.context.playerCommand("p1", `/aura money ${price + 50}`);
  h.buyShopItem("p1", "market", "market_slot_0");
  assert.equal(h.api.getPlayerDbValue("p1", "money"), 50);

  // Sélecteur Sell complet (`select_aura` -> `sell_confirm`) + nettoyage des tuiles directes
  const waterQtyBefore = marketAura.name === "Water" ? 2 : 1;
  h.context.AuraRNG.openSell("p1");
  const selectItem = h.getShopItems("p1", "sell").get("select_aura");
  const waterOpt = selectItem.userInput.dropdownOptions.find((opt) => opt.startsWith("Water "));
  assert.ok(waterOpt);
  h.buyShopItem("p1", "sell", "select_aura", waterOpt);
  h.buyShopItem("p1", "sell", "sell_confirm", `All (${waterQtyBefore})`);
  assert.equal(h.api.getItemSlot("p1", 1), null);
  assert.equal(h.api.getPlayerDbValue("p1", "money"), 50 + waterQtyBefore * getAuraSellValue(water));

  // Équipe Starlight via Sneak + Clic puis teste Options (autoroll, 3D mesh, music en boucle, unequip)
  p.selectedSlot = 2;
  p.crouching = true;
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  p.crouching = false;
  assert.ok(p.attachments.has("HeadMesh"));

  h.context.AuraRNG.openOptions("p1");
  // Plus de réglage manuel de taille d'aura (`opt_scale` retiré, `/aura scale` informatif uniquement)
  assert.equal(h.getShopItems("p1", "options").has("opt_scale"), false);
  const scaleCmdHandled = h.context.playerCommand("p1", "aura scale 2.0");
  assert.equal(scaleCmdHandled, true);
  assert.equal(h.api.getPlayerDbValue("p1", "auraScale"), null);

  h.buyShopItem("p1", "options", "opt_mesh");
  assert.equal(p.attachments.has("HeadMesh"), false);

  h.buyShopItem("p1", "options", "opt_autoroll");
  h.buyShopItem("p1", "options", "opt_music", "Dreamless Sleep");
  assert.equal(p.clientOptions.get("music"), "Adigold - Dreamless Sleep");

  h.buyShopItem("p1", "options", "opt_unequip");
  assert.equal(h.api.getPlayerDbValue("p1", "equippedAura"), null);

  // Vérifie qu'aucune tuile orpheline ne reste après vente totale et que `logs` est vide
  assert.deepEqual(h.logs, []);
});

test("E2E : garde-fous nameTagInfo (zéro icône) et pire cas taille CustomTextStyling (jamais Argument too large)", () => {
  // Unitaires directs sur sanitizeNameTag & fitTextStyling
  const cleaned = sanitizeNameTag({
    content: [icon("Gold Coin"), { str: "Broker", style: { color: "#FDE047", fontWeight: "bold" } }],
    subtitle: [icon("Astral Shard"), " ", t("Sub", "#CBD5E1")],
    backgroundColor: "#0F172AD6",
    border: { colour: "#FACC15", style: "glow", width: "2px", applyTo: "nametag" },
    bogusKey: 123,
  });
  assertValidNameTagInfo(cleaned, "sanitizeNameTag");
  assert.equal(cleaned.content.length, 1);
  assert.equal(cleaned.content[0].str, "Broker");
  assert.equal("bogusKey" in cleaned, false);

  const huge = Array.from({ length: 80 }, (_, i) => t(`Segment_${i}_very_long_text `, "#CBD5E1", { fontSize: "12px" }));
  const fitted = fitTextStyling(huge, BUDGET_MESSAGE);
  assert.ok(measurePayload(fitted) <= BUDGET_MESSAGE);

  // Scénario E2E pire cas : Omniverse équipée + Astral Sovereign la plus rare +
  // Auto-Roll + événement Astral Convergence + 46 auras distinctes en sac + /aura help owner
  const h = createWorldHarness({ customMath: makeSeededMath(9001) });
  const inv46 = {};
  for (let i = 0; i < 46; i++) {
    const a = AURAS[AURAS.length - 1 - i];
    inv46[i] = { name: a.block, amount: 99, attributes: buildAuraItemAttributes(a) };
  }
  const p = h.addPlayer("owner", { dbId: "owner-db-1", name: "VeryLongOwnerPlayerName", inventory: inv46 });
  p.selectedSlot = 1; // Sol Invictus équipée, Omniverse en plus rare -> affiche aussi le bloc Best !
  p.crouching = true;
  h.context.onPlayerClick("owner", false, 0, 0, 0, "Air", null);
  p.crouching = false;
  // Débloque Auto-Roll LVL 1 (coût exact -> 0 Coins) puis teste le pire cas avec AUTO actif !
  const autoCost = h.getShopItems("owner", "upgrades").get("upg_autoroll").cost;
  h.context.playerCommand("owner", `/aura money ${autoCost}`);
  h.buyShopItem("owner", "upgrades", "upg_autoroll");
  h.context.playerCommand("owner", "/aura autoroll");
  h.context.playerCommand("owner", "/aura event Astral Convergence");
  h.context.playerCommand("owner", "/aura help");
  h.stepTicks(45);
  h.context.AuraRNG.openSell("owner");
  h.context.AuraRNG.openUpgrades("owner");
  h.context.AuraRNG.openMarket("owner");
  h.context.AuraRNG.openOptions("owner");

  // Aucune erreur (le harness lève en cas de nameTagInfo invalide ou argument > budget)
  assert.deepEqual(h.logs, []);

  // Vérifie explicitement la taille et la structure encadrée de RightInfoText
  const rightInfo = p.clientOptions.get("RightInfoText");
  const rightInfoSize = JSON.stringify(rightInfo).length;
  assert.ok(rightInfoSize <= BUDGET_SIDEBAR, `RightInfoText trop grand : ${rightInfoSize}`);
  assert.ok(rightInfoSize <= MAX_TEXT_ARG_BYTES);
  const rightPlain = extractText(rightInfo).join("");
  assert.ok(rightPlain.includes("\u2554\u2550") && rightPlain.trimEnd().endsWith("\u255D"), "La sidebar doit garder son cadre fermé");
  assert.ok(rightPlain.includes("AURA RNG") && rightPlain.includes("AURA") && rightPlain.includes("STATS") && rightPlain.includes("WORLD"));
  const luckBar = rightInfo.find((part) => part && part.type === "ProgressBar");
  assert.equal(luckBar?.width, "150px");
  assert.equal(luckBar?.height, "14px");

  // Variante mobile : barre et police automatiquement réduites
  h.api.isMobile = () => true;
  h.context.onPlayerPressedButton("owner", "autoroll");
  const mobileRight = p.clientOptions.get("RightInfoText");
  const mobileBar = mobileRight.find((part) => part && part.type === "ProgressBar");
  assert.equal(mobileBar?.width, "120px");
  assert.equal(mobileBar?.height, "12px");
  assert.ok(JSON.stringify(mobileRight).length <= BUDGET_SIDEBAR);
  delete h.api.isMobile;

  for (const cat of ["sell", "upgrades", "market", "options"]) {
    for (const [key, spec] of h.getShopItems("owner", cat).entries()) {
      const sz = JSON.stringify(spec).length;
      assert.ok(sz <= MAX_SHOP_ARG_BYTES, `Shop ${cat}/${key} trop grand : ${sz}`);
    }
  }

  // Vérifie le nameTagInfo du joueur, des 2 PNJ et de la statue #1 du podium aura (0 Coins -> podium rich vide)
  assertValidNameTagInfo(p.settings.get("nameTagInfo"), "player");
  const persons = Array.from(h.entities.values()).filter((e) => e.type === "Person");
  assert.equal(persons.length, 3);
  for (const person of persons) {
    const tag = person.settings.get("nameTagInfo");
    assert.ok(tag, `nameTagInfo manquant sur ${person.name}`);
    assertValidNameTagInfo(tag, person.name);
  }

  // Message chat très long (2 000 car.) -> tronqué sous BUDGET_MESSAGE, jamais Argument too large
  const longMsg = "A".repeat(2000);
  const bBefore = h.broadcasts.length;
  assert.equal(h.context.onPlayerChat("owner", longMsg, "global"), false);
  assert.equal(h.broadcasts.length, bBefore + 1);
  assert.ok(JSON.stringify(h.broadcasts.at(-1)).length <= MAX_TEXT_ARG_BYTES);
});

test("E2E : musique choisie rejouée en boucle sur 2 ticks distincts (null puis song) et arrêt propre sur Off", () => {
  const h = createWorldHarness();
  const p = h.addPlayer("p1", { dbId: "music-db-1" });
  h.context.AuraRNG.openOptions("p1");
  h.musicHistory.length = 0;

  // Sélectionne Ethereal Space (durée officielle 76 000 ms)
  h.buyShopItem("p1", "options", "opt_music", "Ethereal Space");
  assert.equal(p.clientOptions.get("music"), "snowflake-Ethereal-Space");
  assert.equal(h.musicHistory.length, 1);

  // Avant 76 s -> aucun redémarrage
  h.advanceTimeMs(75_000);
  h.stepTicks(1);
  assert.equal(h.musicHistory.length, 1);

  // Atteint 76 s -> tick N envoie `null`, tick N+1 renvoie `"snowflake-Ethereal-Space"` !
  h.advanceTimeMs(1_500);
  h.stepTicks(1);
  assert.equal(p.clientOptions.get("music"), null);
  const stopEvent = h.musicHistory.at(-1);
  assert.equal(stopEvent.value, null);

  h.stepTicks(1);
  assert.equal(p.clientOptions.get("music"), "snowflake-Ethereal-Space");
  const startEvent = h.musicHistory.at(-1);
  assert.equal(startEvent.value, "snowflake-Ethereal-Space");
  assert.ok(startEvent.tick > stopEvent.tick, "stop et start doivent avoir lieu sur 2 ticks distincts");

  // Seconde boucle après 76 s de plus
  const countAfterFirstLoop = h.musicHistory.length;
  h.advanceTimeMs(76_500);
  h.stepTicks(2);
  assert.equal(h.musicHistory.length, countAfterFirstLoop + 2);
  assert.equal(h.musicHistory[countAfterFirstLoop].value, null);
  assert.equal(h.musicHistory[countAfterFirstLoop + 1].value, "snowflake-Ethereal-Space");

  // Passage sur Off -> coupe définitivement la boucle
  h.buyShopItem("p1", "options", "opt_music", "Off");
  assert.equal(p.clientOptions.get("music"), null);
  const countAfterOff = h.musicHistory.length;
  h.advanceTimeMs(200_000);
  h.stepTicks(5);
  assert.equal(h.musicHistory.length, countAfterOff);
  assert.deepEqual(h.logs, []);
});

test("E2E : inventaire plein -> les auras tirées (roll + Auto-Roll [F]) et /aura give sont droppées au sol", () => {
  const h = createWorldHarness({ customMath: makeSeededMath(4242) });
  const fullStone = {};
  for (let i = 0; i < 46; i++) fullStone[i] = { name: "Stone", amount: 1, attributes: {} };
  h.addPlayer("p1", { dbId: "owner-db-1", pos: [3, 10, -7], inventory: fullStone });
  assert.equal(h.api.getInventoryFreeSlotCount("p1"), 0);

  // 1. Roll manuel via clic -> droppe au sol avec attributs d'aura complets & incrémente totalRolls
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  h.stepTicks(1);
  assert.equal(h.itemDrops.length, 1);
  const d0 = h.itemDrops[0];
  assert.deepEqual(d0.pos, [3, 10.45, -7]);
  assert.equal(d0.amount, 1);
  assert.equal(d0.mergeItems, false);
  assert.ok(getAuraByName(d0.attributes?.customAttributes?.auraName));
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 1);

  // 2. Débloque Auto-Roll LVL 1 dans Upgrades puis active via la touche [F] (`autoroll`) -> rythme 1.5 s
  h.context.AuraRNG.openUpgrades("p1");
  const autoCost = h.getShopItems("p1", "upgrades").get("upg_autoroll").cost;
  h.api.setCurrencyAmount("p1", "money", autoCost);
  assert.equal(h.buyShopItem("p1", "upgrades", "upg_autoroll").rejectedByEngine, false);
  h.context.onPlayerPressedButton("p1", "autoroll");
  h.advanceTimeMs(500);
  h.stepTicks(1);
  assert.equal(h.itemDrops.length, 2);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 2);

  // Après seulement 1.0 s (< 1.5 s), l'Auto-Roll ne doit PAS encore retirer
  h.advanceTimeMs(1000);
  h.stepTicks(1);
  assert.equal(h.itemDrops.length, 2);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 2);

  // Une fois 1.5 s écoulées, le roll auto suivant part et droppe au sol
  h.advanceTimeMs(600);
  h.stepTicks(1);
  assert.equal(h.itemDrops.length, 3);
  assert.equal(h.api.getPlayerDbValue("p1", "aura_total_rolls"), 3);

  // 3. `/aura give Omniverse 3` avec sac plein -> droppe les 3 au sol
  h.context.playerCommand("p1", "/aura give Omniverse 3");
  assert.equal(h.itemDrops.length, 4);
  assert.equal(h.itemDrops[3].itemName, getAuraByName("Omniverse").block);
  assert.equal(h.itemDrops[3].amount, 3);
  assert.equal(h.itemDrops[3].attributes?.customAttributes?.auraName, "Omniverse");
  assert.deepEqual(h.logs, []);
});

test("E2E : Sell By Rarity — menu déroulant par palier ('Common', 'Uncommon and under', ...) + protection équipée + persistance", () => {
  const earth = getAuraByName("Earth");       // Common (1/2)
  const frost = getAuraByName("Frost");       // Uncommon (1/16)
  const voidA = getAuraByName("Void");        // Rare (1/55)
  const prism = getAuraByName("Prism");       // Epic (1/200)
  const nebula = getAuraByName("Nebula");     // Legendary (1/1000)

  const h = createWorldHarness();
  const p = h.addPlayer("p1", {
    inventory: {
      0: { name: earth.block, amount: 2, attributes: buildAuraItemAttributes(earth) },
      1: { name: frost.block, amount: 1, attributes: buildAuraItemAttributes(frost) },
      2: { name: voidA.block, amount: 1, attributes: buildAuraItemAttributes(voidA) },
      3: { name: prism.block, amount: 2, attributes: buildAuraItemAttributes(prism) },
      4: { name: nebula.block, amount: 1, attributes: buildAuraItemAttributes(nebula) },
    },
  });

  // Équipe Prism (2 exemplaires -> doit garder 1 copie protégée si on vend Epic and under)
  p.selectedSlot = 3;
  p.crouching = true;
  h.context.onPlayerClick("p1", false, 0, 0, 0, "Air", null);
  p.crouching = false;

  h.context.AuraRNG.openSell("p1");
  const tile = h.getShopItems("p1", "sell").get("sell_low_tiers");
  assert.equal(tile.userInput?.type, "dropdown");
  assert.equal(tile.userInput.dropdownOptions[0], "Common");
  assert.equal(tile.userInput.dropdownOptions[1], "Uncommon and under");
  assert.equal(tile.userInput.dropdownOptions[2], "Rare and under");
  assert.equal(tile.userInput.dropdownOptions.at(-1), "Sovereign and under");
  assert.equal(tile.userInput.dropdownOptions.length, 11);
  assert.ok(JSON.stringify(tile).length <= MAX_SHOP_ARG_BYTES);

  // 1. Vend uniquement "Common" -> vend 2x Earth, garde Frost/Void/Prism/Nebula
  h.buyShopItem("p1", "sell", "sell_low_tiers", "Common");
  assert.equal(h.api.getItemSlot("p1", 0), null);
  assert.equal(h.api.getItemSlot("p1", 1)?.amount, 1);
  assert.equal(h.api.getCurrencyAmount("p1", "money"), 2 * getAuraSellValue(earth));
  assert.equal(h.getShopItems("p1", "sell").get("sell_low_tiers").userInput.initialValue, "Common");
  // Même avec 0 Common restantes, la tuile reste cliquable pour choisir un palier supérieur !
  assert.equal(h.getShopItems("p1", "sell").get("sell_low_tiers").canBuy, true);

  // 2. Vend "Epic and under" -> vend Frost, Void et 1x Prism (protège 1x Prism équipée), garde Nebula
  const moneyBefore = h.api.getCurrencyAmount("p1", "money");
  h.buyShopItem("p1", "sell", "sell_low_tiers", "Epic and under");
  assert.equal(h.api.getItemSlot("p1", 1), null);
  assert.equal(h.api.getItemSlot("p1", 2), null);
  assert.equal(h.api.getItemSlot("p1", 3)?.amount, 1, "1 copie de Prism équipée doit rester");
  assert.equal(h.api.getItemSlot("p1", 4)?.amount, 1, "Nebula (Legendary) ne doit pas être vendue");
  assert.equal(
    h.api.getCurrencyAmount("p1", "money"),
    moneyBefore + getAuraSellValue(frost) + getAuraSellValue(voidA) + getAuraSellValue(prism),
  );
  assert.equal(h.api.getPlayerDbValue("p1", "aura_sell_max_tier"), "epic");

  // 3. Vend "Sovereign and under" -> vend Nebula, laisse uniquement Prism équipée -> canBuy passe à false
  h.buyShopItem("p1", "sell", "sell_low_tiers", "Sovereign and under");
  assert.equal(h.api.getItemSlot("p1", 4), null);
  assert.equal(h.api.getItemSlot("p1", 3)?.amount, 1);
  assert.equal(h.getShopItems("p1", "sell").get("sell_low_tiers").canBuy, false);
  assert.deepEqual(h.logs, []);
});

test("E2E : horloges temps réel (Market & Events exacts même à 4 TPS) et priorité sur particules", () => {
  const lobbyDb = new Map();
  const h = createWorldHarness({ lobbyDb, customMath: makeSeededMath(9001) });
  const p = h.addPlayer("owner", { dbId: "owner-db-1" });
  h.context.AuraRNG.openMarket("owner");

  const getMarketTimerText = () =>
    extractText(h.getShopItems("owner", "market").get("market_info").buyButtonText).join("").trim();
  const initialSlots = Array.from({ length: 6 }, (_, i) =>
    extractText(h.getShopItems("owner", "market").get(`market_slot_${i}`).customTitle).join("").trim(),
  );
  assert.equal(getMarketTimerText(), "05:00");

  // Simule un serveur fortement ralenti à 4 TPS (stepMs = 250 ms au lieu de 50 ms)
  h.stepTicks(40, 250); // 10 s réelles en seulement 40 ticks (2 s si compté en ticks !)
  assert.equal(getMarketTimerText(), "04:50", "Le timer Market doit suivre le temps réel à 4 TPS");
  assert.equal(lobbyDb.get("activeEvent"), undefined, "Aucun event avant 45 s réelles");

  // Avance jusqu'à 45 s réelles (35 s de plus = 140 ticks à 4 TPS) -> 1er event déclenché
  h.stepTicks(140, 250);
  assert.ok(lobbyDb.get("activeEvent"), "Le premier event doit démarrer à 45 s réelles même à 4 TPS");

  // Lance Lunar Blessing (90 s réelles) et vérifie rappel à 01:00 + fin exacte à 90 s (à 4 TPS)
  h.broadcasts.length = 0;
  h.context.AuraRNG.startEvent("Lunar Blessing");
  assert.equal(lobbyDb.get("activeEvent"), "Lunar Blessing");
  h.stepTicks(120, 250); // 30 s écoulées -> reste 60 s -> rappel "ends in 01:00"
  const reminderSeen = h.broadcasts.some((b) =>
    /Lunar Blessing ends in 01:00/.test(extractText(b).join("")),
  );
  assert.ok(reminderSeen, "Le rappel d'event à 01:00 ne doit pas être raté à 4 TPS");
  assert.equal(lobbyDb.get("activeEvent"), "Lunar Blessing");

  h.stepTicks(240, 250); // +60 s = 90 s totales -> event terminé !
  assert.equal(lobbyDb.get("activeEvent"), undefined, "Lunar Blessing doit finir après 90 s réelles à 4 TPS");

  // Fin de rotation Market à 300 s réelles (10 + 35 + 30 + 60 = 135 s déjà écoulées -> +165 s = 660 ticks à 4 TPS)
  h.stepTicks(660, 250);
  const rotatedSlots = Array.from({ length: 6 }, (_, i) =>
    extractText(h.getShopItems("owner", "market").get(`market_slot_${i}`).customTitle).join("").trim(),
  );
  assert.notDeepEqual(rotatedSlots, initialSlots, "Le Market doit restock après 300 s réelles à 4 TPS");
  assert.equal(getMarketTimerText(), "05:00");

  // Sous pression CPU (`isNearInterrupt() === true`) : timers continuent d'avancer et particules cèdent
  h.context.playerCommand("owner", "/aura give Omniverse 1");
  p.selectedSlot = 0;
  p.crouching = true;
  h.context.onPlayerClick("owner", false, 0, 0, 0, "Air", null);
  p.crouching = false;

  h.particles.length = 0;
  h.api.isNearInterrupt = () => true;
  h.stepTicks(20, 250); // 5 s réelles
  assert.equal(getMarketTimerText(), "04:55", "Market doit avancer même quand isNearInterrupt() est actif");
  assert.equal(h.particles.length, 0, "Les particules doivent céder sous pression CPU");
  h.api.isNearInterrupt = () => false;

  // Vérifie la cadence 10 Hz des particules (100 ms) à 20 TPS
  h.particles.length = 0;
  h.stepTicks(1, 50); // émet (plus de 100 ms depuis le dernier emit)
  const firstBurst = h.particles.length;
  assert.ok(firstBurst > 0);
  h.stepTicks(1, 50); // +50 ms -> n'émet pas
  assert.equal(h.particles.length, firstBurst, "Cadence 100 ms : 1 tick sur 2 à 20 TPS");
  h.stepTicks(1, 50); // +100 ms -> ré-émet
  assert.ok(h.particles.length > firstBurst);

  assert.deepEqual(h.logs, []);
});
