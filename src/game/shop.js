/* Système de Shop Bloxd (3 catégories : "Sell", "Aura Market", "Options").
 *
 *   1. Sell ("sell") :
 *      - Carte Guide expliquant la formule de valeur `4 x rarity^0.85` + total
 *        vendable dans l'inventaire ;
 *      - Vente rapide "Sell Duplicates" (garde 1 exemplaire de chaque aura) ;
 *      - Vente rapide "Sell Common & Uncommon" (< 1/50, protège l'aura équipée) ;
 *      - Sélecteur complet (Select Aura + Sell Selected sans `autoSubmit`) ;
 *      - Jusqu'à 24 tuiles de vente directe pour les auras possédées (triées
 *        de la plus rare à la plus commune), avec dropdown de quantité.
 *
 *   2. Aura Market ("market") :
 *      - Shop périodique vendant exactement 6 auras totalement aléatoires à la
 *        fois, renouvelées automatiquement toutes les 5 minutes (configurable) ;
 *      - Achetables avec la devise native `money` (déduction automatique par
 *        Bloxd si `api.setCurrency` est actif, sinon débit manuel sûr) ;
 *      - Remboursement automatique garanti si l'inventaire est plein.
 *
 *   3. Options ("options") :
 *      - Auto-Roll, Auto-Sell Filter, Aura Size (paliers débloqués), Ornements 3D,
 *        Unequip, Musique d'ambiance et récapitulatif Stats / Index de collection.
 *
 * Toutes les images de tuiles sont des noms de blocs/items Bloxd vérifiés.
 * Zéro emoji dans les titres, descriptions, badges et messages.
 */

import {
  CURRENCY,
  MARKET_CONFIG,
  MAX_DIRECT_SELL_TILES,
  MUSIC_TRACKS,
  PALETTE,
  SHOP_CATEGORIES,
} from "../config.js";
import { AURAS, getAuraByName } from "../data/auras.js";
import { getTierById, getTierMaxChanceExclusive, TIERS } from "../data/tiers.js";
import { buildQuantityOptions, parseQuantityInput } from "../core/inventory.js";
import { getAuraBuyValue, getAuraSellValue, getEffectiveSellValue, SELL_FORMULA_LABEL } from "../core/pricing.js";
import {
  buildAuraSizeOptions,
  buildAutoSellOptions,
  getAuraSizeLabel,
  getAutoSellLabel,
  getUpgradeCost,
  getUpgradeDef,
  getUpgradeMaxLevel,
  getUpgradeValue,
  parseAuraSizeOption,
  parseAutoSellOption,
  UPGRADES,
} from "../core/upgrades.js";
import {
  formatChance,
  formatChanceShort,
  formatCompact,
  formatDuration,
  formatMult,
  formatNumber,
} from "../utils/format.js";
import { getOnlinePlayers, hasApi, reportError } from "../utils/safe.js";
import { bold, BUDGET_SHOP, fitTextStyling, icon, measurePayload, progressBar, sep, t, tag } from "../utils/text.js";
import { applyMusicTrack, playSound, sendShopBanner } from "./hud.js";
import * as market from "./market.js";
import * as inv from "./playerInventory.js";
import * as store from "./store.js";

export const CAT_SELL = SHOP_CATEGORIES.sell.key;
export const CAT_UPGRADES = SHOP_CATEGORIES.upgrades.key;
export const CAT_MARKET = SHOP_CATEGORIES.market.key;
export const CAT_OPTIONS = SHOP_CATEGORIES.options.key;

const DIRECT_TILE_PREFIX = "sell_direct_";
const MARKET_SLOT_PREFIX = "market_slot_";
const UPGRADE_TILE_PREFIX = "upg_";

/** Nombre de tuiles directes actuellement rendues par joueur. */
const renderedDirectTiles = new Map();
/** Joueurs ayant le menu Shop ouvert (pour rafraîchir le timer Market). */
const openShopPlayers = new Set();
/** Mapping des tuiles directes par joueur : playerId -> auraName[]. */
const directTileAuraNames = new Map();
/** Mapping des libellés dropdown `Select Aura` -> auraName. */
const dropdownAuraLookup = new Map();

let categoriesConfigured = false;

/** Callbacks injectés depuis le point d'entrée pour éviter les dépendances circulaires. */
let hooks = {
  onPlayerUiRefresh: null,
  onAuraVisualsRefresh: null,
  onUnequipAura: null,
};

export function registerShopHooks(nextHooks) {
  hooks = { ...hooks, ...nextHooks };
}

function compactShopSpec(spec) {
  if (!spec || typeof spec !== "object") return spec;
  if (Array.isArray(spec.customTitle)) spec.customTitle = fitTextStyling(spec.customTitle, 260);
  if (Array.isArray(spec.buyButtonText)) spec.buyButtonText = fitTextStyling(spec.buyButtonText, 240);
  if (Array.isArray(spec.description)) spec.description = fitTextStyling(spec.description, 750);
  if (measurePayload(spec) > BUDGET_SHOP && spec.userInput && Array.isArray(spec.userInput.dropdownOptions)) {
    const opts = spec.userInput.dropdownOptions;
    while (opts.length > 1 && measurePayload(spec) > BUDGET_SHOP) {
      opts.pop();
    }
    if (spec.userInput.initialValue && !opts.includes(spec.userInput.initialValue)) {
      spec.userInput.initialValue = opts[0];
    }
  }
  if (measurePayload(spec) > BUDGET_SHOP && Array.isArray(spec.description)) {
    const overflow = measurePayload(spec) - BUDGET_SHOP;
    const descBudget = Math.max(80, measurePayload(spec.description) - overflow - 16);
    spec.description = fitTextStyling(spec.description, descBudget);
  }
  return spec;
}

function setPlayerItem(playerId, categoryKey, itemKey, spec) {
  if (!hasApi("createShopItemForPlayer")) return false;
  try {
    api.createShopItemForPlayer(playerId, categoryKey, itemKey, compactShopSpec(spec));
    return true;
  } catch (error) {
    reportError(`createShopItemForPlayer:${categoryKey}/${itemKey}`, error);
    return false;
  }
}

function hidePlayerItem(playerId, categoryKey, itemKey) {
  if (hasApi("resetShopItemForPlayer")) {
    try {
      api.resetShopItemForPlayer(playerId, categoryKey, itemKey);
      return;
    } catch (_) {}
  }
  setPlayerItem(playerId, categoryKey, itemKey, {
    image: "Dirt",
    customTitle: "",
    hidden: true,
    canBuy: false,
  });
}

/** Configure les 4 catégories globales du Shop (Sell, Upgrades, Aura Market, Options). */
export function ensureCategories() {
  if (categoriesConfigured) return;
  if (!hasApi("configureShopCategory")) return;
  try {
    api.configureShopCategory(CAT_SELL, {
      customTitle: SHOP_CATEGORIES.sell.title,
      sortPriority: SHOP_CATEGORIES.sell.sortPriority,
      description: [
        icon("Gold Coin"),
        t(" Sell your auras for Coins.", PALETTE.soft),
      ],
    });
    api.configureShopCategory(CAT_UPGRADES, {
      customTitle: SHOP_CATEGORIES.upgrades.title,
      sortPriority: SHOP_CATEGORIES.upgrades.sortPriority,
      description: [
        icon("fa-solid fa-arrow-up", PALETTE.success),
        t(" Unlock Auto-Roll, Luck, Auto-Sell, Gold and more!", PALETTE.soft),
      ],
    });
    api.configureShopCategory(CAT_MARKET, {
      customTitle: SHOP_CATEGORIES.market.title,
      sortPriority: SHOP_CATEGORIES.market.sortPriority,
      description: [
        icon("fa-solid fa-store", PALETTE.market),
        t(" 6 random auras. Changes every " + formatDuration(MARKET_CONFIG.rotationDurationSec) + ".", PALETTE.soft),
      ],
    });
    api.configureShopCategory(CAT_OPTIONS, {
      customTitle: SHOP_CATEGORIES.options.title,
      sortPriority: SHOP_CATEGORIES.options.sortPriority,
      description: [
        icon("fa-solid fa-gear", PALETTE.brand),
        t(" Auto-Roll, Auto-Sell, 3D effects, music, and stats.", PALETTE.soft),
      ],
    });
    categoriesConfigured = true;
  } catch (error) {
    reportError("configureShopCategory", error);
  }
}

