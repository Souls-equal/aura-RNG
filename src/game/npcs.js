/* PNJ interactifs du lobby (API Mesh Entities `Person` + `interactable`).
 *
 * Deux PNJ :
 *   1. "Aura Broker"   (skin `piggy_banker`) -> ouvre la catégorie "Sell"
 *   2. "Aura Merchant" (skin `portal_mage`)  -> ouvre la catégorie "Aura Market"
 *
 * Fonctionnalités Bloxd 2026 utilisées :
 *   - `attemptCreateMeshEntity("Person", ...)` après vérification de chunk chargé ;
 *   - `canAttack: false` + `interactable: true` (pas de placement de bloc à travers) ;
 *   - `interactionPrompt` en `CustomTextStyling` (touche affichée par le moteur) ;
 *   - `lockHeadToBody: true` + orientation fluide vers le point de regard ;
 *   - `nameTagInfo` avec bordure `glow` et sous-titre dynamique (timer Market) ;
 *   - Répond à `onPlayerAltAction` (clic droit / E / tap mobile) ET à `onPlayerClick`
 *     (clic gauche sur le PNJ) ;
 *   - Dialogue vocal natif (`dialogue` client option) à l'interaction ;
 *   - Positions persistées dans `LobbyDb`, repositionnables en jeu via `/aura npc`.
 */

import { DEFAULT_NPCS, NPC_CONFIG, PALETTE, TICKS_PER_SECOND } from "../config.js";
import { formatDuration } from "../utils/format.js";
import { getNow, hasApi, isNearInterrupt, reportError } from "../utils/safe.js";
import { bold, fitTextStyling, icon, sanitizeNameTag, t } from "../utils/text.js";
import { playNpcAmbientRing } from "./auraShapes.js";
import { playSound, showDialogue } from "./hud.js";
import * as market from "./market.js";
import { openCategoryForPlayer } from "./shop.js";
import { readLobbyDb, removeLobbyDb, writeLobbyDb } from "./store.js";

/** npcKey ("sell" | "market") -> entityId */
const entityIds = new Map();
/** npcKey -> { position: [x,y,z], yaw: number } */
const placements = new Map();
/** playerId -> timestamp ms du dernier clic PNJ */
const lastInteractAt = new Map();
/** playerId -> index de réplique dialogue */
const dialogueCursor = new Map();

const ENSURE_INTERVAL_MS = Math.max(250, Math.round((NPC_CONFIG.ensureIntervalTicks / TICKS_PER_SECOND) * 1000));
const RING_INTERVAL_MS = Math.max(150, Math.round((NPC_CONFIG.ringIntervalTicks / TICKS_PER_SECOND) * 1000));

let lastEnsureMs = 0;
let lastRingMs = 0;
let placementsLoaded = false;
let lastMarketLabel = "";

function dbKeyFor(npcKey) {
  return NPC_CONFIG.dbPrefix + npcKey + "_pos";
}

function defaultYaw(pos, lookAt) {
  const dx = lookAt[0] - pos[0];
  const dz = lookAt[2] - pos[2];
  if (dx === 0 && dz === 0) return 0;
  return (Math.atan2(dx, dz) + Math.PI * 2) % (Math.PI * 2);
}

function loadPlacements() {
  if (placementsLoaded) return;
  placementsLoaded = true;
  for (const key of Object.keys(DEFAULT_NPCS)) {
    const def = DEFAULT_NPCS[key];
    const saved = readLobbyDb(dbKeyFor(key), "");
    let pos = def.position.slice();
    let yaw = defaultYaw(def.position, def.lookAt);

    if (typeof saved === "string" && saved.length > 0) {
      const parts = saved.split(",").map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
        pos = [parts[0], parts[1], parts[2]];
        if (parts.length >= 4 && Number.isFinite(parts[3])) yaw = parts[3];
      }
    }
    placements.set(key, { position: pos, yaw });
  }
}

export function getNpcPlacement(npcKey) {
  if (!placementsLoaded) loadPlacements();
  return placements.get(npcKey) || null;
}

export function getNpcEntityId(npcKey) {
  const id = entityIds.get(npcKey);
  return id === undefined ? null : id;
}

export function isNpcEntity(targetEId) {
  if (targetEId === null || targetEId === undefined) return false;
  for (const id of entityIds.values()) {
    if (id === targetEId) return true;
  }
  return false;
}

function getNpcKeyByEntity(targetEId) {
  if (targetEId === null || targetEId === undefined) return null;
  for (const [key, id] of entityIds.entries()) {
    if (id === targetEId) return key;
  }
  return null;
}

