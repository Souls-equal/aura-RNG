/* Aura RNG v2 — World Code (point d'entrée unique).
 *
 * Ce fichier définit les callbacks Bloxd.io et délègue toute la logique aux
 * modules `src/core`, `src/data`, `src/utils` et `src/game`.
 * Bundlé en un seul script autonome dans `world-code/worldCode.js` via
 * `npm run build` (limite moteur Bloxd : 512 000 caractères).
 *
 * API publique exposée sur `globalThis.AuraRNG` pour les Code Blocks du monde :
 *   AuraRNG.roll(playerId)               -> ajoute un roll en file
 *   AuraRNG.openSell(playerId)           -> ouvre le shop "Sell"
 *   AuraRNG.openUpgrades(playerId)       -> ouvre le shop "Upgrades"
 *   AuraRNG.openMarket(playerId)         -> ouvre le shop périodique "Aura Market"
 *   AuraRNG.openOptions(playerId)        -> ouvre le menu "Options"
 *   AuraRNG.getUpgradeLevels(playerId)   -> niveaux d'améliorations du joueur
 *   AuraRNG.restockMarket()              -> force une rotation des 6 auras
 *   AuraRNG.startEvent(nameOrNull)       -> lance un événement mondial
 *   AuraRNG.endEvent()                   -> termine l'événement actif
 *   AuraRNG.setNpcPos(key, pos, yaw)     -> place et sauvegarde un PNJ ("sell" | "market")
 *   AuraRNG.getPodium(kind)              -> retourne le top 3 du serveur ("aura" | "rich")
 *   AuraRNG.refreshPodium(kind)          -> rafraîchit les statues des podiums
 *   AuraRNG.getAuraCount()               -> retourne le nombre total d'auras (270)
 *   AuraRNG.getSellValue(auraName)       -> valeur de vente en Coins
 *   AuraRNG.getBuyValue(auraName)        -> prix d'achat au Market en Coins
 */

import { AURA_FX_CONFIG, PALETTE } from "./config.js";
import { AURAS, getAuraByName } from "./data/auras.js";
import { getEventByName } from "./data/events.js";
import { isAuraItem } from "./core/inventory.js";
import { getAuraBuyValue, getAuraSellValue } from "./core/pricing.js";
import { getNow, getOnlinePlayers, hasApi, isNearInterrupt, reportError } from "./utils/safe.js";
import { bold, BUDGET_MESSAGE, fitTextStyling, icon, sendChat, t } from "./utils/text.js";
import * as auraShapes from "./game/auraShapes.js";
import * as commands from "./game/commands.js";
import * as events from "./game/events.js";
import * as hud from "./game/hud.js";
import * as market from "./game/market.js";
import * as music from "./game/music.js";
import * as npcs from "./game/npcs.js";
import * as inv from "./game/playerInventory.js";
import * as podium from "./game/podium.js";
import * as rolls from "./game/rolls.js";
import * as shop from "./game/shop.js";
import * as store from "./game/store.js";

// Enregistre les hooks Shop <-> Rolls sans dépendance circulaire
shop.registerShopHooks({
  onPlayerUiRefresh: (playerId) => rolls.refreshPlayerUi(playerId),
  onAuraVisualsRefresh: (playerId) => rolls.refreshPlayerVisuals(playerId),
  onUnequipAura: (playerId, fromShop) => rolls.unequipAura(playerId, fromShop),
});

// Synchronise automatiquement les podiums par serveur (aura la plus rare & plus riches)
store.registerAuraRecordedHook((playerId, aura) => {
  podium.recordPlayerAura(playerId, aura);
});
store.registerMoneyChangedHook((playerId, coins) => {
  podium.recordPlayerMoney(playerId, coins);
});

// Valeurs de repli défensives en cas d'exception inattendue
if (hasApi("setCallbackValueFallback")) {
  try { api.setCallbackValueFallback("onPlayerAttemptChangeBlock", undefined); } catch (_) {}
  try { api.setCallbackValueFallback("onPlayerChangeBlock", undefined); } catch (_) {}
  try { api.setCallbackValueFallback("onPlayerDropItem", "preventDrop"); } catch (_) {}
  try { api.setCallbackValueFallback("onPlayerChat", undefined); } catch (_) {}
  try { api.setCallbackValueFallback("playerCommand", undefined); } catch (_) {}
}

