/* Interface joueur, sons, nametags, leaderboard et dialogues (API Bloxd 2026).
 *
 * Aucun emoji n'est utilisé ici : uniquement des icônes Bloxd natives
 * (blocs, items, ingame icons) et Font Awesome vérifiées dans ICONS.md.
 * Toutes les couleurs sont des valeurs CSS simples (hex / rgba).
 */

import { CUSTOM_BUTTONS, GAME_TITLE, PALETTE, RNG_CONFIG } from "../config.js";
import { getTierById } from "../data/tiers.js";
import { computeEffectiveLuck } from "../core/rng.js";
import { getAuraSellValue, getEffectiveSellValue } from "../core/pricing.js";
import {
  formatChance,
  formatChanceShort,
  formatCompact,
  formatDuration,
  formatMult,
} from "../utils/format.js";
import { getNow, getOnlinePlayers, hasApi, reportError } from "../utils/safe.js";
import {
  bold,
  broadcastChat,
  BUDGET_MESSAGE,
  BUDGET_SIDEBAR,
  chatLine,
  divider,
  fitTextStyling,
  icon,
  measurePayload,
  progressBar,
  sanitizeNameTag,
  sendChat,
  sep,
  SIDEBAR_BAR_SIZE,
  SIDEBAR_BAR_SIZE_MOBILE,
  t,
  tag,
} from "../utils/text.js";
import * as music from "./music.js";
import * as store from "./store.js";

/** Timers d'auto-effacement des dialogues PNJ : playerId -> timestamp ms. */
const dialogueDeadlines = new Map();
/** Cache JSON des options HUD déjà envoyées (évite les envois identiques chaque seconde). */
const lastHudPayloads = new Map();

function setHudOptionIfChanged(playerId, optionName, value) {
  let json = "";
  try {
    json = JSON.stringify(value);
  } catch (_) {
    return;
  }
  const cacheKey = playerId + "::" + optionName;
  if (lastHudPayloads.get(cacheKey) === json) return;
  lastHudPayloads.set(cacheKey, json);
  api.setClientOption(playerId, optionName, value);
}

/** Colonnes officielles du leaderboard lobby Bloxd. */
const LEADERBOARD_SCHEMA = {
  name: { displayName: "Player", sortPriority: 0 },
  best: { displayName: "Best Aura", sortPriority: 2 },
  coins: { displayName: "Coins", sortPriority: 1 },
  rolls: { displayName: "Rolls", sortPriority: 0 },
};

// =========================================================================
// SONS
// =========================================================================

export function playSound(playerId, soundName, volume = 0.7, rate = 1.0) {
  if (!playerId || !soundName || !hasApi("playSound")) return false;
  try {
    api.playSound(playerId, soundName, volume, rate);
    return true;
  } catch (_) {
    return false;
  }
}

export function broadcastSound(soundName, volume = 0.65, rate = 1.0, exceptPlayerId = null) {
  if (!soundName) return false;
  if (hasApi("broadcastSound")) {
    try {
      api.broadcastSound(soundName, volume, rate, undefined, exceptPlayerId || undefined);
      return true;
    } catch (_) {}
  }
  let ok = false;
  for (const p of getOnlinePlayers()) {
    if (p === exceptPlayerId) continue;
    if (playSound(p, soundName, volume, rate)) ok = true;
  }
  return ok;
}

// =========================================================================
// INITIALISATION DES OPTIONS CLIENT
// =========================================================================

export function setupPlayerClient(playerId) {
  if (!playerId || !hasApi("setClientOption")) return;
  try {
    api.setClientOption(playerId, "customButtons", CUSTOM_BUTTONS);
  } catch (error) {
    reportError("customButtons", error);
  }
  try {
    api.setClientOption(playerId, "lobbyLeaderboardInfo", LEADERBOARD_SCHEMA);
  } catch (error) {
    reportError("lobbyLeaderboardInfo", error);
  }
  music.syncPlayerMusicOnJoin(playerId, store.getMusicTrackId(playerId));
}

export function applyMusicTrack(playerId, trackId) {
  music.applyMusicTrack(playerId, trackId, true);
}

