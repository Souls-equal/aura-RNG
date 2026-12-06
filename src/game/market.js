/* Gestionnaire du shop périodique (`Aura Market`).
 *
 * Vend exactement 6 auras à la fois, tirées de façon TOTALEMENT aléatoire
 * (tirage uniforme sans remise parmi l'ensemble des 204 auras) à chaque
 * rotation périodique. Le stock, le numéro de rotation et le compte à rebours
 * sont persistés dans `LobbyDb` pour survivre aux redémarrages de lobby.
 */

import { MARKET_CONFIG, PALETTE } from "../config.js";
import { getAuraByName } from "../data/auras.js";
import { getTierById } from "../data/tiers.js";
import { getAuraBuyValue } from "../core/pricing.js";
import { pickRandomMarketAuras } from "../core/rng.js";
import { formatChanceShort, formatCompact, formatDuration } from "../utils/format.js";
import { getNow } from "../utils/safe.js";
import { bold, broadcastChat, chatLine, icon, sep, t, tag } from "../utils/text.js";
import { broadcastSound } from "./hud.js";
import { readLobbyDb, writeLobbyDb } from "./store.js";

const KEY_STOCK = MARKET_CONFIG.dbPrefix + "stock";
const KEY_SECONDS = MARKET_CONFIG.dbPrefix + "secs";
const KEY_ROTATION = MARKET_CONFIG.dbPrefix + "rot";
const SAVE_INTERVAL_MS = 15_000;

let currentStock = [];
let secondsLeft = MARKET_CONFIG.rotationDurationSec;
let rotationNumber = 0;
let elapsedSinceRestock = MARKET_CONFIG.newBadgeWindowSec + 1;
let endsAtMs = 0;
let restockedAtMs = 0;
let lastTickMs = 0;
let lastDisplayedSecond = MARKET_CONFIG.rotationDurationSec;
let nextSaveAtMs = 0;
let initialized = false;

function syncClockBounds(now) {
  if (lastTickMs > 0 && now < lastTickMs) {
    const shift = now - lastTickMs;
    endsAtMs += shift;
    restockedAtMs += shift;
    nextSaveAtMs += shift;
  }
  lastTickMs = now;
}

export function getMarketStock() {
  if (!initialized) initMarket(false);
  return currentStock;
}

export function getMarketSecondsLeft() {
  if (!initialized) initMarket(false);
  const now = getNow();
  syncClockBounds(now);
  return Math.max(0, Math.ceil((endsAtMs - now) / 1000));
}

export function getMarketDurationSeconds() {
  return MARKET_CONFIG.rotationDurationSec;
}

export function getRotationNumber() {
  if (!initialized) initMarket(false);
  return rotationNumber;
}

export function isFreshRestock() {
  if (!initialized) initMarket(false);
  const now = getNow();
  syncClockBounds(now);
  return Math.max(0, Math.floor((now - restockedAtMs) / 1000)) <= MARKET_CONFIG.newBadgeWindowSec;
}

export function getMarketSlotAura(slotIndex) {
  const stock = getMarketStock();
  if (slotIndex < 0 || slotIndex >= stock.length) return null;
  return stock[slotIndex];
}

export function saveMarketState() {
  if (!initialized || currentStock.length === 0) return;
  const serialized = currentStock.map((a) => a.name).join("|");
  writeLobbyDb(KEY_STOCK, serialized);
  writeLobbyDb(KEY_SECONDS, Math.max(0, Math.floor(getMarketSecondsLeft())));
  writeLobbyDb(KEY_ROTATION, Math.max(1, Math.floor(rotationNumber)));
}