let bootDone = false;
let bootTimeMs = 0;
let lastParticleEmitMs = 0;
let particleFrameIndex = 0;

function ensureBoot() {
  if (bootDone) return;
  bootDone = true;
  bootTimeMs = getNow();
  events.loadEventState();
  market.initMarket(false);
  shop.ensureCategories();
}

function refreshAllHuds() {
  const players = getOnlinePlayers();
  for (let i = 0; i < players.length; i++) {
    if (i > 0 && isNearInterrupt()) break;
    rolls.refreshPlayerUi(players[i]);
  }
}

function shouldPreventAuraBlockPlacement(playerId, _fromBlock, toBlock) {
  if (!toBlock || toBlock === "Air") return false;
  if (!hasApi("getHeldItem")) return false;
  try {
    const held = api.getHeldItem(playerId);
    return isAuraItem(held);
  } catch (_) {
    return false;
  }
}

// =========================================================================
// CALLBACKS BLOXD.IO
// =========================================================================

tick = () => {
  try {
    ensureBoot();
  } catch (error) {
    reportError("boot", error);
  }

  const now = getNow();

  // 1. File de tirages & Auto-Roll (toujours prioritaires)
  try {
    rolls.tickRolls();
  } catch (error) {
    reportError("tickRolls", error);
  }

  // 2. Horloges temps réel (events + Aura Market) AVANT les particules lourdes
  //    pour ne jamais être ralenties ni sautées en cas d'interruption CPU.
  let eStatus = null;
  try {
    eStatus = events.tickEvents(refreshAllHuds);
  } catch (error) {
    reportError("tickEvents", error);
  }

  try {
    const mStatus = market.tickMarket();
    if (mStatus.restocked) {
      shop.refreshMarketForAll();
      npcs.refreshMarketNpcSubtitle();
      refreshAllHuds();
    } else if (mStatus.secondElapsed) {
      shop.tickOpenMarketTimers();
      npcs.refreshMarketNpcSubtitle();
      refreshAllHuds();
    } else if (eStatus && eStatus.secondElapsed && !eStatus.changed) {
      refreshAllHuds();
    }
  } catch (error) {
    reportError("tickMarket", error);
  }

  // 3. Auto-effacement des dialogues PNJ & bouclage musique ambiante
  try {
    hud.tickDialogues();
  } catch (error) {
    reportError("tickDialogues", error);
  }
  try {
    music.tickMusic();
  } catch (error) {
    reportError("tickMusic", error);
  }

  // 4. PNJ interactifs & podiums par serveur
  try {
    npcs.tickNpcs();
  } catch (error) {
    reportError("tickNpcs", error);
  }
  try {
    podium.tick();
  } catch (error) {
    reportError("tickPodium", error);
  }

  // 5. Particules 3D des auras équipées en dernier, cadencées en ms réelles
  //    (100 ms = 10 Hz ; 150 ms si lobby peuplé) avec coupe-circuit `isNearInterrupt`.
  try {
    const players = getOnlinePlayers();
    const intervalMs = players.length > AURA_FX_CONFIG.crowdedLobbyThreshold
      ? AURA_FX_CONFIG.crowdedEmitIntervalMs
      : AURA_FX_CONFIG.emitIntervalMs;
    if (
      (lastParticleEmitMs === 0 || now < lastParticleEmitMs || now - lastParticleEmitMs >= intervalMs) &&
      !isNearInterrupt()
    ) {
      lastParticleEmitMs = now;
      particleFrameIndex++;
      if (now < bootTimeMs) bootTimeMs = now;
      const timeSec = (now - bootTimeMs) / 1000;
      const offset = players.length > 0 ? particleFrameIndex % players.length : 0;
      for (let i = 0; i < players.length; i++) {
        if (i > 0 && isNearInterrupt()) break;
        const playerId = players[(i + offset) % players.length];
        const aura = store.getEquippedAura(playerId);
        if (!aura) continue;
        const sizeMult = store.getAuraSizeMultiplier(playerId);
        auraShapes.renderAuraFrame(playerId, aura, timeSec, players.length, sizeMult);
      }
    }
  } catch (error) {
    reportError("tickParticles", error);
  }
};