// =========================================================================
// DIALOGUES (clientOption `dialogue`, auto-effacé via tick)
// =========================================================================

export function showDialogue(playerId, speakerParts, line, voice = "regular", durationMs = 4200) {
  if (!playerId || !hasApi("setClientOption")) return;
  try {
    api.setClientOption(playerId, "dialogue", {
      line: String(line).slice(0, 260),
      speakerName: typeof speakerParts === "string" ? speakerParts : fitTextStyling(speakerParts, 350),
      voice,
      animateIn: true,
    });
    dialogueDeadlines.set(playerId, getNow() + Math.max(1000, durationMs));
  } catch (error) {
    reportError("dialogue", error);
  }
}

export function clearDialogue(playerId) {
  dialogueDeadlines.delete(playerId);
  if (!playerId || !hasApi("setClientOption")) return;
  try {
    api.setClientOption(playerId, "dialogue", null);
  } catch (_) {}
}

export function tickDialogues() {
  if (dialogueDeadlines.size === 0) return;
  const now = getNow();
  for (const [playerId, deadline] of dialogueDeadlines.entries()) {
    if (now >= deadline) {
      clearDialogue(playerId);
    }
  }
}

export function forgetPlayerHud(playerId) {
  dialogueDeadlines.delete(playerId);
  const prefixKey = playerId + "::";
  for (const key of Array.from(lastHudPayloads.keys())) {
    if (key.startsWith(prefixKey)) lastHudPayloads.delete(key);
  }
}

// =========================================================================
// PANNEAU DE DROITE (`RightInfoText`), `middleTextTop` & `headerChips`
//
// Style carte encadrée inspiré de Block Pirate (en plus simple et lisible) :
//   - Cadre Unicode léger (zéro emoji, zéro icône lourde dans la sidebar) ;
//   - 2 tailles de police seulement (titre + corps), adaptées sur mobile ;
//   - Palette cohérente (cyan cadre, or pièces/best, vert luck + barre) ;
//   - Barre Luck native de largeur/hauteur fixes assortie à son libellé ;
//   - Sélection par blocs atomiques sous BUDGET_SIDEBAR (pied toujours fermé).
// =========================================================================

const SIDE_FRAME_TOP = "\u2554\u2550\u2550\u2550\u2550\u2550 \u2726 \u2550\u2550\u2550\u2550\u2550\u2557";
const SIDE_FRAME_BOT = "\u255A\u2550\u2550\u2550\u2550\u2550 \u2726 \u2550\u2550\u2550\u2550\u2550\u255D";
const SIDE_FRAME_MID = "\u2560\u2550\u2550\u2550\u2550\u2550\u2550\u2550 \u2726 \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u2563";
const SIDE_FRAME_END = "\u255A\u2550\u2550\u2550\u2550\u2550\u2550\u2550 \u2726 \u2550\u2550\u2550\u2550\u2550\u2550\u2550\u255D";
const SIDE_TITLE_PAD = "\u00A0\u00A0\u00A0\u00A0";

function isMobilePlayer(playerId) {
  if (!playerId || !hasApi("isMobile")) return false;
  try {
    return api.isMobile(playerId) === true;
  } catch (_) {
    return false;
  }
}

function shortLabel(text, max) {
  const str = String(text ?? "");
  return str.length > max ? str.slice(0, Math.max(1, max - 1)) + "~" : str;
}

