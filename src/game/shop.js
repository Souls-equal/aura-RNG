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
 *      - Auto-Roll, Ornements 3D, Unequip, Musique d'ambiance et récapitulatif
 *        Stats / Index de collection (la taille d'aura est automatique selon la rareté).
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
import { getAuraBuyValue, getAuraSellValue, SELL_FORMULA_LABEL } from "../core/pricing.js";
import {
  formatChance,
  formatChanceShort,
  formatCompact,
  formatDuration,
  formatNumber,
} from "../utils/format.js";
import { getOnlinePlayers, hasApi, reportError } from "../utils/safe.js";
import { bold, BUDGET_SHOP, fitTextStyling, icon, measurePayload, progressBar, sep, t, tag } from "../utils/text.js";
import { applyMusicTrack, playSound, sendShopBanner } from "./hud.js";
import * as market from "./market.js";
import * as inv from "./playerInventory.js";
import * as store from "./store.js";

export const CAT_SELL = SHOP_CATEGORIES.sell.key;
export const CAT_MARKET = SHOP_CATEGORIES.market.key;
export const CAT_OPTIONS = SHOP_CATEGORIES.options.key;

const DIRECT_TILE_PREFIX = "sell_direct_";
const MARKET_SLOT_PREFIX = "market_slot_";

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

/** Configure les 3 catégories globales du Shop. */
export function ensureCategories() {
  if (categoriesConfigured) return;
  if (!hasApi("configureShopCategory")) return;
  try {
    api.configureShopCategory(CAT_SELL, {
      customTitle: SHOP_CATEGORIES.sell.title,
      sortPriority: SHOP_CATEGORIES.sell.sortPriority,
      description: [
        icon("Gold Coin"),
        t(" Trade your auras for Coins based on their rarity.", PALETTE.soft),
      ],
    });
    api.configureShopCategory(CAT_MARKET, {
      customTitle: SHOP_CATEGORIES.market.title,
      sortPriority: SHOP_CATEGORIES.market.sortPriority,
      description: [
        icon("fa-solid fa-store", PALETTE.market),
        t(" Six completely random auras rotated every " + formatDuration(MARKET_CONFIG.rotationDurationSec) + ".", PALETTE.soft),
      ],
    });
    api.configureShopCategory(CAT_OPTIONS, {
      customTitle: SHOP_CATEGORIES.options.title,
      sortPriority: SHOP_CATEGORIES.options.sortPriority,
      description: [
        icon("fa-solid fa-gear", PALETTE.brand),
        t(" Aura size, Auto-Roll, 3D ornaments, music & collection stats.", PALETTE.soft),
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
  let totalSellable = 0;
  let lowCount = 0;
  let lowValue = 0;
  for (let i = 0; i < ownedAuras.length; i++) {
    const aura = ownedAuras[i];
    const qty = summary.counts[aura.name] || 0;
    const unit = getAuraSellValue(aura);
    const keep = equippedName === aura.name ? 1 : 0;
    const sellable = Math.max(0, qty - keep);
    totalSellable += sellable;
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
  const ex10 = getAuraSellValue({ chance: 10 });
  const ex100 = getAuraSellValue({ chance: 100 });
  const ex1000 = getAuraSellValue({ chance: 1000 });
  const ex100k = getAuraSellValue({ chance: 100000 });

  setPlayerItem(playerId, CAT_SELL, "sell_guide", {
    image: "Book",
    sortPriority: 1000,
    canBuy: false,
    buyButtonText: [icon("fa-solid fa-circle-info", PALETTE.brand), t(" Formula", PALETTE.soft)],
    customTitle: [icon("Gold Coin"), bold(" Aura Valuation Guide", PALETTE.gold)],
    description: [
      t("Formula: ", PALETTE.muted),
      bold(SELL_FORMULA_LABEL + "\n", PALETTE.brand),
      t("1/10 = ", PALETTE.muted), t(formatNumber(ex10) + "  |  ", PALETTE.gold),
      t("1/100 = ", PALETTE.muted), t(formatNumber(ex100) + "\n", PALETTE.gold),
      t("1/1,000 = ", PALETTE.muted), t(formatNumber(ex1000) + "  |  ", PALETTE.gold),
      t("1/100K = ", PALETTE.muted), t(formatCompact(ex100k) + "\n", PALETTE.gold),
      t("Bag Value: ", PALETTE.muted),
      bold(formatNumber(summary.totalValue) + " Coins", PALETTE.gold),
      t(" (" + formatNumber(summary.totalCount) + " auras)", PALETTE.soft),
    ],
  });

  // Bouton rapide : Sell Duplicates
  setPlayerItem(playerId, CAT_SELL, "sell_duplicates", {
    image: "Chest",
    sortPriority: 980,
    canBuy: dupCount > 0,
    buyButtonText: dupCount > 0
      ? [icon("Gold Coin"), bold(" +" + formatCompact(dupValue), PALETTE.gold)]
      : [t("No Duplicates", PALETTE.muted)],
    customTitle: [icon("fa-solid fa-recycle", PALETTE.success), bold(" Sell All Duplicates", PALETTE.success)],
    description: dupCount > 0
      ? [
          t("Keeps ", PALETTE.soft),
          bold("1 copy", PALETTE.text),
          t(" of every aura in your bag.\n", PALETTE.soft),
          t("Selling: ", PALETTE.muted),
          bold(formatNumber(dupCount) + " duplicates\n", PALETTE.text),
          t("Payout: ", PALETTE.muted),
          icon("Gold Coin"),
          bold(" " + formatNumber(dupValue) + " Coins", PALETTE.gold),
        ]
      : [t("You have no duplicate auras to sell.", PALETTE.muted)],
  });

  // Bouton rapide avec menu déroulant : Sell By Rarity ("Common", "Uncommon and under", ...)
  setPlayerItem(playerId, CAT_SELL, "sell_low_tiers", {
    image: "Cobweb",
    sortPriority: 960,
    canBuy: totalSellable > 0,
    buyButtonText: lowCount > 0
      ? [icon("Gold Coin"), bold(" Sell (+" + formatCompact(lowValue) + ")", PALETTE.gold)]
      : totalSellable > 0
        ? "Sell Tier"
        : [t("None Found", PALETTE.muted)],
    customTitle: [icon("fa-solid fa-trash-can", PALETTE.warn), bold(" Sell By Rarity", PALETTE.warn)],
    description: [
      t("Pick max rarity to sell (keeps equipped).\n", PALETTE.soft),
      t("Preset: ", PALETTE.muted),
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
      : `${aura.name} (x${qty} - ${formatCompact(unit)} ea)`;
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
      : `${selectedAura.name} (x${selectedQty} - ${formatCompact(getAuraSellValue(selectedAura))} ea)`)
    : "None";

  setPlayerItem(playerId, CAT_SELL, "select_aura", {
    image: selectedAura ? selectedAura.block : "Compass",
    sortPriority: 940,
    canBuy: ownedAuras.length > 0,
    customTitle: [icon("fa-solid fa-layer-group", PALETTE.brand), bold(" Select Any Aura", PALETTE.brand)],
    description: ownedAuras.length > 0
      ? [
          t("Pick any aura from your inventory (" + ownedAuras.length + " types).\n", PALETTE.soft),
          t("Selected: ", PALETTE.muted),
          bold(selectedAura ? selectedAura.name : "None", selectedAura ? selectedAura.nameColor : PALETTE.muted),
        ]
      : [t("Your inventory has no auras yet. Click to roll!", PALETTE.muted)],
    userInput: {
      type: "dropdown",
      dropdownOptions: auraDropdown,
      initialValue: selectedLabel,
      autoSubmit: false,
    },
    buyButtonText: "Select",
  });

  const qtyOptions = buildQuantityOptions(selectedQty);
  const unitSelected = selectedAura ? getAuraSellValue(selectedAura) : 0;
  setPlayerItem(playerId, CAT_SELL, "sell_confirm", {
    image: "Gold Coin",
    sortPriority: 920,
    canBuy: Boolean(selectedAura && selectedQty > 0),
    customTitle: [icon("Gold Coin"), bold(" Sell Selected Aura", PALETTE.gold)],
    description: selectedAura && selectedQty > 0
      ? [
          icon(selectedAura.block),
          t(" ", PALETTE.text),
          bold(selectedAura.name, selectedAura.nameColor),
          t("  (x" + formatNumber(selectedQty) + " owned)\n", PALETTE.soft),
          t("Unit Value: ", PALETTE.muted),
          bold(formatNumber(unitSelected) + " Coins\n", PALETTE.gold),
          t("All Copies: ", PALETTE.muted),
          bold(formatNumber(unitSelected * selectedQty) + " Coins", PALETTE.gold),
        ]
      : [t("Select an aura first to sell it.", PALETTE.muted)],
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
    const unit = getAuraSellValue(aura);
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
        t(" each  |  Total: ", PALETTE.muted),
        bold(formatCompact(unit * qty) + "\n", PALETTE.gold),
        t(isEquipped ? "Currently equipped" : "Shape: " + formatShapeName(aura.shape), isEquipped ? PALETTE.success : PALETTE.muted),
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
    customTitle: [icon("fa-solid fa-store", PALETTE.market), bold(" Rotation #" + rot, PALETTE.market)],
    description: [
      t("6 completely random auras — any rarity can appear!\n", PALETTE.soft),
      t("Next restock in ", PALETTE.muted),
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
        t("Shape: ", PALETTE.muted),
        t(formatShapeName(aura.shape) + "\n", PALETTE.text),
        icon("Gold Coin"),
        t(" Price: ", PALETTE.muted),
        bold(formatNumber(price) + " Coins\n", canAfford ? PALETTE.gold : PALETTE.error),
        t("Sell Value: " + formatCompact(sellBack) + "  |  Owned: " + formatNumber(owned), PALETTE.muted),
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
    customTitle: [icon("fa-solid fa-trophy", PALETTE.gold), bold(" Collection & Stats", PALETTE.brand)],
    description: [
      t("Discovered: ", PALETTE.muted),
      bold(stats.discoveredCount + " / " + stats.totalAuras + " (" + pct + "%)\n", PALETTE.text),
      progressBar(stats.discoveredCount / Math.max(1, stats.totalAuras), PALETTE.brandStrong, PALETTE.goldStrong),
      t("\nTotal Rolls: ", PALETTE.muted),
      bold(formatNumber(stats.totalRolls) + "\n", PALETTE.text),
      t("Lifetime Coins: ", PALETTE.muted),
      bold(formatCompact(stats.totalEarned) + "\n", PALETTE.gold),
      t("Best Ever: ", PALETTE.muted),
      stats.bestEver
        ? bold(stats.bestEver.name + " (" + formatChanceShort(stats.bestEver.chance) + ")", stats.bestEver.nameColor)
        : t("None yet", PALETTE.muted),
    ],
  });

  // Retire l'ancienne tuile `opt_scale` si un client l'avait encore en cache
  hidePlayerItem(playerId, CAT_OPTIONS, "opt_scale");

  // Auto-Roll
  setPlayerItem(playerId, CAT_OPTIONS, "opt_autoroll", {
    image: "Lucky Clover",
    sortPriority: 920,
    canBuy: true,
    isSelected: stats.autoRoll,
    customTitle: [icon("fa-solid fa-arrows-rotate", stats.autoRoll ? PALETTE.success : PALETTE.soft), bold(" Auto-Roll", PALETTE.text)],
    description: [
      t("Automatically rolls auras while AFK (1 roll / 1.5s).\n", PALETTE.soft),
      t("Status: ", PALETTE.muted),
      bold(stats.autoRoll ? "ENABLED" : "DISABLED", stats.autoRoll ? PALETTE.success : PALETTE.muted),
    ],
    buyButtonText: stats.autoRoll ? "Turn Off" : "Turn On",
  });

  // Ornements 3D (Epic+)
  setPlayerItem(playerId, CAT_OPTIONS, "opt_mesh", {
    image: "Crystal Block",
    sortPriority: 900,
    canBuy: true,
    isSelected: stats.meshFx,
    customTitle: [icon("fa-solid fa-cube", stats.meshFx ? PALETTE.brand : PALETTE.muted), bold(" 3D Ornaments & Rings", PALETTE.text)],
    description: [
      t("Show floating head blocks (Epic+) and persistent particle rings (Legendary+).\n", PALETTE.soft),
      t("Status: ", PALETTE.muted),
      bold(stats.meshFx ? "ENABLED" : "DISABLED", stats.meshFx ? PALETTE.success : PALETTE.muted),
    ],
    buyButtonText: stats.meshFx ? "Turn Off" : "Turn On",
  });

  // Déséquiper l'aura
  setPlayerItem(playerId, CAT_OPTIONS, "opt_unequip", {
    image: equipped ? equipped.block : "Glass",
    sortPriority: 880,
    canBuy: Boolean(equipped),
    customTitle: [icon("fa-solid fa-ban", PALETTE.warn), bold(" Unequip Aura", PALETTE.warn)],
    description: equipped
      ? [t("Currently wearing: ", PALETTE.muted), bold(equipped.name, equipped.nameColor)]
      : [t("No aura is currently equipped.", PALETTE.muted)],
    buyButtonText: equipped ? "Unequip" : "None",
  });

  // Musique d'ambiance
  const trackLabels = MUSIC_TRACKS.map((track) => track.label);
  const currentTrack = MUSIC_TRACKS.find((track) => track.id === stats.musicId) || MUSIC_TRACKS[0];
  setPlayerItem(playerId, CAT_OPTIONS, "opt_music", {
    image: "Choir Bell",
    sortPriority: 850,
    canBuy: true,
    customTitle: [icon("fa-solid fa-music", PALETTE.market), bold(" Ambient Music", PALETTE.text)],
    description: [
      t("Choose a calm soundtrack (loops automatically).\n", PALETTE.soft),
      t("Playing: ", PALETTE.muted),
      bold(currentTrack.label, PALETTE.market),
    ],
    userInput: {
      type: "dropdown",
      dropdownOptions: trackLabels,
      initialValue: currentTrack.label,
      autoSubmit: false,
    },
    buyButtonText: "Set",
  });
}

// =========================================================================
// TRAITEMENT DES ACHATS / ACTIONS (`onPlayerBoughtShopItem`)
// =========================================================================

function executeSellAura(playerId, auraName, rawQtyInput) {
  const aura = getAuraByName(auraName);
  if (!aura) {
    sendShopBanner(playerId, [icon("fa-solid fa-circle-xmark", PALETTE.error), t(" Unknown aura.", PALETTE.error)]);
    return;
  }
  const summary = inv.scanPlayerAuras(playerId, false);
  const available = summary.counts[aura.name] || 0;
  if (available <= 0) {
    sendShopBanner(playerId, [icon("fa-solid fa-triangle-exclamation", PALETTE.warn), t(" You no longer have " + aura.name + ".", PALETTE.warn)]);
    renderSellShop(playerId);
    return;
  }

  const wanted = parseQuantityInput(rawQtyInput, available);
  if (wanted <= 0) return;

  const removed = inv.removeExactAuraAmount(playerId, aura.name, wanted);
  if (removed <= 0) {
    sendShopBanner(playerId, [icon("fa-solid fa-circle-xmark", PALETTE.error), t(" Could not remove item.", PALETTE.error)]);
    renderSellShop(playerId);
    return;
  }

  const earned = removed * getAuraSellValue(aura);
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
  renderMarketShop(playerId);
  if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
}

function handleSellAction(playerId, itemKey, userInput) {
  if (itemKey === "sell_duplicates") {
    const res = inv.removeDuplicateAuras(playerId);
    if (res.soldCount <= 0) {
      sendShopBanner(playerId, [icon("fa-solid fa-circle-info", PALETTE.soft), t(" No duplicate auras to sell.", PALETTE.soft)]);
      renderSellShop(playerId);
      return;
    }
    store.addPlayerMoney(playerId, res.totalEarned, true);
    playSound(playerId, "coinsDrop", 0.75, 1.0);
    sendShopBanner(playerId, [
      icon("Gold Coin"),
      bold(" +" + formatNumber(res.totalEarned) + " Coins", PALETTE.gold),
      sep(),
      t("Sold " + formatNumber(res.soldCount) + " duplicates (" + res.soldTypes + " types)", PALETTE.soft),
    ]);
    renderSellShop(playerId);
    renderMarketShop(playerId);
    if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
    return;
  }

  if (itemKey === "sell_low_tiers") {
    const tierOpt = resolveSellTierOption(userInput, store.getSellMaxTierId(playerId));
    store.setSellMaxTierId(playerId, tierOpt.id);
    const equippedName = store.getEquippedAuraName(playerId);
    const res = inv.removeAurasBelowChance(playerId, tierOpt.maxChanceExclusive, equippedName);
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
      t(" Selected: ", PALETTE.soft),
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
    sendShopBanner(playerId, [icon("fa-solid fa-triangle-exclamation", PALETTE.warn), t(" Stock just rotated! Try again.", PALETTE.warn)]);
    renderMarketShop(playerId);
    return;
  }

  const price = getAuraBuyValue(aura);

  // Si la rotation a changé entre l'affichage et le clic avec un autre prix
  if (usedNativeCurrency && deductedCost !== price) {
    store.addPlayerMoney(playerId, deductedCost, false);
    sendShopBanner(playerId, [icon("fa-solid fa-arrows-rotate", PALETTE.market), t(" Market just restocked! Check the new prices.", PALETTE.market)]);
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
      t(" Inventory full! Could not drop aura" + (usedNativeCurrency ? " (refunded)." : "."), PALETTE.warn),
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
    t(" Purchased ", PALETTE.success),
    bold(aura.name, aura.nameColor),
    t(" (" + formatChanceShort(aura.chance) + ")", PALETTE.soft),
    isNew ? bold("  NEW!", PALETTE.gold) : t("", PALETTE.text),
    delivery.dropped > 0 ? t(" [Dropped on ground]", PALETTE.warn) : t("", PALETTE.text),
    sep(),
    icon("Gold Coin"),
    t(" -" + formatNumber(price), PALETTE.gold),
  ]);

  renderMarketShop(playerId);
  renderSellShop(playerId);
  renderOptionsShop(playerId);
  if (hooks.onPlayerUiRefresh) hooks.onPlayerUiRefresh(playerId);
}

function handleOptionsAction(playerId, itemKey, userInput) {
  if (itemKey === "opt_autoroll") {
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

  if (itemKey === "opt_mesh") {
    const next = !store.isMeshFxEnabled(playerId);
    store.setMeshFxEnabled(playerId, next);
    if (hooks.onAuraVisualsRefresh) hooks.onAuraVisualsRefresh(playerId);
    sendShopBanner(playerId, [
      icon("fa-solid fa-cube", next ? PALETTE.success : PALETTE.muted),
      t(" 3D Ornaments: ", PALETTE.soft),
      bold(next ? "ON" : "OFF", next ? PALETTE.success : PALETTE.muted),
    ]);
    renderOptionsShop(playerId);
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
