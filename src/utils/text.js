/* Construction propre et bornée de `CustomTextStyling` et `NameTagInfo`
 * (API Bloxd 2026).
 *
 * Règles respectées partout :
 *   - Zéro emoji Unicode : uniquement des icônes Bloxd natives (blocs, items,
 *     ingame icons) ou Font Awesome vérifiées dans ICONS.md ;
 *   - Couleurs CSS simples uniquement (hex / rgb / rgba / nom CSS), conforme
 *     à la restriction moteur du 2 novembre 2026 ;
 *   - Budgets de taille JSON stricts (`fitTextStyling`) pour éviter l'erreur
 *     non-attrapable QuickJS `InternalError: Argument too large` dans `tick` ;
 *   - `sanitizeNameTag` strict (`StyledText[]` uniquement, aucune icône :
 *     le moteur rejette `{ icon }` dans `nameTagInfo`).
 */

import { PALETTE } from "../config.js";
import { clamp } from "./format.js";
import { getOnlinePlayers, hasApi } from "./safe.js";

/** Plafonds JSON sûrs face à la limite d'argument QuickJS de Bloxd (~1 400–1 900 o). */
export const BUDGET_SIDEBAR = 1350;
export const BUDGET_MESSAGE = 1350;
export const BUDGET_SHOP = 1400;

const HEALTHBAR_DISPLAY = new Set(["always", "never", "onDamage"]);
const BORDER_STYLE = new Set(["solid", "glow", "double"]);
const BORDER_APPLY = new Set(["both", "nametag", "healthbar"]);

/** Taille sérialisée en caractères JSON (ce que le pont Bloxd mesure). */
export function measurePayload(value) {
  if (value === undefined || value === null) return 0;
  try {
    return JSON.stringify(value).length;
  } catch (_) {
    return 0;
  }
}

/** Morceau de texte simple stylisé (`StyledText`). */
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

/** Morceau de texte en gras (`StyledText`). */
export function bold(str, color = PALETTE.text, fontSize = null) {
  const style = { color, fontWeight: "bold" };
  if (fontSize) style.fontSize = fontSize;
  return { str: String(str), style };
}

/** Icône Bloxd native (item, bloc, ingame icon) ou Font Awesome (`fa-solid fa-...`).
 *  À utiliser uniquement dans `CustomTextStyling` (JAMAIS dans `nameTagInfo`). */
export function icon(name, color = null, fontSize = null) {
  const part = { icon: String(name) };
  if (color || fontSize) {
    part.style = {};
    if (color) part.style.color = color;
    if (fontSize) part.style.fontSize = fontSize;
  }
  return part;
}

/** Tailles fixes des barres de progression dans la sidebar (PC / mobile).
 *  Sans `width` explicite en px, Bloxd étire la barre en un fil très fin. */
export const SIDEBAR_BAR_SIZE = { height: "14px", width: "150px" };
export const SIDEBAR_BAR_SIZE_MOBILE = { height: "12px", width: "120px" };

/** Barre de progression native Bloxd (`ProgressBar` dans `CustomTextStyling`). */
export function progressBar(
  fraction,
  colourStart = PALETTE.brandStrong,
  colourEnd = null,
  bg = PALETTE.barBg,
  extra = null,
) {
  const clamped = clamp(Number(fraction) || 0, 0, 1);
  const colours = colourEnd ? [colourStart, colourEnd] : [colourStart];
  const out = {
    type: "ProgressBar",
    progress: Math.round(clamped * 1000) / 1000,
    colours,
  };
  if (bg) out.backgroundColour = bg;
  if (extra && typeof extra === "object") {
    for (const key of Object.keys(extra)) {
      out[key] = extra[key];
    }
  }
  return out;
}

/** Séparateur horizontal léger. */
export function divider(width = 16, color = PALETTE.divider) {
  return t("-".repeat(width) + "\n", color);
}

/** Séparateur inline discret (` | `). */
export function sep(color = PALETTE.divider) {
  return t(" | ", color);
}

/** Badge texte coloré compact : `[LEG]`. */
export function tag(label, color) {
  return [bold("[" + label + "]", color)];
}

/** Normalise une entrée en tableau `CustomTextStyling`. */
export function normalizeParts(parts, defaultColor = PALETTE.text) {
  if (Array.isArray(parts)) return parts;
  if (typeof parts === "string") return [parts];
  if (parts && typeof parts === "object" && ("str" in parts || "icon" in parts || parts.type === "ProgressBar")) {
    return [parts];
  }
  return [t(parts == null ? "" : String(parts), defaultColor)];
}

function styleKey(style) {
  if (!style || typeof style !== "object") return "";
  try {
    return JSON.stringify(style);
  } catch (_) {
    return "";
  }
}

