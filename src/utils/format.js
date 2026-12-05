/* Outils purs de formatage (nombres, raretés, durées). */

/** Formate un entier avec séparateurs de milliers : 12500 -> "12,500". */
export function formatNumber(value) {
  const n = Math.floor(Number(value) || 0);
  const sign = n < 0 ? "-" : "";
  const digits = String(Math.abs(n));
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ",";
    out += digits[i];
  }
  return sign + out;
}

/** Formate un grand nombre de façon compacte : 12500 -> "12.5K", 10000000 -> "10M". */
export function formatCompact(value) {
  const n = Number(value) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return sign + trimDecimal(abs / 1_000_000_000) + "B";
  if (abs >= 1_000_000) return sign + trimDecimal(abs / 1_000_000) + "M";
  if (abs >= 10_000) return sign + trimDecimal(abs / 1_000) + "K";
  return formatNumber(n);
}

function trimDecimal(n) {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Formate une rareté lisiblement : 1000 -> "1 in 1,000". */
export function formatChance(chance) {
  return "1 in " + formatNumber(chance);
}

/** Formate une rareté courte pour les titres de slots/items : 1000 -> "1/1,000". */
export function formatChanceShort(chance) {
  return "1/" + formatNumber(chance);
}

/** Formate une durée en secondes : 185 -> "03:05". */
export function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return (mins < 10 ? "0" : "") + mins + ":" + (secs < 10 ? "0" : "") + secs;
}

/** Formate un multiplicateur proprement : 1.50 -> "x1.5". */
export function formatMult(value) {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return "x" + (Number.isInteger(rounded) ? rounded.toFixed(0) : String(rounded));
}

/** Borne un nombre dans [min, max]. */
export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
