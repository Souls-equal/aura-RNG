/* Podium 3D par serveur (Top 3 des auras les plus rares obtenues).
 *
 * Emplacements (du plus haut au plus bas) :
 *   1. Gold   (1st) : [1123, 1016, 1087]
 *   2. Silver (2nd) : [1121, 1015, 1087]
 *   3. Bronze (3rd) : [1125, 1014, 1087]
 *
 * Inspiré du podium de `christmas-party` :
 *   - Persisté par serveur dans `LobbyDb` (`aura_podium_top_v1` + skins séparés
 *     pour rester loin sous la limite ~800 car. par valeur QuickJS) ;
 *   - N'adopte/supprime QUE ses propres statues (`AuraRNGPodium:1..3`) après
 *     un rechargement de World Code (zéro doublon, zéro entité tierce touchée) ;
 *   - Copie les cosmétiques du joueur (`api.getPlayerCosmetic`) et les sauvegarde
 *     pour garder son apparence même hors ligne ;
 *   - Attache le bloc rotatif de son aura la plus rare sur `HeadMesh` + léger
 *     anneau de particules (couleur médaille + étincelle de l'aura) ;
 *   - `nameTagInfo` strictement `StyledText[]` via `sanitizeNameTag`.
 */

import { PALETTE, PODIUM_CONFIG } from "../config.js";
import { getAuraByName } from "../data/auras.js";
import { getTierById } from "../data/tiers.js";
import {
  packPodiumEntries,
  packPodiumSkin,
  PODIUM_COSMETIC_PARTS,
  sanitizeTextures,
  unpackPodiumEntries,
  unpackPodiumSkin,
  upsertPodiumEntry,
} from "../core/podiumBoard.js";
import { formatCompact, formatNumber } from "../utils/format.js";
import { getNow, getOnlinePlayers, hasApi, reportError } from "../utils/safe.js";
import { bold, fitTextStyling, icon, sanitizeNameTag, t } from "../utils/text.js";
import { playPodiumAmbientFx } from "./auraShapes.js";
import { playSound, showDialogue } from "./hud.js";
import { readLobbyDb, removeLobbyDb, writeLobbyDb } from "./store.js";

const KEY_TOP = PODIUM_CONFIG.dbPrefix + "top_v1";
const KEY_YAW = PODIUM_CONFIG.dbPrefix + "yaw";
const skinKeyFor = (slotIndex) => PODIUM_CONFIG.dbPrefix + "skin_" + slotIndex;
const markerFor = (slotIndex) => "AuraRNGPodium:" + (slotIndex + 1);

const SLOTS = PODIUM_CONFIG.slots;
const entityIds = SLOTS.map(() => null);
const signatures = SLOTS.map(() => null);
/** playerId -> timestamp ms du dernier clic sur une statue. */
const lastInteractAt = new Map();
/** dbId -> textures sauvegardées des joueurs du top 3. */
const savedSkins = new Map();

let board = [];
let yawRad = PODIUM_CONFIG.defaultYaw;
let loaded = false;
let tickCounter = 0;

function getPlayerKey(playerId) {
  if (hasApi("getPlayerDbId")) {
    try {
      const dbId = api.getPlayerDbId(playerId);
      if (dbId !== null && dbId !== undefined && String(dbId).trim()) {
        return String(dbId).trim();
      }
    } catch (_) {}
  }
  return String(playerId);
}

function getPlayerName(playerId) {
  if (hasApi("getEntityName")) {
    try {
      const name = api.getEntityName(playerId);
      if (typeof name === "string" && name.trim()) return name.trim();
    } catch (_) {}
  }
  return "Player";
}

function readOnlineCosmetics(playerId) {
  const out = {};
  if (!hasApi("getPlayerCosmetic")) return out;
  for (let i = 0; i < PODIUM_COSMETIC_PARTS.length; i++) {
    const part = PODIUM_COSMETIC_PARTS[i];
    try {
      const val = api.getPlayerCosmetic(playerId, part);
      if (typeof val === "string" && val.trim()) out[part] = val.trim();
    } catch (_) {}
  }
  return sanitizeTextures(out);
}

