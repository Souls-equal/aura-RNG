/* Interface joueur, sons, nametags, leaderboard et dialogues (API Bloxd 2026).
 *
 * Aucun emoji n'est utilisé ici : uniquement des icônes Bloxd natives
 * (blocs, items, ingame icons) et Font Awesome vérifiées dans ICONS.md.
 * Toutes les couleurs sont des valeurs CSS simples (hex / rgba).
 */

import { CUSTOM_BUTTONS, GAME_TITLE, MUSIC_TRACKS, PALETTE, RNG_CONFIG } from "../config.js";
import { getTierById } from "../data/tiers.js";
import { computeEffectiveLuck } from "../core/rng.js";
import { getAuraSellValue } from "../core/pricing.js";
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
  sep,
  t,
  tag,
} from "../utils/text.js";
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
  best: { displayName: "Rarest Aura", sortPriority: 2 },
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
  applyMusicTrack(playerId, store.getMusicTrackId(playerId));
}

export function applyMusicTrack(playerId, trackId) {
  if (!playerId || !hasApi("setClientOption")) return;
  const track = MUSIC_TRACKS.find((entry) => entry.id === trackId) || MUSIC_TRACKS[0];
  try {
    api.setClientOption(playerId, "music", track.song);
    if (track.song) api.setClientOption(playerId, "musicVolumeLevel", 0.4);
  } catch (_) {}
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
// =========================================================================

export function updatePlayerHud(playerId, context) {
  if (!playerId || !hasApi("setClientOption")) return;

  const {
    equippedAura,
    rarestAura,
    money,
    luckStacks,
    autoRoll,
    activeEvent,
    eventSecondsLeft,
    marketSecondsLeft,
    discoveredCount,
    totalAuras,
    totalRolls,
  } = context;

  const eventLuck = activeEvent ? activeEvent.luckMultiplier : 1;
  const effectiveLuck = computeEffectiveLuck(luckStacks, eventLuck);
  const luckFraction = Math.min(1, (luckStacks || 0) / RNG_CONFIG.maxLuckStacks);

  // Construit des blocs compacts et priorisés pour rester confortablement
  // sous la limite QuickJS `InternalError: Argument too large` (~1 400 o).
  const core = [
    icon("fa-solid fa-dice", PALETTE.brand),
    bold(" " + GAME_TITLE.toUpperCase() + "\n", PALETTE.brand),
  ];

  if (equippedAura) {
    const tier = getTierById(equippedAura.tier);
    core.push(
      icon(equippedAura.block),
      bold(" " + equippedAura.name, equippedAura.nameColor),
      t(" [" + tier.short + "]\n" + formatChance(equippedAura.chance) + "\n", PALETTE.soft),
    );
  } else {
    core.push(t("No aura equipped\n", PALETTE.muted));
  }

  core.push(
    icon("Gold Coin"),
    bold(" " + formatCompact(money), PALETTE.gold),
    "  ",
    icon("Book"),
    t(" " + discoveredCount + "/" + totalAuras + " (" + formatCompact(totalRolls) + ")\n", PALETTE.soft),
    icon("Lucky Clover"),
    bold(" " + formatMult(effectiveLuck), PALETTE.luck),
    t(
      " (" + (luckStacks || 0) + "/" + RNG_CONFIG.maxLuckStacks + ")" + (autoRoll ? " AUTO" : "") + "\n",
      autoRoll ? PALETTE.success : PALETTE.muted,
    ),
    progressBar(luckFraction, "#34D399", "#38BDF8"),
  );

  // Blocs secondaires ajoutés seulement s'ils tiennent sous BUDGET_SIDEBAR
  const optionalBlocks = [];
  if (rarestAura && (!equippedAura || rarestAura.name !== equippedAura.name)) {
    optionalBlocks.push([
      "\n",
      icon("fa-solid fa-crown", PALETTE.gold),
      bold(" " + rarestAura.name, rarestAura.nameColor),
      t(" " + formatChanceShort(rarestAura.chance), PALETTE.soft),
    ]);
  }
  if (activeEvent) {
    optionalBlocks.push([
      "\n",
      icon(activeEvent.icon, activeEvent.color),
      bold(" " + activeEvent.name, activeEvent.color),
      t(" " + formatDuration(eventSecondsLeft), PALETTE.soft),
    ]);
  }
  if (typeof marketSecondsLeft === "number") {
    optionalBlocks.push([
      "\n",
      icon("fa-solid fa-store", PALETTE.market),
      t(" Market ", PALETTE.muted),
      bold(formatDuration(marketSecondsLeft), PALETTE.market),
    ]);
  }

  let ui = core;
  for (let i = 0; i < optionalBlocks.length; i++) {
    const candidate = fitTextStyling(ui.concat(optionalBlocks[i]), BUDGET_SIDEBAR + 512);
    if (measurePayload(candidate) <= BUDGET_SIDEBAR) {
      ui = candidate;
    }
  }
  ui = fitTextStyling(ui, BUDGET_SIDEBAR);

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
          t(" Click / [R] to Roll", PALETTE.soft),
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
    raw.subtitle = [t("No Aura Equipped", PALETTE.muted)];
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

export function showRollFeedback(playerId, aura, isNewDiscovery, luckStacks, activeEvent) {
  const tier = getTierById(aura.tier);
  const eventLuck = activeEvent ? activeEvent.luckMultiplier : 1;
  const effectiveLuck = computeEffectiveLuck(luckStacks, eventLuck);
  const sellVal = getAuraSellValue(aura);

  const lower = [
    icon(aura.block),
    t(" ", PALETTE.text),
    ...tag(tier.label.toUpperCase(), tier.color),
    t("  ", PALETTE.text),
    bold(aura.name, aura.nameColor),
    t("  (" + formatChance(aura.chance) + ")", PALETTE.soft),
  ];

  if (isNewDiscovery) {
    lower.push(t("  ", PALETTE.text), bold("NEW", PALETTE.gold));
  }

  lower.push(
    sep(),
    icon("Gold Coin"),
    t(" " + formatCompact(sellVal), PALETTE.gold),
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
          [icon("fa-solid fa-star", PALETTE.gold), bold(" New Aura: ", PALETTE.gold), bold(aura.name, aura.nameColor)],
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
    broadcastChat(
      chatLine(
        [
          icon(tier.icon, tier.color),
          t(" ", PALETTE.text),
          bold(playerName, PALETTE.text),
          t(" rolled ", PALETTE.soft),
          icon(aura.block),
          t(" ", PALETTE.text),
          bold(aura.name, aura.nameColor),
          t(" ", PALETTE.text),
          ...tag(tier.label, tier.color),
          t("  (" + formatChance(aura.chance) + ")", PALETTE.soft),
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
      bold(" Welcome to " + GAME_TITLE + " v2\n", PALETTE.brand),
      icon("fa-solid fa-sparkle", PALETTE.soft),
      t(" " + auraCount + " 3D auras (1/2 to 1/100M)\n", PALETTE.soft),
      icon("fa-solid fa-bolt", PALETTE.luck),
      t(" Click/[R] Roll | [G] Auto | Sneak+Click/[F] Equip\n", PALETTE.soft),
      icon("Gold Coin"),
      bold(" Aura Broker", PALETTE.gold),
      t(" sells auras | ", PALETTE.soft),
      icon("fa-solid fa-store", PALETTE.market),
      bold(" Aura Merchant", PALETTE.market),
      t(" rotates 6 random auras\n", PALETTE.soft),
      t("Type /aura help for commands.\n", PALETTE.muted),
      divider(24, PALETTE.brand),
    ],
    BUDGET_MESSAGE,
  );
}
