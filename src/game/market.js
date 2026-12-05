/* Gestionnaire du shop périodique (`Aura Market`).
 *
 * Vend exactement 6 auras à la fois, tirées de façon TOTALEMENT aléatoire
 * (tirage uniforme sans remise parmi l'ensemble des 150 auras) à chaque
 * rotation périodique. Le stock, le numéro de rotation et le compte à rebours
 * sont persistés dans `LobbyDb` pour survivre aux redémarrages de lobby.
 */

import { MARKET_CONFIG, PALETTE, TICKS_PER_SECOND } from "../config.js";
import { getAuraByName } from "../data/auras.js";
import { getTierById } from "../data/tiers.js";
import { getAuraBuyValue } from "../core/pricing.js";
import { pickRandomMarketAuras } from "../core/rng.js";
import { formatChanceShort, formatCompact, formatDuration } from "../utils/format.js";
import { bold, broadcastChat, chatLine, icon, sep, t, tag } from "../utils/text.js";
import { broadcastSound } from "./hud.js";
import { readLobbyDb, writeLobbyDb } from "./store.js";

const KEY_STOCK = MARKET_CONFIG.dbPrefix + "stock";
const KEY_SECONDS = MARKET_CONFIG.dbPrefix + "secs";
const KEY_ROTATION = MARKET_CONFIG.dbPrefix + "rot";

let currentStock = [];
let secondsLeft = MARKET_CONFIG.rotationDurationSec;
let rotationNumber = 0;
let elapsedSinceRestock = MARKET_CONFIG.newBadgeWindowSec + 1;
let subTicks = 0;
let initialized = false;
let saveCounter = 0;

export function getMarketStock() {
  if (!initialized) initMarket(false);
  return currentStock;
}

export function getMarketSecondsLeft() {
  if (!initialized) initMarket(false);
  return Math.max(0, secondsLeft);
}

export function getMarketDurationSeconds() {
  return MARKET_CONFIG.rotationDurationSec;
}

export function getRotationNumber() {
  if (!initialized) initMarket(false);
  return rotationNumber;
}

export function isFreshRestock() {
  return elapsedSinceRestock <= MARKET_CONFIG.newBadgeWindowSec;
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
  writeLobbyDb(KEY_SECONDS, Math.max(0, Math.floor(secondsLeft)));
  writeLobbyDb(KEY_ROTATION, Math.max(1, Math.floor(rotationNumber)));
}

/** Charge la rotation depuis LobbyDb ou en tire une nouvelle de 6 auras. */
export function initMarket(announce = false) {
  initialized = true;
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
      return currentStock;
    }
  }

  return restockMarket(announce);
}

/** Tire 6 nouvelles auras totalement aléatoires et annonce le restock. */
export function restockMarket(announce = true, rng = Math.random) {
  initialized = true;
  currentStock = pickRandomMarketAuras(MARKET_CONFIG.slotCount, rng);
  secondsLeft = MARKET_CONFIG.rotationDurationSec;
  rotationNumber = Math.max(1, rotationNumber + 1);
  elapsedSinceRestock = 0;
  subTicks = 0;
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
          bold("Aura Market Restocked", PALETTE.market),
          t(" (#" + rotationNumber + ") — 6 random auras available for ", PALETTE.soft),
          bold(formatDuration(secondsLeft), PALETTE.text),
          t("!", PALETTE.soft),
          sep(),
          t("Featured: ", PALETTE.muted),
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

/** Avance le timer du shop périodique. Retourne `{ secondElapsed, restocked }`. */
export function tickMarket() {
  if (!initialized) initMarket(false);
  subTicks++;
  if (subTicks < TICKS_PER_SECOND) {
    return { secondElapsed: false, restocked: false };
  }
  subTicks = 0;
  secondsLeft--;
  elapsedSinceRestock++;
  saveCounter++;

  if (secondsLeft <= 0) {
    restockMarket(true);
    saveCounter = 0;
    return { secondElapsed: true, restocked: true };
  }

  if (saveCounter >= 15) {
    saveCounter = 0;
    saveMarketState();
  }
  return { secondElapsed: true, restocked: false };
}

export function resetMarketStateForTest() {
  currentStock = [];
  secondsLeft = MARKET_CONFIG.rotationDurationSec;
  rotationNumber = 0;
  elapsedSinceRestock = MARKET_CONFIG.newBadgeWindowSec + 1;
  subTicks = 0;
  initialized = false;
  saveCounter = 0;
}