/** Ouvre une catégorie précise du Shop pour un joueur (sans toggle flicker). */
export function openCategoryForPlayer(playerId, categoryKey) {
  ensureCategories();
  if (categoryKey === CAT_SELL) renderSellShop(playerId);
  else if (categoryKey === CAT_UPGRADES) renderUpgradesShop(playerId);
  else if (categoryKey === CAT_MARKET) renderMarketShop(playerId);
  else if (categoryKey === CAT_OPTIONS) renderOptionsShop(playerId);
  else renderAllShopsForPlayer(playerId);

  openShopPlayers.add(playerId);
  if (hasApi("openShop")) {
    try {
      api.openShop(playerId, false, categoryKey || null);
    } catch (error) {
      reportError("openShop:" + categoryKey, error);
    }
  }
}

export function renderAllShopsForPlayer(playerId) {
  ensureCategories();
  renderSellShop(playerId);
  renderUpgradesShop(playerId);
  renderMarketShop(playerId);
  renderOptionsShop(playerId);
}

export function handleShopMenuToggled(playerId, isOpen) {
  if (isOpen) {
    openShopPlayers.add(playerId);
    renderAllShopsForPlayer(playerId);
  } else {
    openShopPlayers.delete(playerId);
  }
}

export function forgetPlayerShop(playerId) {
  openShopPlayers.delete(playerId);
  renderedDirectTiles.delete(playerId);
  directTileAuraNames.delete(playerId);
  dropdownAuraLookup.delete(playerId);
}

/** Options du menu déroulant "Sell By Rarity" (`"Common"`, `"Uncommon and under"`, ...). */
const SELL_TIER_OPTIONS = TIERS.map((tier, idx) => ({
  id: tier.id,
  tier,
  label: idx === 0 ? tier.label : `${tier.label} and under`,
  maxChanceExclusive: getTierMaxChanceExclusive(tier.id),
}));
const SELL_TIER_LABELS = SELL_TIER_OPTIONS.map((opt) => opt.label);

function resolveSellTierOption(input, fallbackTierId = "uncommon") {
  if (typeof input === "string" && input.trim().length > 0) {
    const clean = input.trim().toLowerCase();
    const byInput = SELL_TIER_OPTIONS.find(
      (opt) => opt.label.toLowerCase() === clean || opt.id === clean || opt.tier.label.toLowerCase() === clean,
    );
    if (byInput) return byInput;
  }
  return SELL_TIER_OPTIONS.find((opt) => opt.id === fallbackTierId) || SELL_TIER_OPTIONS[1];
}

// =========================================================================
// 1. CATÉGORIE "SELL"
// =========================================================================

function formatShapeName(shape) {
  return String(shape || "groundRing")
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase());
}