function texturesForEntry(entry, onlinePlayers) {
  if (!entry) return {};
  for (let i = 0; i < onlinePlayers.length; i++) {
    const pid = onlinePlayers[i];
    if (getPlayerKey(pid) !== entry.id) continue;
    const live = readOnlineCosmetics(pid);
    if (Object.keys(live).length > 0) {
      savedSkins.set(entry.id, live);
      return live;
    }
    break;
  }
  return savedSkins.get(entry.id) || {};
}

function isChunkLoadedAt(pos) {
  const bx = Math.floor(pos[0]);
  const by = Math.floor(pos[1]);
  const bz = Math.floor(pos[2]);
  if (hasApi("isBlockInLoadedChunk")) {
    try {
      return Boolean(api.isBlockInLoadedChunk(bx, by, bz));
    } catch (_) {}
  }
  if (hasApi("getBlock")) {
    try {
      return api.getBlock(bx, by - 1, bz) !== "Unloaded";
    } catch (_) {
      return false;
    }
  }
  return true;
}

export function loadPodiumState() {
  if (loaded) return;
  loaded = true;
  board = unpackPodiumEntries(readLobbyDb(KEY_TOP, ""));
  savedSkins.clear();
  for (let i = 0; i < SLOTS.length; i++) {
    const skin = unpackPodiumSkin(readLobbyDb(skinKeyFor(i), ""));
    if (skin && Object.keys(skin.textures).length > 0) {
      savedSkins.set(skin.id, skin.textures);
    }
  }
  const rawYaw = readLobbyDb(KEY_YAW, null);
  const parsedYaw = Number(rawYaw);
  yawRad = rawYaw !== null && rawYaw !== "" && Number.isFinite(parsedYaw)
    ? parsedYaw
    : PODIUM_CONFIG.defaultYaw;
}

export function savePodiumState() {
  if (!loaded) return;
  const packed = packPodiumEntries(board);
  if (packed) writeLobbyDb(KEY_TOP, packed);
  else removeLobbyDb(KEY_TOP);

  for (let i = 0; i < SLOTS.length; i++) {
    const entry = board[i];
    const tex = entry ? savedSkins.get(entry.id) : null;
    const packedSkin = entry && tex ? packPodiumSkin(entry.id, tex) : "";
    if (packedSkin) writeLobbyDb(skinKeyFor(i), packedSkin);
    else removeLobbyDb(skinKeyFor(i));
  }
}

/** Retourne une copie du top 3 actuel de ce serveur. */
export function getTopThree() {
  if (!loaded) loadPodiumState();
  return board.slice(0, SLOTS.length).map((e) => ({ ...e }));
}

export function getPodiumEntityId(slotIndex) {
  const id = entityIds[slotIndex];
  return id === undefined ? null : id;
}

function getSlotByEntity(targetEId) {
  if (targetEId === null || targetEId === undefined) return -1;
  for (let i = 0; i < entityIds.length; i++) {
    if (entityIds[i] === targetEId) return i;
  }
  return -1;
}

/** Enregistre la meilleure aura d'un joueur sur le podium de ce serveur.
 *  Met immédiatement les statues à jour si le top 3 ou un skin a changé. */
