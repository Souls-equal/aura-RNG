/* Lecture musicale ambiante en boucle par joueur.
 *
 * Inspiré de `Souls-equal/christmas-party` (`src-v2/game/music.js`) :
 *   - Dans Bloxd.io, l'option client `music` ne boucle PAS automatiquement.
 *   - Réécrire la même valeur sur `music` ne renvoie rien au client : il faut
 *     d'abord envoyer `null` sur un tick, puis réappliquer le nom de la piste
 *     au tick suivant (`stop` et `start` ne se produisent jamais dans le même tick).
 */

import { MUSIC_TRACKS } from "../config.js";
import { getNow, hasApi, reportError } from "../utils/safe.js";

const DEFAULT_VOLUME = 0.4;
const CHECK_MS = 5_000;

/** État par joueur : `{ track, phase: "playing" | "stop" | "start", due, nextAttempt }`. */
const active = new Map();
let nextCheck = 0;

function findTrack(trackId) {
  return MUSIC_TRACKS.find((entry) => entry.id === trackId) || MUSIC_TRACKS[0];
}

function readCurrentMusic(playerId) {
  if (!hasApi("getClientOption")) return { ok: false, value: undefined };
  try {
    return { ok: true, value: api.getClientOption(playerId, "music") };
  } catch (error) {
    reportError("music:read", error);
    return { ok: false, value: undefined };
  }
}

function startPlayback(playerId, state, now) {
  try {
    api.setClientOption(playerId, "music", state.track.song);
    api.setClientOption(playerId, "musicVolumeLevel", DEFAULT_VOLUME);
    state.phase = "playing";
    state.due = now + state.track.durationMs;
  } catch (error) {
    reportError("music:start", error);
    state.phase = "start";
    state.nextAttempt = now + CHECK_MS;
  }
}

function stopThenQueueStart(playerId, state, now) {
  try {
    // Stoppe d'abord (`null`) ; `startPlayback` sera exécuté au tick suivant.
    api.setClientOption(playerId, "music", null);
    state.phase = "start";
    state.nextAttempt = now;
  } catch (error) {
    reportError("music:stop", error);
    state.phase = "stop";
    state.nextAttempt = now + CHECK_MS;
  }
}

/** Applique la piste choisie par le joueur et active son bouclage automatique. */
export function applyMusicTrack(playerId, trackId, forceRestart = false) {
  if (!playerId || !hasApi("setClientOption")) return;
  const track = findTrack(trackId);

  if (!track.song || !track.durationMs) {
    active.delete(playerId);
    try {
      api.setClientOption(playerId, "music", null);
    } catch (error) {
      reportError("music:off", error);
    }
    return;
  }

  const now = getNow();
  const prev = active.get(playerId);
  const current = readCurrentMusic(playerId);
  const alreadySameSong = (current.ok && current.value === track.song) ||
    (!current.ok && prev && prev.track.song === track.song);

  const state = { track, phase: "", due: 0, nextAttempt: 0 };
  active.set(playerId, state);

  // Si la même piste est déjà posée côté client (fin de morceau inconnue au
  // rejoin/reload ou re-sélection explicite), on envoie `null` d'abord puis
  // on relance au tick suivant pour forcer le redémarrage audio côté client.
  if (alreadySameSong && (forceRestart || !prev || prev.phase !== "playing")) {
    stopThenQueueStart(playerId, state, now);
  } else {
    startPlayback(playerId, state, now);
  }
}

/** Synchronise la musique sauvegardée d'un joueur lors de sa connexion. */
export function syncPlayerMusicOnJoin(playerId, trackId) {
  active.delete(playerId);
  applyMusicTrack(playerId, trackId, true);
}

/** Oublie l'état musical d'un joueur qui quitte la partie. */
export function forgetPlayerMusic(playerId) {
  active.delete(playerId);
}

/** À appeler depuis `tick` : relance automatiquement chaque piste à sa fin. */
export function tickMusic() {
  if (active.size === 0 || !hasApi("setClientOption")) return;
  const now = getNow();
  const doScan = now >= nextCheck;

  let anyDue = false;
  for (const state of active.values()) {
    if (state.phase === "playing" ? now >= state.due : now >= state.nextAttempt) {
      anyDue = true;
      break;
    }
  }
  if (!doScan && !anyDue) return;

  // Traite d'abord les transitions pendantes (`stop` et `start` sur 2 ticks distincts).
  for (const [playerId, state] of active.entries()) {
    if (state.phase === "playing" && now >= state.due) {
      stopThenQueueStart(playerId, state, now);
    } else if (state.phase === "stop" && now >= state.nextAttempt) {
      stopThenQueueStart(playerId, state, now);
    } else if (state.phase === "start" && now >= state.nextAttempt) {
      startPlayback(playerId, state, now);
    }
  }

  if (!doScan) return;
  nextCheck = now + CHECK_MS;

  // Vérifie si l'option `music` d'un joueur actif a été modifiée de l'extérieur.
  for (const [playerId, state] of active.entries()) {
    if (state.phase !== "playing") continue;
    const current = readCurrentMusic(playerId);
    if (current.ok && current.value !== state.track.song) {
      startPlayback(playerId, state, now);
    }
  }
}
