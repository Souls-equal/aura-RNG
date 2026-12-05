/* Enveloppes défensives et journalisation dédupliquée.
 *
 * Dans Bloxd, une exception non attrapée dans `tick` peut couper l'exécution
 * ou noyer le chat. Chaque erreur distincte n'est journalisée qu'une fois.
 */

const seenErrors = new Set();

export function reportError(context, error) {
  const detail = error && error.message ? error.message : String(error);
  const key = context + "::" + detail;
  if (seenErrors.has(key)) return;
  if (seenErrors.size > 200) seenErrors.clear();
  seenErrors.add(key);
  try {
    api.log("[Aura RNG] " + context + " - " + detail);
  } catch (_) {}
}

export function resetErrorLog() {
  seenErrors.clear();
}

export function safeCall(context, fn, fallback) {
  try {
    return fn();
  } catch (error) {
    reportError(context, error);
    return fallback;
  }
}

export function hasApi(methodName) {
  return typeof api !== "undefined" && api !== null && typeof api[methodName] === "function";
}

export function getNow() {
  if (hasApi("now")) {
    try {
      const value = api.now();
      if (typeof value === "number" && Number.isFinite(value)) return value;
    } catch (_) {}
  }
  return Date.now();
}

export function isNearInterrupt() {
  if (hasApi("isNearInterrupt")) {
    try {
      return Boolean(api.isNearInterrupt());
    } catch (_) {}
  }
  return false;
}

export function getOnlinePlayers() {
  if (!hasApi("getPlayerIds")) return [];
  try {
    const ids = api.getPlayerIds();
    return Array.isArray(ids) ? ids : [];
  } catch (error) {
    reportError("getPlayerIds", error);
    return [];
  }
}

export function isPlayerInGame(playerId) {
  if (!playerId) return false;
  if (hasApi("playerIsInGame")) {
    try {
      return Boolean(api.playerIsInGame(playerId));
    } catch (_) {}
  }
  return getOnlinePlayers().includes(playerId);
}

export function isOwner(playerId) {
  if (!playerId) return false;
  try {
    const resolvedOwner =
      (typeof api !== "undefined" && api && api.ownerDbId) ||
      (typeof globalThis !== "undefined" && globalThis.ownerDbId) ||
      null;
    if (!resolvedOwner) return false;
    if (hasApi("getPlayerDbId")) {
      return api.getPlayerDbId(playerId) === resolvedOwner;
    }
  } catch (_) {}
  return false;
}