export function recordPlayerBestAura(playerId, aura, options = null) {
  if (!playerId || !aura || !aura.name) return false;
  if (!loaded) loadPodiumState();

  const id = getPlayerKey(playerId);
  const name = getPlayerName(playerId);
  const before = packPodiumEntries(board);
  const next = upsertPodiumEntry(board, {
    id,
    name,
    auraName: aura.name,
    chance: aura.chance,
  });
  const after = packPodiumEntries(next);
  const topChanged = before !== after;
  board = next;

  const rankIndex = board.findIndex((e) => e.id === id);
  const shouldReadSkin = rankIndex >= 0
    && rankIndex < SLOTS.length
    && (topChanged || (options && options.refreshSkin) || !savedSkins.has(id));
  let skinChanged = false;
  if (shouldReadSkin) {
    const live = readOnlineCosmetics(playerId);
    if (Object.keys(live).length > 0) {
      const prevJson = JSON.stringify(savedSkins.get(id) || {});
      const nextJson = JSON.stringify(live);
      if (prevJson !== nextJson) {
        savedSkins.set(id, live);
        skinChanged = true;
      }
    }
  }

  if (topChanged || skinChanged) {
    savePodiumState();
    ensurePodium();
    return true;
  }
  return false;
}

function removeSlotEntity(slotIndex) {
  const id = entityIds[slotIndex];
  if (id === null || id === undefined) return true;
  if (!hasApi("deleteMeshEntity")) {
    entityIds[slotIndex] = null;
    signatures[slotIndex] = null;
    return true;
  }
  try {
    const res = api.deleteMeshEntity(id);
    if (res === false) return false;
    entityIds[slotIndex] = null;
    signatures[slotIndex] = null;
    return true;
  } catch (error) {
    reportError("podiumRemove:" + (slotIndex + 1), error);
    return false;
  }
}

function adoptExistingStatue(slotIndex, pos, onlinePlayers, mobs) {
  if (!hasApi("getEntitiesInRect") || !hasApi("getEntityName")) return null;
  const [x, y, z] = pos;
  let nearby;
  try {
    nearby = api.getEntitiesInRect([x - 0.5, y - 0.5, z - 0.5], [x + 0.5, y + 0.5, z + 0.5]);
  } catch (error) {
    reportError("podiumScan:" + (slotIndex + 1), error);
    return undefined; // signale un échec de scan -> ne pas dupliquer
  }
  if (!Array.isArray(nearby)) return undefined;
  const targetMarker = markerFor(slotIndex);
  for (let i = 0; i < nearby.length; i++) {
    const candidate = nearby[i];
    if (onlinePlayers.includes(candidate) || mobs.includes(candidate)) continue;
    try {
      if (api.getEntityName(candidate) === targetMarker) return candidate;
    } catch (_) {}
  }
  return null;
}

function applyStatueVisuals(eId, slot, entry, aura, textures) {
  const opts = { size: 1, pose: "standing", textures, hideDist: 95 };
  if (hasApi("updateMeshEntity")) {
    try {
      api.updateMeshEntity(eId, "Person", opts);
    } catch (error) {
      reportError("podiumUpdate:" + slot.rank, error);
    }
  }

  if (hasApi("setTargetedPlayerSettingForEveryone")) {
    try { api.setTargetedPlayerSettingForEveryone(eId, "canAttack", false, true); } catch (_) {}
    try { api.setTargetedPlayerSettingForEveryone(eId, "interactable", true, true); } catch (_) {}
    try { api.setTargetedPlayerSettingForEveryone(eId, "lockHeadToBody", true, true); } catch (_) {}

    const promptIcon = aura ? aura.block : "Gold Coin";
    try {
      api.setTargetedPlayerSettingForEveryone(
        eId,
        "interactionPrompt",
        fitTextStyling([icon(promptIcon), " ", bold(slot.rank + " " + slot.label, slot.color)], 350),
        true,
      );
    } catch (_) {}

    const auraTitle = aura ? aura.name : entry.auraName;
    const auraColor = aura ? aura.nameColor : PALETTE.brand;
    const chanceText = " (1/" + formatCompact(entry.chance) + ")";
    const tagInfo = sanitizeNameTag({
      content: [
        bold("\u2726 " + slot.rank + " " + slot.label + " \u2726 ", slot.color),
        bold(entry.name, PALETTE.text),
      ],
      subtitle: [
        bold(auraTitle, auraColor),
        t(chanceText, PALETTE.soft),
      ],
      backgroundColor: PALETTE.panelDark,
      subtitleBackgroundColor: PALETTE.panelSub,
      healthbar: { display: "never" },
      border: {
        colour: slot.borderColor,
        style: "glow",
        width: "2px",
        applyTo: "nametag",
      },
    });
    if (tagInfo) {
      try {
        api.setTargetedPlayerSettingForEveryone(eId, "nameTagInfo", tagInfo, true);
      } catch (error) {
        reportError("podiumNameTag:" + slot.rank, error);
      }
    }
  }

  // Bloc rotatif de l'aura la plus rare au-dessus de la tête de la statue
  if (hasApi("updateEntityNodeMeshAttachment")) {
    try {
      if (aura && aura.block) {
        api.updateEntityNodeMeshAttachment(
          eId,
          "HeadMesh",
          "BloxdBlock",
          {
            blockName: aura.block,
            size: slot.headBlockSize,
            autoRotate: true,
            hideDist: 95,
          },
          [0, 0.88, 0],
          [0, 0, 0],
        );
      } else {
        api.updateEntityNodeMeshAttachment(eId, "HeadMesh", null);
      }
    } catch (_) {}
  }
}

