/* Per-server lobby podiums, based directly on `christmas-party/src-v2/game/podium.js`
 * and simplified to LobbyDb only (no cross-server virus sync, no variation check).
 *
 * Only our distinctly named `Person` meshes are adopted after a World Code reload;
 * no unrelated entities are removed. All work retries on tick.
 *
 * Podiums (Gold highest -> Bronze lowest):
 *   - aura : [1123, 1016, 1087] (1st), [1121, 1015, 1087] (2nd), [1125, 1014, 1087] (3rd)
 *   - rich : [1150, 1016, 1087] (1st), [1150, 1015, 1085] (2nd), [1150, 1014, 1089] (3rd)
 */

import { PALETTE, PODIUM_COLORS, PODIUM_CONFIG, TICKS_PER_SECOND } from "../config.js";
import { getAuraByName } from "../data/auras.js";
import { packTop, setScore, unpackTop, upsertBest } from "../core/podiumBoard.js";
import { formatCompact, formatNumber } from "../utils/format.js";
import { getNow, hasApi } from "../utils/safe.js";
import { bold, sanitizeNameTag, t } from "../utils/text.js";

const CHECK_INTERVAL_MS = Math.max(1000, Math.round((PODIUM_CONFIG.tickInterval / TICKS_PER_SECOND) * 1000));
const parts = ["skin", "hat", "head", "eyebrows", "eyes", "back", "body", "legs", "shoes"];
const reported = new Set();
let lastCheckMs = 0;

function makePodium(cfg, subtitleFn) {
  return {
    cfg,
    subtitleFn,
    ids: [null, null, null],
    signatures: [null, null, null],
  };
}

const auraPodium = makePodium(PODIUM_CONFIG.aura, (entry) => {
  const aura = entry.label ? getAuraByName(entry.label) : null;
  const auraName = aura ? aura.name : (entry.label || "Aura");
  const auraColor = aura ? aura.nameColor : PALETTE.brand;
  return [bold(auraName, auraColor), t(" (1/" + formatCompact(entry.score) + ")", PALETTE.soft)];
});

const richPodium = makePodium(PODIUM_CONFIG.rich, (entry) => [
  bold(formatNumber(entry.score) + " Coins", PODIUM_COLORS.gold),
]);

const ALL_PODIUMS = [auraPodium, richPodium];

function byName(kind) {
  if (kind === "rich" || kind === "money" || kind === "coins") return [richPodium];
  if (kind === "aura" || kind === "auras") return [auraPodium];
  return ALL_PODIUMS;
}

function report(key, error) {
  if (reported.has(key)) return;
  reported.add(key);
  try {
    api.log("[Aura RNG podium] " + key + ": " + (error && error.message ? error.message : String(error)));
  } catch (_) {}
}

function playerKey(playerId) {
  try {
    const dbId = api.getPlayerDbId(playerId);
    if (dbId !== null && dbId !== undefined && dbId !== "") return String(dbId);
  } catch (_) {}
  return String(playerId);
}

function playerName(playerId) {
  try {
    const name = api.getEntityName(playerId);
    if (typeof name === "string" && name.trim()) return name.trim();
  } catch (_) {}
  return "Player";
}

function marker(podium, i) {
  return podium.cfg.markerPrefix + (i + 1);
}

function readYaw(podium) {
  try {
    const raw = api.getLobbyDbValue(podium.cfg.yawKey);
    const val = Number(raw);
    if (raw !== null && raw !== undefined && raw !== "" && Number.isFinite(val)) return val;
  } catch (_) {}
  return podium.cfg.defaultYaw;
}

function remove(podium, i) {
  const id = podium.ids[i];
  if (id == null) return true;
  try {
    if (!api.deleteMeshEntity(id)) return false;
    podium.ids[i] = null;
    podium.signatures[i] = null;
    return true;
  } catch (error) {
    report(podium.cfg.id + " remove " + (i + 1), error);
    return false;
  }
}