export function updatePlayerHud(playerId, context) {
  if (!playerId || !hasApi("setClientOption")) return;

  const {
    equippedAura,
    rarestAura,
    money,
    luckStacks,
    upgradeLuckMultiplier = 1,
    autoRoll,
    activeEvent,
    eventSecondsLeft,
    marketSecondsLeft,
    discoveredCount,
    totalAuras,
    totalRolls,
  } = context;

  const eventLuck = activeEvent ? activeEvent.luckMultiplier : 1;
  const effectiveLuck = computeEffectiveLuck(luckStacks, eventLuck, upgradeLuckMultiplier);
  const stacks = luckStacks || 0;
  const luckFraction = Math.min(1, stacks / RNG_CONFIG.maxLuckStacks);

  const mobile = isMobilePlayer(playerId);
  const titleSize = mobile ? "0.95em" : "1.05em";
  const bodySize = mobile ? "0.7em" : "0.8em";
  const barSize = mobile ? SIDEBAR_BAR_SIZE_MOBILE : SIDEBAR_BAR_SIZE;
  const sideFrame = PALETTE.brandStrong;
  const body = (str, color, extra = null) => t(str, color, extra ? { fontSize: bodySize, ...extra } : { fontSize: bodySize });

  // Blocs atomiques dans l'ordre d'affichage (chaque bloc après le titre ouvre par `\n`)
  const blocks = [];
  const addBlock = (parts, optional = false, priority = 9) => {
    if (parts && parts.length > 0) {
      blocks.push({ parts, optional, priority, kept: !optional });
    }
  };

  // 1. Titre encadré (centré par espaces insécables `\u00A0`)
  addBlock([
    t(
      SIDE_FRAME_TOP + "\n" + SIDE_TITLE_PAD + GAME_TITLE.toUpperCase() + "\n" + SIDE_FRAME_BOT,
      sideFrame,
      { fontWeight: "bold", fontSize: titleSize },
    ),
  ]);

  // 2. Section AURA (obligatoire : aura portée ou conseil rapide pour débutant)
  if (equippedAura) {
    addBlock([
      body("\n \u2726 AURA", sideFrame),
      body(
        "\n \u25C8 " + shortLabel(equippedAura.name, 16) + " (1/" + formatCompact(equippedAura.chance) + ")",
        equippedAura.nameColor,
      ),
    ]);
  } else {
    addBlock([
      body("\n \u2726 AURA", sideFrame),
      body("\n \u25B8 Click to roll!", PALETTE.brand),
    ]);
  }

  // Ligne Best (optionnelle, affichée seulement si différente de l'aura portée)
  if (rarestAura && (!equippedAura || rarestAura.name !== equippedAura.name)) {
    addBlock(
      [
        body(
          "\n \u2605 Best: " + shortLabel(rarestAura.name, 14) + " (1/" + formatCompact(rarestAura.chance) + ")",
          PALETTE.gold,
        ),
      ],
      true,
      1,
    );
  }

  // 3. Section STATS (obligatoire : pièces, collection, rolls, luck + barre assortie)
  const luckLine = "\n \u2727 Luck " + formatMult(effectiveLuck) + " (" + stacks + "/" + RNG_CONFIG.maxLuckStacks + ")" + (autoRoll ? " AUTO" : "") + "\n";
  addBlock([
    body("\n" + SIDE_FRAME_MID + "\n \u2726 STATS", sideFrame),
    body("\n \u2605 Coins: " + formatCompact(money), PALETTE.gold),
    body("\n \u25C8 Found: " + discoveredCount + "/" + totalAuras + " | Rolls: " + formatCompact(totalRolls), PALETTE.brand),
    body(luckLine, PALETTE.luck),
    progressBar(luckFraction, PALETTE.luck, null, PALETTE.barBg, barSize),
  ]);

  // 4. Section WORLD (optionnelle prio 0 : événement actif + timer Market)
  const hasMarket = typeof marketSecondsLeft === "number";
  if (activeEvent || hasMarket) {
    const worldParts = [body("\n" + SIDE_FRAME_MID + "\n \u2726 WORLD", sideFrame)];
    if (activeEvent) {
      worldParts.push(
        body("\n \u25B8 " + shortLabel(activeEvent.name, 18) + " " + formatDuration(eventSecondsLeft), activeEvent.color),
      );
    }
    if (hasMarket) {
      worldParts.push(
        body("\n \u25B8 Market: " + formatDuration(marketSecondsLeft), PALETTE.market),
      );
    }
    addBlock(worldParts, true, 0);
  }

  // Pied du cadre toujours présent (recollé à la dernière partie si même couleur)
  const withFooter = (list) => {
    const out = list.slice();
    const last = out[out.length - 1];
    if (last && typeof last.str === "string" && last.style && last.style.color === sideFrame) {
      out[out.length - 1] = { ...last, str: last.str + "\n" + SIDE_FRAME_END };
    } else {
      out.push(body("\n" + SIDE_FRAME_END, sideFrame));
    }
    return out;
  };

  // Sélection cumulative sous BUDGET_SIDEBAR (les plus prioritaires gardés en premier)
  const chosen = [];
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i].optional) chosen.push(...blocks[i].parts);
  }
  const optionalBlocks = blocks.filter((b) => b.optional).sort((a, b) => a.priority - b.priority);
  for (let i = 0; i < optionalBlocks.length; i++) {
    const trial = chosen.concat(optionalBlocks[i].parts);
    if (measurePayload(withFooter(trial)) <= BUDGET_SIDEBAR) {
      chosen.push(...optionalBlocks[i].parts);
      optionalBlocks[i].kept = true;
    }
  }

  const ordered = [];
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].kept) ordered.push(...blocks[i].parts);
  }
  const ui = fitTextStyling(withFooter(ordered), BUDGET_SIDEBAR);

  try {
    setHudOptionIfChanged(playerId, "RightInfoText", ui);
  } catch (error) {
    reportError("RightInfoText", error);
  }

  // Bandeau discret centré en haut (`middleTextTop`)
  updateTopBanner(playerId, activeEvent, eventSecondsLeft, marketSecondsLeft);
  // Puces compactes en haut à gauche (`headerChips`)
  updateHeaderChips(playerId, effectiveLuck, autoRoll, discoveredCount, totalAuras);
}

