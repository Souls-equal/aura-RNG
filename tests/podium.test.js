import test from "node:test";
import assert from "node:assert/strict";
import { DB_KEYS, PODIUM_CONFIG } from "../src/config.js";
import { getAuraByName } from "../src/data/auras.js";
import { packTop, setScore, unpackTop, upsertBest } from "../src/core/podiumBoard.js";
import { createWorldHarness, extractText } from "./support/harness.js";

const plainText = (node) => extractText(node).join("");

function getStatues(h, prefix) {
  return Array.from(h.entities.values())
    .filter((e) => typeof e.name === "string" && e.name.startsWith(prefix))
    .sort((a, b) => a.name.localeCompare(b.name));
}

test("PODIUM_CONFIG : coordonnées exactes triées du plus haut (Gold) au plus bas (Bronze) pour les 2 podiums", () => {
  const [aGold, aSilver, aBronze] = PODIUM_CONFIG.aura.slots;
  assert.deepEqual(aGold.position, [1123, 1016, 1087]);
  assert.deepEqual(aSilver.position, [1121, 1015, 1087]);
  assert.deepEqual(aBronze.position, [1125, 1014, 1087]);
  assert.ok(aGold.position[1] > aSilver.position[1] && aSilver.position[1] > aBronze.position[1]);

  const [rGold, rSilver, rBronze] = PODIUM_CONFIG.rich.slots;
  assert.deepEqual(rGold.position, [1150, 1016, 1087]);
  assert.deepEqual(rSilver.position, [1150, 1015, 1085]);
  assert.deepEqual(rBronze.position, [1150, 1014, 1089]);
  assert.ok(rGold.position[1] > rSilver.position[1] && rSilver.position[1] > rBronze.position[1]);
});

test("podiumBoard : upsertBest (auras), setScore (plus riches), déduplication et pack/unpack tolérant", () => {
  // Mode best (podium auras)
  let auras = [];
  auras = upsertBest(auras, { id: "db-a", name: "Alice", score: 10, label: "Flame" });
  auras = upsertBest(auras, { id: "db-b", name: "Bob", score: 1000, label: "Nebula" });
  auras = upsertBest(auras, { id: "db-c", name: "Charlie", score: 350000, label: "Chronos" });
  assert.deepEqual(auras.map((e) => e.id), ["db-c", "db-b", "db-a"]);

  // Une aura plus faible ne déclasse pas le joueur mais rafraîchit son pseudo
  auras = upsertBest(auras, { id: "db-c", name: "Charlie2", score: 2, label: "Earth" });
  assert.equal(auras.length, 3);
  assert.equal(auras[0].name, "Charlie2");
  assert.equal(auras[0].label, "Chronos");
  assert.equal(auras[0].score, 350000);

  // Round-trip avec labels + compatibilité ancien format [id, name, auraName, chance]
  assert.deepEqual(unpackTop(packTop(auras)), auras);
  const legacy = unpackTop(JSON.stringify([["db-x", "Old", "Nebula", 1000]]));
  assert.deepEqual(legacy, [{ id: "db-x", name: "Old", score: 1000, label: "Nebula" }]);

  // Mode current (podium plus riches)
  let rich = [];
  rich = setScore(rich, { id: "db-a", name: "Alice", score: 500 });
  rich = setScore(rich, { id: "db-b", name: "Bob", score: 1200 });
  rich = setScore(rich, { id: "db-c", name: "Charlie", score: 0 }); // 0 n'occupe pas le podium
  assert.deepEqual(rich.map((e) => [e.id, e.score]), [["db-b", 1200], ["db-a", 500]]);

  // Bob dépense ses Coins -> repasse derrière Alice
  rich = setScore(rich, { id: "db-b", name: "Bob", score: 100 });
  assert.deepEqual(rich.map((e) => [e.id, e.score]), [["db-a", 500], ["db-b", 100]]);

  // Alice tombe à 0 -> retirée du classement
  rich = setScore(rich, { id: "db-a", name: "Alice", score: 0 });
  assert.deepEqual(rich.map((e) => [e.id, e.score]), [["db-b", 100]]);
  assert.deepEqual(unpackTop(packTop(rich)), rich);

  // Résilience DB corrompue
  assert.deepEqual(unpackTop(""), []);
  assert.deepEqual(unpackTop(null), []);
  assert.deepEqual(unpackTop("{broken"), []);
  assert.deepEqual(unpackTop('[["bad"]]'), []);
});

