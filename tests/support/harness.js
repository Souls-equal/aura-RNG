/* Simulateur Bloxd.io (vm.runInContext) pour tester `world-code/worldCode.js`
 * en conditions réelles, sans modifier les sources.
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const BUNDLE_PATH = path.join(ROOT, "world-code", "worldCode.js");

export const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

/** Extrait tout le texte brut d'une chaîne ou d'un `CustomTextStyling`. */
export function extractText(node, out = []) {
  if (typeof node === "string") {
    out.push(node);
  } else if (Array.isArray(node)) {
    for (const item of node) extractText(item, out);
  } else if (node && typeof node === "object") {
    if (typeof node.str === "string") out.push(node.str);
    if (typeof node.text === "string") out.push(node.text);
    if (node.content) extractText(node.content, out);
    if (node.subtitle) extractText(node.subtitle, out);
    if (node.customTitle) extractText(node.customTitle, out);
    if (node.description) extractText(node.description, out);
    if (node.buyButtonText) extractText(node.buyButtonText, out);
    if (node.customDisplayName) extractText(node.customDisplayName, out);
    if (node.customDescription) extractText(node.customDescription, out);
    if (node.line) extractText(node.line, out);
    if (node.speakerName) extractText(node.speakerName, out);
  }
  return out;
}

/** Extrait tous les noms d'icônes `{ icon: "..." }` d'une structure UI. */
export function extractIcons(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) extractIcons(item, out);
  } else if (node && typeof node === "object") {
    if (typeof node.icon === "string") out.push(node.icon);
    for (const val of Object.values(node)) {
      if (val && typeof val === "object") extractIcons(val, out);
    }
  }
  return out;
}

/** Extrait toutes les couleurs CSS présentes dans les styles et ProgressBars. */
export function extractColors(node, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) extractColors(item, out);
  } else if (node && typeof node === "object") {
    if (node.style && typeof node.style.color === "string") out.push(node.style.color);
    if (node.style && typeof node.style.colour === "string") out.push(node.style.colour);
    if (node.type === "ProgressBar") {
      if (Array.isArray(node.colours)) {
        for (const c of node.colours) if (typeof c === "string") out.push(c);
      }
      if (typeof node.backgroundColour === "string") out.push(node.backgroundColour);
    }
    if (typeof node.backgroundColor === "string") out.push(node.backgroundColor);
    if (typeof node.subtitleBackgroundColor === "string") out.push(node.subtitleBackgroundColor);
    if (typeof node.iconColour === "string") out.push(node.iconColour);
    if (node.border && typeof node.border.colour === "string") out.push(node.border.colour);
    for (const val of Object.values(node)) {
      if (val && typeof val === "object") extractColors(val, out);
    }
  }
  return out;
}

/** Vérifie qu'une couleur est une couleur CSS simple (nom, hex, rgb/rgba/hsl). */
export function isPlainCssColor(value) {
  if (typeof value !== "string") return false;
  const s = value.trim();
  if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s)) return true;
  if (/^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*[\d.]+)?\s*\)$/i.test(s)) return true;
  if (/^hsla?\(\s*[\d.]+\s*,\s*[\d.]+%\s*,\s*[\d.]+%(?:\s*,\s*[\d.]+)?\s*\)$/i.test(s)) return true;
  if (/^[a-zA-Z]{3,20}$/.test(s)) return true;
  return false;
}

/** Vérifie qu'un objet `nameTagInfo` respecte strictement `ENTITY_SETTINGS.md`
 *  (notamment : `content` et `subtitle` contiennent uniquement des `StyledText`
 *  avec `str: string`, JAMAIS d'icône `{ icon }`). */