function updateTopBanner(playerId, activeEvent, eventSecondsLeft, marketSecondsLeft) {
  try {
    let parts = null;
    if (activeEvent) {
      parts = fitTextStyling(
        [
          icon(activeEvent.icon, activeEvent.color),
          " ",
          bold(activeEvent.name, activeEvent.color),
          sep(),
          t("Luck " + formatMult(activeEvent.luckMultiplier), PALETTE.luck),
          sep(),
          icon("fa-solid fa-hourglass", PALETTE.soft),
          " " + formatDuration(eventSecondsLeft),
        ],
        BUDGET_SIDEBAR,
      );
    } else if (typeof marketSecondsLeft === "number") {
      parts = fitTextStyling(
        [
          icon("fa-solid fa-store", PALETTE.market),
          t(" Market ", PALETTE.soft),
          bold(formatDuration(marketSecondsLeft), PALETTE.market),
          sep(),
          icon("fa-solid fa-dice", PALETTE.brand),
          t(" Click: Roll | [F]: Auto", PALETTE.soft),
        ],
        BUDGET_SIDEBAR,
      );
    }
    if (parts) setHudOptionIfChanged(playerId, "middleTextTop", parts);
  } catch (_) {}
}

function updateHeaderChips(playerId, effectiveLuck, autoRoll, discoveredCount, totalAuras) {
  try {
    const chips = [
      fitTextStyling([icon("Lucky Clover"), bold(" " + formatMult(effectiveLuck), PALETTE.luck)], 300),
      fitTextStyling([icon("Book"), t(" " + discoveredCount + "/" + totalAuras, PALETTE.soft)], 300),
    ];
    if (autoRoll) {
      chips.push(fitTextStyling([icon("fa-solid fa-arrows-rotate", PALETTE.success), bold(" AUTO", PALETTE.success)], 300));
    }
    setHudOptionIfChanged(playerId, "headerChips", chips);
  } catch (_) {}
}

// =========================================================================
// NAMETAG & LEADERBOARD
// =========================================================================