test("E2E Podiums (style Christmas Party, par serveur) : Top 3 Auras + Top 3 Plus Riches + isolation serveur", () => {
  const playerDb = new Map();
  const lobbyDb = new Map();
  const h = createWorldHarness({ lobbyDb, playerDb, ownerDbId: "db-owner" });

  const seed = (dbId, auraName, coins) => {
    const map = new Map();
    if (auraName) {
      const aura = getAuraByName(auraName);
      map.set(DB_KEYS.bestName, aura.name);
      map.set(DB_KEYS.bestChance, aura.chance);
    }
    if (coins > 0) map.set(DB_KEYS.money, coins);
    playerDb.set(dbId, map);
  };
  seed("db-alice", "Nebula", 2500);
  seed("db-bob", "Earth", 9000);
  seed("db-charlie", "Chronos", 400);

  h.addPlayer("p1", { dbId: "db-alice", name: "Alice", cosmetics: { skin: "astronaut", hat: "star_cap" } });
  h.addPlayer("p2", { dbId: "db-bob", name: "Bob", cosmetics: { skin: "miner" } });
  h.addPlayer("p3", { dbId: "db-charlie", name: "Charlie", cosmetics: { skin: "wizard" } });
  h.stepTicks(1);

  // --- Podium 1 : Rarest Aura (Charlie > Alice > Bob) ---
  let auraStatues = getStatues(h, "AuraRNGPodium:");
  assert.equal(auraStatues.length, 3);
  assert.deepEqual(auraStatues[0].pos, [1123, 1016, 1087]);
  assert.deepEqual(auraStatues[1].pos, [1121, 1015, 1087]);
  assert.deepEqual(auraStatues[2].pos, [1125, 1014, 1087]);
  assert.equal(auraStatues[0].rot[1], 0);
  assert.equal(auraStatues[1].rot[1], 0);
  assert.equal(auraStatues[2].rot[1], 0);
  assert.equal(auraStatues[0].settings.get("lockHeadToBody"), true);
  assert.deepEqual(auraStatues[0].opts.textures, { skin: "wizard" });
  assert.match(plainText(auraStatues[0].settings.get("nameTagInfo").content), /1st.*Charlie/);
  assert.match(plainText(auraStatues[0].settings.get("nameTagInfo").subtitle), /Chronos/);
  assert.match(plainText(auraStatues[1].settings.get("nameTagInfo").content), /2nd.*Alice/);
  assert.match(plainText(auraStatues[2].settings.get("nameTagInfo").content), /3rd.*Bob/);

  // --- Podium 2 : Plus Riches (Bob 9,000 > Alice 2,500 > Charlie 400) ---
  let richStatues = getStatues(h, "AuraRNGRichPodium:");
  assert.equal(richStatues.length, 3);
  assert.deepEqual(richStatues[0].pos, [1150, 1016, 1087]);
  assert.deepEqual(richStatues[1].pos, [1150, 1015, 1085]);
  assert.deepEqual(richStatues[2].pos, [1150, 1014, 1089]);
  assert.equal(richStatues[0].rot[1], Math.PI * 1.5);
  assert.equal(richStatues[0].settings.get("lockHeadToBody"), true);
  assert.deepEqual(richStatues[0].opts.textures, { skin: "miner" });
  assert.match(plainText(richStatues[0].settings.get("nameTagInfo").content), /1st.*Bob/);
  assert.match(plainText(richStatues[0].settings.get("nameTagInfo").subtitle), /9,000 Coins/);
  assert.match(plainText(richStatues[1].settings.get("nameTagInfo").content), /2nd.*Alice/);
  assert.match(plainText(richStatues[1].settings.get("nameTagInfo").subtitle), /2,500 Coins/);
  assert.match(plainText(richStatues[2].settings.get("nameTagInfo").content), /3rd.*Charlie/);
  assert.match(plainText(richStatues[2].settings.get("nameTagInfo").subtitle), /400 Coins/);

  // Un 4e joueur obtient Omniverse et 50,000 Coins -> prend #1 sur les 2 podiums
  h.addPlayer("owner", { dbId: "db-owner", name: "Dana", cosmetics: { skin: "king" } });
  h.context.playerCommand("owner", "/aura give Omniverse");
  h.context.playerCommand("owner", "/aura money 50000");

  assert.deepEqual(h.context.AuraRNG.getPodium("aura").map((e) => [e.name, e.label]), [
    ["Dana", "Omniverse"],
    ["Charlie", "Chronos"],
    ["Alice", "Nebula"],
  ]);
  assert.deepEqual(h.context.AuraRNG.getPodium("rich").map((e) => [e.name, e.score]), [
    ["Dana", 50000],
    ["Bob", 9000],
    ["Alice", 2500],
  ]);

  // Dana dépense presque tout (-49500 Coins -> reste 500) -> Bob reprend #1, Alice #2, Dana #3 !
  h.context.playerCommand("owner", "/aura money -49500");
  assert.deepEqual(h.context.AuraRNG.getPodium("rich").map((e) => [e.name, e.score]), [
    ["Bob", 9000],
    ["Alice", 2500],
    ["Dana", 500],
  ]);

  // Achat au Market via Currency API native -> met aussi à jour le podium des plus riches !
  h.context.playerCommand("owner", "/aura money 1000000000");
  assert.equal(h.context.AuraRNG.getPodium("rich")[0].name, "Dana");
  const beforeBuy = h.context.AuraRNG.getPodium("rich")[0].score;
  const marketSlot = h.getShopItems("owner", "market").get("market_slot_0");
  assert.ok(marketSlot && marketSlot.cost > 0);
  const res = h.buyShopItem("owner", "market", "market_slot_0");
  assert.equal(res.rejectedByEngine, false);
  assert.equal(h.context.AuraRNG.getPodium("rich")[0].score, beforeBuy - marketSlot.cost);

  // Déconnexion des joueurs -> les classements restent dans le LobbyDb de CE serveur
  h.removePlayer("p1");
  h.removePlayer("p2");
  h.removePlayer("p3");
  h.removePlayer("owner");
  h.stepTicks(100);
  assert.equal(getStatues(h, "AuraRNGPodium:").length, 3);
  assert.equal(getStatues(h, "AuraRNGRichPodium:").length, 3);

  // Pas de propagation inter-serveurs (virus) : un autre serveur reste vide même si Dana le rejoint sans aura/coins
  const otherServer = createWorldHarness({ lobbyDb: new Map() });
  otherServer.stepTicks(2);
  assert.equal(otherServer.context.AuraRNG.getPodium("aura").length, 0);
  assert.equal(otherServer.context.AuraRNG.getPodium("rich").length, 0);
  assert.equal(getStatues(otherServer, "AuraRNGPodium:").length, 0);
  assert.equal(getStatues(otherServer, "AuraRNGRichPodium:").length, 0);
});

