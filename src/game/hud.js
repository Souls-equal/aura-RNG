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
import { bold, broadcastChat, chatLine, divider, icon, progressBar, sep, t, tag } from "../utils/text.js";
import * as store from "./store.js";

/** Timers d'auto-effacement des dialogues PNJ : playerId -> timestamp ms. */
const dialogueDeadlines = new Map();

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
      line: String(line),
      speakerName: speakerParts,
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
    eventDurationSec,
    marketSecondsLeft,
    marketDurationSec,
    discoveredCount,
    totalAuras,
    totalRolls,
  } = context;

  const eventLuck = activeEvent ? activeEvent.luckMultiplier : 1;
  const effectiveLuck = computeEffectiveLuck(luckStacks, eventLuck);
  const luckFraction = Math.min(1, (luckStacks || 0) / RNG_CONFIG.maxLuckStacks);

  const ui = [
    icon("fa-solid fa-dice", PALETTE.brand),
    t("  ", PALETTE.text),
    bold(GAME_TITLE.toUpperCase() + "\n", PALETTE.brand, "15px"),
    divider(18),
  ];

  // Aura équipée
  ui.push(
    icon("Glowing", PALETTE.soft),
    t(" Equipped\n", PALETTE.muted, { fontSize: "12px" }),
  );
  if (equippedAura) {
    const tier = getTierById(equippedAura.tier);
    ui.push(
      icon(equippedAura.block),
      t(" ", PALETTE.text),
      bold(equippedAura.name, equippedAura.nameColor),
      t("  ", PALETTE.text),
      ...tag(tier.short, tier.color),
      t("\n" + formatChance(equippedAura.chance) + "\n\n", PALETTE.soft, { fontSize: "12px" }),
    );
  } else {
    ui.push(t("None (Sneak + click aura)\n\n", PALETTE.muted, { fontSize: "12px" }));
  }

  // Plus rare en inventaire (ou meilleur historique)
  ui.push(
    icon("fa-solid fa-crown", PALETTE.gold),
    t(" Rarest Owned\n", PALETTE.muted, { fontSize: "12px" }),
  );
  if (rarestAura) {
    ui.push(
      icon(rarestAura.block),
      t(" ", PALETTE.text),
      bold(rarestAura.name, rarestAura.nameColor),
      t(" (" + formatChanceShort(rarestAura.chance) + ")\n\n", PALETTE.soft, { fontSize: "12px" }),
    );
  } else {
    ui.push(t("Roll to discover auras\n\n", PALETTE.muted, { fontSize: "12px" }));
  }

  // Monnaie & Collection
  ui.push(
    icon("Gold Coin"),
    t(" Coins: ", PALETTE.muted),
    bold(formatCompact(money) + "\n", PALETTE.gold),
    icon("Book"),
    t(" Index: ", PALETTE.muted),
    bold(discoveredCount + " / " + totalAuras, PALETTE.text),
    t("  (", PALETTE.muted),
    t(formatCompact(totalRolls) + " rolls)\n\n", PALETTE.soft),
  );

  // Jauge de Luck (ProgressBar native Bloxd)
  ui.push(
    icon("Lucky Clover"),
    t(" Luck ", PALETTE.muted),
    bold(formatMult(effectiveLuck), PALETTE.luck),
    t("  (" + (luckStacks || 0) + "/" + RNG_CONFIG.maxLuckStacks + ")\n", PALETTE.soft, { fontSize: "11px" }),
    progressBar(luckFraction, "#34D399", "#38BDF8"),
    t("\n", PALETTE.text),
  );

  // État Auto-Roll
  if (autoRoll) {
    ui.push(
      t("\n", PALETTE.text),
      icon("fa-solid fa-arrows-rotate", PALETTE.success),
      bold(" Auto-Roll: ON\n", PALETTE.success, "12px"),
    );
  }

  // Événement mondial actif
  if (activeEvent) {
    const frac = eventDurationSec > 0 ? eventSecondsLeft / eventDurationSec : 0;
    ui.push(
      divider(18),
      icon(activeEvent.icon, activeEvent.color),
      t(" ", PALETTE.text),
      bold(activeEvent.name, activeEvent.color),
      t("  " + formatDuration(eventSecondsLeft) + "\n", PALETTE.soft, { fontSize: "12px" }),
      t("Luck " + formatMult(activeEvent.luckMultiplier) + "  |  Roll " + formatMult(activeEvent.rollSpeedMultiplier) + "\n", PALETTE.soft, { fontSize: "11px" }),
      progressBar(frac, activeEvent.color, PALETTE.brand),
      t("\n", PALETTE.text),
    );
  }

  // Compte à rebours du shop périodique (Aura Market)
  if (typeof marketSecondsLeft === "number") {
    const mFrac = marketDurationSec > 0 ? marketSecondsLeft / marketDurationSec : 0;
    ui.push(
      divider(18),
      icon("fa-solid fa-store", PALETTE.market),
      t(" Aura Market  ", PALETTE.muted, { fontSize: "12px" }),
      bold(formatDuration(marketSecondsLeft) + "\n", PALETTE.market, "12px"),
      progressBar(mFrac, PALETTE.marketStrong, PALETTE.brand),
    );
  }

  try {
    api.setClientOption(playerId, "RightInfoText", ui);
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
    if (activeEvent) {
      api.setClientOption(playerId, "middleTextTop", [
        icon(activeEvent.icon, activeEvent.color),
        t(" ", PALETTE.text),
        bold(activeEvent.name, activeEvent.color),
        sep(),
        t("Luck " + formatMult(activeEvent.luckMultiplier), PALETTE.luck),
        sep(),
        icon("fa-solid fa-hourglass", PALETTE.soft),
        t(" " + formatDuration(eventSecondsLeft), PALETTE.text),
      ]);
    } else if (typeof marketSecondsLeft === "number") {
      api.setClientOption(playerId, "middleTextTop", [
        icon("fa-solid fa-store", PALETTE.market),
        t(" Market Restock ", PALETTE.soft),
        bold(formatDuration(marketSecondsLeft), PALETTE.market),
        sep(),
        icon("fa-solid fa-dice", PALETTE.brand),
        t(" Click or [R] to Roll", PALETTE.soft),
      ]);
    }
  } catch (_) {}
}