function isChunkLoadedAt(pos) {
  const [x, y, z] = pos;
  const bx = Math.floor(x);
  const by = Math.floor(y) - 1;
  const bz = Math.floor(z);
  if (hasApi("isBlockInLoadedChunk")) {
    try {
      return Boolean(api.isBlockInLoadedChunk(bx, by, bz));
    } catch (_) {}
  }
  if (hasApi("getBlock")) {
    try {
      return api.getBlock(bx, by, bz) !== "Unloaded";
    } catch (_) {
      return false;
    }
  }
  return true;
}

function applyNpcNameTag(eId, def, subtitleOverride = null) {
  if (!hasApi("setTargetedPlayerSettingForEveryone")) return;
  const roleLabel = def.id === "sell" ? "[SELL] " : "[MARKET] ";
  const subtitle = subtitleOverride || [t(def.subtitle, PALETTE.soft)];
  // `nameTagInfo` attend strictement `StyledText[]` (aucun `{ icon }`).
  const tagInfo = sanitizeNameTag({
    content: [
      bold(roleLabel, def.tagColor),
      bold(def.name, PALETTE.text),
    ],
    subtitle,
    backgroundColor: PALETTE.panelDark,
    subtitleBackgroundColor: PALETTE.panelSub,
    healthbar: { display: "never" },
    border: {
      colour: def.borderColor,
      style: "glow",
      width: "2px",
      applyTo: "nametag",
    },
  });
  if (!tagInfo) return;
  try {
    api.setTargetedPlayerSettingForEveryone(eId, "nameTagInfo", tagInfo, true);
  } catch (error) {
    reportError("npcNameTag:" + def.id, error);
  }
}

function configureNpcEntity(eId, def, placement) {
  if (hasApi("setPosition")) {
    try {
      api.setPosition(eId, placement.position[0], placement.position[1], placement.position[2]);
    } catch (error) {
      reportError("npcPos:" + def.id, error);
    }
  }

  if (hasApi("setTargetedPlayerSettingForEveryone")) {
    try { api.setTargetedPlayerSettingForEveryone(eId, "canAttack", false, true); } catch (_) {}
    try { api.setTargetedPlayerSettingForEveryone(eId, "interactable", true, true); } catch (e) { reportError("npcInteract:" + def.id, e); }
    try {
      api.setTargetedPlayerSettingForEveryone(
        eId,
        "interactionPrompt",
        fitTextStyling([icon(def.promptIcon), " ", bold(def.promptLabel, def.promptColor)], 400),
        true,
      );
    } catch (error) {
      reportError("npcPrompt:" + def.id, error);
    }
    try { api.setTargetedPlayerSettingForEveryone(eId, "lockHeadToBody", true, true); } catch (_) {}
  }

  if (hasApi("setEntityRotation")) {
    try { api.setEntityRotation(eId, 0, placement.yaw, 0); } catch (_) {}
  }

  applyNpcNameTag(eId, def);
}

/** Crée les PNJ manquants dès que leur chunk est chargé. */
export function ensureNpcs() {
  if (!placementsLoaded) loadPlacements();
  if (!hasApi("attemptCreateMeshEntity")) return;

  for (const key of Object.keys(DEFAULT_NPCS)) {
    const existing = entityIds.get(key);
    if (existing !== null && existing !== undefined) {
      // Vérifie que l'entité existe toujours si checkValid est dispo
      if (hasApi("checkValid")) {
        try {
          if (api.checkValid(existing)) continue;
        } catch (_) {}
      } else {
        continue;
      }
      entityIds.delete(key);
    }

    const def = DEFAULT_NPCS[key];
    const placement = placements.get(key);
    if (!placement || !isChunkLoadedAt(placement.position)) continue;

    try {
      const eId = api.attemptCreateMeshEntity(
        "Person",
        {
          size: 1,
          pose: def.pose,
          textures: { head: def.skin },
          hideDist: 80,
        },
        def.name,
      );
      if (eId === null || eId === undefined) continue;
      entityIds.set(key, eId);
      configureNpcEntity(eId, def, placement);
    } catch (error) {
      reportError("spawnNpc:" + key, error);
    }
  }
}

/** Déplace un PNJ à une nouvelle position et persiste dans LobbyDb. */
export function setNpcPosition(npcKey, position, yaw = 0) {
  if (!DEFAULT_NPCS[npcKey]) return false;
  if (!placementsLoaded) loadPlacements();
  const cleanPos = [
    Math.round(position[0] * 100) / 100,
    Math.round(position[1] * 100) / 100,
    Math.round(position[2] * 100) / 100,
  ];
  const cleanYaw = Math.round(((Number(yaw) || 0) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) * 1000) / 1000;
  const placement = { position: cleanPos, yaw: cleanYaw };
  placements.set(npcKey, placement);
  writeLobbyDb(dbKeyFor(npcKey), `${cleanPos[0]},${cleanPos[1]},${cleanPos[2]},${cleanYaw}`);

  const existing = entityIds.get(npcKey);
  if (existing !== null && existing !== undefined) {
    configureNpcEntity(existing, DEFAULT_NPCS[npcKey], placement);
  } else {
    ensureNpcs();
  }
  return true;
}