/** Charge la rotation depuis LobbyDb ou en tire une nouvelle de 6 auras. */
export function initMarket(announce = false) {
  initialized = true;
  const now = getNow();
  const savedStock = readLobbyDb(KEY_STOCK, "");
  const savedSecs = Number(readLobbyDb(KEY_SECONDS, 0));
  const savedRot = Number(readLobbyDb(KEY_ROTATION, 0));

  if (typeof savedStock === "string" && savedStock.length > 0 && Number.isFinite(savedSecs) && savedSecs > 0) {
    const names = savedStock.split("|").filter(Boolean);
    const parsed = [];
    const seen = new Set();
    for (let i = 0; i < names.length; i++) {
      const aura = getAuraByName(names[i]);
      if (aura && !seen.has(aura.name)) {
        seen.add(aura.name);
        parsed.push(aura);
      }
    }
    if (parsed.length === MARKET_CONFIG.slotCount) {
      currentStock = parsed;
      secondsLeft = Math.min(MARKET_CONFIG.rotationDurationSec, Math.floor(savedSecs));
      rotationNumber = Math.max(1, Math.floor(savedRot) || 1);
      elapsedSinceRestock = MARKET_CONFIG.rotationDurationSec - secondsLeft;
      endsAtMs = now + secondsLeft * 1000;
      restockedAtMs = now - elapsedSinceRestock * 1000;
      lastTickMs = now;
      lastDisplayedSecond = secondsLeft;
      nextSaveAtMs = now + SAVE_INTERVAL_MS;
      return currentStock;
    }
  }

  return restockMarket(announce);
}

/** Tire 6 nouvelles auras totalement aléatoires et annonce le restock. */
export function restockMarket(announce = true, rng = Math.random) {
  initialized = true;
  const now = getNow();
  currentStock = pickRandomMarketAuras(MARKET_CONFIG.slotCount, rng);
  secondsLeft = MARKET_CONFIG.rotationDurationSec;
  rotationNumber = Math.max(1, rotationNumber + 1);
  elapsedSinceRestock = 0;
  endsAtMs = now + secondsLeft * 1000;
  restockedAtMs = now;
  lastTickMs = now;
  lastDisplayedSecond = secondsLeft;
  nextSaveAtMs = now + SAVE_INTERVAL_MS;
  saveMarketState();

  if (announce && currentStock.length > 0) {
    // Met en avant la plus rare des 6 auras du tirage
    let featured = currentStock[0];
    for (let i = 1; i < currentStock.length; i++) {
      if (currentStock[i].chance > featured.chance) featured = currentStock[i];
    }
    const tier = getTierById(featured.tier);
    const price = getAuraBuyValue(featured);

    broadcastChat(
      chatLine(
        [
          bold("New Market!", PALETTE.market),
          t(" 6 random auras for ", PALETTE.soft),
          bold(formatDuration(secondsLeft), PALETTE.text),
          sep(),
          t("Best: ", PALETTE.muted),
          icon(featured.block),
          t(" ", PALETTE.text),
          bold(featured.name, featured.nameColor),
          t(" ", PALETTE.text),
          ...tag(tier.short, tier.color),
          t(" (" + formatChanceShort(featured.chance) + " - " + formatCompact(price) + " Coins)", PALETTE.soft),
        ],
        "fa-solid fa-store",
        PALETTE.market,
      ),
    );
    broadcastSound(featured.chance >= 10_000 ? "magicAccent3" : "phoneNotify", 0.55, 1.0);
  }

  return currentStock;
}

/** Avance le timer du shop périodique selon l'horloge réelle `api.now()`.
 *  Retourne `{ secondElapsed, restocked }` même si le TPS serveur fluctue. */
export function tickMarket() {
  if (!initialized) initMarket(false);
  const now = getNow();
  syncClockBounds(now);

  const remMs = endsAtMs - now;
  elapsedSinceRestock = Math.max(0, Math.floor((now - restockedAtMs) / 1000));

  if (remMs <= 0) {
    restockMarket(true);
    return { secondElapsed: true, restocked: true };
  }

  const nextSecs = Math.ceil(remMs / 1000);
  secondsLeft = nextSecs;

  if (now >= nextSaveAtMs) {
    nextSaveAtMs = now + SAVE_INTERVAL_MS;
    saveMarketState();
  }

  if (nextSecs !== lastDisplayedSecond) {
    lastDisplayedSecond = nextSecs;
    return { secondElapsed: true, restocked: false };
  }
  return { secondElapsed: false, restocked: false };
}

export function resetMarketStateForTest() {
  currentStock = [];
  secondsLeft = MARKET_CONFIG.rotationDurationSec;
  rotationNumber = 0;
  elapsedSinceRestock = MARKET_CONFIG.newBadgeWindowSec + 1;
  endsAtMs = 0;
  restockedAtMs = 0;
  lastTickMs = 0;
  lastDisplayedSecond = MARKET_CONFIG.rotationDurationSec;
  nextSaveAtMs = 0;
  initialized = false;
}