/** Crée, adopte, met à jour ou retire les 3 statues du podium selon `board`. */
export function ensurePodium() {
  if (!loaded) loadPodiumState();
  if (!hasApi("attemptCreateMeshEntity")) return;

  const onlinePlayers = getOnlinePlayers();
  let mobs = [];
  if (hasApi("getMobIds")) {
    try {
      const m = api.getMobIds();
      if (Array.isArray(m)) mobs = m;
    } catch (_) {}
  }

  let skinsUpdated = false;
  for (let i = 0; i < SLOTS.length; i++) {
    const slot = SLOTS[i];
    const pos = slot.position;
    if (!isChunkLoadedAt(pos)) continue;

    // Vérifie que notre entité suivie existe toujours
    if (entityIds[i] !== null && hasApi("checkValid")) {
      try {
        if (!api.checkValid(entityIds[i])) {
          entityIds[i] = null;
          signatures[i] = null;
        }
      } catch (_) {}
    }

    // Adopte une statue existante portant notre marqueur après un reload World Code
    if (entityIds[i] === null) {
      const adopted = adoptExistingStatue(i, pos, onlinePlayers, mobs);
      if (adopted === undefined) continue; // scan échoué -> réessaie au prochain cycle
      if (adopted !== null) {
        entityIds[i] = adopted;
        signatures[i] = null;
      }
    }

    const entry = board[i];
    if (!entry) {
      removeSlotEntity(i);
      continue;
    }

    const prevSkinJson = JSON.stringify(savedSkins.get(entry.id) || {});
    const textures = texturesForEntry(entry, onlinePlayers);
    if (JSON.stringify(savedSkins.get(entry.id) || {}) !== prevSkinJson) {
      skinsUpdated = true;
    }

    const aura = getAuraByName(entry.auraName);
    const sig = JSON.stringify([entry.id, entry.name, entry.auraName, entry.chance, textures, yawRad]);

    if (entityIds[i] === null) {
      try {
        const created = api.attemptCreateMeshEntity(
          "Person",
          { size: 1, pose: "standing", textures, hideDist: 95 },
          markerFor(i),
        );
        if (created === null || created === undefined) continue;
        entityIds[i] = created;
        signatures[i] = null;
      } catch (error) {
        reportError("podiumCreate:" + (i + 1), error);
        continue;
      }
    }

    const eId = entityIds[i];
    if (hasApi("setPosition")) {
      try {
        api.setPosition(eId, pos[0], pos[1], pos[2]);
      } catch (error) {
        reportError("podiumPos:" + (i + 1), error);
      }
    }

    if (signatures[i] !== sig) {
      applyStatueVisuals(eId, slot, entry, aura, textures);
      signatures[i] = sig;
    }

    if (hasApi("setEntityRotation")) {
      try {
        if (hasApi("setTargetedPlayerSettingForEveryone")) {
          api.setTargetedPlayerSettingForEveryone(eId, "lockHeadToBody", true, true);
        }
        api.setEntityRotation(eId, 0, yawRad, 0);
      } catch (_) {}
    }
  }

  if (skinsUpdated) {
    savePodiumState();
  }
}