export function assertValidNameTagInfo(info, label = "nameTagInfo") {
  if (!info || typeof info !== "object" || Array.isArray(info)) {
    throw new Error(`${label}: doit être un objet`);
  }
  const allowedKeys = new Set([
    "backgroundColor",
    "content",
    "subtitle",
    "subtitleBackgroundColor",
    "minLighting",
    "healthbar",
    "border",
  ]);
  for (const key of Object.keys(info)) {
    if (!allowedKeys.has(key)) throw new Error(`${label}: clé non documentée "${key}"`);
  }
  for (const field of ["content", "subtitle"]) {
    if (!(field in info)) continue;
    const arr = info[field];
    if (!Array.isArray(arr)) throw new Error(`${label}.${field}: doit être un tableau StyledText[]`);
    for (let i = 0; i < arr.length; i++) {
      const part = arr[i];
      if (!part || typeof part !== "object" || typeof part.str !== "string") {
        throw new Error(`${label}.${field}[${i}]: attendu { str: string }, reçu ${JSON.stringify(part)}`);
      }
      if ("icon" in part) {
        throw new Error(`${label}.${field}[${i}]: les icônes { icon } sont interdites dans nameTagInfo`);
      }
      if (part.style && part.style.color && !isPlainCssColor(part.style.color)) {
        throw new Error(`${label}.${field}[${i}]: couleur invalide "${part.style.color}"`);
      }
    }
  }
  if (info.backgroundColor && !isPlainCssColor(info.backgroundColor)) {
    throw new Error(`${label}.backgroundColor invalide: "${info.backgroundColor}"`);
  }
  if (info.subtitleBackgroundColor && !isPlainCssColor(info.subtitleBackgroundColor)) {
    throw new Error(`${label}.subtitleBackgroundColor invalide: "${info.subtitleBackgroundColor}"`);
  }
  if (info.border !== undefined) {
    if (!info.border || typeof info.border !== "object" || !isPlainCssColor(info.border.colour)) {
      throw new Error(`${label}.border invalide: ${JSON.stringify(info.border)}`);
    }
    if (info.border.style && !["solid", "glow", "double"].includes(info.border.style)) {
      throw new Error(`${label}.border.style invalide: "${info.border.style}"`);
    }
    if (info.border.applyTo && !["both", "nametag", "healthbar"].includes(info.border.applyTo)) {
      throw new Error(`${label}.border.applyTo invalide: "${info.border.applyTo}"`);
    }
  }
}

export const MAX_TEXT_ARG_BYTES = 1400;
export const MAX_SHOP_ARG_BYTES = 1450;

function checkArgSize(label, value, maxBytes = MAX_TEXT_ARG_BYTES) {
  if (value === null || value === undefined) return;
  const size = JSON.stringify(value).length;
  if (size > maxBytes) {
    throw new Error(`InternalError: Argument too large (${label}: ${size} > ${maxBytes})`);
  }
}

function sameAttributes(a, b) {
  return JSON.stringify(a || {}) === JSON.stringify(b || {});
}