export function renderSellShop(playerId) {
  ensureCategories();
  const summary = inv.scanPlayerAuras(playerId, false);
  const equippedName = store.getEquippedAuraName(playerId);
  const ownedAuras = Object.keys(summary.counts)
    .map((name) => getAuraByName(name))
    .filter(Boolean)
    .sort((a, b) => b.chance - a.chance);

  const selectedTierOpt = resolveSellTierOption(null, store.getSellMaxTierId(playerId));

  // Calcule doublons, total vendable (hors 1 copie équipée) & aperçu du palier choisi
  let dupCount = 0;
  let dupValue = 0;
  const goldMult = store.getGoldMultiplier(playerId);
  let totalSellable = 0;
  let totalBagValue = 0;
  let lowCount = 0;
  let lowValue = 0;
  for (let i = 0; i < ownedAuras.length; i++) {
    const aura = ownedAuras[i];
    const qty = summary.counts[aura.name] || 0;
    const unit = getEffectiveSellValue(aura, goldMult);
    const keep = equippedName === aura.name ? 1 : 0;
    const sellable = Math.max(0, qty - keep);
    totalSellable += sellable;
    totalBagValue += qty * unit;
    if (qty > 1) {
      dupCount += qty - 1;
      dupValue += (qty - 1) * unit;
    }
    if (aura.chance < selectedTierOpt.maxChanceExclusive) {
      lowCount += sellable;
      lowValue += sellable * unit;
    }
  }

  // Carte Guide & Formule
  const ex10 = getEffectiveSellValue({ chance: 10 }, goldMult);
  const ex100 = getEffectiveSellValue({ chance: 100 }, goldMult);
  const ex1000 = getEffectiveSellValue({ chance: 1000 }, goldMult);
  const ex100k = getEffectiveSellValue({ chance: 100000 }, goldMult);

  setPlayerItem(playerId, CAT_SELL, "sell_guide", {
    image: "Book",
    sortPriority: 1000,
    canBuy: false,
    buyButtonText: [icon("fa-solid fa-circle-info", PALETTE.brand), t(" Info", PALETTE.soft)],
    customTitle: [icon("Gold Coin"), bold(" How Prices Work", PALETTE.gold)],
    description: [
      bold(SELL_FORMULA_LABEL + (goldMult > 1 ? " (" + formatMult(goldMult) + " Gold)" : "") + "\n", PALETTE.brand),
      t("1/10 = ", PALETTE.muted), t(formatNumber(ex10) + "  |  ", PALETTE.gold),
      t("1/100 = ", PALETTE.muted), t(formatNumber(ex100) + "\n", PALETTE.gold),
      t("1/1,000 = ", PALETTE.muted), t(formatNumber(ex1000) + "  |  ", PALETTE.gold),
      t("1/100K = ", PALETTE.muted), t(formatCompact(ex100k) + "\n", PALETTE.gold),
      t("Your bag: ", PALETTE.muted),
      bold(formatNumber(totalBagValue) + " Coins", PALETTE.gold),
      t(" (" + formatNumber(summary.totalCount) + " auras)", PALETTE.soft),
    ],
  });

  // Bouton rapide : Sell Extra Copies
  setPlayerItem(playerId, CAT_SELL, "sell_duplicates", {
    image: "Chest",
    sortPriority: 980,
    canBuy: dupCount > 0,
    buyButtonText: dupCount > 0
      ? [icon("Gold Coin"), bold(" +" + formatCompact(dupValue), PALETTE.gold)]
      : [t("No Extras", PALETTE.muted)],
    customTitle: [icon("fa-solid fa-recycle", PALETTE.success), bold(" Sell Extras", PALETTE.success)],
    description: dupCount > 0
      ? [
          t("Keeps ", PALETTE.soft),
          bold("1 of each", PALETTE.text),
          t(" aura in your bag.\n", PALETTE.soft),
          t("Selling: ", PALETTE.muted),
          bold(formatNumber(dupCount) + " extra\n", PALETTE.text),
          t("You get: ", PALETTE.muted),
          icon("Gold Coin"),
          bold(" " + formatNumber(dupValue) + " Coins", PALETTE.gold),
        ]
      : [t("You have no extra copies to sell.", PALETTE.muted)],
  });

  // Bouton rapide avec menu déroulant : Sell By Rarity ("Common", "Uncommon and under", ...)
  setPlayerItem(playerId, CAT_SELL, "sell_low_tiers", {
    image: "Cobweb",
    sortPriority: 960,
    canBuy: totalSellable > 0,
    buyButtonText: lowCount > 0
      ? [icon("Gold Coin"), bold(" Sell (+" + formatCompact(lowValue) + ")", PALETTE.gold)]
      : totalSellable > 0
        ? "Sell"
        : [t("Nothing to Sell", PALETTE.muted)],
    customTitle: [icon("fa-solid fa-trash-can", PALETTE.warn), bold(" Sell By Rarity", PALETTE.warn)],
    description: [
      t("Pick a rarity to sell (keeps the one you wear).\n", PALETTE.soft),
      t("Picked: ", PALETTE.muted),
      bold(selectedTierOpt.label, selectedTierOpt.tier.color),
      lowCount > 0
        ? bold(" (" + formatNumber(lowCount) + " = +" + formatCompact(lowValue) + ")", PALETTE.gold)
        : t(" (0 in bag)", PALETTE.muted),
    ],
    userInput: {
      type: "dropdown",
      dropdownOptions: SELL_TIER_LABELS,
      initialValue: selectedTierOpt.label,
      autoSubmit: false,
    },
  });

  // Sélecteur complet (libellés courts au-delà de 20 types pour rester sous BUDGET_SHOP)
  const labelToName = new Map();
  const auraDropdown = [];
  const compactLabels = ownedAuras.length > 20;
  for (let i = 0; i < ownedAuras.length; i++) {
    const aura = ownedAuras[i];
    const qty = summary.counts[aura.name] || 0;
    const unit = getAuraSellValue(aura);
    const label = compactLabels
      ? `${aura.name} (x${qty})`
      : `${aura.name} (x${qty} - ${formatCompact(unit)})`;
    labelToName.set(label, aura.name);
    auraDropdown.push(label);
  }
  dropdownAuraLookup.set(playerId, labelToName);

  if (auraDropdown.length === 0) auraDropdown.push("None");

  let selectedName = store.getSellSelection(playerId);
  if (!selectedName || !summary.counts[selectedName]) {
    selectedName = ownedAuras.length > 0 ? ownedAuras[0].name : null;
    store.setSellSelection(playerId, selectedName);
  }
  const selectedAura = selectedName ? getAuraByName(selectedName) : null;
  const selectedQty = selectedAura ? summary.counts[selectedAura.name] || 0 : 0;
  const selectedLabel = selectedAura
    ? (compactLabels
      ? `${selectedAura.name} (x${selectedQty})`
      : `${selectedAura.name} (x${selectedQty} - ${formatCompact(getAuraSellValue(selectedAura))})`)
    : "None";

  setPlayerItem(playerId, CAT_SELL, "select_aura", {
    image: selectedAura ? selectedAura.block : "Compass",
    sortPriority: 940,
    canBuy: ownedAuras.length > 0,
    customTitle: [icon("fa-solid fa-layer-group", PALETTE.brand), bold(" Pick an Aura", PALETTE.brand)],
    description: ownedAuras.length > 0
      ? [
          t("Pick any aura from your bag (" + ownedAuras.length + " kinds).\n", PALETTE.soft),
          t("Picked: ", PALETTE.muted),
          bold(selectedAura ? selectedAura.name : "None", selectedAura ? selectedAura.nameColor : PALETTE.muted),
        ]
      : [t("Your bag is empty. Click to roll!", PALETTE.muted)],
    userInput: {
      type: "dropdown",
      dropdownOptions: auraDropdown,
      initialValue: selectedLabel,
      autoSubmit: false,
    },
    buyButtonText: "Pick",
  });

  const qtyOptions = buildQuantityOptions(selectedQty);
  const unitSelected = selectedAura ? getEffectiveSellValue(selectedAura, goldMult) : 0;
  setPlayerItem(playerId, CAT_SELL, "sell_confirm", {
    image: "Gold Coin",
    sortPriority: 920,
    canBuy: Boolean(selectedAura && selectedQty > 0),
    customTitle: [icon("Gold Coin"), bold(" Sell Picked Aura", PALETTE.gold)],
    description: selectedAura && selectedQty > 0
      ? [
          icon(selectedAura.block),
          t(" ", PALETTE.text),
          bold(selectedAura.name, selectedAura.nameColor),
          t(" (x" + formatNumber(selectedQty) + " in bag)\n", PALETTE.soft),
          t("1 = ", PALETTE.muted),
          bold(formatNumber(unitSelected) + " Coins\n", PALETTE.gold),
          t("All = ", PALETTE.muted),
          bold(formatNumber(unitSelected * selectedQty) + " Coins", PALETTE.gold),
        ]
      : [t("Pick an aura first.", PALETTE.muted)],
    userInput: {
      type: "dropdown",
      dropdownOptions: qtyOptions,
      initialValue: qtyOptions[0],
      autoSubmit: false,
    },
    buyButtonText: "Sell",
  });

  // Tuiles de vente directe (1 clic par aura possédée, jusqu'à MAX_DIRECT_SELL_TILES)
  const visibleCount = Math.min(ownedAuras.length, MAX_DIRECT_SELL_TILES);
  const prevCount = renderedDirectTiles.get(playerId) || 0;
  const tileNames = [];

  for (let i = 0; i < visibleCount; i++) {
    const aura = ownedAuras[i];
    const qty = summary.counts[aura.name] || 0;
    const unit = getEffectiveSellValue(aura, goldMult);
    const tier = getTierById(aura.tier);
    const isEquipped = equippedName === aura.name;
    const options = buildQuantityOptions(qty);
    tileNames.push(aura.name);

    const tile = {
      image: aura.block,
      amount: qty,
      sortPriority: 800 - i,
      canBuy: qty > 0,
      isSelected: isEquipped,
      customTitle: [bold(aura.name, aura.nameColor)],
      description: [
        ...tag(tier.label.toUpperCase(), tier.color),
        t("  " + formatChanceShort(aura.chance) + "\n", PALETTE.soft),
        icon("Gold Coin"),
        t(" ", PALETTE.text),
        bold(formatNumber(unit) + " Coins", PALETTE.gold),
        t(" each | All: ", PALETTE.muted),
        bold(formatCompact(unit * qty) + "\n", PALETTE.gold),
        t(isEquipped ? "Wearing now" : "Style: " + formatShapeName(aura.shape), isEquipped ? PALETTE.success : PALETTE.muted),
      ],
      userInput: {
        type: "dropdown",
        dropdownOptions: options,
        initialValue: options[0],
        autoSubmit: false,
      },
      buyButtonText: "Sell",
    };
    if (aura.chance >= 1_000) {
      tile.badge = { text: tier.short, type: "lucky" };
    }
    setPlayerItem(playerId, CAT_SELL, DIRECT_TILE_PREFIX + i, tile);
  }

  for (let i = visibleCount; i < prevCount; i++) {
    hidePlayerItem(playerId, CAT_SELL, DIRECT_TILE_PREFIX + i);
  }
  renderedDirectTiles.set(playerId, visibleCount);
  directTileAuraNames.set(playerId, tileNames);
}

// =========================================================================
// 2. CATÉGORIE "AURA MARKET" (6 auras périodiques totalement aléatoires)
// =========================================================================

