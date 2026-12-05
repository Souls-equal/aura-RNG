import test from "node:test";
import assert from "node:assert/strict";
import { DB_KEYS, PODIUM_CONFIG } from "../src/config.js";
import { getAuraByName } from "../src/data/auras.js";
import {
  packPodiumEntries,
  packPodiumSkin,
  sanitizeTextures,
  unpackPodiumEntries,
  unpackPodiumSkin,
  upsertPodiumEntry,
} from "../src/core/podiumBoard.js";
import { createWorldHarness, extractText } from "./support/harness.js";

const plainText = (node) => extractText(node).join("");

function getPodiumEntities(h) {
  return Array.from(h.entities.values())
    .filter((e) => typeof e.name === "string" && e.name.startsWith("AuraRNGPodium:"))
    .sort((a, b) => a.name.localeCompare(b.name));
}

test("PODIUM_CONFIG ordonne Gold (plus haut), Silver (milieu) et Bronze (plus bas)", () => {
  assert.equal(PODIUM_CONFIG.slots.length, 3);
  const [gold, silver, bronze] = PODIUM_CONFIG.slots;
  assert.equal(gold.label, "GOLD");
  assert.deepEqual(gold.position, [1123, 1016, 1087]);
  assert.equal(silver.label, "SILVER");
  assert.deepEqual(silver.position, [1121, 1015, 1087]);
  assert.equal(bronze.label, "BRONZE");
  assert.deepEqual(bronze.position, [1125, 1014, 1087]);
  assert.ok(gold.position[1] > silver.position[1] && silver.position[1] > bronze.position[1]);
});

test("podiumBoard : tri par rareté, déduplication par dbId et sérialisation tolérante", () => {
  let list = [];
  list = upsertPodiumEntry(list, { id: "db-a", name: "Alice", auraName: "Flame", chance: 10 });
  list = upsertPodiumEntry(list, { id: "db-b", name: "Bob", auraName: "Nebula", chance: 1000 });
  list = upsertPodiumEntry(list, { id: "db-c", name: "Charlie", auraName: "Chronos", chance: 350000 });
  assert.deepEqual(list.map((e) => e.id), ["db-c", "db-b", "db-a"]);

  // Même joueur avec une aura plus faible ne perd PAS son rang, mais son pseudo est mis à jour
  list = upsertPodiumEntry(list, { id: "db-c", name: "CharlieRenamed", auraName: "Earth", chance: 2 });
  assert.equal(list.length, 3);
  assert.equal(list[0].id, "db-c");
  assert.equal(list[0].name, "CharlieRenamed");
  assert.equal(list[0].auraName, "Chronos");
  assert.equal(list[0].chance, getAuraByName("Chronos").chance);

  // Même joueur obtient une aura plus rare -> remonte #1 sans doublon
  list = upsertPodiumEntry(list, { id: "db-a", name: "Alice", auraName: "Omniverse", chance: 100000000 });
  assert.equal(list.length, 3);
  assert.equal(list[0].id, "db-a");
  assert.equal(list[0].auraName, "Omniverse");

  // Round-trip pack/unpack compact
  const packed = packPodiumEntries(list);
  assert.ok(packed.length < 300, `packed podium trop grand: ${packed.length}`);
  assert.deepEqual(unpackPodiumEntries(packed), list);

  // Résilience face aux valeurs corrompues
  assert.deepEqual(unpackPodiumEntries(""), []);
  assert.deepEqual(unpackPodiumEntries("{not json"), []);
  assert.deepEqual(unpackPodiumEntries("null"), []);
  assert.deepEqual(unpackPodiumEntries('[["bad"]]'), []);

  // Skins pack/unpack et filtrage des champs inconnus
  const clean = sanitizeTextures({ skin: "knight", hat: "crown", evil: "x", empty: "   " });
  assert.deepEqual(clean, { skin: "knight", hat: "crown" });
  const skinRaw = packPodiumSkin("db-a", clean);
  assert.deepEqual(unpackPodiumSkin(skinRaw), { id: "db-a", textures: { skin: "knight", hat: "crown" } });
  assert.equal(unpackPodiumSkin("broken"), null);
});