function texturesFor(entry, players) {
  const textures = {};
  const player = players.find((id) => playerKey(id) === entry.id);
  if (player == null || !hasApi("getPlayerCosmetic")) return textures;
  for (const part of parts) {
    try {
      const value = api.getPlayerCosmetic(player, part);
      if (typeof value === "string" && value) textures[part] = value;
    } catch (error) {
      report("cosmetic " + part, error);
    }
  }
  return textures;
}

function readTop(podium) {
  try {
    return unpackTop(api.getLobbyDbValue(podium.cfg.dbKey));
  } catch (error) {
    report(podium.cfg.id + " read", error);
    return [];
  }
}

function writeTop(podium, top) {
  const packed = packTop(top);
  try {
    const prev = api.getLobbyDbValue(podium.cfg.dbKey);
    const prevStr = typeof prev === "string" ? prev : "";
    if (prevStr === packed) return false;
    if (packed) api.setLobbyDbValue(podium.cfg.dbKey, packed);
    else if (hasApi("deleteLobbyDbValue")) api.deleteLobbyDbValue(podium.cfg.dbKey);
    else api.setLobbyDbValue(podium.cfg.dbKey, "");
    return true;
  } catch (error) {
    report(podium.cfg.id + " write", error);
    return false;
  }
}

function ensureOne(podium) {
  let top, players, mobs;
  try {
    top = unpackTop(api.getLobbyDbValue(podium.cfg.dbKey));
    players = api.getPlayerIds();
    mobs = hasApi("getMobIds") ? api.getMobIds() : [];
    if (!Array.isArray(players) || !Array.isArray(mobs)) throw new Error("invalid entity list");
  } catch (error) {
    report(podium.cfg.id + " leaderboard", error);
    return;
  }

  const yaw = readYaw(podium);
  const { slots, id: pid } = podium.cfg;

  for (let i = 0; i < slots.length; i++) {
    try {
      const slot = slots[i];
      const [x, y, z] = slot.position;
      if (!api.isBlockInLoadedChunk(x, y, z)) continue;

      // Search only in the intended location, and only for our reserved name.
      // Do not create if the scan fails: that could duplicate an old statue.
      const nearby = api.getEntitiesInRect([x - 0.25, y - 0.25, z - 0.25], [x + 0.25, y + 0.25, z + 0.25]);
      if (!Array.isArray(nearby)) throw new Error("invalid entity list");
      if (podium.ids[i] == null) {
        const expected = marker(podium, i);
        for (const candidate of nearby) {
          if (players.includes(candidate) || mobs.includes(candidate) || api.getEntityName(candidate) !== expected) continue;
          podium.ids[i] = candidate;
          break;
        }
      }

      const entry = top[i];
      if (!entry) {
        remove(podium, i);
        continue;
      }

      const textures = texturesFor(entry, players);
      const opts = { size: 1, pose: "standing", textures };
      const signature = JSON.stringify([entry.id, entry.name, entry.score, entry.label || "", textures]);

      if (podium.ids[i] == null) {
        podium.ids[i] = api.attemptCreateMeshEntity("Person", opts, marker(podium, i));
        if (podium.ids[i] == null) {
          report(pid + " create " + (i + 1), "mesh limit reached or creation refused");
          continue;
        }
      }

      const id = podium.ids[i];
      // Always set position so creation failures are retried without leaking.
      api.setPosition(id, x, y, z);

      if (podium.signatures[i] !== signature) {
        api.updateMeshEntity(id, "Person", opts);
        const tag = sanitizeNameTag({
          content: [bold("\u2726 " + slot.rank + " \u2726  " + entry.name, slot.color)],
          subtitle: podium.subtitleFn(entry),
          backgroundColor: PODIUM_COLORS.bg,
          subtitleBackgroundColor: PODIUM_COLORS.subBg,
          healthbar: { display: "never" },
        });
        if (tag) api.setTargetedPlayerSettingForEveryone(id, "nameTagInfo", tag, true);
        podium.signatures[i] = signature;
      }

      // Lock head to body first, as required for player-shaped entities.
      try {
        api.setTargetedPlayerSettingForEveryone(id, "lockHeadToBody", true, true);
        api.setEntityRotation(id, 0, yaw, 0);
      } catch (error) {
        report(pid + " orientation " + (i + 1), error);
      }
    } catch (error) {
      report(pid + " slot " + (i + 1), error);
    }
  }
}