export function renderMarketInfoOnly(playerId) {
  const secsLeft = market.getMarketSecondsLeft();
  const totalSecs = market.getMarketDurationSeconds();
  const rot = market.getRotationNumber();
  const frac = totalSecs > 0 ? secsLeft / totalSecs : 0;

  setPlayerItem(playerId, CAT_MARKET, "market_info", {
    image: "Gold Clock",
    sortPriority: 1000,
    canBuy: false,
    buyButtonText: [icon("fa-solid fa-hourglass", PALETTE.market), t(" " + formatDuration(secsLeft), PALETTE.text)],
    customTitle: [icon("fa-solid fa-store", PALETTE.market), bold(" Market Shop #" + rot, PALETTE.market)],
    description: [
      t("6 random auras! Any rarity can show up.\n", PALETTE.soft),
      t("New auras in ", PALETTE.muted),
      bold(formatDuration(secsLeft) + "\n", PALETTE.market),
      progressBar(frac, PALETTE.marketStrong, PALETTE.brand),
    ],
  });
}

export function renderMarketShop(playerId) {
  ensureCategories();
  renderMarketInfoOnly(playerId);

  const stock = market.getMarketStock();
  const money = store.getPlayerMoney(playerId);
  const useNativeCurrency = store.isNativeCurrencyActive(playerId);
  const summary = inv.getCachedSummary(playerId);
  const fresh = market.isFreshRestock();

  for (let i = 0; i < MARKET_CONFIG.slotCount; i++) {
    const aura = stock[i];
    const key = MARKET_SLOT_PREFIX + i;
    if (!aura) {
      hidePlayerItem(playerId, CAT_MARKET, key);
      continue;
    }

    const price = getAuraBuyValue(aura);
    const sellBack = getAuraSellValue(aura);
    const tier = getTierById(aura.tier);
    const owned = summary.counts[aura.name] || 0;
    const canAfford = money >= price;

    const spec = {
      image: aura.block,
      sortPriority: 900 - i * 10,
      canBuy: canAfford,
      customTitle: [bold(aura.name, aura.nameColor)],
      description: [
        ...tag(tier.label.toUpperCase(), tier.color),
        t("  " + formatChance(aura.chance) + "\n", PALETTE.soft),
        t("Style: ", PALETTE.muted),
        t(formatShapeName(aura.shape) + "\n", PALETTE.text),
        icon("Gold Coin"),
        t(" Cost: ", PALETTE.muted),
        bold(formatNumber(price) + " Coins\n", canAfford ? PALETTE.gold : PALETTE.error),
        t("Sells for: " + formatCompact(sellBack) + " | You have: " + formatNumber(owned), PALETTE.muted),
      ],
      buyButtonText: canAfford
        ? [icon("fa-solid fa-cart-shopping", PALETTE.text), bold(" Buy " + formatCompact(price), PALETTE.gold)]
        : [t("Need " + formatCompact(price - money) + " more", PALETTE.error)],
    };

    if (useNativeCurrency) {
      spec.currency = CURRENCY.id;
      spec.cost = price;
    }

    if (aura.chance >= 1_000) {
      spec.badge = { text: tier.short, type: "lucky" };
    } else if (fresh) {
      spec.badge = { text: "NEW", type: "new" };
    }

    setPlayerItem(playerId, CAT_MARKET, key, spec);
  }
}

/** Rafraîchit le shop périodique pour tous les joueurs (après un restock). */
export function refreshMarketForAll() {
  for (const playerId of getOnlinePlayers()) {
    renderMarketShop(playerId);
  }
}

/** Met à jour la carte timer uniquement pour les joueurs qui ont le shop ouvert. */
export function tickOpenMarketTimers() {
  if (openShopPlayers.size === 0) return;
  for (const playerId of openShopPlayers) {
    renderMarketInfoOnly(playerId);
  }
}

// =========================================================================
// 2b. CATÉGORIE "UPGRADES" (améliorations permanentes)
// =========================================================================

export function renderUpgradesShop(playerId) {
  ensureCategories();
  const levels = store.getUpgradeLevels(playerId);
  const balance = store.getPlayerMoney(playerId);
  const useNativeCurrency = store.isNativeCurrencyActive(playerId);

  let totalLvl = 0;
  let maxTotalLvl = 0;
  for (const def of UPGRADES) {
    totalLvl += levels[def.id] || 0;
    maxTotalLvl += def.costs.length;
  }

  setPlayerItem(playerId, CAT_UPGRADES, "upg_info", {
    image: "Block of Emerald",
    sortPriority: 1000,
    canBuy: false,
    buyButtonText: totalLvl + "/" + maxTotalLvl,
    customTitle: [icon("fa-solid fa-arrow-up", PALETTE.success), bold(" Permanent Upgrades", PALETTE.success)],
    description: [
      t("Spend Coins to power up forever!\n", PALETTE.soft),
      t("Your Coins: ", PALETTE.muted),
      bold(formatNumber(balance) + "\n", PALETTE.gold),
      progressBar(totalLvl / Math.max(1, maxTotalLvl), PALETTE.success, PALETTE.goldStrong),
    ],
  });

  for (const def of UPGRADES) {
    const lvl = levels[def.id] || 0;
    const maxLvl = def.costs.length;
    const isMax = lvl >= maxLvl;
    const nextCost = getUpgradeCost(def.id, lvl);
    const curVal = getUpgradeValue(def.id, lvl);
    const curLabel = def.formatValue(lvl, curVal);
    const nextLabel = isMax ? "MAX" : def.formatValue(lvl + 1, getUpgradeValue(def.id, lvl + 1));
    const affordable = !isMax && balance >= nextCost;
    const isUnlockTile = (def.id === "autoroll" || def.id === "hidedrops") && lvl === 0;

    const desc = [
      t(def.shortDesc + "\n", PALETTE.soft),
      t("Level: ", PALETTE.muted),
      bold(lvl + " / " + maxLvl, isMax ? PALETTE.gold : PALETTE.text),
      t("  |  ", PALETTE.divider),
      isMax
        ? bold(curLabel + " (MAX)", PALETTE.gold)
        : bold(curLabel + " -> " + nextLabel, def.color),
      t("\n", PALETTE.text),
      progressBar(lvl / Math.max(1, maxLvl), def.color, PALETTE.goldStrong),
    ];

    if (def.id === "size" && lvl >= 1) {
      const activeSizeLvl = store.getAuraSizeActiveLevel(playerId);
      if (activeSizeLvl !== lvl) {
        desc.push(
          t("\nActive: ", PALETTE.muted),
          bold(getAuraSizeLabel(activeSizeLvl), def.color),
          t(" (Options)", PALETTE.muted),
        );
      } else if (isMax) {
        desc.push(t("\nChange size anytime in Options.", PALETTE.muted));
      }
    }

    if (def.id === "hidedrops" && lvl >= 1) {
      const hidden = store.isDropChatHidden(playerId);
      desc.push(
        t("\nDrop messages: ", PALETTE.muted),
        bold(hidden ? "Hidden" : "Shown", hidden ? def.color : PALETTE.success),
        t(" (Options)", PALETTE.muted),
      );
    }

    if (!isMax) {
      desc.push(
        t("\nCost: ", PALETTE.muted),
        icon("Gold Coin"),
        bold(" " + formatNumber(nextCost) + " Coins", affordable ? PALETTE.gold : PALETTE.error),
      );
    }

    const spec = {
      image: def.image,
      sortPriority: def.sortPriority,
      canBuy: !isMax && (useNativeCurrency || affordable),
      isSelected: isMax,
      customTitle: [
        icon(isUnlockTile ? "fa-solid fa-lock" : def.icon, isUnlockTile ? PALETTE.warn : def.color),
        bold(" " + def.name + " ", PALETTE.text),
        bold("LVL " + lvl, isMax ? PALETTE.gold : def.color),
      ],
      description: desc,
      buyButtonText: isMax
        ? [icon("fa-solid fa-circle-check", PALETTE.gold), bold(" MAX", PALETTE.gold)]
        : isUnlockTile
          ? "Unlock (" + formatCompact(nextCost) + ")"
          : "Buy (" + formatCompact(nextCost) + ")",
    };

    if (!isMax && useNativeCurrency) {
      spec.currency = CURRENCY.id;
      spec.cost = nextCost;
    }

    if (isUnlockTile) {
      spec.badge = { text: "UNLOCK", type: "new" };
    } else if (isMax) {
      spec.badge = { text: "MAX", type: "lucky" };
    }

    setPlayerItem(playerId, CAT_UPGRADES, UPGRADE_TILE_PREFIX + def.id, spec);
  }
}