function updateHeaderChips(playerId, effectiveLuck, autoRoll, discoveredCount, totalAuras) {
  try {
    const chips = [
      [icon("Lucky Clover"), t(" " + formatMult(effectiveLuck), PALETTE.luck, { bold: true })],
      [icon("Book"), t(" " + discoveredCount + "/" + totalAuras, PALETTE.soft)],
    ];
    if (autoRoll) {
      chips.push([icon("fa-solid fa-arrows-rotate", PALETTE.success), t(" AUTO", PALETTE.success, { bold: true })]);
    }
    api.setClientOption(playerId, "headerChips", chips);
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

  const tagInfo = {
    content: [bold(playerName, PALETTE.text)],
    backgroundColor: PALETTE.panelDark,
    subtitleBackgroundColor: PALETTE.panelSub,
    healthbar: { display: "never" },
  };

  if (aura) {
    const tier = getTierById(aura.tier);
    tagInfo.subtitle = [
      icon(aura.block),
      t(" ", PALETTE.text),
      bold(aura.name, aura.nameColor),
      t("  " + formatChanceShort(aura.chance), PALETTE.soft),
    ];
    if (tier.borderStyle) {
      tagInfo.border = {
        colour: tier.color,
        style: tier.borderStyle,
        width: "2px",
        applyTo: "nametag",
      };
    }
  } else {
    tagInfo.subtitle = [t("No Aura Equipped", PALETTE.muted)];
  }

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
      api.setClientOption(playerId, "middleTextLower", lower);
    } catch (_) {}
  }

  // Bannière centrale pour les tirages rares (>= 1/200)
  if (aura.chance >= 200 && hasApi("queueMiddleTextUpper")) {
    const duration = aura.chance >= 100_000 ? 3800 : aura.chance >= 5_000 ? 2800 : 1800;
    try {
      api.queueMiddleTextUpper(
        playerId,
        [
          icon(tier.icon, tier.color),
          t("  ", PALETTE.text),
          bold(aura.name.toUpperCase(), aura.nameColor),
          t("  ", PALETTE.text),
          icon(aura.block),
          t("\n" + tier.label + "  -  " + formatChance(aura.chance), tier.accent, { fontSize: "14px" }),
        ],
        duration,
      );
    } catch (_) {}
  } else if (isNewDiscovery && hasApi("sendFlyingMiddleMessage")) {
    try {
      api.sendFlyingMiddleMessage(
        playerId,
        [icon("fa-solid fa-star", PALETTE.gold), bold(" New Aura: ", PALETTE.gold), bold(aura.name, aura.nameColor)],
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
    api.sendOverShopInfo(playerId, parts);
  } catch (_) {}
}

export function buildWelcomeMessage(auraCount) {
  return [
    divider(28, PALETTE.brand),
    icon("fa-solid fa-dice", PALETTE.brand),
    t("  ", PALETTE.text),
    bold("Welcome to " + GAME_TITLE + " v2\n", PALETTE.brand, "16px"),
    t("  ", PALETTE.text),
    icon("fa-solid fa-sparkle", PALETTE.soft),
    t(" " + auraCount + " unique 3D auras to collect, from 1 in 2 to 1 in 100M.\n", PALETTE.soft),
    t("  ", PALETTE.text),
    icon("fa-solid fa-bolt", PALETTE.luck),
    t(" Click or press ", PALETTE.soft),
    bold("[R]", PALETTE.text),
    t(" to roll  |  ", PALETTE.soft),
    bold("[G]", PALETTE.text),
    t(" Auto-Roll  |  ", PALETTE.soft),
    bold("Sneak + Click / [F]", PALETTE.text),
    t(" Equip\n", PALETTE.soft),
    t("  ", PALETTE.text),
    icon("Gold Coin"),
    t(" Visit ", PALETTE.soft),
    bold("Aura Broker", PALETTE.gold),
    t(" to sell auras  |  ", PALETTE.soft),
    icon("fa-solid fa-store", PALETTE.market),
    t(" ", PALETTE.text),
    bold("Aura Merchant", PALETTE.market),
    t(" rotates 6 random auras!\n", PALETTE.soft),
    t("  ", PALETTE.text),
    icon("fa-solid fa-circle-info", PALETTE.muted),
    t(" Type ", PALETTE.muted),
    bold("/aura help", PALETTE.soft),
    t(" for all commands.\n", PALETTE.muted),
    divider(28, PALETTE.brand),
  ];
}
