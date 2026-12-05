/* Construction propre de `CustomTextStyling` (API Bloxd 2026).
 *
 * Règles respectées partout :
 *   - Zéro emoji Unicode : uniquement des icônes Bloxd natives (blocs, items,
 *     ingame icons) ou Font Awesome vérifiées dans ICONS.md ;
 *   - Couleurs CSS simples uniquement (hex / rgb / rgba / nom CSS), conforme
 *     à la restriction moteur du 2 novembre 2026 ;
 *   - Lisibilité maximale : tons clairs, hiérarchie visuelle et séparateurs fins.
 */

import { GAME_TITLE, PALETTE } from "../config.js";
import { clamp } from "./format.js";
import { getOnlinePlayers, hasApi } from "./safe.js";

/** Morceau de texte simple stylisé. */
export function t(str, color = PALETTE.text, extra = null) {
  const style = { color };
  if (extra) {
    if (extra.bold) style.fontWeight = "bold";
    if (extra.fontWeight !== undefined) style.fontWeight = extra.fontWeight;
    if (extra.fontSize) style.fontSize = extra.fontSize;
    if (extra.opacity !== undefined) style.opacity = extra.opacity;
  }
  return { str: String(str), style };
}

/** Morceau de texte en gras. */
export function bold(str, color = PALETTE.text, fontSize = null) {
  const style = { color, fontWeight: "bold" };
  if (fontSize) style.fontSize = fontSize;
  return { str: String(str), style };
}

/** Icône Bloxd native (item, bloc, ingame icon) ou Font Awesome (`fa-solid fa-...`). */
export function icon(name, color = null, fontSize = null) {
  const part = { icon: String(name) };
  if (color || fontSize) {
    part.style = {};
    if (color) part.style.color = color;
    if (fontSize) part.style.fontSize = fontSize;
  }
  return part;
}

/** Barre de progression native Bloxd (`ProgressBar` dans `CustomTextStyling`). */
export function progressBar(fraction, colourStart = PALETTE.brandStrong, colourEnd = null, bg = PALETTE.barBg) {
  const clamped = clamp(Number(fraction) || 0, 0, 1);
  const colours = colourEnd ? [colourStart, colourEnd] : [colourStart];
  return {
    type: "ProgressBar",
    progress: Math.round(clamped * 1000) / 1000,
    colours,
    backgroundColour: bg,
  };
}

/** Séparateur horizontal léger. */
export function divider(width = 16, color = PALETTE.divider) {
  return t("-".repeat(width) + "\n", color, { opacity: 0.7 });
}

/** Séparateur inline discret (` | `). */
export function sep(color = PALETTE.divider) {
  return t("  |  ", color);
}

/** Badge texte coloré entre crochets : `[LEGENDARY]`. */
export function tag(label, color) {
  return [
    t("[", PALETTE.divider),
    bold(label, color),
    t("]", PALETTE.divider),
  ];
}

/** Normalise une entrée en tableau `CustomTextStyling`. */
export function normalizeParts(parts, defaultColor = PALETTE.text) {
  if (Array.isArray(parts)) return parts;
  if (parts && typeof parts === "object" && ("str" in parts || "icon" in parts || parts.type === "ProgressBar")) {
    return [parts];
  }
  return [t(parts == null ? "" : String(parts), defaultColor)];
}

/** Préfixe officiel des messages chat `[Aura RNG]`. */
export function prefix(iconName = "fa-solid fa-sparkle", iconColor = PALETTE.brand) {
  return [
    icon(iconName, iconColor),
    t(" ", PALETTE.text),
    bold(GAME_TITLE, PALETTE.brand),
    t("  |  ", PALETTE.divider),
  ];
}

/** Construit un message chat préfixé propre. */
export function chatLine(parts, iconName = "fa-solid fa-sparkle", iconColor = PALETTE.brand) {
  return prefix(iconName, iconColor).concat(normalizeParts(parts));
}

export function sendChat(playerId, parts) {
  if (!playerId || !hasApi("sendMessage")) return false;
  try {
    api.sendMessage(playerId, normalizeParts(parts));
    return true;
  } catch (_) {
    return false;
  }
}

export function sendInfo(playerId, parts) {
  return sendChat(playerId, chatLine(parts, "fa-solid fa-circle-info", PALETTE.brand));
}

export function sendSuccess(playerId, parts) {
  return sendChat(playerId, chatLine(parts, "fa-solid fa-circle-check", PALETTE.success));
}

export function sendWarn(playerId, parts) {
  return sendChat(playerId, chatLine(parts, "fa-solid fa-triangle-exclamation", PALETTE.warn));
}

export function sendError(playerId, parts) {
  return sendChat(playerId, chatLine(parts, "fa-solid fa-circle-xmark", PALETTE.error));
}

export function broadcastChat(parts) {
  const normalized = normalizeParts(parts);
  if (hasApi("broadcastMessage")) {
    try {
      api.broadcastMessage(normalized);
      return true;
    } catch (_) {}
  }
  let ok = false;
  for (const playerId of getOnlinePlayers()) {
    if (sendChat(playerId, normalized)) ok = true;
  }
  return ok;
}

/** Extrait le texte brut d'un `CustomTextStyling` (utile pour tests/logs). */
export function toPlainText(parts) {
  if (parts == null) return "";
  if (typeof parts === "string") return parts;
  if (Array.isArray(parts)) return parts.map(toPlainText).join("");
  if (typeof parts === "object" && typeof parts.str === "string") return parts.str;
  return "";
}