// =========================================================================
// 3. CATÉGORIE "OPTIONS"
// =========================================================================

export function renderOptionsShop(playerId) {
  ensureCategories();
  const stats = store.getPlayerStats(playerId);
  const equipped = store.getEquippedAura(playerId);
  const pct = stats.totalAuras > 0 ? Math.round((stats.discoveredCount / stats.totalAuras) * 100) : 0;

  // Carte Stats & Collection
  setPlayerItem(playerId, CAT_OPTIONS, "opt_stats", {
    image: "Aura XP Orb",
    sortPriority: 1000,
    canBuy: false,
    buyButtonText: pct + "%",
    customTitle: [icon("fa-solid fa-trophy", PALETTE.gold), bold(" Your Stats", PALETTE.brand)],
    description: [
      t("Found: ", PALETTE.muted),
      bold(stats.discoveredCount + " / " + stats.totalAuras + " (" + pct + "%)\n", PALETTE.text),
      progressBar(stats.discoveredCount / Math.max(1, stats.totalAuras), PALETTE.brandStrong, PALETTE.goldStrong),
      t("\nRolls: ", PALETTE.muted),
      bold(formatNumber(stats.totalRolls) + "\n", PALETTE.text),
      t("Total Coins: ", PALETTE.muted),
      bold(formatCompact(stats.totalEarned) + "\n", PALETTE.gold),
      t("Best Aura: ", PALETTE.muted),
      stats.bestEver
        ? bold(stats.bestEver.name + " (" + formatChanceShort(stats.bestEver.chance) + ")", stats.bestEver.nameColor)
        : t("None yet", PALETTE.muted),
    ],
  });

  // Retire l'ancienne tuile `opt_scale` si un client l'avait encore en cache
  hidePlayerItem(playerId, CAT_OPTIONS, "opt_scale");

  // Auto-Roll (verrouillé tant que non acheté dans Upgrades)
  const autoRollUnlockCost = getUpgradeCost("autoroll", 0) || 500;
  const autoSec = stats.autoRollIntervalMs > 0
    ? (stats.autoRollIntervalMs / 1000).toFixed(2).replace(/0$/, "") + "s"
    : "1.5s";
  setPlayerItem(playerId, CAT_OPTIONS, "opt_autoroll", {
    image: "Gold Clock",
    sortPriority: 920,
    canBuy: true,
    isSelected: stats.autoRoll,
    customTitle: [
      icon(stats.autoRollUnlocked ? "fa-solid fa-arrows-rotate" : "fa-solid fa-lock",
        stats.autoRoll ? PALETTE.success : stats.autoRollUnlocked ? PALETTE.soft : PALETTE.warn),
      bold(" Auto-Roll", PALETTE.text),
    ],
    description: stats.autoRollUnlocked
      ? [
          t("Rolls for you every " + autoSec + " (or press F).\n", PALETTE.soft),
          t("Now: ", PALETTE.muted),
          bold(stats.autoRoll ? "ON" : "OFF", stats.autoRoll ? PALETTE.success : PALETTE.muted),
        ]
      : [
          t("Buy Auto-Roll in the ", PALETTE.warn),
          bold("Upgrades", PALETTE.gold),
          t(" shop first (" + formatNumber(autoRollUnlockCost) + " Coins).", PALETTE.warn),
        ],
    buyButtonText: !stats.autoRollUnlocked ? "Locked" : stats.autoRoll ? "Turn Off" : "Turn On",
  });

  // Auto-Sell filter (visible/réglable dès que le joueur a acheté Auto-Sell LVL 1+)
  if (stats.autoSellUnlocked >= 1) {
    const capOpts = buildAutoSellOptions(stats.autoSellUnlocked);
    const activeLabel = getAutoSellLabel(stats.autoSellActive);
    setPlayerItem(playerId, CAT_OPTIONS, "opt_autosell", {
      image: "Block of Gold",
      sortPriority: 910,
      canBuy: true,
      isSelected: stats.autoSellActive > 0,
      customTitle: [
        icon("fa-solid fa-recycle", stats.autoSellActive > 0 ? PALETTE.gold : PALETTE.muted),
        bold(" Auto-Sell Filter", PALETTE.text),
      ],
      description: [
        t("Pick which rolled auras sell right away.\n", PALETTE.soft),
        t("Now: ", PALETTE.muted),
        bold(activeLabel, stats.autoSellActive > 0 ? PALETTE.gold : PALETTE.muted),
      ],
      userInput: {
        type: "dropdown",
        dropdownOptions: capOpts,
        initialValue: activeLabel,
        autoSubmit: false,
      },
      buyButtonText: "Set",
    });
  } else {
    hidePlayerItem(playerId, CAT_OPTIONS, "opt_autosell");
  }

  // Aura Size selector (visible/réglable dès que le joueur a acheté Aura Size LVL 1+)
  if (stats.auraSizeUnlocked >= 1) {
    const sizeOpts = buildAuraSizeOptions(stats.auraSizeUnlocked);
    const activeSizeLabel = getAuraSizeLabel(stats.auraSizeActive);
    const sizeColor = "#C4B5FD";
    setPlayerItem(playerId, CAT_OPTIONS, "opt_size", {
      image: "Beacon",
      sortPriority: 905,
      canBuy: true,
      isSelected: stats.auraSizeActive > 0,
      customTitle: [
        icon("fa-solid fa-expand", stats.auraSizeActive > 0 ? sizeColor : PALETTE.muted),
        bold(" Aura Size", PALETTE.text),
      ],
      description: [
        t("Pick any Aura Size level you unlocked.\n", PALETTE.soft),
        t("Now: ", PALETTE.muted),
        bold(activeSizeLabel, stats.auraSizeActive > 0 ? sizeColor : PALETTE.muted),
        t("  |  Max: ", PALETTE.muted),
        bold("LVL " + stats.auraSizeUnlocked, PALETTE.gold),
      ],
      userInput: {
        type: "dropdown",
        dropdownOptions: sizeOpts,
        initialValue: activeSizeLabel,
        autoSubmit: false,
      },
      buyButtonText: "Set",
    });
  } else {
    hidePlayerItem(playerId, CAT_OPTIONS, "opt_size");
  }

  // Ornements 3D (Epic+)
  setPlayerItem(playerId, CAT_OPTIONS, "opt_mesh", {
    image: "Crystal Block",
    sortPriority: 900,
    canBuy: true,
    isSelected: stats.meshFx,
    customTitle: [icon("fa-solid fa-cube", stats.meshFx ? PALETTE.brand : PALETTE.muted), bold(" 3D Effects", PALETTE.text)],
    description: [
      t("Floating block (Epic+) and glowing rings (Legendary+).\n", PALETTE.soft),
      t("Now: ", PALETTE.muted),
      bold(stats.meshFx ? "ON" : "OFF", stats.meshFx ? PALETTE.success : PALETTE.muted),
    ],
    buyButtonText: stats.meshFx ? "Turn Off" : "Turn On",
  });

  // Messages globaux de drops rares (déblocable via l'amélioration Quiet Chat)
  const hideDropsCost = getUpgradeCost("hidedrops", 0) || 1_000;
  const dropMessagesShown = !stats.dropChatHidden;
  setPlayerItem(playerId, CAT_OPTIONS, "opt_drop_chat", {
    image: "Book",
    sortPriority: 890,
    canBuy: true,
    isSelected: stats.hideDropsUnlocked && dropMessagesShown,
    customTitle: [
      icon(
        !stats.hideDropsUnlocked
          ? "fa-solid fa-lock"
          : dropMessagesShown
            ? "fa-solid fa-eye"
            : "fa-solid fa-eye-slash",
        !stats.hideDropsUnlocked
          ? PALETTE.warn
          : dropMessagesShown
            ? PALETTE.success
            : "#A5B4FC",
      ),
      bold(" Drop Messages", PALETTE.text),
    ],
    description: stats.hideDropsUnlocked
      ? [
          t("Show \"player got aura\" alerts in chat.\n", PALETTE.soft),
          t("Now: ", PALETTE.muted),
          bold(
            dropMessagesShown ? "ON (Shown)" : "OFF (Hidden)",
            dropMessagesShown ? PALETTE.success : "#A5B4FC",
          ),
        ]
      : [
          t("Buy Quiet Chat in the ", PALETTE.warn),
          bold("Upgrades", PALETTE.gold),
          t(" shop to hide rare drop alerts (" + formatNumber(hideDropsCost) + " Coins).", PALETTE.warn),
        ],
    buyButtonText: !stats.hideDropsUnlocked ? "Locked" : dropMessagesShown ? "Hide" : "Show",
  });

  // Déséquiper l'aura
  setPlayerItem(playerId, CAT_OPTIONS, "opt_unequip", {
    image: equipped ? equipped.block : "Glass",
    sortPriority: 880,
    canBuy: Boolean(equipped),
    customTitle: [icon("fa-solid fa-ban", PALETTE.warn), bold(" Take Off Aura", PALETTE.warn)],
    description: equipped
      ? [t("Wearing: ", PALETTE.muted), bold(equipped.name, equipped.nameColor)]
      : [t("You are not wearing an aura.", PALETTE.muted)],
    buyButtonText: equipped ? "Take Off" : "None",
  });

  // Musique d'ambiance
  const trackLabels = MUSIC_TRACKS.map((track) => track.label);
  const currentTrack = MUSIC_TRACKS.find((track) => track.id === stats.musicId) || MUSIC_TRACKS[0];
  setPlayerItem(playerId, CAT_OPTIONS, "opt_music", {
    image: "Choir Bell",
    sortPriority: 850,
    canBuy: true,
    customTitle: [icon("fa-solid fa-music", PALETTE.market), bold(" Music", PALETTE.text)],
    description: [
      t("Pick a song (plays on repeat).\n", PALETTE.soft),
      t("Now: ", PALETTE.muted),
      bold(currentTrack.label, PALETTE.market),
    ],
    userInput: {
      type: "dropdown",
      dropdownOptions: trackLabels,
      initialValue: currentTrack.label,
      autoSubmit: false,
    },
    buyButtonText: "Play",
  });
}