/** Pivote les 3 statues de 90° (ou angle donné en radians) et sauvegarde. */
export function turnPodium(deltaRad = Math.PI / 2) {
  if (!loaded) loadPodiumState();
  const full = Math.PI * 2;
  yawRad = Math.round((((yawRad + deltaRad) % full) + full) % full * 1000) / 1000;
  writeLobbyDb(KEY_YAW, yawRad);
  for (let i = 0; i < signatures.length; i++) signatures[i] = null;
  ensurePodium();
  return yawRad;
}

/** Vide le podium de ce serveur et retire les statues. */
export function resetPodium() {
  board = [];
  savedSkins.clear();
  loaded = true;
  savePodiumState();
  despawnAllPodiums();
}

/** Force la recréation propre des statues du podium. */
export function refreshPodium() {
  despawnAllPodiums();
  ensurePodium();
}

/** Supprime toutes les statues suivies (ex. `onClose`). */
export function despawnAllPodiums() {
  for (let i = 0; i < SLOTS.length; i++) {
    removeSlotEntity(i);
  }
}

export function handleDeletedEntity(entityId) {
  const idx = getSlotByEntity(entityId);
  if (idx >= 0) {
    entityIds[idx] = null;
    signatures[idx] = null;
  }
}

/** Affiche un dialogue simple quand un joueur clique sur une statue du podium. */
export function handlePodiumInteraction(playerId, targetEId) {
  const idx = getSlotByEntity(targetEId);
  if (idx < 0) return false;

  const entry = board[idx];
  const slot = SLOTS[idx];
  if (!entry || !slot) return true;

  const now = getNow();
  if (now - (lastInteractAt.get(playerId) || 0) >= 400) {
    lastInteractAt.set(playerId, now);
    const aura = getAuraByName(entry.auraName);
    const tier = aura ? getTierById(aura.tier) : null;
    const tierPart = tier ? tier.label + ", " : "";
    playSound(playerId, "phoneTap", 0.45, idx === 0 ? 1.25 : idx === 1 ? 1.1 : 0.95);
    showDialogue(
      playerId,
      [
        icon(aura ? aura.block : "Gold Coin"),
        t(" ", PALETTE.text),
        bold(slot.rank + " " + slot.label + " - " + entry.name, slot.color),
      ],
      `Best aura: ${entry.auraName} (${tierPart}1 in ${formatNumber(entry.chance)})!`,
      "regular",
      3800,
    );
  }
  return true;
}

export function tickPodium() {
  tickCounter++;
  if (tickCounter === 1 || tickCounter % PODIUM_CONFIG.ensureIntervalTicks === 0) {
    ensurePodium();
  }
  if (tickCounter % PODIUM_CONFIG.ringIntervalTicks === 0) {
    const phase = tickCounter * 0.16;
    for (let i = 0; i < SLOTS.length; i++) {
      if (entityIds[i] === null || !board[i]) continue;
      const aura = getAuraByName(board[i].auraName);
      playPodiumAmbientFx(SLOTS[i].position, SLOTS[i].ringColor, aura, phase + i * 1.1);
    }
  }
}

export function forgetPlayerPodium(playerId) {
  lastInteractAt.delete(playerId);
}

export function resetPodiumStateForTest() {
  for (let i = 0; i < SLOTS.length; i++) {
    entityIds[i] = null;
    signatures[i] = null;
  }
  lastInteractAt.clear();
  savedSkins.clear();
  board = [];
  yawRad = PODIUM_CONFIG.defaultYaw;
  loaded = false;
  tickCounter = 0;
}