onPlayerJoin = (playerId) => {
  try {
    ensureBoot();
    store.initPlayerCurrency(playerId);
    store.loadAutoRollPreference(playerId);

    hud.setupPlayerClient(playerId);
    events.applyEventToPlayer(playerId);

    const summary = inv.scanPlayerAuras(playerId, false);
    if (summary.rarest) {
      store.recordBestAuraIfHigher(playerId, summary.rarest);
      for (const name of Object.keys(summary.counts)) {
        const owned = getAuraByName(name);
        if (owned) store.markAuraDiscovered(playerId, owned);
      }
    }

    const equipped = store.getEquippedAura(playerId);
    if (equipped) {
      store.markAuraDiscovered(playerId, equipped);
      store.recordBestAuraIfHigher(playerId, equipped);
    }

    podium.syncPlayerOnJoin(playerId, store.getBestAuraEver(playerId), store.getPlayerMoney(playerId));

    rolls.refreshPlayerVisuals(playerId);
    shop.renderAllShopsForPlayer(playerId);
    rolls.refreshPlayerUi(playerId);

    sendChat(playerId, hud.buildWelcomeMessage(AURAS.length));
  } catch (error) {
    reportError("onPlayerJoin", error);
  }
};

onPlayerLeave = (playerId) => {
  try {
    auraShapes.clearPlayerAuraMeshes(playerId);
    music.forgetPlayerMusic(playerId);
    hud.forgetPlayerHud(playerId);
    npcs.forgetPlayerNpc(playerId);
    shop.forgetPlayerShop(playerId);
    rolls.forgetPlayerRolls(playerId);
    inv.forgetInventoryCache(playerId);
    store.forgetPlayer(playerId);
  } catch (error) {
    reportError("onPlayerLeave", error);
  }
};

onInventoryUpdated = (playerId) => {
  try {
    const summary = inv.scanPlayerAuras(playerId, true);
    if (!summary.partial && summary.rarest) {
      store.recordBestAuraIfHigher(playerId, summary.rarest);
    }
    rolls.refreshPlayerUi(playerId);
  } catch (error) {
    reportError("onInventoryUpdated", error);
  }
};

onPlayerAltAction = (playerId, _x, _y, _z, _block, targetEId) => {
  try {
    if (npcs.handleNpcInteraction(playerId, targetEId)) return;
  } catch (error) {
    reportError("onPlayerAltAction", error);
  }
};

onPlayerClick = (playerId, _wasAltClick, _x, _y, _z, _block, targetEId) => {
  try {
    if (npcs.handleNpcInteraction(playerId, targetEId)) return;

    if (hasApi("isPlayerCrouching") && api.isPlayerCrouching(playerId)) {
      if (rolls.tryEquipHeldAura(playerId, false)) return;
    }

    rolls.enqueueRoll(playerId);
  } catch (error) {
    reportError("onPlayerClick", error);
  }
};

onPlayerPressedButton = (playerId, buttonId) => {
  try {
    if (buttonId === "autoroll") rolls.toggleAutoRoll(playerId);
  } catch (error) {
    reportError("onPlayerPressedButton", error);
  }
};

onPlayerToggledShopMenu = (playerId, isOpen) => {
  try {
    shop.handleShopMenuToggled(playerId, Boolean(isOpen));
  } catch (error) {
    reportError("onPlayerToggledShopMenu", error);
  }
};

onPlayerBoughtShopItem = (playerId, categoryKey, itemKey, item, userInput) => {
  try {
    shop.handleShopPurchase(playerId, categoryKey, itemKey, item, userInput);
  } catch (error) {
    reportError("onPlayerBoughtShopItem", error);
  }
};

onPlayerAttemptChangeBlock = (playerId, _x, _y, _z, fromBlock, toBlock) => {
  try {
    if (shouldPreventAuraBlockPlacement(playerId, fromBlock, toBlock)) {
      return "preventChange";
    }
  } catch (error) {
    reportError("onPlayerAttemptChangeBlock", error);
  }
};

