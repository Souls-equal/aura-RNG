/* Cœur pur du podium par serveur (aucun appel à `api`).
 *
 * Chaque entrée représente la meilleure aura obtenue par un joueur sur ce serveur :
 *   { id, name, auraName, chance }
 *
 * - `id`       : identifiant permanent (`api.getPlayerDbId`), garantit qu'un même
 *                joueur n'apparaît jamais en double même s'il change de pseudo ;
 * - `name`     : pseudo le plus récent (borné à 24 caractères) ;
 * - `auraName` : nom exact de l'aura la plus rare ;
 * - `chance`   : rareté entière (`>= 2`, ex. `100000000` pour `1/100M`).
 *
 * Sérialisation JSON compacte pour `LobbyDb` :
 *   [["db-1","Alice","Omniverse",100000000],["db-2","Bob","Chronos",350000]]
 * Les lectures sont tolérantes : une donnée absente ou corrompue renvoie `[]`.
 */

import { getAuraByName } from "../data/auras.js";

/** Nombre maximal d'entrées conservées en LobbyDb (le podium affiche le top 3). */
export const MAX_PODIUM_ENTRIES = 5;

/** Parties cosmétiques lues sur les joueurs pour habiller leurs statues `Person`. */
export const PODIUM_COSMETIC_PARTS = [
  "skin",
  "hat",
  "head",
  "eyebrows",
  "eyes",
  "back",
  "body",
  "legs",
  "shoes",
];

/** Nettoie un pseudo joueur pour le podium (1..24 caractères). */
export function normalizePlayerName(value) {
  return String(value ?? "").trim().slice(0, 24);
}

/** Nettoie un objet de cosmétiques `Person.textures` (uniquement chaînes non vides). */
export function sanitizeTextures(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (let i = 0; i < PODIUM_COSMETIC_PARTS.length; i++) {
    const part = PODIUM_COSMETIC_PARTS[i];
    const val = raw[part];
    if (typeof val === "string") {
      const clean = val.trim().slice(0, 48);
      if (clean) out[part] = clean;
    }
  }
  return out;
}

/** Valide et normalise une entrée du podium, ou renvoie `null`. */
export function normalizePodiumEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim().slice(0, 64);
  const name = normalizePlayerName(raw.name);
  const rawAuraName = String(raw.auraName ?? "").trim();
  if (!id || !name || !rawAuraName) return null;

  const catalogAura = getAuraByName(rawAuraName);
  const auraName = catalogAura ? catalogAura.name : rawAuraName.slice(0, 32);
  const rawChance = catalogAura ? catalogAura.chance : Number(raw.chance);
  if (!Number.isFinite(rawChance) || rawChance < 2) return null;

  return {
    id,
    name,
    auraName,
    chance: Math.floor(rawChance),
  };
}

/** Trie par rareté décroissante, puis nom d'aura, puis pseudo (ordre stable). */
export function sortPodiumEntries(entries) {
  return entries.slice().sort((a, b) => {
    if (b.chance !== a.chance) return b.chance - a.chance;
    if (a.auraName !== b.auraName) return a.auraName < b.auraName ? -1 : 1;
    if (a.name !== b.name) return a.name < b.name ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** Insère ou met à jour un joueur sur le podium (déduplication par `id`).
 *  Un joueur garde toujours son aura la plus rare ; à rareté égale, son pseudo
 *  et le nom d'aura sont rafraîchis avec la donnée la plus récente. */
export function upsertPodiumEntry(list, candidate, maxEntries = MAX_PODIUM_ENTRIES) {
  const byId = new Map();
  if (Array.isArray(list)) {
    for (let i = 0; i < list.length; i++) {
      const e = normalizePodiumEntry(list[i]);
      if (!e) continue;
      const prev = byId.get(e.id);
      if (!prev || e.chance >= prev.chance) byId.set(e.id, e);
    }
  }

  const next = normalizePodiumEntry(candidate);
  if (next) {
    const prev = byId.get(next.id);
    if (!prev || next.chance > prev.chance) {
      byId.set(next.id, next);
    } else if (next.chance === prev.chance) {
      byId.set(next.id, { ...prev, name: next.name, auraName: next.auraName });
    } else if (prev.name !== next.name) {
      // Garde l'aura la plus rare tout en mettant à jour un pseudo renommé
      byId.set(next.id, { ...prev, name: next.name });
    }
  }

  return sortPodiumEntries(Array.from(byId.values())).slice(0, Math.max(1, maxEntries));
}

/** Sérialise la liste du podium en JSON compact pour `LobbyDb`. */
export function packPodiumEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return "";
  const compact = [];
  for (let i = 0; i < entries.length && compact.length < MAX_PODIUM_ENTRIES; i++) {
    const e = normalizePodiumEntry(entries[i]);
    if (e) compact.push([e.id, e.name, e.auraName, e.chance]);
  }
  if (compact.length === 0) return "";
  try {
    return JSON.stringify(compact);
  } catch (_) {
    return "";
  }
}

/** Désérialise une chaîne JSON `LobbyDb` en entrées triées et validées. */
export function unpackPodiumEntries(raw) {
  if (typeof raw !== "string" || !raw.trim()) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (_) {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  let out = [];
  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i];
    if (!Array.isArray(row) || row.length < 4) continue;
    out = upsertPodiumEntry(out, {
      id: row[0],
      name: row[1],
      auraName: row[2],
      chance: row[3],
    });
  }
  return out;
}

/** Sérialise les cosmétiques d'un joueur pour une clé `LobbyDb` séparée. */
export function packPodiumSkin(id, textures) {
  const cleanId = String(id ?? "").trim().slice(0, 64);
  if (!cleanId) return "";
  const cleanTex = sanitizeTextures(textures);
  if (Object.keys(cleanTex).length === 0) return "";
  try {
    return JSON.stringify([cleanId, cleanTex]);
  } catch (_) {
    return "";
  }
}

/** Désérialise `[id, textures]` depuis `LobbyDb`, ou `null`. */
export function unpackPodiumSkin(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length < 2) return null;
    const id = String(parsed[0] ?? "").trim();
    if (!id) return null;
    return { id, textures: sanitizeTextures(parsed[1]) };
  } catch (_) {
    return null;
  }
}
