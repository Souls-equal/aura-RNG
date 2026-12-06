/* Gestionnaire d'événements mondiaux (cycle, ambiance ciel/lumière, persistance).
 *
 * Corrige le bug du code d'origine où `startRandomEvent()` faisait `return`
 * avant `saveEventState()`.
 */

import { EVENT_CONFIG, PALETTE, TICKS_PER_SECOND } from "../config.js";
import { EVENTS, getEventByName, pickWeightedEvent } from "../data/events.js";
import { formatDuration, formatMult } from "../utils/format.js";
import { getNow, getOnlinePlayers, hasApi } from "../utils/safe.js";
import { bold, broadcastChat, chatLine, icon, sep, t } from "../utils/text.js";
import { broadcastSound } from "./hud.js";
import { readLobbyDb, removeLobbyDb, writeLobbyDb } from "./store.js";

const DB_ACTIVE = "activeEvent";
const DB_TIMER = "eventTimer";
const DB_COOLDOWN = "eventCooldown";

function ticksToMs(ticks) {
  return Math.max(0, Math.round((Number(ticks) || 0) * (1000 / TICKS_PER_SECOND)));
}

function msToTicks(ms) {
  return Math.max(0, Math.round((Math.max(0, Number(ms) || 0) / 1000) * TICKS_PER_SECOND));
}

const COOLDOWN_MS = ticksToMs(EVENT_CONFIG.cooldownTicks);
const INITIAL_DELAY_MS = ticksToMs(EVENT_CONFIG.initialDelayTicks);
const ANNOUNCE_INTERVAL_MS = ticksToMs(EVENT_CONFIG.announceIntervalTicks);
const SAVE_INTERVAL_MS = ticksToMs(EVENT_CONFIG.saveIntervalTicks);

let activeEvent = null;
let eventEndsAtMs = 0;
let cooldownEndsAtMs = 0;
let lastTickMs = 0;
let lastDisplayedSec = 0;
let lastAnnounceBucket = 0;
let nextSaveAtMs = 0;
let loaded = false;

function syncClockBounds(now) {
  if (lastTickMs > 0 && now < lastTickMs) {
    const shift = now - lastTickMs;
    if (eventEndsAtMs > 0) eventEndsAtMs += shift;
    if (cooldownEndsAtMs > 0) cooldownEndsAtMs += shift;
    if (nextSaveAtMs > 0) nextSaveAtMs += shift;
  }
  lastTickMs = now;
}

export function getActiveEvent() {
  return activeEvent;
}

export function getEventSecondsLeft() {
  if (!activeEvent) return 0;
  const now = getNow();
  syncClockBounds(now);
  return Math.max(0, Math.ceil((eventEndsAtMs - now) / 1000));
}

export function getEventDurationSeconds() {
  return activeEvent ? Math.ceil(activeEvent.duration / TICKS_PER_SECOND) : 0;
}

export function getEventCooldownSeconds() {
  if (activeEvent) return 0;
  if (!loaded) loadEventState();
  const now = getNow();
  syncClockBounds(now);
  return Math.max(0, Math.ceil((cooldownEndsAtMs - now) / 1000));
}

export function getEventLuckMultiplier() {
  return activeEvent ? activeEvent.luckMultiplier : 1;
}

export function getEventRollSpeedMultiplier() {
  return activeEvent ? activeEvent.rollSpeedMultiplier : 1;
}

export function saveEventState() {
  const now = getNow();
  syncClockBounds(now);
  if (!activeEvent) {
    removeLobbyDb(DB_ACTIVE);
    removeLobbyDb(DB_TIMER);
    const cdTicks = cooldownEndsAtMs > 0 ? msToTicks(cooldownEndsAtMs - now) : 0;
    writeLobbyDb(DB_COOLDOWN, cdTicks);
    return;
  }
  writeLobbyDb(DB_ACTIVE, activeEvent.name);
  writeLobbyDb(DB_TIMER, msToTicks(eventEndsAtMs - now));
  writeLobbyDb(DB_COOLDOWN, EVENT_CONFIG.cooldownTicks);
}