// =========================================================================
// TRAITEMENT DES ACHATS / ACTIONS (`onPlayerBoughtShopItem`)
// =========================================================================

function executeSellAura(playerId, auraName, rawQtyInput) {
  const aura = getAuraByName(auraName);
  if (!aura) {
    sendShopBanner(playerId, [icon("fa-solid fa-circle-xmark", PALETTE.error), t(" Aura not found.", PALETTE.error)]);
    return;
  }
  const summary = inv.scanPlayerAuras(playerId, false);
  const available = summary.counts[aura.name] || 0;
  if (available <= 0) {
    sendShopBanner(playerId, [icon("fa-solid fa-triangle-exclamation", PALETTE.warn), t(" You don't have " + aura.name + " anymore.", PALETTE.warn)]);
    renderSellShop(playerId);
    return;
  }

  const wanted = parseQuantityInput(rawQtyInput, available);
  if (wanted <= 0) return;

  const removed = inv.removeExactAuraAmount(playerId, aura.name, wanted);
  if (removed <= 0) {
    sendShopBanner(playerId, [icon("fa-solid fa-circle-xmark", PALETTE.error), t(" Could not sell that aura. Try again.", PALETTE.error)]);
    renderSellShop(playerId);
    return;
  }

  const goldMult = store.getGoldMultiplier(playerId);
  const earned = removed * getEffectiveSellValue(aura, goldMult);
  store.addPlayerMoney(playerId, earned, true);
  playSound(playerId, "tillPurchase", 0.65, 1.05);

  sendShopBanner(playerId, [
    icon("Gold Coin"),
    bold(" +" + formatNumber(earned) + " Coins", PALETTE.gold),
    sep(),
    t("Sold " + formatNumber(removed) + "x ", PALETTE.soft),
    bold(aura.name, aura.nameColor),
  ]);

  renderSellShop(playerId);
  renderUpgradesShop(playerId);
  renderMarketShop(playerId);
  if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
}

function handleSellAction(playerId, itemKey, userInput) {
  const goldMult = store.getGoldMultiplier(playerId);
  if (itemKey === "sell_duplicates") {
    const res = inv.removeDuplicateAuras(playerId, goldMult);
    if (res.soldCount <= 0) {
      sendShopBanner(playerId, [icon("fa-solid fa-circle-info", PALETTE.soft), t(" No extra copies to sell.", PALETTE.soft)]);
      renderSellShop(playerId);
      return;
    }
    store.addPlayerMoney(playerId, res.totalEarned, true);
    playSound(playerId, "coinsDrop", 0.75, 1.0);
    sendShopBanner(playerId, [
      icon("Gold Coin"),
      bold(" +" + formatNumber(res.totalEarned) + " Coins", PALETTE.gold),
      sep(),
      t("Sold " + formatNumber(res.soldCount) + " extra auras", PALETTE.soft),
    ]);
    renderSellShop(playerId);
    renderUpgradesShop(playerId);
    renderMarketShop(playerId);
    if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
    return;
  }

  if (itemKey === "sell_low_tiers") {
    const tierOpt = resolveSellTierOption(userInput, store.getSellMaxTierId(playerId));
    store.setSellMaxTierId(playerId, tierOpt.id);
    const equippedName = store.getEquippedAuraName(playerId);
    const res = inv.removeAurasBelowChance(playerId, tierOpt.maxChanceExclusive, equippedName, goldMult);
    if (res.soldCount <= 0) {
      sendShopBanner(playerId, [
        icon("fa-solid fa-circle-info", PALETTE.soft),
        t(" No ", PALETTE.soft),
        bold(tierOpt.label, tierOpt.tier.color),
        t(" auras to sell.", PALETTE.soft),
      ]);
      renderSellShop(playerId);
      return;
    }
    store.addPlayerMoney(playerId, res.totalEarned, true);
    playSound(playerId, "coinsDrop", 0.75, 1.05);
    sendShopBanner(playerId, [
      icon("Gold Coin"),
      bold(" +" + formatNumber(res.totalEarned) + " Coins", PALETTE.gold),
      sep(),
      t("Sold " + formatNumber(res.soldCount) + " (", PALETTE.soft),
      bold(tierOpt.label, tierOpt.tier.color),
      t(")", PALETTE.soft),
    ]);
    renderSellShop(playerId);
    renderUpgradesShop(playerId);
    renderMarketShop(playerId);
    if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
    return;
  }

  if (itemKey === "select_aura") {
    if (!userInput || userInput === "None") return;
    const lookup = dropdownAuraLookup.get(playerId);
    const resolvedName = (lookup && lookup.get(userInput)) || userInput;
    const aura = getAuraByName(resolvedName);
    if (!aura) return;
    store.setSellSelection(playerId, aura.name);
    sendShopBanner(playerId, [
      icon(aura.block),
      t(" Picked: ", PALETTE.soft),
      bold(aura.name, aura.nameColor),
      t(" (" + formatNumber(getAuraSellValue(aura)) + " Coins each)", PALETTE.gold),
    ]);
    renderSellShop(playerId);
    return;
  }

  if (itemKey === "sell_confirm") {
    const selectedName = store.getSellSelection(playerId);
    if (!selectedName) return;
    executeSellAura(playerId, selectedName, userInput || "1");
    return;
  }

  if (itemKey.startsWith(DIRECT_TILE_PREFIX)) {
    const index = parseInt(itemKey.slice(DIRECT_TILE_PREFIX.length), 10);
    const names = directTileAuraNames.get(playerId) || [];
    const auraName = names[index];
    if (!auraName) return;
    executeSellAura(playerId, auraName, userInput || "1");
  }
}