export function createWorldHarness(options = {}) {
  const lobbyDb = options.lobbyDb || new Map();
  const playerDb = options.playerDb || new Map(); // dbId -> Map(key, val)
  const ownerDbId = options.ownerDbId || "owner-db-1";
  let nowMs = options.startTimeMs ?? 1_700_000_000_000;
  let chunksLoaded = options.chunksLoaded ?? true;
  let nextEntityId = 100;
  let tickIndex = 0;
  const nativeCurrencyEnabled = options.nativeCurrencyEnabled ?? true;
  let itemDropsEnabled = options.itemDropsEnabled ?? true;

  const players = new Map(); // playerId -> state
  const entities = options.initialEntities ? new Map(options.initialEntities) : new Map(); // eId -> { type, opts, name, pos, rot, settings, attachments, following }
  const itemDrops = [];
  const musicHistory = [];
  const shopCategories = new Map();
  const playerShopItems = new Map(); // playerId -> Map(cat -> Map(key -> spec))
  const openShopCalls = [];
  const shopBanners = [];
  const messages = [];
  const broadcasts = [];
  const particles = [];
  const particlePresets = [];
  const sounds = [];
  const logs = [];
  const cameraShakes = [];
  const leaderboardValues = new Map();
  let leaderboardInfo = null;

  function ensurePlayerDb(dbId) {
    if (!playerDb.has(dbId)) playerDb.set(dbId, new Map());
    return playerDb.get(dbId);
  }

  function ensurePlayerShop(playerId, cat) {
    if (!playerShopItems.has(playerId)) playerShopItems.set(playerId, new Map());
    const byCat = playerShopItems.get(playerId);
    if (!byCat.has(cat)) byCat.set(cat, new Map());
    return byCat.get(cat);
  }

  function getPlayerOrThrow(playerId) {
    const p = players.get(playerId);
    if (!p) throw new Error(`Unknown player: ${playerId}`);
    return p;
  }

  const api = {
    ownerDbId,
    now: () => nowMs,
    log: (...args) => logs.push(args.join(" ")),
    setCallbackValueFallback: () => {},
    isNearInterrupt: () => false,
    getPlayerIds: () => Array.from(players.keys()),
    getMobIds: () => [],
    playerIsInGame: (id) => players.has(id),
    getEntityName: (id) => players.get(id)?.name || entities.get(id)?.name || String(id),
    getPlayerDbId: (id) => players.get(id)?.dbId || id,
    getPlayerCosmetic: (id, part) => players.get(id)?.cosmetics?.[part] ?? "",
    getEntitiesInRect: (minPos, maxPos) => {
      const [minX, minY, minZ] = minPos;
      const [maxX, maxY, maxZ] = maxPos;
      const found = [];
      for (const [id, p] of players.entries()) {
        const [x, y, z] = p.pos;
        if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) found.push(id);
      }
      for (const [id, e] of entities.entries()) {
        const [x, y, z] = e.pos;
        if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) found.push(id);
      }
      return found;
    },
    getPosition: (id) => {
      const p = players.get(id);
      if (p) return p.pos.slice();
      const e = entities.get(id);
      return e ? e.pos.slice() : [0, 1, 0];
    },
    setPosition: (id, x, y, z) => {
      const p = players.get(id);
      if (p) { p.pos = [x, y, z]; return; }
      const e = entities.get(id);
      if (e) e.pos = [x, y, z];
    },
    getEntityHeading: (id) => players.get(id)?.yaw ?? entities.get(id)?.rot?.[1] ?? 0,
    getPlayerFacingInfo: (id) => {
      const yaw = players.get(id)?.yaw ?? 0;
      return { dir: [Math.sin(yaw), 0, Math.cos(yaw)] };
    },
    isPlayerCrouching: (id) => Boolean(players.get(id)?.crouching),

    // Chunks & blocks
    isBlockInLoadedChunk: () => chunksLoaded,
    getBlock: () => (chunksLoaded ? "Grass Block" : "Unloaded"),

    // DB
    getLobbyDbValue: (key) => (lobbyDb.has(key) ? lobbyDb.get(key) : null),
    setLobbyDbValue: (key, val) => { lobbyDb.set(key, val); },
    deleteLobbyDbValue: (key) => { lobbyDb.delete(key); },
    getPlayerDbValue: (id, key) => {
      const db = ensurePlayerDb(api.getPlayerDbId(id));
      return db.has(key) ? db.get(key) : null;
    },
    setPlayerDbValue: (id, key, val) => {
      const db = ensurePlayerDb(api.getPlayerDbId(id));
      db.set(key, val);
    },
    deletePlayerDbValue: (id, key) => {
      const db = ensurePlayerDb(api.getPlayerDbId(id));
      db.delete(key);
    },

    // Inventaire (46 slots)
    getItemSlot: (id, slot) => {
      const p = getPlayerOrThrow(id);
      const item = p.inventory[slot];
      return item ? structuredClone(item) : null;
    },
    setItemSlot: (id, slot, itemName, amount = 0, attributes = {}) => {
      const p = getPlayerOrThrow(id);
      if (!itemName || itemName === "Air" || amount <= 0) {
        p.inventory[slot] = null;
      } else {
        p.inventory[slot] = { name: itemName, amount, attributes: structuredClone(attributes || {}) };
      }
    },
    getHeldItem: (id) => {
      const p = getPlayerOrThrow(id);
      const item = p.inventory[p.selectedSlot];
      return item ? structuredClone(item) : null;
    },
    getInventoryFreeSlotCount: (id) => {
      const p = getPlayerOrThrow(id);
      let count = 0;
      for (let i = 0; i < p.inventory.length; i++) if (!p.inventory[i]) count++;
      return count;
    },
    inventoryIsFull: (id) => api.getInventoryFreeSlotCount(id) === 0,
    canGiveItem: (id, itemName, amount = 1, attributes = {}) => {
      const p = getPlayerOrThrow(id);
      let rem = amount;
      for (let i = 0; i < p.inventory.length && rem > 0; i++) {
        const s = p.inventory[i];
        if (!s) { rem -= 999; }
        else if (s.name === itemName && sameAttributes(s.attributes, attributes) && s.amount < 999) {
          rem -= (999 - s.amount);
        }
      }
      return rem <= 0;
    },
    giveItem: (id, itemName, amount = 1, attributes = {}) => {
      const p = getPlayerOrThrow(id);
      let rem = amount;
      for (let i = 0; i < p.inventory.length && rem > 0; i++) {
        const s = p.inventory[i];
        if (s && s.name === itemName && sameAttributes(s.attributes, attributes) && s.amount < 999) {
          const add = Math.min(rem, 999 - s.amount);
          s.amount += add;
          rem -= add;
        }
      }
      for (let i = 0; i < p.inventory.length && rem > 0; i++) {
        if (!p.inventory[i]) {
          const add = Math.min(rem, 999);
          p.inventory[i] = { name: itemName, amount: add, attributes: structuredClone(attributes || {}) };
          rem -= add;
        }
      }
      return amount - rem;
    },
    createItemDrop: (x, y, z, itemName, amount = 1, mergeItems = false, attributes = {}, timeTillDespawn = 300_000, dropperId = null, dropOptions = undefined) => {
      if (!itemDropsEnabled) return null;
      const id = `drop_${nextEntityId++}`;
      itemDrops.push({
        id,
        pos: [x, y, z],
        itemName,
        amount,
        mergeItems: Boolean(mergeItems),
        attributes: structuredClone(attributes || {}),
        timeTillDespawn,
        dropperId,
        options: dropOptions ? structuredClone(dropOptions) : undefined,
      });
      return id;
    },

    // Currency API (août 2026)
    ...(nativeCurrencyEnabled
      ? {
          setCurrency: (id, curId, opts) => {
            const p = getPlayerOrThrow(id);
            const existing = p.currencies.get(curId);
            if (existing) {
              Object.assign(existing, opts);
            } else {
              p.currencies.set(curId, { amount: 0, ...opts });
            }
          },
          getCurrencyAmount: (id, curId) => {
            const p = getPlayerOrThrow(id);
            const cur = p.currencies.get(curId);
            return cur ? cur.amount : null;
          },
          setCurrencyAmount: (id, curId, amount) => {
            const p = getPlayerOrThrow(id);
            const cur = p.currencies.get(curId);
            if (!cur) throw new Error("Currency not initialized: " + curId);
            cur.amount = Math.max(0, Math.floor(amount));
          },
          giveCurrencyAmount: (id, curId, delta) => {
            const p = getPlayerOrThrow(id);
            const cur = p.currencies.get(curId);
            if (!cur) throw new Error("Currency not initialized: " + curId);
            cur.amount = Math.max(0, Math.floor(cur.amount + delta));
          },
        }
      : {}),

    // Shop API
    configureShopCategory: (catKey, config) => {
      shopCategories.set(catKey, structuredClone(config));
    },
    createShopItemForPlayer: (id, catKey, itemKey, spec) => {
      checkArgSize(`shop:${catKey}/${itemKey}`, spec, MAX_SHOP_ARG_BYTES);
      const stored = structuredClone(spec);
      ensurePlayerShop(id, catKey).set(itemKey, stored);
    },
    resetShopItemForPlayer: (id, catKey, itemKey) => {
      ensurePlayerShop(id, catKey).delete(itemKey);
    },
    openShop: (id, toggle, catKey) => {
      openShopCalls.push({ playerId: id, toggle, categoryKey: catKey });
    },
    sendOverShopInfo: (id, info) => {
      checkArgSize("sendOverShopInfo", info, MAX_TEXT_ARG_BYTES);
      shopBanners.push({ playerId: id, info: structuredClone(info) });
    },

    // UI & Client options
    getClientOption: (id, key) => {
      const p = getPlayerOrThrow(id);
      return p.clientOptions.has(key) ? structuredClone(p.clientOptions.get(key)) : null;
    },
    setClientOptionToDefault: (id, key) => {
      const p = getPlayerOrThrow(id);
      p.clientOptions.delete(key);
      if (key === "music") musicHistory.push({ playerId: id, value: null, tick: tickIndex, nowMs });
    },
    setClientOption: (id, key, val) => {
      checkArgSize(`clientOption:${key}`, val, MAX_TEXT_ARG_BYTES);
      const p = getPlayerOrThrow(id);
      p.clientOptions.set(key, structuredClone(val));
      if (key === "music") musicHistory.push({ playerId: id, value: val, tick: tickIndex, nowMs });
    },
    setClientOptions: (id, map) => {
      checkArgSize("clientOptions", map, MAX_TEXT_ARG_BYTES);
      const p = getPlayerOrThrow(id);
      for (const [k, v] of Object.entries(map)) {
        p.clientOptions.set(k, structuredClone(v));
      }
    },
    setTargetedPlayerSettingForEveryone: (eId, key, val) => {
      checkArgSize(`entitySetting:${key}`, val, MAX_TEXT_ARG_BYTES);
      if (key === "nameTagInfo" && val !== null) {
        assertValidNameTagInfo(val, `nameTagInfo(${eId})`);
      }
      const target = players.get(eId) || entities.get(eId);
      if (target) target.settings.set(key, structuredClone(val));
    },
    sendMessage: (id, msg) => {
      checkArgSize("sendMessage", msg, MAX_TEXT_ARG_BYTES);
      messages.push({ playerId: id, msg: structuredClone(msg) });
    },
    broadcastMessage: (msg) => {
      checkArgSize("broadcastMessage", msg, MAX_TEXT_ARG_BYTES);
      broadcasts.push(structuredClone(msg));
    },
    sendFlyingMiddleMessage: (id, msg, dist) => {
      checkArgSize("sendFlyingMiddleMessage", msg, MAX_TEXT_ARG_BYTES);
      messages.push({ playerId: id, flying: true, dist, msg: structuredClone(msg) });
    },
    queueMiddleTextUpper: (id, msg, duration) => {
      checkArgSize("queueMiddleTextUpper", msg, MAX_TEXT_ARG_BYTES);
      messages.push({ playerId: id, upper: true, duration, msg: structuredClone(msg) });
    },
    initiateMiddleScreenBar: () => {},
    setCameraShake: (id, opts) => { cameraShakes.push({ playerId: id, opts }); },
    setLobbyLeaderboardInfo: (info) => { leaderboardInfo = structuredClone(info); },
    setLobbyLeaderboardValues: (id, vals) => { leaderboardValues.set(id, structuredClone(vals)); },

    // Sons & Particules
    playSound: (id, name, vol, pitch) => { sounds.push({ playerId: id, name, vol, pitch }); },
    broadcastSound: (name, vol, pitch) => { sounds.push({ broadcast: true, name, vol, pitch }); },
    playParticleEffect: (opts) => { particles.push(structuredClone(opts)); },
    playParticlePreset: (name, pos, opts) => { particlePresets.push({ name, pos, opts }); },

    // Mesh Entities
    attemptCreateMeshEntity: (type, opts, name) => {
      const id = `mesh_${nextEntityId++}`;
      entities.set(id, {
        id,
        type,
        opts: structuredClone(opts),
        name,
        pos: [0, 1, 0],
        rot: [0, 0, 0],
        settings: new Map(),
        attachments: new Map(),
        following: null,
      });
      return id;
    },
    updateMeshEntity: (id, type, opts) => {
      const e = entities.get(id);
      if (!e) return;
      e.type = type;
      e.opts = structuredClone(opts);
    },
    deleteMeshEntity: (id) => entities.delete(id),
    checkValid: (id) => players.has(id) || entities.has(id),
    setEntityRotation: (id, rx, ry, rz) => {
      const e = entities.get(id);
      if (e) e.rot = [rx, ry, rz];
    },
    addFollowingEntityToPlayer: (playerId, eId, offset, followRot) => {
      const e = entities.get(eId);
      if (e) e.following = { playerId, offset, followRot };
    },
    updateEntityNodeMeshAttachment: (entityId, node, type, opts, offset, rot) => {
      const target = players.get(entityId) || entities.get(entityId);
      if (!target) return;
      if (!target.attachments) target.attachments = new Map();
      if (type === null) target.attachments.delete(node);
      else target.attachments.set(node, { type, opts: structuredClone(opts), offset, rot });
    },
  };

  const sandbox = {
    api,
    ownerDbId,
    Math: options.customMath || Math,
    Date,
    console,
    Map,
    Set,
    Array,
    Object,
    Number,
    String,
    Boolean,
    RegExp,
    JSON,
    Error,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);

  const code = fs.readFileSync(BUNDLE_PATH, "utf8");
  vm.runInContext(code, context, { filename: "worldCode.js" });

  function addPlayer(playerId, opts = {}) {
    const dbId = opts.dbId || `${playerId}-db`;
    const state = {
      id: playerId,
      dbId,
      name: opts.name || `Player_${playerId}`,
      cosmetics: opts.cosmetics ? { ...opts.cosmetics } : {},
      pos: opts.pos ? opts.pos.slice() : [0, 1, 0],
      yaw: opts.yaw || 0,
      crouching: false,
      selectedSlot: 0,
      inventory: new Array(46).fill(null),
      currencies: new Map(),
      clientOptions: new Map(),
      settings: new Map(),
      attachments: new Map(),
    };
    if (opts.inventory) {
      for (const [slot, item] of Object.entries(opts.inventory)) {
        state.inventory[Number(slot)] = structuredClone(item);
      }
    }
    players.set(playerId, state);
    if (opts.join !== false) {
      context.onPlayerJoin(playerId);
    }
    return state;
  }

  function removePlayer(playerId) {
    context.onPlayerLeave(playerId);
    players.delete(playerId);
  }

  function stepTicks(count = 1, stepMs = 50) {
    for (let i = 0; i < count; i++) {
      nowMs += stepMs;
      tickIndex++;
      context.tick(stepMs);
    }
  }

  /** Simule un achat dans le Shop Bloxd (avec auto-déduction native AVANT callback). */
  function buyShopItem(playerId, categoryKey, itemKey, userInput = undefined) {
    const item = ensurePlayerShop(playerId, categoryKey).get(itemKey);
    if (!item) throw new Error(`Shop item not found: ${categoryKey}/${itemKey}`);
    const p = getPlayerOrThrow(playerId);
    if (item.currency && typeof item.cost === "number" && nativeCurrencyEnabled) {
      const cur = p.currencies.get(item.currency);
      if (!cur || cur.amount < item.cost) {
        return { rejectedByEngine: true };
      }
      cur.amount -= item.cost;
    }
    context.onPlayerBoughtShopItem(playerId, categoryKey, itemKey, structuredClone(item), userInput);
    return { rejectedByEngine: false, item };
  }

  function getShopItems(playerId, categoryKey) {
    return ensurePlayerShop(playerId, categoryKey);
  }

  return {
    api,
    context,
    lobbyDb,
    playerDb,
    players,
    entities,
    itemDrops,
    musicHistory,
    shopCategories,
    openShopCalls,
    shopBanners,
    messages,
    broadcasts,
    particles,
    particlePresets,
    sounds,
    logs,
    cameraShakes,
    leaderboardValues,
    getLeaderboardInfo: () => leaderboardInfo,
    setChunksLoaded: (v) => { chunksLoaded = v; },
    setItemDropsEnabled: (v) => { itemDropsEnabled = v; },
    advanceTimeMs: (ms) => { nowMs += ms; },
    getNow: () => nowMs,
    addPlayer,
    removePlayer,
    stepTicks,
    buyShopItem,
    getShopItems,
  };
}