export function updatePlayerNameTag(playerId, aura) {
  if (!playerId || !hasApi("setTargetedPlayerSettingForEveryone")) return;
  let playerName = "Player";
  if (hasApi("getEntityName")) {
    try { playerName = api.getEntityName(playerId) || playerName; } catch (_) {}
  }

  // `nameTagInfo` accepte strictement `StyledText[]` (aucun `{ icon }`).
  const raw = {
    content: [bold(playerName, PALETTE.text)],
    backgroundColor: PALETTE.panelDark,
    subtitleBackgroundColor: PALETTE.panelSub,
    healthbar: { display: "never" },
  };

  if (aura) {
    const tier = getTierById(aura.tier);
    raw.subtitle = [
      bold("[" + tier.short + "] ", tier.color),
      bold(aura.name, aura.nameColor),
      t(" " + formatChanceShort(aura.chance), PALETTE.soft),
    ];
    if (tier.borderStyle) {
      raw.border = {
        colour: tier.color,
        style: tier.borderStyle,
        width: "2px",
        applyTo: "nametag",
      };
    }
  } else {
    raw.subtitle = [t("No Aura", PALETTE.muted)];
  }

  const tagInfo = sanitizeNameTag(raw);
  if (!tagInfo) return;

  try {
    api.setTargetedPlayerSettingForEveryone(playerId, "nameTagInfo", tagInfo, true);
  } catch (error) {
    reportError("nameTagInfo", error);
  }
}

export function updatePlayerLeaderboard(playerId, bestAura, money, totalRolls) {
  if (!playerId || !hasApi("setTargetedPlayerSettingForEveryone")) return;
  const bestLabel = bestAura
    ? `${bestAura.name} (${formatChanceShort(bestAura.chance)})`
    : "-";
  try {
    api.setTargetedPlayerSettingForEveryone(
      playerId,
      "lobbyLeaderboardValues",
      {
        best: bestLabel,
        coins: formatCompact(money),
        rolls: formatCompact(totalRolls),
      },
      true,
    );
  } catch (_) {}
}

// =========================================================================
// FEEDBACK DES ROLLS, ÉQUIPEMENT & ANNONCES
// =========================================================================

/** Envoie une annonce globale "<player> got <aura>" en excluant les joueurs
 *  qui ont activé l'amélioration Quiet Chat (`hideDropChat`). */
function broadcastDropChat(parts) {
  const players = getOnlinePlayers();
  let anyHidden = false;
  for (let i = 0; i < players.length; i++) {
    if (store.isDropChatHidden(players[i])) {
      anyHidden = true;
      break;
    }
  }
  if (!anyHidden) {
    broadcastChat(parts);
    return;
  }
  const fitted = fitTextStyling(parts, BUDGET_MESSAGE);
  for (let i = 0; i < players.length; i++) {
    if (!store.isDropChatHidden(players[i])) {
      sendChat(players[i], fitted);
    }
  }
}