/** Compacte un tableau `CustomTextStyling` sans changer son rendu visuel :
 *  - ignore les chaînes vides ;
 *  - transforme les morceaux uniquement composés d'espaces / retours ligne en
 *    chaînes nues (économise ~35 caractères JSON par espace) ;
 *  - fusionne deux `StyledText` consécutifs de style identique (ou deux chaînes). */
function compactParts(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    let part = parts[i];
    if (part === null || part === undefined) continue;

    if (typeof part === "string") {
      if (part.length === 0) continue;
    } else if (typeof part === "object" && typeof part.str === "string") {
      if (part.str.length === 0) continue;
      if (/^[\s\n]+$/.test(part.str) && (!part.style || !part.style.fontSize)) {
        part = part.str;
      } else if (!part.style || Object.keys(part.style).length === 0) {
        part = part.str;
      }
    }

    const last = out.length > 0 ? out[out.length - 1] : null;
    if (typeof last === "string" && typeof part === "string") {
      out[out.length - 1] = last + part;
    } else if (
      last && typeof last === "object" && typeof last.str === "string" &&
      part && typeof part === "object" && typeof part.str === "string" &&
      styleKey(last.style) === styleKey(part.style)
    ) {
      out[out.length - 1] = { str: last.str + part.str, style: last.style };
    } else {
      out.push(part);
    }
  }
  return out;
}

/** Allège les styles secondaires (`fontSize`, `opacity`, `fontWeight` hors titre). */
function stripHeavyStyles(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part || typeof part !== "object" || !part.style || typeof part.str !== "string") {
      out.push(part);
      continue;
    }
    const nextStyle = {};
    if (part.style.color && part.style.color !== PALETTE.text) {
      nextStyle.color = part.style.color;
    }
    if (i < 3 && part.style.fontWeight) {
      nextStyle.fontWeight = part.style.fontWeight;
    }
    out.push(Object.keys(nextStyle).length > 0 ? { str: part.str, style: nextStyle } : part.str);
  }
  return compactParts(out);
}

/** Retire les couleurs neutres pour libérer encore de la place avant troncature. */
function stripNeutralColors(parts) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part && typeof part === "object" && typeof part.str === "string" && part.style) {
      const c = part.style.color;
      if (!part.style.fontWeight && (!c || c === PALETTE.text || c === PALETTE.soft || c === PALETTE.muted || c === PALETTE.divider)) {
        out.push(part.str);
        continue;
      }
    }
    out.push(part);
  }
  return compactParts(out);
}

/** Tronque en dernier recours au budget JSON exact (jamais de dépassement). */
function truncateToBudget(parts, budget) {
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (measurePayload(out.concat([part])) <= budget) {
      out.push(part);
      continue;
    }
    const raw = typeof part === "string" ? part : (part && typeof part.str === "string" ? part.str : "");
    if (raw) {
      for (let keep = raw.length; keep > 0; keep -= 4) {
        const sliced = (keep > 3 ? raw.slice(0, keep - 3) : "") + "...";
        const candidate = typeof part === "string" ? sliced : { str: sliced, style: part.style };
        if (measurePayload(out.concat([candidate])) <= budget) {
          out.push(candidate);
          break;
        }
      }
    }
    break;
  }
  return out;
}

/** Garantit qu'un `CustomTextStyling` reste strictement sous `budget` caractères JSON.
 *  Dégrade proprement (compactage -> fusion -> allègement de style -> troncature)
 *  afin d'empêcher tout `InternalError: Argument too large` côté moteur Bloxd. */
export function fitTextStyling(parts, budget = BUDGET_MESSAGE) {
  let cur = compactParts(normalizeParts(parts));
  if (measurePayload(cur) <= budget) return cur;

  cur = stripHeavyStyles(cur);
  if (measurePayload(cur) <= budget) return cur;

  cur = stripNeutralColors(cur);
  if (measurePayload(cur) <= budget) return cur;

  return truncateToBudget(cur, budget);
}

// =========================================================================
// VALIDATION STRICTE DE `NameTagInfo` (`ENTITY_SETTINGS.md`)
// =========================================================================

function isPlainCssColour(value) {
  if (typeof value !== "string") return false;
  const s = value.trim();
  return (
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(s) ||
    /^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*[\d.]+)?\s*\)$/i.test(s) ||
    /^[a-zA-Z]{3,20}$/.test(s)
  );
}

function isFontSize(value) {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0;
  return typeof value === "string" && /^\d+(\.\d+)?(px|em|rem)$/.test(value.trim());
}

/** Nettoie `content` / `subtitle` d'un `nameTagInfo` : Bloxd exige `StyledText[]`
 *  (`{ str: string, style?: TextStyle }[]`) et refuse `{ icon }` (`StyledIcon`). */