export function loadEventState() {
  if (loaded) return;
  loaded = true;
  const now = getNow();
  lastTickMs = now;
  nextSaveAtMs = now + SAVE_INTERVAL_MS;

  const savedName = readLobbyDb(DB_ACTIVE, "");
  const savedCooldown = Number(readLobbyDb(DB_COOLDOWN, EVENT_CONFIG.initialDelayTicks));
  const cdMs = Number.isFinite(savedCooldown) && savedCooldown > 0
    ? ticksToMs(Math.floor(savedCooldown))
    : INITIAL_DELAY_MS;
  cooldownEndsAtMs = now + cdMs;

  if (typeof savedName === "string" && savedName) {
    const found = getEventByName(savedName);
    const savedTimer = Number(readLobbyDb(DB_TIMER, 0));
    if (found && Number.isFinite(savedTimer) && savedTimer > 0) {
      const remMs = ticksToMs(Math.floor(savedTimer));
      activeEvent = found;
      eventEndsAtMs = now + remMs;
      lastDisplayedSec = Math.ceil(remMs / 1000);
      lastAnnounceBucket = remMs > 0 && ANNOUNCE_INTERVAL_MS > 0
        ? Math.floor((remMs - 1) / ANNOUNCE_INTERVAL_MS)
        : 0;
      return;
    }
  }
  activeEvent = null;
  eventEndsAtMs = 0;
  lastDisplayedSec = 0;
  lastAnnounceBucket = 0;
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

  const now = getNow();
  const durationMs = ticksToMs(chosen.duration);
  loaded = true;
  activeEvent = chosen;
  eventEndsAtMs = now + durationMs;
  cooldownEndsAtMs = 0;
  lastTickMs = now;
  lastDisplayedSec = Math.ceil(durationMs / 1000);
  lastAnnounceBucket = durationMs > 0 && ANNOUNCE_INTERVAL_MS > 0
    ? Math.floor((durationMs - 1) / ANNOUNCE_INTERVAL_MS)
    : 0;
  nextSaveAtMs = now + SAVE_INTERVAL_MS;

  for (const playerId of getOnlinePlayers()) {
    applyEventToPlayer(playerId);
  }

  broadcastChat(
    chatLine(
      [
        icon(chosen.icon, chosen.color),
        t(" Event: ", PALETTE.soft),
        bold(chosen.name, chosen.color),
        t("!", PALETTE.soft),
        sep(),
        t("Luck " + formatMult(chosen.luckMultiplier), PALETTE.luck),
        sep(),
        t("Rolls " + formatMult(chosen.rollSpeedMultiplier), PALETTE.brand),
        sep(),
        t("Walk " + formatMult(chosen.speedMultiplier), PALETTE.soft),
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
  const now = getNow();
  const ended = activeEvent;
  activeEvent = null;
  eventEndsAtMs = 0;
  cooldownEndsAtMs = now + COOLDOWN_MS;
  lastTickMs = now;
  lastDisplayedSec = 0;
  lastAnnounceBucket = 0;
  nextSaveAtMs = now + SAVE_INTERVAL_MS;

  for (const playerId of getOnlinePlayers()) {
    applyEventToPlayer(playerId);
  }

  broadcastChat(
    chatLine(
      [
        icon(ended.icon, ended.color),
        t(" ", PALETTE.text),
        bold(ended.name, ended.color),
        t(" ended!", PALETTE.soft),
      ],
      "fa-solid fa-circle-info",
      PALETTE.soft,
    ),
  );
  saveEventState();
  if (typeof onChange === "function") onChange();
  return true;
}

/** Avance l'horloge des événements selon l'horloge réelle `api.now()`.
 *  Retourne `{ changed, secondElapsed }` afin de garder le HUD exact même si le TPS baisse. */
export function tickEvents(onChange = null) {
  if (!loaded) loadEventState();
  const now = getNow();
  syncClockBounds(now);

  if (activeEvent) {
    const remMs = eventEndsAtMs - now;
    if (remMs <= 0) {
      endEvent(onChange);
      return { changed: true, secondElapsed: true };
    }
    if (ANNOUNCE_INTERVAL_MS > 0) {
      const bucket = Math.floor((remMs - 1) / ANNOUNCE_INTERVAL_MS);
      if (bucket < lastAnnounceBucket) {
        lastAnnounceBucket = bucket;
        const secs = Math.ceil(remMs / 1000);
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
    }
    if (now >= nextSaveAtMs) {
      nextSaveAtMs = now + SAVE_INTERVAL_MS;
      saveEventState();
    }
    const nextSec = Math.ceil(remMs / 1000);
    if (nextSec !== lastDisplayedSec) {
      lastDisplayedSec = nextSec;
      return { changed: false, secondElapsed: true };
    }
    return { changed: false, secondElapsed: false };
  }

  if (now >= cooldownEndsAtMs) {
    startEvent(null, onChange);
    return { changed: true, secondElapsed: true };
  }
  if (now >= nextSaveAtMs) {
    nextSaveAtMs = now + SAVE_INTERVAL_MS;
    saveEventState();
  }
  return { changed: false, secondElapsed: false };
}

export function listEventNames() {
  return EVENTS.map((e) => e.name);
}

/** Utile pour les tests unitaires / réinitialisation propre. */
export function resetEventStateForTest() {
  activeEvent = null;
  eventEndsAtMs = 0;
  cooldownEndsAtMs = 0;
  lastTickMs = 0;
  lastDisplayedSec = 0;
  lastAnnounceBucket = 0;
  nextSaveAtMs = 0;
  loaded = false;
}
