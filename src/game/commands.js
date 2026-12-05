/* Commandes chat `/aura ...` (joueurs + maintenance propriétaire).
 *
 * Rappel contrat Bloxd (`playerCommand`) :
 *   - retourner `true` UNIQUEMENT quand la commande est gérée ;
 *   - ne rien retourner (`undefined`) sinon, pour laisser passer `/spawn`, etc.
 */

import { AURA_FX_CONFIG, PALETTE } from "../config.js";
import { AURAS, getAuraByName } from "../data/auras.js";
import { getEventByName } from "../data/events.js";
import { getAuraBuyValue, getAuraSellValue } from "../core/pricing.js";
import { formatChance, formatDuration, formatNumber } from "../utils/format.js";
import { hasApi, isOwner } from "../utils/safe.js";
import { bold, divider, icon, sendChat, sendError, sendInfo, sendSuccess, sep, t } from "../utils/text.js";
import * as events from "./events.js";
import * as market from "./market.js";
import * as npcs from "./npcs.js";
import * as inv from "./playerInventory.js";
import * as rolls from "./rolls.js";
import * as shop from "./shop.js";
import * as store from "./store.js";

function showHelp(playerId, owner) {
  const lines = [
    divider(26, PALETTE.brand),
    icon("fa-solid fa-terminal", PALETTE.brand),
    bold("  Aura RNG Commands\n", PALETTE.brand),
    bold("/aura sell", PALETTE.gold), t(" - Open the Sell shop\n", PALETTE.soft),
    bold("/aura market", PALETTE.market), t(" - Open the rotating Aura Market\n", PALETTE.soft),
    bold("/aura options", PALETTE.brand), t(" - Open settings & stats\n", PALETTE.soft),
    bold("/aura autoroll", PALETTE.success), t(" - Toggle Auto-Roll\n", PALETTE.soft),
    bold("/aura equip", PALETTE.text), t(" - Equip the aura in your hand\n", PALETTE.soft),
    bold("/aura unequip", PALETTE.text), t(" - Unequip your current aura\n", PALETTE.soft),
    bold("/aura scale <0.6-2.5>", PALETTE.text), t(" - Set aura visual size\n", PALETTE.soft),
    bold("/aura stats", PALETTE.text), t(" - Show your collection stats\n", PALETTE.soft),
    bold("/aura value <name>", PALETTE.text), t(" - Check sell & market price of an aura\n", PALETTE.soft),
  ];

  if (owner) {
    lines.push(
      divider(26, PALETTE.divider),
      icon("fa-solid fa-crown", PALETTE.gold),
      bold("  Owner Commands\n", PALETTE.gold),
      bold("/aura npc sell", PALETTE.gold), t(" - Move Sell NPC to your spot\n", PALETTE.soft),
      bold("/aura npc market", PALETTE.market), t(" - Move Market NPC to your spot\n", PALETTE.soft),
      bold("/aura npc reset", PALETTE.soft), t(" - Reset NPC default positions\n", PALETTE.soft),
      bold("/aura npc respawn", PALETTE.soft), t(" - Respawn both NPCs\n", PALETTE.soft),
      bold("/aura restock", PALETTE.market), t(" - Force rotate 6 Market auras\n", PALETTE.soft),
      bold("/aura event <name|random|end>", PALETTE.brand), t(" - Manage world events\n", PALETTE.soft),
      bold("/aura give <aura> [qty]", PALETTE.success), t(" - Give yourself an aura\n", PALETTE.soft),
      bold("/aura money <amount>", PALETTE.gold), t(" - Add Coins to your balance\n", PALETTE.soft),
    );
  }
  lines.push(divider(26, PALETTE.brand));
  sendChat(playerId, lines);
}

function getPlayerYaw(playerId) {
  if (hasApi("getEntityHeading")) {
    try {
      const h = api.getEntityHeading(playerId);
      if (typeof h === "number" && Number.isFinite(h)) return h;
    } catch (_) {}
  }
  if (hasApi("getPlayerFacingInfo")) {
    try {
      const info = api.getPlayerFacingInfo(playerId);
      if (info && Array.isArray(info.dir)) return Math.atan2(info.dir[0], info.dir[2]);
    } catch (_) {}
  }
  return 0;
}

