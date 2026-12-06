/* Commandes chat `/aura ...` (joueurs + maintenance propriétaire).
 *
 * Rappel contrat Bloxd (`playerCommand`) :
 *   - retourner `true` UNIQUEMENT quand la commande est gérée ;
 *   - ne rien retourner (`undefined`) sinon, pour laisser passer `/spawn`, etc.
 */

import { PALETTE, PODIUM_CONFIG } from "../config.js";
import { AURAS, getAuraByName } from "../data/auras.js";
import { getEventByName } from "../data/events.js";
import { getAuraBuyValue, getAuraSellValue } from "../core/pricing.js";
import { getAuraSizeLabel, parseAuraSizeCommandArg } from "../core/upgrades.js";
import { formatChance, formatCompact, formatDuration, formatNumber } from "../utils/format.js";
import { hasApi, isOwner } from "../utils/safe.js";
import { bold, divider, icon, sendChat, sendError, sendInfo, sendSuccess, sep, t } from "../utils/text.js";
import * as events from "./events.js";
import * as market from "./market.js";
import * as npcs from "./npcs.js";
import * as inv from "./playerInventory.js";
import * as podium from "./podium.js";
import * as rolls from "./rolls.js";
import * as shop from "./shop.js";
import * as store from "./store.js";

function showHelp(playerId, owner) {
  sendChat(playerId, [
    divider(22, PALETTE.brand),
    icon("fa-solid fa-terminal", PALETTE.brand),
    bold(" Aura RNG Help\n", PALETTE.brand),
    bold("/aura sell", PALETTE.gold), t(" | ", PALETTE.divider),
    bold("/aura upgrades", PALETTE.success), t(" | ", PALETTE.divider),
    bold("/aura market", PALETTE.market), t(" | ", PALETTE.divider),
    bold("/aura options\n", PALETTE.brand),
    bold("/aura auto", PALETTE.success), t(" - Auto-Roll on/off\n", PALETTE.soft),
    bold("/aura equip", PALETTE.text), t(" / ", PALETTE.divider),
    bold("unequip", PALETTE.text), t(" / ", PALETTE.divider),
    bold("size", PALETTE.text), t(" - Aura actions\n", PALETTE.soft),
    bold("/aura stats", PALETTE.text), t(" | ", PALETTE.divider),
    bold("/aura podium", PALETTE.gold), t(" | ", PALETTE.divider),
    bold("/aura price <name>\n", PALETTE.text),
    divider(22, PALETTE.brand),
  ]);

  if (owner) {
    sendChat(playerId, [
      icon("fa-solid fa-crown", PALETTE.gold),
      bold(" Owner Help\n", PALETTE.gold),
      bold("/aura npc <sell|market|reset|respawn>\n", PALETTE.gold),
      bold("/aura podium <turn|refresh|reset> [aura|rich]\n", PALETTE.gold),
      bold("/aura restock", PALETTE.market), t(" - 6 new Market auras\n", PALETTE.soft),
      bold("/aura event <name|random|end>\n", PALETTE.brand),
      bold("/aura give <aura> [num]", PALETTE.success), t(" | ", PALETTE.divider),
      bold("/aura money <num>", PALETTE.gold),
    ]);
  }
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

  if (sub === "upgrades" || sub === "upgrade" || sub === "upg") {
    shop.openCategoryForPlayer(playerId, shop.CAT_UPGRADES);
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
      sendInfo(playerId, [t("You are not wearing an aura.", PALETTE.muted)]);
    }
    return true;
  }

  if (sub === "scale" || sub === "size") {
    const unlocked = store.getUpgradeLevel(playerId, "size");
    if (unlocked <= 0) {
      sendInfo(playerId, [t("Rarer auras are bigger! Buy Aura Size in Upgrades to unlock custom sizes.", PALETTE.soft)]);
      return true;
    }
    if (!rest) {
      const active = store.getAuraSizeActiveLevel(playerId);
      sendInfo(playerId, [
        t("Aura Size: ", PALETTE.soft),
        bold(getAuraSizeLabel(active), active > 0 ? "#C4B5FD" : PALETTE.muted),
        t(" (unlocked: LVL 0-" + unlocked + "). Use ", PALETTE.soft),
        bold("/aura size <0-" + unlocked + "|normal|max>", PALETTE.brand),
        t(" or Options.", PALETTE.soft),
      ]);
      return true;
    }
    const parsed = parseAuraSizeCommandArg(rest, unlocked);
    if (!parsed.ok) {
      if (parsed.reason === "locked") {
        sendError(playerId, [
          t("Size not unlocked yet! Your max is ", PALETTE.warn),
          bold(getAuraSizeLabel(unlocked), PALETTE.gold),
          t(". Buy more Aura Size in Upgrades.", PALETTE.warn),
        ]);
      } else {
        sendError(playerId, [
          t("Pick a level from ", PALETTE.warn),
          bold("0-" + unlocked, PALETTE.gold),
          t(", ", PALETTE.warn),
          bold("normal", PALETTE.gold),
          t(", ", PALETTE.warn),
          bold("max", PALETTE.gold),
          t(", or an unlocked multiplier (ex. x1.12).", PALETTE.warn),
        ]);
      }
      return true;
    }
    const applied = store.setAuraSizeActiveLevel(playerId, parsed.level);
    rolls.refreshPlayerVisuals(playerId);
    shop.renderOptionsShop(playerId);
    shop.renderUpgradesShop(playerId);
    sendSuccess(playerId, [
      icon("fa-solid fa-expand", applied > 0 ? "#C4B5FD" : PALETTE.muted),
      t(" Aura Size set to ", PALETTE.success),
      bold(getAuraSizeLabel(applied), applied > 0 ? "#C4B5FD" : PALETTE.muted),
      t(".", PALETTE.success),
    ]);
    return true;
  }

  if (sub === "podium" || sub === "top") {
    const action = (parts[2] || "").toLowerCase();
    const target = (parts[3] || "all").toLowerCase();
    if (!action || action === "show" || action === "list" || action === "aura" || action === "rich") {
      const showAura = action !== "rich";
      const showRich = action !== "aura";
      const topAura = showAura ? podium.getTopThree("aura") : [];
      const topRich = showRich ? podium.getTopThree("rich") : [];
      if (topAura.length === 0 && topRich.length === 0) {
        sendInfo(playerId, [t("No players are on the podium yet. Click to roll!", PALETTE.soft)]);
        return true;
      }
      if (showAura && topAura.length > 0) {
        const msg = [
          icon("fa-solid fa-trophy", PALETTE.gold),
          bold(" Server Top 3 - Rarest Aura", PALETTE.gold),
        ];
        for (let i = 0; i < topAura.length; i++) {
          const entry = topAura[i];
          const slot = PODIUM_CONFIG.aura.slots[i];
          const aura = entry.label ? getAuraByName(entry.label) : null;
          msg.push(
            t("\n", PALETTE.text),
            bold(slot.rank + ": ", slot.color),
            bold(entry.name, PALETTE.text),
            t(" - ", PALETTE.divider),
            bold(entry.label || "Aura", aura ? aura.nameColor : PALETTE.brand),
            t(" (1/" + formatCompact(entry.score) + ")", PALETTE.soft),
          );
        }
        sendChat(playerId, msg);
      }
      if (showRich && topRich.length > 0) {
        const msg = [
          icon("Gold Coin"),
          bold(" Server Top 3 - Richest", PALETTE.gold),
        ];
        for (let i = 0; i < topRich.length; i++) {
          const entry = topRich[i];
          const slot = PODIUM_CONFIG.rich.slots[i];
          msg.push(
            t("\n", PALETTE.text),
            bold(slot.rank + ": ", slot.color),
            bold(entry.name, PALETTE.text),
            t(" - ", PALETTE.divider),
            bold(formatNumber(entry.score) + " Coins", PALETTE.gold),
          );
        }
        sendChat(playerId, msg);
      }
      return true;
    }

    if (!owner) {
      sendError(playerId, [t("Only the world owner can do this.", PALETTE.error)]);
      return true;
    }
    if (action === "turn" || action === "rotate") {
      const nextYaw = podium.turnPodium(target, Math.PI / 2);
      const deg = Math.round((nextYaw * 180) / Math.PI) % 360;
      sendSuccess(playerId, [t(`Podium turned (${deg} deg).`, PALETTE.soft)]);
      return true;
    }
    if (action === "refresh" || action === "respawn") {
      podium.refreshPodium(target);
      sendSuccess(playerId, [t("Podium statues refreshed!", PALETTE.soft)]);
      return true;
    }
    if (action === "reset" || action === "clear") {
      podium.resetPodium(target);
      sendSuccess(playerId, [t("Server podium cleared!", PALETTE.soft)]);
      return true;
    }
    sendError(playerId, [t("Type: /aura podium [turn|refresh|reset] [aura|rich]", PALETTE.error)]);
    return true;
  }

  if (sub === "stats" || sub === "index") {
    const stats = store.getPlayerStats(playerId);
    sendInfo(playerId, [
      icon("Book"),
      t(" Found: ", PALETTE.muted),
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
      t("New Market: ", PALETTE.muted),
      bold(formatDuration(market.getMarketSecondsLeft()), PALETTE.market),
    ]);
    return true;
  }

  if (sub === "value" || sub === "price") {
    if (!rest) {
      sendError(playerId, [t("Type: /aura price <aura name>", PALETTE.error)]);
      return true;
    }
    const aura = getAuraByName(rest);
    if (!aura) {
      sendError(playerId, [t("Could not find aura: " + rest, PALETTE.error)]);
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
      t("Buy: ", PALETTE.muted),
      bold(formatNumber(getAuraBuyValue(aura)) + " Coins", PALETTE.market),
    ]);
    return true;
  }

  // =========================================================================
  // COMMANDES PROPRIÉTAIRE
  // =========================================================================

  if (sub === "npc") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can do this.", PALETTE.error)]);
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
        bold(action === "sell" ? "Aura Broker" : "Aura Merchant", action === "sell" ? PALETTE.gold : PALETTE.market),
        t(" here and saved!", PALETTE.soft),
      ]);
      return true;
    }
    if (action === "reset") {
      npcs.resetNpcPositions();
      sendSuccess(playerId, [t("NPCs moved back to start spots.", PALETTE.soft)]);
      return true;
    }
    if (action === "respawn") {
      npcs.respawnAllNpcs();
      sendSuccess(playerId, [t("NPCs reloaded!", PALETTE.soft)]);
      return true;
    }
    sendError(playerId, [t("Type: /aura npc <sell|market|reset|respawn>", PALETTE.error)]);
    return true;
  }

  if (sub === "restock") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can do this.", PALETTE.error)]);
      return true;
    }
    market.restockMarket(true);
    shop.refreshMarketForAll();
    npcs.refreshMarketNpcSubtitle();
    return true;
  }

  if (sub === "event") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can do this.", PALETTE.error)]);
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
        sendInfo(playerId, [t("No event is running right now.", PALETTE.muted)]);
      }
      return true;
    }
    const found = getEventByName(rest);
    if (!found) {
      sendError(playerId, [t("Event not found. Try: " + events.listEventNames().join(", "), PALETTE.error)]);
      return true;
    }
    events.startEvent(found, () => {
      for (const p of api.getPlayerIds()) rolls.refreshPlayerUi(p);
    });
    return true;
  }

  if (sub === "give") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can do this.", PALETTE.error)]);
      return true;
    }
    if (parts.length < 3) {
      sendError(playerId, [t("Type: /aura give <aura name> [amount]", PALETTE.error)]);
      return true;
    }
    const lastToken = parts[parts.length - 1];
    const hasQty = parts.length >= 4 && /^\d+$/.test(lastToken);
    const qty = hasQty ? Math.max(1, Math.min(99, parseInt(lastToken, 10))) : 1;
    const auraName = (hasQty ? parts.slice(2, -1) : parts.slice(2)).join(" ");
    const aura = getAuraByName(auraName);
    if (!aura) {
      sendError(playerId, [t("Could not find aura: " + auraName, PALETTE.error)]);
      return true;
    }
    const delivery = inv.giveOrDropAuraItem(playerId, aura, qty);
    if (delivery.total > 0) {
      store.markAuraDiscovered(playerId, aura);
      store.recordBestAuraIfHigher(playerId, aura);
      inv.scanPlayerAuras(playerId, false);
      rolls.refreshPlayerUi(playerId);
      const suffix = delivery.dropped > 0
        ? (delivery.added > 0 ? ` (${delivery.dropped} on ground)` : " (on ground)")
        : "";
      sendSuccess(playerId, [
        t("Gave " + delivery.total + "x ", PALETTE.soft),
        icon(aura.block),
        t(" ", PALETTE.text),
        bold(aura.name, aura.nameColor),
        t(suffix, PALETTE.warn),
      ]);
    } else {
      sendError(playerId, [t("Your bag is full!", PALETTE.error)]);
    }
    return true;
  }

  if (sub === "money" || sub === "coins") {
    if (!owner) {
      sendError(playerId, [t("Only the world owner can do this.", PALETTE.error)]);
      return true;
    }
    const amount = parseInt(parts[2], 10);
    if (!Number.isFinite(amount)) {
      sendError(playerId, [t("Type: /aura money <amount>", PALETTE.error)]);
      return true;
    }
    const balance = store.addPlayerMoney(playerId, amount, amount > 0);
    rolls.refreshPlayerUi(playerId);
    shop.renderUpgradesShop(playerId);
    shop.renderMarketShop(playerId);
    sendSuccess(playerId, [icon("Gold Coin"), t(" You now have ", PALETTE.soft), bold(formatNumber(balance) + " Coins.", PALETTE.gold)]);
    return true;
  }

  showHelp(playerId, owner);
  return true;
}