function cleanNameTagParts(parts) {
  if (!Array.isArray(parts)) return null;
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (typeof part === "string") {
      if (part.length > 0) out.push({ str: part });
      continue;
    }
    if (!part || typeof part !== "object" || typeof part.str !== "string") continue;
    const rawStyle = part.style;
    if (rawStyle && typeof rawStyle === "object") {
      const style = {};
      if (isPlainCssColour(rawStyle.color)) style.color = rawStyle.color.trim();
      if (rawStyle.fontWeight !== undefined) style.fontWeight = rawStyle.fontWeight;
      if (isFontSize(rawStyle.fontSize)) style.fontSize = rawStyle.fontSize;
      if (typeof rawStyle.opacity === "number" && Number.isFinite(rawStyle.opacity)) {
        style.opacity = clamp(rawStyle.opacity, 0, 1);
      }
      out.push(Object.keys(style).length > 0 ? { str: part.str, style } : { str: part.str });
    } else {
      out.push({ str: part.str });
    }
  }
  return out;
}

/** Reconstruit un objet `NameTagInfo` strictement conforme à `ENTITY_SETTINGS.md`.
 *  Écarte automatiquement les icônes, clés inconnues et valeurs invalides qui
 *  feraient rejeter silencieusement tout le nametag par le moteur Bloxd. */
export function sanitizeNameTag(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};

  const content = cleanNameTagParts(raw.content);
  if (content) out.content = content;
  const subtitle = cleanNameTagParts(raw.subtitle);
  if (subtitle) out.subtitle = subtitle;

  if (isPlainCssColour(raw.backgroundColor)) out.backgroundColor = raw.backgroundColor.trim();
  if (isPlainCssColour(raw.subtitleBackgroundColor)) out.subtitleBackgroundColor = raw.subtitleBackgroundColor.trim();
  if (typeof raw.minLighting === "number" && Number.isFinite(raw.minLighting)) out.minLighting = raw.minLighting;

  const hb = raw.healthbar;
  if (hb && typeof hb === "object" && !Array.isArray(hb)) {
    const bar = {};
    if (HEALTHBAR_DISPLAY.has(hb.display)) bar.display = hb.display;
    if (isFontSize(hb.height)) bar.height = hb.height;
    if (isPlainCssColour(hb.backgroundColour)) bar.backgroundColour = hb.backgroundColour.trim();
    if (typeof hb.foregroundColour === "string" && isPlainCssColour(hb.foregroundColour)) {
      bar.foregroundColour = hb.foregroundColour.trim();
    } else if (Array.isArray(hb.foregroundColour)) {
      bar.foregroundColour = hb.foregroundColour;
    }
    if (Object.keys(bar).length > 0) out.healthbar = bar;
  }

  const border = raw.border;
  if (border && typeof border === "object" && !Array.isArray(border) && isPlainCssColour(border.colour)) {
    const b = { colour: border.colour.trim() };
    if (BORDER_STYLE.has(border.style)) b.style = border.style;
    if (BORDER_APPLY.has(border.applyTo)) b.applyTo = border.applyTo;
    if (isFontSize(border.width)) b.width = border.width;
    out.border = b;
  }

  if (!("content" in out) && !("subtitle" in out)) return null;
  return out;
}

// =========================================================================
// MESSAGES CHAT
// =========================================================================

/** Préfixe léger des messages chat (icône seule, sans texte "Aura RNG |"). */
export function prefix(iconName = "fa-solid fa-sparkle", iconColor = PALETTE.brand) {
  return iconName ? [icon(iconName, iconColor), " "] : [];
}

/** Construit un message chat propre (évite de doubler l'icône si le message en a déjà une). */
export function chatLine(parts, iconName = "fa-solid fa-sparkle", iconColor = PALETTE.brand) {
  const normalized = normalizeParts(parts);
  if (normalized.length > 0 && normalized[0] && typeof normalized[0] === "object" && "icon" in normalized[0]) {
    return normalized;
  }
  return prefix(iconName, iconColor).concat(normalized);
}

export function sendChat(playerId, parts) {
  if (!playerId || !hasApi("sendMessage")) return false;
  try {
    api.sendMessage(playerId, fitTextStyling(parts, BUDGET_MESSAGE));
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
  const fitted = fitTextStyling(parts, BUDGET_MESSAGE);
  if (hasApi("broadcastMessage")) {
    try {
      api.broadcastMessage(fitted);
      return true;
    } catch (_) {}
  }
  let ok = false;
  for (const playerId of getOnlinePlayers()) {
    if (sendChat(playerId, fitted)) ok = true;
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