export function ensure() {
  for (const podium of ALL_PODIUMS) ensureOne(podium);
}

/** Enregistre la meilleure aura d'un joueur sur le podium de ce serveur. */
export function recordPlayerAura(playerId, aura) {
  if (!playerId || !aura || !aura.name) return false;
  const next = upsertBest(readTop(auraPodium), {
    id: playerKey(playerId),
    name: playerName(playerId),
    score: aura.chance,
    label: aura.name,
  });
  const changed = writeTop(auraPodium, next);
  if (changed) ensureOne(auraPodium);
  return changed;
}

/** Enregistre le solde actuel de Coins d'un joueur sur le podium des plus riches. */
export function recordPlayerMoney(playerId, coins) {
  if (!playerId) return false;
  const next = setScore(readTop(richPodium), {
    id: playerKey(playerId),
    name: playerName(playerId),
    score: coins,
  });
  const changed = writeTop(richPodium, next);
  if (changed) ensureOne(richPodium);
  return changed;
}

/** Synchronise un joueur à sa connexion (données + rafraîchissement des skins s'il est top 3). */
export function syncPlayerOnJoin(playerId, bestAura, coins) {
  const auraChanged = bestAura ? recordPlayerAura(playerId, bestAura) : false;
  const richChanged = recordPlayerMoney(playerId, coins);
  const key = playerKey(playerId);
  if (!auraChanged && readTop(auraPodium).slice(0, 3).some((e) => e.id === key)) ensureOne(auraPodium);
  if (!richChanged && readTop(richPodium).slice(0, 3).some((e) => e.id === key)) ensureOne(richPodium);
}

export function getTopThree(kind = "aura") {
  const podium = kind === "rich" ? richPodium : auraPodium;
  return readTop(podium).slice(0, 3);
}

export function turnPodium(kind = "all", deltaRad = Math.PI / 2) {
  const full = Math.PI * 2;
  let lastYaw = 0;
  for (const podium of byName(kind)) {
    const next = Math.round((((readYaw(podium) + deltaRad) % full) + full) % full * 1000) / 1000;
    try { api.setLobbyDbValue(podium.cfg.yawKey, next); } catch (_) {}
    ensureOne(podium);
    lastYaw = next;
  }
  return lastYaw;
}

export function resetPodium(kind = "all") {
  for (const podium of byName(kind)) {
    writeTop(podium, []);
    for (let i = 0; i < podium.ids.length; i++) remove(podium, i);
  }
}

export function refreshPodium(kind = "all") {
  for (const podium of byName(kind)) {
    for (let i = 0; i < podium.ids.length; i++) remove(podium, i);
    ensureOne(podium);
  }
}

export function tick() {
  const now = getNow();
  if (lastCheckMs === 0 || now < lastCheckMs || now - lastCheckMs >= CHECK_INTERVAL_MS) {
    lastCheckMs = now;
    ensure();
  }
}

export function deleted(id) {
  for (const podium of ALL_PODIUMS) {
    for (let i = 0; i < podium.ids.length; i++) {
      if (podium.ids[i] === id) {
        podium.ids[i] = null;
        podium.signatures[i] = null;
      }
    }
  }
}

export function close() {
  for (const podium of ALL_PODIUMS) {
    for (let i = 0; i < podium.ids.length; i++) remove(podium, i);
  }
}