export function showRollFeedback(playerId, aura, isNewDiscovery, luckStacks, activeEvent, opts = null) {
  const tier = getTierById(aura.tier);
  const eventLuck = activeEvent ? activeEvent.luckMultiplier : 1;
  const upgLuck = opts && opts.upgradeLuckMultiplier ? opts.upgradeLuckMultiplier : 1;
  const goldMult = opts && opts.goldMultiplier ? opts.goldMultiplier : 1;
  const autoSoldCoins = opts && opts.autoSoldCoins > 0 ? opts.autoSoldCoins : 0;
  const isBonus = Boolean(opts && opts.isBonus);
  const effectiveLuck = computeEffectiveLuck(luckStacks, eventLuck, upgLuck);
  const sellVal = autoSoldCoins > 0 ? autoSoldCoins : getEffectiveSellValue(aura, goldMult);

  const lower = [
    icon(aura.block),
    t(" ", PALETTE.text),
    ...tag(tier.label.toUpperCase(), tier.color),
    t("  ", PALETTE.text),
    bold(aura.name, aura.nameColor),
    t("  (" + formatChance(aura.chance) + ")", PALETTE.soft),
  ];

  if (isBonus) {
    lower.push(t("  ", PALETTE.text), bold("2x BONUS", PALETTE.market));
  }

  if (isNewDiscovery) {
    lower.push(t("  ", PALETTE.text), bold("NEW", PALETTE.gold));
  }

  lower.push(
    sep(),
    icon("Gold Coin"),
    autoSoldCoins > 0
      ? bold(" +" + formatCompact(sellVal) + " Auto-Sold", PALETTE.gold)
      : t(" " + formatCompact(sellVal), PALETTE.gold),
    sep(),
    icon("Lucky Clover"),
    t(" " + formatMult(effectiveLuck), PALETTE.luck),
  );

  if (hasApi("setClientOption")) {
    try {
      api.setClientOption(playerId, "middleTextLower", fitTextStyling(lower, BUDGET_SIDEBAR));
    } catch (_) {}
  }

  // Bannière centrale pour les tirages rares (>= 1/200)
  if (aura.chance >= 200 && hasApi("queueMiddleTextUpper")) {
    const duration = aura.chance >= 100_000 ? 3800 : aura.chance >= 5_000 ? 2800 : 1800;
    try {
      api.queueMiddleTextUpper(
        playerId,
        fitTextStyling(
          [
            icon(tier.icon, tier.color),
            " ",
            bold(aura.name.toUpperCase(), aura.nameColor),
            " ",
            icon(aura.block),
            t("\n" + tier.label + " - " + formatChance(aura.chance), tier.accent),
          ],
          BUDGET_SIDEBAR,
        ),
        duration,
      );
    } catch (_) {}
  } else if (isNewDiscovery && hasApi("sendFlyingMiddleMessage")) {
    try {
      api.sendFlyingMiddleMessage(
        playerId,
        fitTextStyling(
          [icon("fa-solid fa-star", PALETTE.gold), bold(" New! ", PALETTE.gold), bold(aura.name, aura.nameColor)],
          BUDGET_MESSAGE,
        ),
        0,
        1400,
      );
    } catch (_) {}
  }

  // Son adapté au palier
  playSound(playerId, tier.rollSound, aura.chance >= 1_000 ? 0.85 : 0.45, tier.rollPitch);

  // Annonce globale pour les raretés >= 1/500
  if (aura.chance >= RNG_CONFIG.broadcastChance) {
    let playerName = "Someone";
    if (hasApi("getEntityName")) {
      try { playerName = api.getEntityName(playerId) || playerName; } catch (_) {}
    }
    broadcastDropChat(
      chatLine(
        [
          icon(tier.icon, tier.color),
          t(" ", PALETTE.text),
          bold(playerName, PALETTE.text),
          t(" got ", PALETTE.soft),
          icon(aura.block),
          t(" ", PALETTE.text),
          bold(aura.name, aura.nameColor),
          t(" ", PALETTE.text),
          ...tag(tier.label, tier.color),
          t(" (" + formatChance(aura.chance) + ")!", PALETTE.soft),
        ],
        "fa-solid fa-trophy",
        tier.color,
      ),
    );
    if (aura.chance >= RNG_CONFIG.globalSoundChance) {
      broadcastSound(tier.rollSound, 0.5, tier.rollPitch, playerId);
    }
  }
}

export function sendShopBanner(playerId, parts) {
  if (!playerId || !hasApi("sendOverShopInfo")) return;
  try {
    api.sendOverShopInfo(playerId, fitTextStyling(parts, BUDGET_MESSAGE));
  } catch (_) {}
}

export function buildWelcomeMessage(auraCount) {
  return fitTextStyling(
    [
      divider(24, PALETTE.brand),
      icon("fa-solid fa-dice", PALETTE.brand),
      bold(" Welcome to " + GAME_TITLE + "!\n", PALETTE.brand),
      icon("fa-solid fa-sparkle", PALETTE.soft),
      t(" Click to roll an aura (" + auraCount + " to find!)\n", PALETTE.soft),
      icon("fa-solid fa-bolt", PALETTE.luck),
      t(" [F] Auto-Roll | Hold aura + Sneak+Click to wear\n", PALETTE.soft),
      icon("Gold Coin"),
      bold(" Aura Broker", PALETTE.gold),
      t(": sell | ", PALETTE.soft),
      icon("fa-solid fa-store", PALETTE.market),
      bold(" Aura Merchant", PALETTE.market),
      t(": buy 6 random auras\n", PALETTE.soft),
      t("Type /aura help for help.\n", PALETTE.muted),
      divider(24, PALETTE.brand),
    ],
    BUDGET_MESSAGE,
  );
}