function handleMarketPurchase(playerId, itemKey, boughtItem) {
  if (!itemKey.startsWith(MARKET_SLOT_PREFIX)) return;
  const slotIndex = parseInt(itemKey.slice(MARKET_SLOT_PREFIX.length), 10);
  const aura = market.getMarketSlotAura(slotIndex);
  const usedNativeCurrency = Boolean(boughtItem && boughtItem.currency === CURRENCY.id && typeof boughtItem.cost === "number");
  const deductedCost = usedNativeCurrency ? boughtItem.cost : 0;

  if (!aura) {
    if (deductedCost > 0) store.addPlayerMoney(playerId, deductedCost, false);
    sendShopBanner(playerId, [icon("fa-solid fa-triangle-exclamation", PALETTE.warn), t(" Shop just changed! Try again.", PALETTE.warn)]);
    renderMarketShop(playerId);
    return;
  }

  const price = getAuraBuyValue(aura);

  // Si la rotation a changé entre l'affichage et le clic avec un autre prix
  if (usedNativeCurrency && deductedCost !== price) {
    store.addPlayerMoney(playerId, deductedCost, false);
    sendShopBanner(playerId, [icon("fa-solid fa-arrows-rotate", PALETTE.market), t(" New auras just arrived! Check the new prices.", PALETTE.market)]);
    renderMarketShop(playerId);
    return;
  }

  // Repli si la Currency API n'est pas active : vérification & débit manuel
  if (!usedNativeCurrency) {
    const balance = store.getPlayerMoney(playerId);
    if (balance < price) {
      sendShopBanner(playerId, [
        icon("fa-solid fa-circle-xmark", PALETTE.error),
        t(" Not enough Coins (need " + formatNumber(price) + ").", PALETTE.error),
      ]);
      renderMarketShop(playerId);
      return;
    }
  }

  // Ajoute dans l'inventaire, ou droppe au sol si l'inventaire est plein.
  // Remboursement automatique uniquement si ni l'inventaire ni le drop ne réussissent.
  const delivery = inv.giveOrDropAuraItem(playerId, aura, 1);
  if (delivery.total <= 0) {
    if (usedNativeCurrency) store.addPlayerMoney(playerId, deductedCost, false);
    sendShopBanner(playerId, [
      icon("fa-solid fa-triangle-exclamation", PALETTE.warn),
      t(" Bag full! Could not drop aura" + (usedNativeCurrency ? " (Coins returned)." : "."), PALETTE.warn),
    ]);
    playSound(playerId, "beep", 0.5, 0.7);
    renderMarketShop(playerId);
    return;
  }

  if (usedNativeCurrency) {
    store.syncMoneyAfterShopPurchase(playerId);
  } else {
    store.addPlayerMoney(playerId, -price, false);
  }

  const isNew = store.markAuraDiscovered(playerId, aura);
  store.recordBestAuraIfHigher(playerId, aura);
  inv.scanPlayerAuras(playerId, false);

  playSound(playerId, "cashRegister", 0.7, 1.05);
  sendShopBanner(playerId, [
    icon(aura.block),
    t(" Bought ", PALETTE.success),
    bold(aura.name, aura.nameColor),
    t(" (" + formatChanceShort(aura.chance) + ")", PALETTE.soft),
    isNew ? bold("  NEW!", PALETTE.gold) : t("", PALETTE.text),
    delivery.dropped > 0 ? t(" [On ground]", PALETTE.warn) : t("", PALETTE.text),
    sep(),
    icon("Gold Coin"),
    t(" -" + formatNumber(price), PALETTE.gold),
  ]);

  renderMarketShop(playerId);
  renderUpgradesShop(playerId);
  renderSellShop(playerId);
  renderOptionsShop(playerId);
  if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
}

function handleUpgradePurchase(playerId, itemKey, boughtItem) {
  if (!itemKey.startsWith(UPGRADE_TILE_PREFIX)) return;
  const id = itemKey.slice(UPGRADE_TILE_PREFIX.length);
  const def = getUpgradeDef(id);
  const usedNativeCurrency = Boolean(boughtItem && boughtItem.currency === CURRENCY.id && typeof boughtItem.cost === "number");
  const deductedCost = usedNativeCurrency ? boughtItem.cost : 0;

  if (!def) {
    if (deductedCost > 0) store.addPlayerMoney(playerId, deductedCost, false);
    renderUpgradesShop(playerId);
    return;
  }

  const curLevel = store.getUpgradeLevel(playerId, id);
  const maxLevel = getUpgradeMaxLevel(id);
  const expectedCost = getUpgradeCost(id, curLevel);

  if (curLevel >= maxLevel || expectedCost === null) {
    if (deductedCost > 0) store.addPlayerMoney(playerId, deductedCost, false);
    sendShopBanner(playerId, [icon("fa-solid fa-circle-check", PALETTE.gold), t(" " + def.name + " is already MAX!", PALETTE.gold)]);
    renderUpgradesShop(playerId);
    return;
  }

  // Protection si le client a cliqué deux fois sur un ancien prix
  if (usedNativeCurrency && deductedCost !== expectedCost) {
    store.addPlayerMoney(playerId, deductedCost, false);
    renderUpgradesShop(playerId);
    return;
  }

  if (!usedNativeCurrency) {
    const balance = store.getPlayerMoney(playerId);
    if (balance < expectedCost) {
      sendShopBanner(playerId, [
        icon("fa-solid fa-circle-xmark", PALETTE.error),
        t(" Not enough Coins (need " + formatNumber(expectedCost) + ").", PALETTE.error),
      ]);
      playSound(playerId, "beep", 0.45, 0.75);
      renderUpgradesShop(playerId);
      return;
    }
    store.addPlayerMoney(playerId, -expectedCost, false);
  } else {
    store.syncMoneyAfterShopPurchase(playerId);
  }

  const nextLevel = store.setUpgradeLevel(playerId, id, curLevel + 1);
  const newLabel = def.formatValue(nextLevel, getUpgradeValue(id, nextLevel));
  playSound(playerId, "levelup", 0.65, 1.15);

  const extraNote = id === "autoroll" && nextLevel === 1
    ? t(" (Press F to toggle!)", PALETTE.success)
    : id === "size" && nextLevel === 1
      ? t(" (" + newLabel + " - change in Options!)", def.color)
      : id === "hidedrops" && nextLevel === 1
        ? t(" (Drop messages hidden - toggle in Options!)", def.color)
        : t(" (" + newLabel + ")", def.color);

  sendShopBanner(playerId, [
    icon(def.icon, def.color),
    t(" " + def.name + " ", PALETTE.success),
    bold("LVL " + nextLevel, PALETTE.gold),
    extraNote,
    sep(),
    icon("Gold Coin"),
    t(" -" + formatNumber(expectedCost), PALETTE.gold),
  ]);

  if (id === "size" && hooks.onAuraVisualsRefresh) {
    hooks.onAuraVisualsRefresh(playerId);
  }
  renderUpgradesShop(playerId);
  if (id === "gold") renderSellShop(playerId);
  renderMarketShop(playerId);
  renderOptionsShop(playerId);
  if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
}