test("E2E Podium : classement Top 3 exact, coordonnées Y, cosmétiques, HeadMesh et déconnexion", () => {
  const playerDb = new Map();
  const lobbyDb = new Map();
  const h = createWorldHarness({ lobbyDb, playerDb, ownerDbId: "db-owner" });

  // Prépare 4 joueurs avec leurs meilleures auras sauvegardées + cosmétiques
  const seedBest = (dbId, auraName) => {
    const aura = getAuraByName(auraName);
    const map = new Map();
    map.set(DB_KEYS.bestName, aura.name);
    map.set(DB_KEYS.bestChance, aura.chance);
    playerDb.set(dbId, map);
  };
  seedBest("db-alice", "Nebula");      // 1/1,000
  seedBest("db-bob", "Earth");         // 1/2
  seedBest("db-charlie", "Chronos");   // 1/350,000

  h.addPlayer("p1", {
    dbId: "db-alice",
    name: "Alice",
    cosmetics: { skin: "astronaut", hat: "star_cap" },
  });
  h.addPlayer("p2", {
    dbId: "db-bob",
    name: "Bob",
    cosmetics: { skin: "miner" },
  });
  h.addPlayer("p3", {
    dbId: "db-charlie",
    name: "Charlie",
    cosmetics: { skin: "wizard", back: "cape_gold" },
  });
  h.stepTicks(2);

  let statues = getPodiumEntities(h);
  assert.equal(statues.length, 3);

  // #1 Gold (Y=1016) -> Charlie (Chronos)
  assert.equal(statues[0].name, "AuraRNGPodium:1");
  assert.deepEqual(statues[0].pos, [1123, 1016, 1087]);
  assert.deepEqual(statues[0].opts.textures, { skin: "wizard", back: "cape_gold" });
  assert.equal(statues[0].attachments.get("HeadMesh")?.opts.blockName, getAuraByName("Chronos").block);
  assert.equal(statues[0].attachments.get("HeadMesh")?.opts.autoRotate, true);
  assert.match(plainText(statues[0].settings.get("nameTagInfo").content), /1st GOLD.*Charlie/);
  assert.match(plainText(statues[0].settings.get("nameTagInfo").subtitle), /Chronos/);

  // #2 Silver (Y=1015) -> Alice (Nebula)
  assert.equal(statues[1].name, "AuraRNGPodium:2");
  assert.deepEqual(statues[1].pos, [1121, 1015, 1087]);
  assert.deepEqual(statues[1].opts.textures, { skin: "astronaut", hat: "star_cap" });
  assert.equal(statues[1].attachments.get("HeadMesh")?.opts.blockName, getAuraByName("Nebula").block);
  assert.match(plainText(statues[1].settings.get("nameTagInfo").content), /2nd SILVER.*Alice/);

  // #3 Bronze (Y=1014) -> Bob (Earth)
  assert.equal(statues[2].name, "AuraRNGPodium:3");
  assert.deepEqual(statues[2].pos, [1125, 1014, 1087]);
  assert.deepEqual(statues[2].opts.textures, { skin: "miner" });
  assert.match(plainText(statues[2].settings.get("nameTagInfo").content), /3rd BRONZE.*Bob/);

  // Tous les joueurs se déconnectent : le podium du serveur conserve le top 3 + leurs skins !
  h.removePlayer("p1");
  h.removePlayer("p2");
  h.removePlayer("p3");
  h.stepTicks(20);
  statues = getPodiumEntities(h);
  assert.equal(statues.length, 3);
  assert.deepEqual(statues[0].opts.textures, { skin: "wizard", back: "cape_gold" });

  // Un 4e joueur (owner) arrive et obtient Omniverse -> prend #1 Gold et décale les autres
  h.addPlayer("owner", { dbId: "db-owner", name: "Dana", cosmetics: { skin: "king" } });
  h.context.playerCommand("owner", "/aura give Omniverse");
  h.stepTicks(1);

  const top = h.context.AuraRNG.getPodium();
  assert.deepEqual(top.map((e) => [e.name, e.auraName]), [
    ["Dana", "Omniverse"],
    ["Charlie", "Chronos"],
    ["Alice", "Nebula"],
  ]);

  statues = getPodiumEntities(h);
  assert.equal(statues.length, 3);
  assert.match(plainText(statues[0].settings.get("nameTagInfo").content), /1st GOLD.*Dana/);
  assert.match(plainText(statues[1].settings.get("nameTagInfo").content), /2nd SILVER.*Charlie/);
  assert.match(plainText(statues[2].settings.get("nameTagInfo").content), /3rd BRONZE.*Alice/);

  // Un second serveur (LobbyDb distinct) a son propre podium vide !
  const otherServer = createWorldHarness({ lobbyDb: new Map() });
  otherServer.stepTicks(2);
  assert.equal(otherServer.context.AuraRNG.getPodium().length, 0);
  assert.equal(getPodiumEntities(otherServer).length, 0);

  // Clic sur une statue affiche un dialogue sans déclencher de roll
  const rollsBefore = Number(h.api.getPlayerDbValue("owner", "total_rolls") || 0);
  h.messages.length = 0;
  h.context.onPlayerClick("owner", false, 1123, 1016, 1087, "Air", statues[0].id);
  h.stepTicks(2);
  const rollsAfter = Number(h.api.getPlayerDbValue("owner", "total_rolls") || 0);
  assert.equal(rollsAfter, rollsBefore, "Cliquer sur une statue ne doit pas lancer un roll");
  const dialogue = h.players.get("owner").clientOptions.get("dialogue");
  assert.ok(dialogue, "Un dialogue doit s'afficher au clic sur une statue");

  // Particules ambiantes du podium : durées de vie courtes et valides
  h.particles.length = 0;
  h.stepTicks(10);
  assert.ok(h.particles.length > 0, "Des particules ambiantes doivent être émises autour du podium");
  for (const p of h.particles) {
    assert.ok(p.maxLifeTime <= 0.8, `maxLifeTime trop élevé: ${p.maxLifeTime}`);
  }
});