onPlayerChangeBlock = (playerId, _x, _y, _z, fromBlock, toBlock) => {
  try {
    if (shouldPreventAuraBlockPlacement(playerId, fromBlock, toBlock)) {
      return "preventChange";
    }
  } catch (error) {
    reportError("onPlayerChangeBlock", error);
  }
};

onPlayerDropItem = (_playerId, _x, _y, _z, _itemName, _itemAmount, _fromIdx) => {
  return "preventDrop";
};

onPlayerChat = (playerId, chatMessage, _channelName) => {
  // Comme dans `christmas-party` et `Dungeon-Break`, on recompose TOUS les
  // messages (avec ou sans aura équipée) via `api.broadcastMessage(...)` et on
  // retourne `false` pour masquer la copie native et garder un style uniforme.
  try {
    if (!hasApi("broadcastMessage") || !hasApi("getEntityName")) return undefined;
    const name = api.getEntityName(playerId);
    if (!name) return undefined;
    const aura = store.getEquippedAura(playerId);
    const parts = aura
      ? [
          icon(aura.block),
          t(" [", PALETTE.divider),
          bold(aura.name, aura.nameColor),
          t("] ", PALETTE.divider),
          t(String(name) + ": ", "white"),
          t(String(chatMessage ?? ""), "white"),
        ]
      : [
          t(String(name) + ": ", "white"),
          t(String(chatMessage ?? ""), "white"),
        ];
    api.broadcastMessage(fitTextStyling(parts, BUDGET_MESSAGE));
    return false;
  } catch (error) {
    reportError("onPlayerChat", error);
    return undefined;
  }
};

onEntityDeleted = (entityId) => {
  try {
    npcs.handleDeletedEntity(entityId);
    podium.deleted(entityId);
    auraShapes.handleDeletedEntity(entityId);
  } catch (error) {
    reportError("onEntityDeleted", error);
  }
};

playerCommand = (playerId, command) => {
  try {
    return commands.handlePlayerCommand(playerId, command);
  } catch (error) {
    reportError("playerCommand", error);
    return undefined;
  }
};

doPeriodicSave = () => {
  try {
    events.saveEventState();
    market.saveMarketState();
    for (const playerId of getOnlinePlayers()) {
      store.flushPlayer(playerId);
    }
  } catch (error) {
    reportError("doPeriodicSave", error);
  }
};

onClose = () => {
  try {
    events.saveEventState();
    market.saveMarketState();
    for (const playerId of getOnlinePlayers()) {
      store.flushPlayer(playerId);
    }
    auraShapes.clearAllAuraMeshes();
    npcs.despawnAllNpcs();
    podium.close();
  } catch (error) {
    reportError("onClose", error);
  }
};

// =========================================================================
// API PUBLIQUE POUR CODE BLOCKS
// =========================================================================

globalThis.AuraRNG = {
  roll: (playerId) => rolls.enqueueRoll(playerId),
  openSell: (playerId) => shop.openCategoryForPlayer(playerId, shop.CAT_SELL),
  openUpgrades: (playerId) => shop.openCategoryForPlayer(playerId, shop.CAT_UPGRADES),
  openMarket: (playerId) => shop.openCategoryForPlayer(playerId, shop.CAT_MARKET),
  openOptions: (playerId) => shop.openCategoryForPlayer(playerId, shop.CAT_OPTIONS),
  getUpgradeLevels: (playerId) => store.getUpgradeLevels(playerId),
  restockMarket: () => {
    const next = market.restockMarket(true);
    shop.refreshMarketForAll();
    npcs.refreshMarketNpcSubtitle();
    return next.map((a) => a.name);
  },
  startEvent: (name = null) => {
    const target = name ? getEventByName(name) : null;
    return events.startEvent(target, refreshAllHuds);
  },
  endEvent: () => events.endEvent(refreshAllHuds),
  setNpcPos: (key, pos, yaw = 0) => npcs.setNpcPosition(key, pos, yaw),
  getPodium: (kind = "aura") => podium.getTopThree(kind),
  refreshPodium: (kind = "all") => podium.refreshPodium(kind),
  getAuraCount: () => AURAS.length,
  getSellValue: (auraName) => getAuraSellValue(getAuraByName(auraName)),
  getBuyValue: (auraName) => getAuraBuyValue(getAuraByName(auraName)),
};
