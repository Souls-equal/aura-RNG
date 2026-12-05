/* Gestionnaire d'événements mondiaux (cycle, ambiance ciel/lumière, persistance).
 *
 * Corrige le bug du code d'origine où `startRandomEvent()` faisait `return`
 * avant `saveEventState()`.
 */

import { EVENT_CONFIG, PALETTE, TICKS_PER_SECOND } from "../config.js";
import { EVENTS, getEventByName, pickWeightedEvent } from "../data/events.js";
import { formatDuration, formatMult } from "../utils/format.js";
import { getOnlinePlayers, hasApi } from "../utils/safe.js";
import { bold, broadcastChat, chatLine, icon, sep, t } from "../utils/text.js";
import { broadcastSound } from "./hud.js";
import { readLobbyDb, removeLobbyDb, writeLobbyDb } from "./store.js";

const DB_ACTIVE = "activeEvent";
const DB_TIMER = "eventTimer";
const DB_COOLDOWN = "eventCooldown";

let activeEvent = null;
let eventTimer = 0;
let eventCooldown = EVENT_CONFIG.initialDelayTicks;
let saveTick = 0;
let loaded = false;

export function getActiveEvent() {
  return activeEvent;
}

export function getEventSecondsLeft() {
  return activeEvent ? Math.max(0, Math.ceil(eventTimer / TICKS_PER_SECOND)) : 0;
}

export function getEventDurationSeconds() {
  return activeEvent ? Math.ceil(activeEvent.duration / TICKS_PER_SECOND) : 0;
}

export function getEventCooldownSeconds() {
  return activeEvent ? 0 : Math.max(0, Math.ceil(eventCooldown / TICKS_PER_SECOND));
}

export function getEventLuckMultiplier() {
  return activeEvent ? activeEvent.luckMultiplier : 1;
}

export function getEventRollSpeedMultiplier() {
  return activeEvent ? activeEvent.rollSpeedMultiplier : 1;
}

export function saveEventState() {
  if (!activeEvent) {
    removeLobbyDb(DB_ACTIVE);
    removeLobbyDb(DB_TIMER);
    writeLobbyDb(DB_COOLDOWN, Math.max(0, Math.floor(eventCooldown)));
    return;
  }
  writeLobbyDb(DB_ACTIVE, activeEvent.name);
  writeLobbyDb(DB_TIMER, Math.max(0, Math.floor(eventTimer)));
  writeLobbyDb(DB_COOLDOWN, Math.max(0, Math.floor(eventCooldown)));
}

export function loadEventState() {
  if (loaded) return;
  loaded = true;
  const savedName = readLobbyDb(DB_ACTIVE, "");
  const savedCooldown = Number(readLobbyDb(DB_COOLDOWN, EVENT_CONFIG.initialDelayTicks));
  eventCooldown = Number.isFinite(savedCooldown) && savedCooldown > 0
    ? Math.floor(savedCooldown)
    : EVENT_CONFIG.initialDelayTicks;

  if (typeof savedName === "string" && savedName) {
    const found = getEventByName(savedName);
    const savedTimer = Number(readLobbyDb(DB_TIMER, 0));
    if (found && Number.isFinite(savedTimer) && savedTimer > 0) {
      activeEvent = found;
      eventTimer = Math.floor(savedTimer);
      return;
    }
  }
  activeEvent = null;
  eventTimer = 0;
}

export function applyEventToPlayer(playerId) {
  if (!playerId || !hasApi("setClientOption")) return;
  try {
    if (activeEvent) {
      api.setClientOption(playerId, "skyBox", activeEvent.skyBox || "default");
      api.setClientOption(playerId, "speedMultiplier", activeEvent.speedMultiplier || 1);
      api.setClientOption(playerId, "skyLightColourOverride", activeEvent.skyLight || null);
    } else {
      api.setClientOption(playerId, "skyBox", "default");
      api.setClientOption(playerId, "speedMultiplier", 1);
      api.setClientOption(playerId, "skyLightColourOverride", null);
    }
  } catch (_) {}
}

export function startEvent(event, onChange = null) {
  const chosen = event || pickWeightedEvent();
  if (!chosen) return null;

  activeEvent = chosen;
  eventTimer = chosen.duration;
  eventCooldown = EVENT_CONFIG.cooldownTicks;

  for (const playerId of getOnlinePlayers()) {
    applyEventToPlayer(playerId);
  }

  broadcastChat(
    chatLine(
      [
        icon(chosen.icon, chosen.color),
        t(" Event Started: ", PALETTE.soft),
        bold(chosen.name, chosen.color),
        sep(),
        t("Luck " + formatMult(chosen.luckMultiplier), PALETTE.luck),
        sep(),
        t("Roll " + formatMult(chosen.rollSpeedMultiplier), PALETTE.brand),
        sep(),
        t("Speed " + formatMult(chosen.speedMultiplier), PALETTE.soft),
        sep(),
        t(formatDuration(Math.ceil(chosen.duration / TICKS_PER_SECOND)), PALETTE.text),
      ],
      "fa-solid fa-star",
      chosen.color,
    ),
  );
  broadcastSound("magicAccent2", 0.55, 1.0);
  saveEventState();
  if (typeof onChange === "function") onChange();
  return chosen;
}

export function endEvent(onChange = null) {
  if (!activeEvent) return false;
  const ended = activeEvent;
  activeEvent = null;
  eventTimer = 0;
  eventCooldown = EVENT_CONFIG.cooldownTicks;

  for (const playerId of getOnlinePlayers()) {
    applyEventToPlayer(playerId);
  }

  broadcastChat(
    chatLine(
      [
        icon(ended.icon, ended.color),
        t(" Event ended: ", PALETTE.muted),
        bold(ended.name, ended.color),
        t(" — skies returned to normal.", PALETTE.soft),
      ],
      "fa-solid fa-circle-info",
      PALETTE.soft,
    ),
  );
  saveEventState();
  if (typeof onChange === "function") onChange();
  return true;
}

/** Avance l'horloge des événements (appelé chaque tick, 20 Hz). */
export function tickEvents(onChange = null) {
  if (!loaded) loadEventState();
  saveTick++;
  if (saveTick >= EVENT_CONFIG.saveIntervalTicks) {
    saveTick = 0;
    saveEventState();
  }

  if (activeEvent) {
    eventTimer--;
    if (eventTimer <= 0) {
      endEvent(onChange);
      return;
    }
    if (eventTimer % EVENT_CONFIG.announceIntervalTicks === 0) {
      const secs = Math.ceil(eventTimer / TICKS_PER_SECOND);
      broadcastChat(
        chatLine(
          [
            icon("fa-solid fa-hourglass", activeEvent.color),
            t(" ", PALETTE.text),
            bold(activeEvent.name, activeEvent.color),
            t(" ends in ", PALETTE.soft),
            bold(formatDuration(secs), PALETTE.text),
          ],
          activeEvent.icon,
          activeEvent.color,
        ),
      );
    }
  } else {
    eventCooldown--;
    if (eventCooldown <= 0) {
      startEvent(null, onChange);
    }
  }
}

export function listEventNames() {
  return EVENTS.map((e) => e.name);
}

/** Utile pour les tests unitaires / réinitialisation propre. */
export function resetEventStateForTest() {
  activeEvent = null;
  eventTimer = 0;
  eventCooldown = EVENT_CONFIG.initialDelayTicks;
  saveTick = 0;
  loaded = false;
}