function handleOptionsAction(playerId, itemKey, userInput) {
  if (itemKey === "opt_autoroll") {
    if (!store.isAutoRollUnlocked(playerId)) {
      const unlockCost = getUpgradeCost("autoroll", 0) || 500;
      playSound(playerId, "beep", 0.45, 0.8);
      sendShopBanner(playerId, [
        icon("fa-solid fa-lock", PALETTE.warn),
        t(" Buy Auto-Roll in Upgrades first (" + formatNumber(unlockCost) + " Coins)!", PALETTE.warn),
      ]);
      renderOptionsShop(playerId);
      return;
    }
    const next = !store.isAutoRollEnabled(playerId);
    store.setAutoRollEnabled(playerId, next);
    sendShopBanner(playerId, [
      icon("fa-solid fa-arrows-rotate", next ? PALETTE.success : PALETTE.muted),
      t(" Auto-Roll: ", PALETTE.soft),
      bold(next ? "ON" : "OFF", next ? PALETTE.success : PALETTE.muted),
    ]);
    renderOptionsShop(playerId);
    if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
    return;
  }

  if (itemKey === "opt_autosell") {
    const unlocked = store.getUpgradeLevel(playerId, "autosell");
    if (unlocked <= 0) return;
    const picked = parseAutoSellOption(userInput, unlocked);
    const applied = store.setAutoSellActiveLevel(playerId, picked);
    const label = getAutoSellLabel(applied);
    sendShopBanner(playerId, [
      icon("fa-solid fa-recycle", applied > 0 ? PALETTE.gold : PALETTE.muted),
      t(" Auto-Sell: ", PALETTE.soft),
      bold(label, applied > 0 ? PALETTE.gold : PALETTE.muted),
    ]);
    renderOptionsShop(playerId);
    return;
  }

  if (itemKey === "opt_size") {
    const unlocked = store.getUpgradeLevel(playerId, "size");
    if (unlocked <= 0) return;
    const picked = parseAuraSizeOption(userInput, unlocked);
    const applied = store.setAuraSizeActiveLevel(playerId, picked);
    const label = getAuraSizeLabel(applied);
    if (hooks.onAuraVisualsRefresh) hooks.onAuraVisualsRefresh(playerId);
    sendShopBanner(playerId, [
      icon("fa-solid fa-expand", applied > 0 ? "#C4B5FD" : PALETTE.muted),
      t(" Aura Size: ", PALETTE.soft),
      bold(label, applied > 0 ? "#C4B5FD" : PALETTE.muted),
    ]);
    renderOptionsShop(playerId);
    renderUpgradesShop(playerId);
    return;
  }

  if (itemKey === "opt_mesh") {
    const next = !store.isMeshFxEnabled(playerId);
    store.setMeshFxEnabled(playerId, next);
    if (hooks.onAuraVisualsRefresh) hooks.onAuraVisualsRefresh(playerId);
    sendShopBanner(playerId, [
      icon("fa-solid fa-cube", next ? PALETTE.success : PALETTE.muted),
      t(" 3D Effects: ", PALETTE.soft),
      bold(next ? "ON" : "OFF", next ? PALETTE.success : PALETTE.muted),
    ]);
    renderOptionsShop(playerId);
    return;
  }

  if (itemKey === "opt_drop_chat") {
    if (!store.isHideDropsUnlocked(playerId)) {
      const unlockCost = getUpgradeCost("hidedrops", 0) || 1_000;
      playSound(playerId, "beep", 0.45, 0.8);
      sendShopBanner(playerId, [
        icon("fa-solid fa-lock", PALETTE.warn),
        t(" Buy Quiet Chat in Upgrades first (" + formatNumber(unlockCost) + " Coins)!", PALETTE.warn),
      ]);
      renderOptionsShop(playerId);
      return;
    }
    const nextHidden = !store.isDropChatHidden(playerId);
    store.setDropChatHidden(playerId, nextHidden);
    const shown = !nextHidden;
    sendShopBanner(playerId, [
      icon(shown ? "fa-solid fa-eye" : "fa-solid fa-eye-slash", shown ? PALETTE.success : "#A5B4FC"),
      t(" Drop Messages: ", PALETTE.soft),
      bold(shown ? "ON (Shown)" : "OFF (Hidden)", shown ? PALETTE.success : "#A5B4FC"),
    ]);
    renderOptionsShop(playerId);
    renderUpgradesShop(playerId);
    return;
  }

  if (itemKey === "opt_unequip") {
    if (hooks.onUnequipAura) hooks.onUnequipAura(playerId, true);
    renderOptionsShop(playerId);
    renderSellShop(playerId);
    return;
  }

  if (itemKey === "opt_music") {
    const track = MUSIC_TRACKS.find((entry) => entry.label === userInput) || MUSIC_TRACKS[0];
    store.setMusicTrackId(playerId, track.id);
    applyMusicTrack(playerId, track.id);
    sendShopBanner(playerId, [icon("fa-solid fa-music", PALETTE.market), t(" Music: ", PALETTE.soft), bold(track.label, PALETTE.market)]);
    renderOptionsShop(playerId);
  }
}

export function handleShopPurchase(playerId, categoryKey, itemKey, item, userInput) {
  if (categoryKey === CAT_SELL) {
    handleSellAction(playerId, itemKey, userInput);
  } else if (categoryKey === CAT_UPGRADES) {
    handleUpgradePurchase(playerId, itemKey, item);
  } else if (categoryKey === CAT_MARKET) {
    handleMarketPurchase(playerId, itemKey, item);
  } else if (categoryKey === CAT_OPTIONS) {
    handleOptionsAction(playerId, itemKey, userInput);
  }
}

/** Retourne le catalogue utilisé pour la validation (tests). */
export function getShopStaticImages() {
  return [
    "Book",
    "Chest",
    "Cobweb",
    "Compass",
    "Gold Coin",
    "Gold Clock",
    "Block of Gold",
    "Block of Emerald",
    "Diamond",
    "Astral Shard",
    "Aura XP Orb",
    "Beacon",
    "Lucky Clover",
    "Crystal Block",
    "Glass",
    "Choir Bell",
    "Dirt",
  ];
}

export function resetShopStateForTest() {
  categoriesConfigured = false;
  renderedDirectTiles.clear();
  openShopPlayers.clear();
  directTileAuraNames.clear();
  dropdownAuraLookup.clear();
}

export { AURAS };