test("E2E Podium : adoption après reload World Code, entités tierces préservées, chunks et commandes", () => {
  const lobbyDb = new Map();
  lobbyDb.set("aura_podium_top_v1", JSON.stringify([["db-1", "Alice", "Nebula", 1000]]));
  lobbyDb.set("aura_podium_skin_0", JSON.stringify(["db-1", { skin: "cyber" }]));

  const initialEntities = new Map();
  // Ancienne statue issue d'un reload précédent au slot #1 Gold
  initialEntities.set("stale_gold", {
    id: "stale_gold",
    type: "Person",
    opts: { size: 1, pose: "standing", textures: {} },
    name: "AuraRNGPodium:1",
    pos: [1123, 1016, 1087],
    rot: [0, 0, 0],
    settings: new Map(),
    attachments: new Map(),
    following: null,
  });
  // Entité tierce au même endroit : ne doit JAMAIS être supprimée
  initialEntities.set("bystander", {
    id: "bystander",
    type: "Box",
    opts: {},
    name: "DecorTrophy",
    pos: [1123, 1016, 1087],
    rot: [0, 0, 0],
    settings: new Map(),
    attachments: new Map(),
    following: null,
  });

  // Chunk non chargé au démarrage -> rien n'est recréé
  const h = createWorldHarness({ lobbyDb, initialEntities, chunksLoaded: false, ownerDbId: "db-owner" });
  h.stepTicks(2);
  assert.equal(h.entities.has("stale_gold"), true);
  assert.equal(h.entities.has("bystander"), true);
  assert.equal(getPodiumEntities(h).length, 1);

  // Chunk chargé -> adopte `stale_gold` en place (zéro doublon) et préserve `bystander`
  h.setChunksLoaded(true);
  h.stepTicks(20);
  const statues = getPodiumEntities(h);
  assert.equal(statues.length, 1);
  assert.equal(statues[0].id, "stale_gold", "La statue existante doit être adoptée sans doublon");
  assert.deepEqual(statues[0].opts.textures, { skin: "cyber" });
  assert.equal(h.entities.has("bystander"), true);

  // Commandes `/aura podium`
  h.addPlayer("guest", { dbId: "db-guest", name: "Guest" });
  h.addPlayer("owner", { dbId: "db-owner", name: "Owner" });

  h.messages.length = 0;
  assert.equal(h.context.playerCommand("guest", "/aura podium"), true);
  assert.match(plainText(h.messages.at(-1).msg), /Server Top 3 Podium/);
  assert.match(plainText(h.messages.at(-1).msg), /Alice.*Nebula/);

  // Invité ne peut pas reset/turn
  h.messages.length = 0;
  assert.equal(h.context.playerCommand("guest", "/aura podium reset"), true);
  assert.match(plainText(h.messages.at(-1).msg), /Only the world owner/);
  assert.equal(h.context.AuraRNG.getPodium().length, 1);

  // Owner pivote de 90° -> rotation sauvegardée en LobbyDb
  const yawBefore = statues[0].rot[1];
  assert.equal(h.context.playerCommand("owner", "/aura podium turn"), true);
  assert.notEqual(h.entities.get("stale_gold").rot[1], yawBefore);
  assert.ok(lobbyDb.has("aura_podium_yaw"));

  // Suppression externe -> `onEntityDeleted` -> respawn automatique
  h.entities.delete("stale_gold");
  h.context.onEntityDeleted("stale_gold");
  h.stepTicks(20);
  assert.equal(getPodiumEntities(h).length, 1);

  // `onClose` retire nos statues mais laisse `bystander` intact
  h.context.onClose();
  assert.equal(getPodiumEntities(h).length, 0);
  assert.equal(h.entities.has("bystander"), true);

  // Owner reset vide LobbyDb
  assert.equal(h.context.playerCommand("owner", "/aura podium reset"), true);
  assert.equal(h.context.AuraRNG.getPodium().length, 0);
  assert.equal(lobbyDb.has("aura_podium_top_v1"), false);
});
