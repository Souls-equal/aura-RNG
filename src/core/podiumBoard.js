/* Cœur pur des classements de podium par serveur (aucun appel à `api`).
 *
 * Directement inspiré de `christmas-party/src-v2/core/leaderboard.js`,
 * simplifié pour un stockage `LobbyDb` strictement par serveur (pas de
 * propagation inter-serveurs).
 *
 * Une entrée est un objet `{ id, name, score, label? }` :
 *   - `id`    : identifiant permanent (`api.getPlayerDbId`) pour dédupliquer ;
 *   - `name`  : pseudo du joueur (24 car. max) ;
 *   - `score` : entier strictement positif (`chance` d'aura ou `Coins`) ;
 *   - `label` : libellé optionnel (ex. nom exact de l'aura pour le podium aura).
 *
 * Format JSON compact en `LobbyDb` :
 *   - sans label : `[["db-1","Alice",5000]]`
 *   - avec label : `[["db-1","Alice",100000000,"Omniverse"]]`
 * (accepte aussi l'ancien format `[id, name, auraName, chance]` si présent).
 */

export const TOP_N = 10;

export function normalizeScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

export function normalizeName(value) {
  return String(value === undefined || value === null ? "" : value).trim().slice(0, 24);
}

export function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const id = String(entry.id === undefined || entry.id === null ? "" : entry.id).trim().slice(0, 64);
  const name = normalizeName(entry.name);
  if (!id || !name) return null;
  const score = normalizeScore(entry.score);
  const label = typeof entry.label === "string" ? entry.label.trim().slice(0, 32) : "";
  return label ? { id, name, score, label } : { id, name, score };
}

/** Tri décroissant par score, puis pseudo croissant (ordre stable). */
export function sortTop(entries) {
  return entries.slice().sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.name < b.name) return -1;
    if (a.name > b.name) return 1;
    return 0;
  });
}

function dedupeBest(list) {
  const byId = new Map();
  if (!Array.isArray(list)) return byId;
  for (let i = 0; i < list.length; i++) {
    const entry = normalizeEntry(list[i]);
    if (!entry || entry.score === 0) continue;
    const prev = byId.get(entry.id);
    if (!prev || entry.score >= prev.score) byId.set(entry.id, entry);
  }
  return byId;
}

/** Met à jour un classement en gardant toujours le MEILLEUR score du joueur (podium aura). */
export function upsertBest(top, candidate) {
  const byId = dedupeBest(top);
  const entry = normalizeEntry(candidate);
  if (entry && entry.score > 0) {
    const prev = byId.get(entry.id);
    if (!prev || entry.score >= prev.score) {
      byId.set(entry.id, entry);
    } else if (prev.name !== entry.name) {
      byId.set(entry.id, { ...prev, name: entry.name });
    }
  }
  return sortTop(Array.from(byId.values())).slice(0, TOP_N);
}

/** Met à jour un classement avec le score ACTUEL du joueur (podium plus riches).
 *  Un solde à 0 retire le joueur du classement. */
export function setScore(top, candidate) {
  const byId = dedupeBest(top);
  const entry = normalizeEntry(candidate);
  if (entry) {
    if (entry.score > 0) byId.set(entry.id, entry);
    else byId.delete(entry.id);
  }
  return sortTop(Array.from(byId.values())).slice(0, TOP_N);
}

/** Top -> chaîne JSON compacte pour `LobbyDb`. */
export function packTop(top) {
  const clean = sortTop(Array.from(dedupeBest(top).values())).slice(0, TOP_N);
  if (clean.length === 0) return "";
  return JSON.stringify(
    clean.map((e) => (e.label ? [e.id, e.name, e.score, e.label] : [e.id, e.name, e.score])),
  );
}

/** Chaîne `LobbyDb` -> top validé et trié (jamais d'exception). */
export function unpackTop(raw) {
  if (raw === null || raw === undefined || raw === "") return [];
  let parsed = null;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (_) {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const entries = [];
  for (let i = 0; i < parsed.length; i++) {
    const row = parsed[i];
    if (Array.isArray(row) && row.length >= 3) {
      // Tolère aussi l'ancien format [id, name, auraName, chance]
      if (row.length >= 4 && typeof row[2] === "string" && typeof row[3] === "number") {
        entries.push({ id: row[0], name: row[1], score: row[3], label: row[2] });
      } else {
        entries.push({ id: row[0], name: row[1], score: row[2], label: row[3] });
      }
    } else if (row && typeof row === "object") {
      entries.push(row);
    }
  }
  return sortTop(Array.from(dedupeBest(entries).values())).slice(0, TOP_N);
}