test("E2E Podiums : adoption après reload, entités tierces intactes, chunks, commandes et cycle de vie", () => {
  const lobbyDb = new Map();
  lobbyDb.set("aura_podium_top_v1", JSON.stringify([["db-1", "Alice", 1000, "Nebula"]]));
  lobbyDb.set("aura_podium_rich_v1", JSON.stringify([["db-2", "Bob", 7777]]));

  const initialEntities = new Map();
  initialEntities.set("stale_aura_1", {
    id: "stale_aura_1",
    type: "Person",
    opts: { size: 1, pose: "standing", textures: {} },
    name: "AuraRNGPodium:1",
    pos: [1123, 1016, 1087],
    rot: [0, 0, 0],
    settings: new Map(),
    attachments: new Map(),
    following: null,
  });
  initialEntities.set("stale_rich_1", {
    id: "stale_rich_1",
    type: "Person",
    opts: { size: 1, pose: "standing", textures: {} },
    name: "AuraRNGRichPodium:1",
    pos: [1150, 1016, 1087],
    rot: [0, 0, 0],
    settings: new Map(),
    attachments: new Map(),
    following: null,
  });
  initialEntities.set("bystander", {
    id: "bystander",
    type: "Box",
    opts: {},
    name: "DecorTrophy",
    pos: [1150, 1016, 1087],
    rot: [0, 0, 0],
    settings: new Map(),
    attachments: new Map(),
    following: null,
  });

  // Chunk déchargé -> ne crée rien
  const h = createWorldHarness({ lobbyDb, initialEntities, chunksLoaded: false, ownerDbId: "db-owner" });
  h.stepTicks(1);
  assert.equal(getStatues(h, "AuraRNGPodium:").length, 1);
  assert.equal(getStatues(h, "AuraRNGRichPodium:").length, 1);

  // Chunk chargé + intervalle tick (100) -> adopte les 2 statues en place sans doublon
  h.setChunksLoaded(true);
  h.stepTicks(100);
  assert.equal(getStatues(h, "AuraRNGPodium:")[0].id, "stale_aura_1");
  assert.equal(getStatues(h, "AuraRNGRichPodium:")[0].id, "stale_rich_1");
  assert.equal(h.entities.has("bystander"), true);

  // Commandes `/aura podium`
  h.addPlayer("guest", { dbId: "db-guest", name: "Guest" });
  h.addPlayer("owner", { dbId: "db-owner", name: "Owner" });

  h.messages.length = 0;
  assert.equal(h.context.playerCommand("guest", "/aura podium"), true);
  const allMsgs = h.messages.map((m) => plainText(m.msg)).join("\n");
  assert.match(allMsgs, /Rarest Aura[\s\S]*Alice.*Nebula/);
  assert.match(allMsgs, /Richest[\s\S]*Bob.*7,777 Coins/);

  // Invité refusé sur reset
  h.messages.length = 0;
  assert.equal(h.context.playerCommand("guest", "/aura podium reset rich"), true);
  assert.match(plainText(h.messages.at(-1).msg), /Only the world owner/);
  assert.equal(h.context.AuraRNG.getPodium("rich").length, 1);

  // Owner pivote uniquement le podium rich de 90°
  const auraYawBefore = h.entities.get("stale_aura_1").rot[1];
  const richYawBefore = h.entities.get("stale_rich_1").rot[1];
  assert.equal(h.context.playerCommand("owner", "/aura podium turn rich"), true);
  assert.equal(h.entities.get("stale_aura_1").rot[1], auraYawBefore);
  assert.notEqual(h.entities.get("stale_rich_1").rot[1], richYawBefore);

  // Suppression externe -> `onEntityDeleted` -> respawn après tick
  h.entities.delete("stale_rich_1");
  h.context.onEntityDeleted("stale_rich_1");
  h.stepTicks(100);
  assert.equal(getStatues(h, "AuraRNGRichPodium:").length, 1);

  // `onClose` supprime les 2 podiums mais laisse `bystander` intact
  h.context.onClose();
  assert.equal(getStatues(h, "AuraRNGPodium:").length, 0);
  assert.equal(getStatues(h, "AuraRNGRichPodium:").length, 0);
  assert.equal(h.entities.has("bystander"), true);

  // Reset ciblé (`rich`) laisse `aura` intact
  assert.equal(h.context.playerCommand("owner", "/aura podium reset rich"), true);
  assert.equal(h.context.AuraRNG.getPodium("rich").length, 0);
  assert.equal(h.context.AuraRNG.getPodium("aura").length, 1);
});