export function handlePlayerCommand(playerId, rawCommand) {
  if (typeof rawCommand !== "string") return undefined;
  const trimmed = rawCommand.trim().replace(/^\/+/, "");
  if (!trimmed) return undefined;

  const parts = trimmed.split(/\s+/);
  const root = parts[0].toLowerCase();
  if (root !== "aura" && root !== "auras") return undefined;

  const sub = (parts[1] || "help").toLowerCase();
  const rest = parts.slice(2).join(" ").trim();
  const owner = isOwner(playerId);

  if (sub === "help" || sub === "?") {
    showHelp(playerId, owner);
    return true;
  }

  if (sub === "sell") {
    shop.openCategoryForPlayer(playerId, shop.CAT_SELL);
    return true;
  }

  if (sub === "market" || sub === "shop") {
    shop.openCategoryForPlayer(playerId, shop.CAT_MARKET);
    return true;
  }

  if (sub === "options" || sub === "settings") {
    shop.openCategoryForPlayer(playerId, shop.CAT_OPTIONS);
    return true;
  }

  if (sub === "autoroll" || sub === "auto") {
    rolls.toggleAutoRoll(playerId);
    return true;
  }

  if (sub === "equip") {
    rolls.tryEquipHeldAura(playerId, true);
    return true;
  }

  if (sub === "unequip") {
    if (!rolls.unequipAura(playerId, false)) {
      sendInfo(playerId, [t("You have no aura equipped.", PALETTE.muted)]);
    }
    return true;
  }

  if (sub === "scale") {
    const val = parseFloat(parts[2]);
    if (!Number.isFinite(val)) {
      sendError(playerId, [t(`Usage: /aura scale <${AURA_FX_CONFIG.minScale}-${AURA_FX_CONFIG.maxScale}>`, PALETTE.error)]);
      return true;
    }
    const saved = store.setPlayerAuraScale(playerId, val);
    sendSuccess(playerId, [t("Aura scale set to ", PALETTE.soft), bold(saved + "x", PALETTE.brand), t(".", PALETTE.soft)]);
    return true;
  }

  if (sub === "stats" || sub === "index") {
    const stats = store.getPlayerStats(playerId);
    sendInfo(playerId, [
      icon("Book"),
      t(" Index: ", PALETTE.muted),
      bold(stats.discoveredCount + "/" + AURAS.length, PALETTE.text),
      sep(),
      icon("fa-solid fa-dice", PALETTE.brand),
      t(" Rolls: ", PALETTE.muted),
      bold(formatNumber(stats.totalRolls), PALETTE.text),
      sep(),
      icon("Gold Coin"),
      t(" Coins: ", PALETTE.muted),
      bold(formatNumber(stats.money), PALETTE.gold),
      sep(),
      t("Market: ", PALETTE.muted),
      bold(formatDuration(market.getMarketSecondsLeft()), PALETTE.market),
    ]);
    return true;
  }

  if (sub === "value" || sub === "price") {
    if (!rest) {
      sendError(playerId, [t("Usage: /aura value <aura name>", PALETTE.error)]);
      return true;
    }
    const aura = getAuraByName(rest);
    if (!aura) {
      sendError(playerId, [t("Aura not found: " + rest, PALETTE.error)]);
      return true;
    }
    sendInfo(playerId, [
      icon(aura.block),
      t(" ", PALETTE.text),
      bold(aura.name, aura.nameColor),
      t(" (" + formatChance(aura.chance) + ")", PALETTE.soft),
      sep(),
      t("Sell: ", PALETTE.muted),
      bold(formatNumber(getAuraSellValue(aura)) + " Coins", PALETTE.gold),
      sep(),
      t("Market Buy: ", PALETTE.muted),
      bold(formatNumber(getAuraBuyValue(aura)) + " Coins", PALETTE.market),
    ]);
    return true;
  }

  // =========================================================================
  // COMMANDES PROPRIÉTAIRE
  // =========================================================================

  if (sub === "npc") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can manage NPCs.", PALETTE.error)]);
      return true;
    }
    const action = (parts[2] || "").toLowerCase();
    if (action === "sell" || action === "market") {
      if (!hasApi("getPosition")) return true;
      const pos = api.getPosition(playerId);
      if (!Array.isArray(pos) || pos.length < 3) return true;
      const yaw = getPlayerYaw(playerId);
      npcs.setNpcPosition(action, pos, yaw);
      sendSuccess(playerId, [
        t("Moved ", PALETTE.soft),
        bold(action === "sell" ? "Aura Broker (Sell)" : "Aura Merchant (Market)", action === "sell" ? PALETTE.gold : PALETTE.market),
        t(` to [${pos[0].toFixed(1)}, ${pos[1].toFixed(1)}, ${pos[2].toFixed(1)}] and saved.`, PALETTE.soft),
      ]);
      return true;
    }
    if (action === "reset") {
      npcs.resetNpcPositions();
      sendSuccess(playerId, [t("NPC positions reset to defaults.", PALETTE.soft)]);
      return true;
    }
    if (action === "respawn") {
      npcs.respawnAllNpcs();
      sendSuccess(playerId, [t("All NPCs respawned.", PALETTE.soft)]);
      return true;
    }
    sendError(playerId, [t("Usage: /aura npc <sell|market|reset|respawn>", PALETTE.error)]);
    return true;
  }

  if (sub === "restock") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can restock the Aura Market.", PALETTE.error)]);
      return true;
    }
    market.restockMarket(true);
    shop.refreshMarketForAll();
    npcs.refreshMarketNpcSubtitle();
    return true;
  }

  if (sub === "event") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can control world events.", PALETTE.error)]);
      return true;
    }
    if (!rest || rest.toLowerCase() === "random") {
      events.startEvent(null, () => {
        for (const p of api.getPlayerIds()) rolls.refreshPlayerUi(p);
      });
      return true;
    }
    if (rest.toLowerCase() === "end" || rest.toLowerCase() === "stop") {
      if (!events.endEvent(() => {
        for (const p of api.getPlayerIds()) rolls.refreshPlayerUi(p);
      })) {
        sendInfo(playerId, [t("No world event is currently active.", PALETTE.muted)]);
      }
      return true;
    }
    const found = getEventByName(rest);
    if (!found) {
      sendError(playerId, [t("Unknown event. Available: " + events.listEventNames().join(", "), PALETTE.error)]);
      return true;
    }
    events.startEvent(found, () => {
      for (const p of api.getPlayerIds()) rolls.refreshPlayerUi(p);
    });
    return true;
  }

  if (sub === "give") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can grant auras.", PALETTE.error)]);
      return true;
    }
    if (parts.length < 3) {
      sendError(playerId, [t("Usage: /aura give <aura name> [qty]", PALETTE.error)]);
      return true;
    }
    const lastToken = parts[parts.length - 1];
    const hasQty = parts.length >= 4 && /^\d+$/.test(lastToken);
    const qty = hasQty ? Math.max(1, Math.min(99, parseInt(lastToken, 10))) : 1;
    const auraName = (hasQty ? parts.slice(2, -1) : parts.slice(2)).join(" ");
    const aura = getAuraByName(auraName);
    if (!aura) {
      sendError(playerId, [t("Unknown aura: " + auraName, PALETTE.error)]);
      return true;
    }
    const added = inv.giveAuraItem(playerId, aura, qty);
    if (added > 0) {
      store.markAuraDiscovered(playerId, aura);
      store.recordBestAuraIfHigher(playerId, aura);
      inv.scanPlayerAuras(playerId, false);
      rolls.refreshPlayerUi(playerId);
      sendSuccess(playerId, [t("Granted " + added + "x ", PALETTE.soft), icon(aura.block), t(" ", PALETTE.text), bold(aura.name, aura.nameColor)]);
    } else {
      sendError(playerId, [t("Inventory full.", PALETTE.error)]);
    }
    return true;
  }

  if (sub === "money" || sub === "coins") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can grant Coins.", PALETTE.error)]);
      return true;
    }
    const amount = parseInt(parts[2], 10);
    if (!Number.isFinite(amount)) {
      sendError(playerId, [t("Usage: /aura money <amount>", PALETTE.error)]);
      return true;
    }
    const balance = store.addPlayerMoney(playerId, amount, amount > 0);
    rolls.refreshPlayerUi(playerId);
    shop.renderMarketShop(playerId);
    sendSuccess(playerId, [icon("Gold Coin"), t(" Balance updated: ", PALETTE.soft), bold(formatNumber(balance) + " Coins", PALETTE.gold)]);
    return true;
  }

  showHelp(playerId, owner);
  return true;
}