/** Réinitialise les positions des deux PNJ aux valeurs par défaut de `config.js`. */
export function resetNpcPositions() {
  for (const key of Object.keys(DEFAULT_NPCS)) {
    removeLobbyDb(dbKeyFor(key));
    const def = DEFAULT_NPCS[key];
    const placement = { position: def.position.slice(), yaw: defaultYaw(def.position, def.lookAt) };
    placements.set(key, placement);
    const existing = entityIds.get(key);
    if (existing !== null && existing !== undefined) {
      configureNpcEntity(existing, def, placement);
    }
  }
  ensureNpcs();
}

/** Supprime et recrée tous les PNJ (utile via `/aura npc respawn`). */
export function respawnAllNpcs() {
  despawnAllNpcs();
  ensureNpcs();
}

export function despawnAllNpcs() {
  for (const [key, eId] of entityIds.entries()) {
    entityIds.delete(key);
    if (hasApi("deleteMeshEntity")) {
      try { api.deleteMeshEntity(eId); } catch (_) {}
    }
  }
}

export function handleDeletedEntity(entityId) {
  const key = getNpcKeyByEntity(entityId);
  if (key) entityIds.delete(key);
}

/** Traite un clic ou une interaction sur un PNJ. Retourne `true` si consommé. */
export function handleNpcInteraction(playerId, targetEId) {
  const key = getNpcKeyByEntity(targetEId);
  if (!key) return false;

  const def = DEFAULT_NPCS[key];
  const now = getNow();
  const prev = lastInteractAt.get(playerId) || 0;
  const isFreshPress = now - prev >= NPC_CONFIG.interactCooldownMs;
  if (isFreshPress) {
    lastInteractAt.set(playerId, now);
    playSound(playerId, "shopDoorbell", 0.5, key === "sell" ? 1.05 : 0.92);

    const lines = def.dialogueLines || [];
    if (lines.length > 0) {
      const idx = (dialogueCursor.get(playerId + ":" + key) || 0) % lines.length;
      dialogueCursor.set(playerId + ":" + key, idx + 1);
      showDialogue(
        playerId,
        [icon(def.promptIcon), t(" ", PALETTE.text), bold(def.name, def.tagColor)],
        lines[idx],
        def.voice,
        NPC_CONFIG.dialogueDurationMs,
      );
    }
  }

  // `openShop` avec `toggle = false` : même si la touche est maintenue, le shop ne clignote pas.
  openCategoryForPlayer(playerId, def.categoryKey);
  return true;
}

/** Met à jour le sous-titre du PNJ Market avec le temps restant avant restock. */
export function refreshMarketNpcSubtitle() {
  const eId = entityIds.get("market");
  if (eId === null || eId === undefined) return;
  const label = formatDuration(market.getMarketSecondsLeft());
  if (label === lastMarketLabel) return;
  lastMarketLabel = label;
  const def = DEFAULT_NPCS.market;
  applyNpcNameTag(eId, def, [
    t("6 random auras | New in ", PALETTE.soft),
    bold(label, PALETTE.market),
  ]);
}

export function tickNpcs() {
  const now = getNow();
  if (lastEnsureMs === 0 || now < lastEnsureMs || now - lastEnsureMs >= ENSURE_INTERVAL_MS) {
    lastEnsureMs = now;
    ensureNpcs();
  }
  if (lastRingMs === 0) {
    lastRingMs = now;
  } else if (now < lastRingMs || now - lastRingMs >= RING_INTERVAL_MS) {
    lastRingMs = now;
    if (!isNearInterrupt()) {
      const phase = (now / 1000) * 2.8;
      for (const key of Object.keys(DEFAULT_NPCS)) {
        if (!entityIds.has(key)) continue;
        const placement = placements.get(key);
        if (placement) playNpcAmbientRing(placement.position, DEFAULT_NPCS[key].ringColor, phase);
      }
    }
  }
}

export function forgetPlayerNpc(playerId) {
  lastInteractAt.delete(playerId);
  for (const key of Object.keys(DEFAULT_NPCS)) {
    dialogueCursor.delete(playerId + ":" + key);
  }
}

export function resetNpcStateForTest() {
  entityIds.clear();
  placements.clear();
  lastInteractAt.clear();
  dialogueCursor.clear();
  lastEnsureMs = 0;
  lastRingMs = 0;
  placementsLoaded = false;
  lastMarketLabel = "";
}
