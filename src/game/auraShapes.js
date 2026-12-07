/* Moteur de formes 3D d'auras — 80 formes animées + couches de rareté automatiques
 * + ornements Mesh (`HeadMesh` & doubles anneaux `ParticleEmitter`).
 *
 * Inspirations géométriques & rendu net : `EPICOO00000/Bloxd-Particle-studio`
 * (placement exact `pos1 === pos2`, faible dérive pour des sceaux/étoiles/épées
 * nets, courbes paramétriques spirographes, noeuds toriques, tesseract 3D,
 * horloge arcanique, lotus, chaînes entrelacées, ailes de séraphin, sphère
 * armillaire, papillon de Temple Fay, flocons hexagonaux, taijitu Yin-Yang).
 *
 * La taille d'une aura est STRICTEMENT automatique selon sa rareté
 * (`getAuraScale(aura)`, de 0.72x pour 1/2 jusqu'à 3.35x pour 1/100M).
 *
 * Toutes les textures utilisées appartiennent au registre officiel Bloxd
 * (`PARTICLES.md`). Les dégradés sont au format RGBA [0..255, 0..255, 0..255, 0..1].
 */

import { AURA_FX_CONFIG } from "../config.js";
import { getAuraScaleForChance } from "../data/auras.js";
import { getTierById } from "../data/tiers.js";
import { hasApi, isNearInterrupt, reportError } from "../utils/safe.js";

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const ZERO_GRAVITY = [0, 0, 0];
const DEFAULT_POINT_DIR1 = [-0.15, 0.55, -0.15];
const DEFAULT_POINT_DIR2 = [0.15, 1.0, 0.15];
const DEFAULT_POINT_GRAVITY = [0, 0.12, 0];
const DEFAULT_POINT_VEL_GRAD = [
  { timeFraction: 0, factor: 1.12, factor2: 1.2 },
  { timeFraction: 0.45, factor: 0.78, factor2: 0.92 },
  { timeFraction: 1, factor: 0.25, factor2: 0.42 },
];
const DEFAULT_CRISP_VEL_GRAD = [
  { timeFraction: 0, factor: 1.0, factor2: 1.0 },
  { timeFraction: 0.6, factor: 0.55, factor2: 0.55 },
  { timeFraction: 1, factor: 0.15, factor2: 0.15 },
];

function shouldAbortEmit(ctx) {
  if (ctx.aborted) return true;
  ctx.emits = (ctx.emits || 0) + 1;
  if (ctx.emits % 16 === 0 && isNearInterrupt()) {
    ctx.aborted = true;
    return true;
  }
  return false;
}

/** Suivi des entités Mesh `ParticleEmitter` persistantes (liste d'IDs par joueur). */
const playerEmitters = new Map();

/** Joueurs portant actuellement un ornement `BloxdBlock` sur `HeadMesh`. */
const attachedOrnaments = new Map();

/** Compteur de sous-frames par joueur pour entrelacer proprement les formes
 *  géométriques complexes (rendu dense & net sans pic d'appels API). */
const playerFrameCounters = new Map();

/** Calcule l'échelle 3D automatique d'une aura selon sa rareté. */
export function getAuraScale(aura) {
  if (!aura) return AURA_FX_CONFIG.minRarityScale;
  const raw = typeof aura.scale === "number" && Number.isFinite(aura.scale)
    ? aura.scale
    : getAuraScaleForChance(aura.chance);
  return Math.max(AURA_FX_CONFIG.minRarityScale, Math.min(AURA_FX_CONFIG.maxRarityScale, raw));
}

function rgba(rgb, a) {
  return [rgb[0], rgb[1], rgb[2], a];
}

/** Éclaircit une couleur RGB vers un cœur incandescent blanc pour un rendu lumineux HDR. */
function mixWhite(rgb, amount) {
  const f = Math.max(0, Math.min(1, amount));
  return [
    Math.min(255, Math.round(rgb[0] + (255 - rgb[0]) * f)),
    Math.min(255, Math.round(rgb[1] + (255 - rgb[1]) * f)),
    Math.min(255, Math.round(rgb[2] + (255 - rgb[2]) * f)),
  ];
}

/** Dégradé 5 paliers vif et net : plateau lumineux soutenu de `t=0` à `t=0.66`
 *  (indispensable pour que les traits entrelacés forment des lignes continues)
 *  suivi d'un fondu franc sans voile brumeux. */
function makeColorGradient(c1, c2, c3, peakAlpha = 0.98) {
  const hot1 = mixWhite(c1, 0.34);
  const hot2 = mixWhite(c2, 0.22);
  const peak = Math.min(1, peakAlpha);
  return [
    { timeFraction: 0.0, minColor: rgba(hot1, peak * 0.9), maxColor: rgba(hot1, 1.0) },
    { timeFraction: 0.22, minColor: rgba(hot1, peak * 0.98), maxColor: rgba(hot2, 1.0) },
    { timeFraction: 0.66, minColor: rgba(c2, peak * 0.9), maxColor: rgba(hot2, peak * 0.96) },
    { timeFraction: 0.88, minColor: rgba(c3, 0.32), maxColor: rgba(c3, 0.56) },
    { timeFraction: 1.0, minColor: rgba(c3, 0.0), maxColor: rgba(c3, 0.0) },
  ];
}

/** Dégradé « cœur étincelant » blanc-teinté pour les éclats, étoiles et halos. */
function makeCoreGradient(c1, c2) {
  const spark = mixWhite(c1, 0.68);
  const bloom = mixWhite(c2 || c1, 0.36);
  return [
    { timeFraction: 0.0, minColor: rgba(spark, 0.96), maxColor: rgba([255, 255, 255], 1.0) },
    { timeFraction: 0.42, minColor: rgba(bloom, 0.94), maxColor: rgba(spark, 1.0) },
    { timeFraction: 0.78, minColor: rgba(c1, 0.38), maxColor: rgba(bloom, 0.64) },
    { timeFraction: 1.0, minColor: rgba(c2 || c1, 0.0), maxColor: rgba(c2 || c1, 0.0) },
  ];
}

function makeSolidGradient(rgb, peakAlpha = 0.98) {
  const bright = mixWhite(rgb, 0.28);
  const peak = Math.min(1, peakAlpha);
  return [
    { timeFraction: 0.0, minColor: rgba(rgb, peak * 0.94), maxColor: rgba(bright, 1.0) },
    { timeFraction: 0.7, minColor: rgba(bright, peak * 0.94), maxColor: rgba(bright, peak) },
    { timeFraction: 1.0, minColor: rgba(rgb, 0.0), maxColor: rgba(rgb, 0.0) },
  ];
}

function hideDistFor(chance) {
  if (chance >= 20_000_000) return AURA_FX_CONFIG.sovereignHideDist;
  if (chance >= 100_000) return AURA_FX_CONFIG.divineHideDist;
  if (chance >= 5_000) return AURA_FX_CONFIG.mythicHideDist;
  if (chance >= 1_000) return AURA_FX_CONFIG.legendaryHideDist;
  if (chance >= 200) return AURA_FX_CONFIG.rareHideDist;
  return AURA_FX_CONFIG.baseHideDist;
}

/** Palette d'émission dynamique (pour effets organiques/fluides). */
function emitPoint(ctx, x, y, z, opts = {}) {
  if (shouldAbortEmit(ctx)) return;
  const jitter = opts.jitter ?? 0.032;
  const rawLife = Math.max(0.12, (opts.life ?? 0.44) * (ctx.lifeScale || 1));
  const life = ctx.maxFrameLife ? Math.min(ctx.maxFrameLife / 1.15, rawLife) : rawLife;
  const size = (opts.size ?? 0.24) * ctx.sizeScale * 0.98;
  const speed = opts.speed ?? 0.32;
  const dir1 = opts.dir1 || DEFAULT_POINT_DIR1;
  const dir2 = opts.dir2 || DEFAULT_POINT_DIR2;
  const gravity = opts.gravity || DEFAULT_POINT_GRAVITY;
  const texture = opts.texture || ctx.aura.particle;
  const blend = opts.blend ?? ctx.aura.blend;
  const rawCount = opts.count ?? 1;
  // Épaissit les éclats sans appel API supplémentaire (un peu plus dense quand l'aura grandit)
  const scaleBonus = !ctx.crowded && ctx.s >= 3.2 ? 1.25 : 1.0;
  const count = ctx.crowded
    ? rawCount
    : rawCount === 1
      ? (opts.single ? 1 : (ctx.s >= 2.8 ? 3 : 2))
      : Math.min(8, Math.round(rawCount * 1.4 * scaleBonus));
  const gradient = opts.gradient || ctx.gradient;

  api.playParticleEffect({
    dir1,
    dir2,
    pos1: [x - jitter, Math.max(ctx.py, y - jitter), z - jitter],
    pos2: [x + jitter, Math.max(ctx.py + 0.02, y + jitter), z + jitter],
    texture,
    minLifeTime: life * 0.8,
    maxLifeTime: life * 1.14,
    minEmitPower: speed * 0.48,
    maxEmitPower: speed * 0.95,
    minSize: size * 0.82,
    maxSize: size * 1.14,
    manualEmitCount: count,
    gravity,
    colorGradients: gradient,
    velocityGradients: opts.velGrad || DEFAULT_POINT_VEL_GRAD,
    blendMode: blend,
    hideDist: ctx.hideDist,
  });
}

/** Émission nette façon Bloxd-Particle-studio (`pos1 === pos2`, quasi-stationnaire)
 *  pour tracer des sceaux, étoiles, épées, spirographes et polyèdres au scalpel. */
function emitCrisp(ctx, x, y, z, opts = {}) {
  if (shouldAbortEmit(ctx)) return;
  const scaledLife = (opts.life ?? 0.5) * (ctx.lifeScale || 1);
  // Plancher de durée de vie pour que toutes les sous-frames entrelacées (2 à 4)
  // restent visibles en même temps et dessinent des lignes continues.
  const floorLife = ctx.minCrispLife || 0.1;
  const rawLife = Math.max(floorLife, scaledLife);
  const life = ctx.maxFrameLife ? Math.min(ctx.maxFrameLife / 1.07, rawLife) : rawLife;
  const crispScale = ctx.crispSizeScale || ctx.sizeScale;
  const size = (opts.size ?? 0.2) * crispScale * 0.96;
  const driftY = opts.driftY ?? 0.015;
  const texture = opts.texture || ctx.aura.particle;
  const blend = opts.blend ?? ctx.aura.blend;
  const gradient = opts.gradient || ctx.gradient;
  // Double particule superposée au point EXACT (zéro dispersion) sur les traits moyens/grands
  // pour des lignes beaucoup plus lumineuses et remarquables sans coût API supplémentaire.
  const count = opts.count ?? (!ctx.crowded && ctx.s >= 1.35 ? (ctx.s >= 4.2 ? 3 : 2) : 1);
  const p = [x, Math.max(ctx.py + 0.06, y), z];
  const isRising = driftY > 0.05;

  api.playParticleEffect({
    dir1: [0, driftY, 0],
    dir2: [0, driftY, 0],
    pos1: p,
    pos2: p,
    texture,
    minLifeTime: life * 0.94,
    maxLifeTime: life * 1.06,
    minEmitPower: isRising ? 0.1 : 0.003,
    maxEmitPower: isRising ? 0.18 : 0.01,
    minSize: size * 0.94,
    maxSize: size * 1.06,
    manualEmitCount: count,
    gravity: ZERO_GRAVITY,
    colorGradients: gradient,
    velocityGradients: DEFAULT_CRISP_VEL_GRAD,
    blendMode: blend,
    hideDist: ctx.hideDist,
  });
}

/** Calcule le nombre de pas adaptés à la taille de l'aura et à la longueur réelle du trait. */
function adaptLineSteps(ctx, baseSteps, length3d, maxCap = 12) {
  const base = Math.max(1, baseSteps);
  if (ctx.crowded) return base;
  const ld = ctx.lineDensity || 1;
  const byScale = Math.round(base * ld);
  // Espacement cible entre deux points sur une même frame (divisé par 2 grâce au
  // quinconce inter-frames !). Plus le segment est long (rareté OU Aura Size),
  // plus on ajoute de points pour garder un trait continu sans nuage.
  const spacing = 0.55 + Math.max(0, (ctx.s || 1) - 0.7) * 0.16;
  const byLen = length3d > 0 ? Math.ceil(length3d / spacing) : base;
  const multCap = base <= 2 ? Math.min(1.6, ld) : Math.min(2.05, ld * 1.15);
  const maxByBase = Math.max(base, Math.round(base * multCap));
  return Math.max(base, Math.min(maxCap, maxByBase, Math.max(byScale, byLen)));
}

/** Trace un segment net entre deux points 3D (densité adaptée à la taille + quinconce
 *  demi-pas inter-frames pour combler les intervalles et tracer un trait continu). */
function emitSegment(ctx, a, b, steps, opts = {}) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const n = opts.fixedSteps ? Math.max(1, steps) : adaptLineSteps(ctx, steps, len, 13);
  const start = opts.skipStart ? 1 : 0;
  const end = opts.includeEnd ? n : n - 1;
  const halfShift = opts.noStagger || n < 3 ? 0 : (((ctx.frame || 0) >> 1) & 1) * (0.48 / n);
  for (let i = start; i <= end; i++) {
    const isEndpoint = i === 0 || i === n;
    const f = isEndpoint ? i / n : Math.min(0.99, i / n + halfShift);
    emitCrisp(ctx, a[0] + dx * f, a[1] + dy * f, a[2] + dz * f, opts);
  }
}

/** Trace un arc de Bézier quadratique net `p0 -> p1 (contrôle) -> p2` (densité adaptée
 *  à la longueur de corde/contrôle + quinconce demi-pas inter-frames). */
function emitArc(ctx, p0, p1, p2, steps, opts = {}) {
  const l1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
  const l2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1], p2[2] - p1[2]);
  const approxLen = (l1 + l2) * 0.88;
  const n = opts.fixedSteps ? Math.max(2, steps) : Math.max(2, adaptLineSteps(ctx, steps, approxLen, 13));
  const start = opts.skipStart ? 1 : 0;
  const end = opts.includeEnd ? n : n - 1;
  const halfShift = opts.noStagger || n < 3 ? 0 : (((ctx.frame || 0) >> 1) & 1) * (0.48 / n);
  for (let i = start; i <= end; i++) {
    const isEndpoint = i === 0 || i === n;
    const t = isEndpoint ? i / n : Math.min(0.99, i / n + halfShift);
    const u = 1 - t;
    const x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
    const y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
    const z = u * u * p0[2] + 2 * u * t * p1[2] + t * t * p2[2];
    emitCrisp(ctx, x, Math.max(ctx.py + 0.12, y), z, opts);
  }
}

/** Adapte le nombre total de points d'un anneau selon son vrai rayon (évite le double-scaling
 *  quand l'appelant a déjà utilisé `scaledCount`). */
function adaptRingPoints(ctx, radius, totalPoints, stride) {
  const base = Math.max(4, totalPoints);
  if (ctx.crowded) return base;
  const circ = TAU * Math.abs(radius);
  const ld = ctx.lineDensity || 1;
  const targetSpacing = 0.56 + Math.max(0, (ctx.s || 1) - 0.7) * 0.16;
  const desired = Math.ceil(circ / targetSpacing);
  const maxPerFrame = Math.min(16, Math.max(Math.ceil(base / stride) + 1, Math.round((base / stride) * Math.min(1.65, ld))));
  return Math.max(base, Math.min(maxPerFrame * stride, desired));
}

/** Trace un cercle horizontal net (densité adaptée au rayon + quinconce entre cycles). */
function emitFlatRing(ctx, radius, y, totalPoints, rot, opts = {}) {
  const stride = opts.stride ?? 1;
  const n = adaptRingPoints(ctx, radius, totalPoints, stride);
  const phase = (opts.phase ?? 0) % stride;
  const cycle = Math.floor((ctx.frame || 0) / Math.max(1, stride));
  const subAngle = opts.noStagger ? 0 : ((cycle & 1) * 0.5) * (TAU / n);
  for (let i = phase; i < n; i += stride) {
    const a = (i / n) * TAU + rot + subAngle;
    emitCrisp(ctx, ctx.px + Math.cos(a) * radius, ctx.py + y, ctx.pz + Math.sin(a) * radius, opts);
  }
}

/** Trace un anneau incliné 3D (`yaw`, `pitch`, `spin`) avec garde-fou sol et quinconce. */
function emitTiltedRing(ctx, radius, cy, totalPoints, yaw, pitch, spin, opts = {}) {
  const stride = opts.stride ?? 1;
  const n = adaptRingPoints(ctx, radius, totalPoints, stride);
  const phase = (opts.phase ?? 0) % stride;
  const cycle = Math.floor((ctx.frame || 0) / Math.max(1, stride));
  const subAngle = opts.noStagger ? 0 : ((cycle & 1) * 0.5) * (TAU / n);
  for (let i = phase; i < n; i += stride) {
    const a = (i / n) * TAU + spin + subAngle;
    const [rx, ry, rz] = rotYX(Math.cos(a) * radius, 0, Math.sin(a) * radius, yaw, pitch);
    emitCrisp(ctx, ctx.px + rx, Math.max(ctx.py + 0.14, cy + ry), ctx.pz + rz, opts);
  }
}

/** Trace une étoile géométrique nette `{points/step}` au sol (pentagramme 5/2,
 *  hexagramme 6/2, heptagramme 7/2 ou 7/3, etc.) avec entrelacement par arête. */
function emitStarSeal(ctx, radius, points, step, y, rot, ptsPerEdge, opts = {}) {
  const edgeStride = opts.edgeStride ?? 1;
  const edgePhase = (opts.edgePhase ?? 0) % edgeStride;
  for (let i = edgePhase; i < points; i += edgeStride) {
    const a1 = (i / points) * TAU + rot;
    const a2 = ((i + step) / points) * TAU + rot;
    const p1 = [ctx.px + Math.cos(a1) * radius, ctx.py + y, ctx.pz + Math.sin(a1) * radius];
    const p2 = [ctx.px + Math.cos(a2) * radius, ctx.py + y, ctx.pz + Math.sin(a2) * radius];
    emitSegment(ctx, p1, p2, ptsPerEdge, opts);
  }
}

/** Trace un anneau tressé double brin (`twisted-ring` de Bloxd-Particle-studio). */
function emitTwistedRing(ctx, radius, amp, twists, y, totalPoints, rot, opts = {}) {
  const stride = opts.stride ?? 1;
  const n = adaptRingPoints(ctx, radius, totalPoints, stride);
  const phase = (opts.phase ?? 0) % stride;
  const strand = opts.strand ?? 0;
  for (let i = phase; i < n; i += stride) {
    const a = (i / n) * TAU + rot;
    const b = twists * (i / n) * TAU + Math.PI * strand;
    const r = radius + amp * Math.cos(b);
    const vy = amp * Math.sin(b);
    emitCrisp(ctx, ctx.px + Math.cos(a) * r, ctx.py + y + vy, ctx.pz + Math.sin(a) * r, opts);
  }
}

/** Rotation 3D d'un point local `[x, y, z]` autour de Y (yaw) et X (pitch). */
function rotYX(x, y, z, yaw, pitch = 0) {
  let y1 = y;
  let z1 = z;
  if (pitch !== 0) {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    y1 = y * cp - z * sp;
    z1 = y * sp + z * cp;
  }
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  return [x * cy + z1 * sy, y1, -x * sy + z1 * cy];
}

/** Vecteur horizontal orienté d'après le regard du joueur (pour ailes & papillon). */
function getPlayerBasis(playerId, fallbackYaw) {
  let fx = Math.sin(fallbackYaw);
  let fz = Math.cos(fallbackYaw);
  if (hasApi("getPlayerFacingInfo")) {
    try {
      const info = api.getPlayerFacingInfo(playerId);
      const dir = info?.camPos && info?.dir ? info.dir : info?.direction || info?.dir;
      if (Array.isArray(dir) && dir.length >= 3) {
        const len = Math.hypot(dir[0], dir[2]);
        if (len > 0.05) {
          fx = dir[0] / len;
          fz = dir[2] / len;
        }
      }
    } catch {
      // Fallback rotation douce
    }
  }
  return { fx, fz, rx: -fz, rz: fx };
}

function scaledCount(base, density, min = 2) {
  return Math.max(min, Math.round(base * density));
}

// =========================================================================
// 80 FORMES 3D ANIMÉES (22 historiques + 14 géométriques + 24 spéciales + 20 sculpturales)
// =========================================================================

const SHAPES = {
  groundRing(ctx) {
    const r = 1.05 * ctx.s;
    const n = scaledCount(10, ctx.density, 5);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + ctx.t * 1.4;
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + 0.14, ctx.pz + Math.sin(a) * r, {
        size: 0.21,
        life: 0.42,
        speed: 0.28,
        dir1: [0, 0.6, 0],
        dir2: [0, 1.0, 0],
      });
    }
  },

  risingOrbit(ctx) {
    const r = 0.95 * ctx.s;
    const n = scaledCount(8, ctx.density, 4);
    for (let i = 0; i < n; i++) {
      const phase = (ctx.t * 0.85 + i / n) % 1;
      const a = phase * TAU * 1.5 + i * 0.9;
      const y = 0.15 + phase * (1.85 + 0.35 * ctx.s);
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
        size: 0.22,
        life: 0.48,
        speed: 0.3,
        texture: i % 3 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
      });
    }
  },

  doubleHelix(ctx) {
    const r = 0.86 * ctx.s;
    const steps = scaledCount(6, ctx.density, 3);
    const height = 2.0 + 0.4 * ctx.s;
    for (let strand = 0; strand < 2; strand++) {
      const offset = strand * Math.PI;
      for (let i = 0; i < steps; i++) {
        const f = ((i / steps) + ctx.t * 0.45) % 1;
        const a = f * TAU * 2.0 + offset + ctx.t * 1.8;
        const y = 0.15 + f * height;
        emitCrisp(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
          size: 0.2,
          life: 0.42,
          driftY: 0.08,
          texture: strand === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
          gradient: strand === 0 ? ctx.gradient : ctx.altGradient,
        });
      }
    }
  },

  tripleHelix(ctx) {
    const r = 0.96 * ctx.s;
    const steps = scaledCount(5, ctx.density, 3);
    const height = 2.15 + 0.48 * ctx.s;
    for (let strand = 0; strand < 3; strand++) {
      const offset = (strand * TAU) / 3;
      for (let i = 0; i < steps; i++) {
        const f = ((i / steps) + ctx.t * 0.5) % 1;
        const a = f * TAU * 2.2 + offset + ctx.t * 2.2;
        const y = 0.15 + f * height;
        emitCrisp(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
          size: 0.21,
          life: 0.44,
          driftY: 0.06,
          texture: strand === 2 ? ctx.aura.accentParticle : ctx.aura.particle,
          gradient: strand === 1 ? ctx.altGradient : strand === 2 ? ctx.accentGradient : ctx.gradient,
        });
      }
    }
  },

  vortex(ctx) {
    const n = scaledCount(13, ctx.density, 6);
    const height = 2.1 + 0.45 * ctx.s;
    for (let i = 0; i < n; i++) {
      const f = ((i / n) + ctx.t * 0.65) % 1;
      const r = (0.35 + f * 1.15) * ctx.s;
      const a = f * TAU * 3.0 + ctx.t * 3.2;
      const y = 0.1 + f * height;
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
        size: 0.16 + f * 0.14,
        life: 0.36,
        speed: 0.42,
        dir1: [-Math.sin(a) * 0.7, 0.7, Math.cos(a) * 0.7],
        dir2: [-Math.sin(a), 1.1, Math.cos(a)],
      });
    }
  },

  haloCrown(ctx) {
    const crownR = 0.62 * ctx.s;
    const crownY = 2.18 + 0.12 * ctx.s + Math.sin(ctx.t * 2.2) * 0.08;
    const n = scaledCount(12, ctx.density, 6);
    emitFlatRing(ctx, crownR, crownY, n, ctx.t * 1.5, {
      size: 0.18,
      life: 0.42,
      texture: ctx.aura.particle,
    });
    const peaks = 6;
    for (let i = 0; i < peaks; i++) {
      const a = (i / peaks) * TAU + ctx.t * 1.5;
      emitCrisp(ctx, ctx.px + Math.cos(a) * crownR, ctx.py + crownY + 0.24 * ctx.s, ctx.pz + Math.sin(a) * crownR, {
        size: 0.16,
        life: 0.38,
        texture: ctx.aura.accentParticle,
        gradient: ctx.altGradient,
      });
    }
    const baseN = scaledCount(6, ctx.density, 4);
    emitFlatRing(ctx, 1.02 * ctx.s, 0.12, baseN, -ctx.t * 1.0, {
      size: 0.19,
      life: 0.42,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
  },

  angelWings(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.6);
    const flap = Math.sin(ctx.t * 3.1) * 0.22;
    const span = 1.68 * ctx.s;
    const featherCount = scaledCount(8, ctx.density, 4);
    for (const side of [-1, 1]) {
      for (let i = 1; i <= featherCount; i++) {
        const u = i / featherCount;
        const arch = Math.sin(u * Math.PI * 0.85) * (0.95 + 0.35 * (1 - u)) * ctx.s;
        const spread = (0.3 + u * span);
        const back = -(0.36 + u * 0.48 + Math.sin(u * Math.PI) * flap) * ctx.s;
        const x = ctx.px + basis.rx * (side * spread) + basis.fx * back;
        const z = ctx.pz + basis.rz * (side * spread) + basis.fz * back;
        const yUpper = ctx.py + 1.08 + arch;
        emitCrisp(ctx, x, yUpper, z, {
          size: 0.24 * (1.15 - u * 0.32),
          life: 0.44,
          driftY: 0.03,
        });
        if (i % 2 === 0) {
          emitCrisp(ctx, x, Math.max(ctx.py + 0.14, yUpper - (0.34 + u * 0.34) * ctx.s), z, {
            size: 0.18,
            life: 0.4,
            texture: ctx.aura.accentParticle,
            gradient: ctx.altGradient,
          });
        }
      }
    }
  },

  demonWings(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.5);
    const flap = Math.sin(ctx.t * 3.6) * 0.28;
    const span = 1.78 * ctx.s;
    const count = scaledCount(8, ctx.density, 4);
    for (const side of [-1, 1]) {
      for (let i = 1; i <= count; i++) {
        const u = i / count;
        const ridge = (u < 0.45 ? u * 2.1 : 0.94 - (u - 0.45) * 1.15) * ctx.s;
        const hornDip = i % 3 === 0 ? -0.34 * ctx.s : 0;
        const spread = 0.28 + u * span;
        const back = -(0.34 + u * 0.44 + flap * u) * ctx.s;
        const x = ctx.px + basis.rx * (side * spread) + basis.fx * back;
        const z = ctx.pz + basis.rz * (side * spread) + basis.fz * back;
        const y = Math.max(ctx.py + 0.14, ctx.py + 1.05 + ridge + hornDip);
        emitCrisp(ctx, x, y, z, {
          size: 0.22,
          life: 0.42,
          texture: i % 3 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
          gradient: i % 3 === 0 ? ctx.altGradient : ctx.gradient,
        });
      }
    }
  },

  phoenixWings(ctx) {
    SHAPES.angelWings(ctx);
    const embers = scaledCount(8, ctx.density, 4);
    for (let i = 0; i < embers; i++) {
      const a = ctx.t * 2.4 + (i / embers) * TAU;
      const r = (0.55 + ((i * 0.37) % 1) * 0.95) * ctx.s;
      const y = 0.2 + ((ctx.t * 1.1 + i / embers) % 1) * (2.2 + 0.35 * ctx.s);
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
        size: 0.21,
        life: 0.42,
        speed: 0.65,
        texture: ctx.aura.accentParticle,
        gradient: ctx.altGradient,
        gravity: [0, 0.35, 0],
      });
    }
  },

  runeCircle(ctx) {
    const outerR = 1.38 * ctx.s;
    const rot = ctx.t * 0.72;
    const ringN = scaledCount(16, ctx.density, 8);
    emitFlatRing(ctx, outerR, 0.1, ringN, rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.17,
      life: 0.48,
    });
    // Pentagramme net {5/2}
    emitStarSeal(ctx, outerR * 0.92, 5, 2, 0.12, -rot * 1.15, scaledCount(4, ctx.density, 2), {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.17,
      life: 0.48,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    // 5 sommets lumineux qui s'élèvent
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU - rot * 1.15;
      emitPoint(ctx, ctx.px + Math.cos(a) * outerR, ctx.py + 0.16, ctx.pz + Math.sin(a) * outerR, {
        size: 0.19,
        life: 0.44,
        speed: 0.55,
        dir1: [0, 1, 0],
        dir2: [0, 1.3, 0],
        texture: ctx.aura.accentParticle,
      });
    }
  },

  orbitalSpheres(ctx) {
    const spheres = scaledCount(3, ctx.density, 2);
    const orbitR = 1.2 * ctx.s;
    const baseY = Math.max(1.15, 0.35 + orbitR * Math.sin(0.62) * 0.72);
    for (let s = 0; s < spheres; s++) {
      const baseA = ctx.t * (1.55 + s * 0.25) + (s * TAU) / spheres;
      const tilt = (s - 1) * 0.62;
      const ox = Math.cos(baseA) * orbitR;
      const oy = baseY + Math.sin(baseA) * Math.sin(tilt) * orbitR * 0.72;
      const oz = Math.sin(baseA) * Math.cos(tilt) * orbitR;
      emitPoint(ctx, ctx.px + ox, ctx.py + oy, ctx.pz + oz, {
        size: 0.34,
        life: 0.3,
        speed: 0.1,
        jitter: 0.05,
        count: 2,
        texture: s % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
      });
      const tailA = baseA - 0.32;
      emitCrisp(
        ctx,
        ctx.px + Math.cos(tailA) * orbitR,
        ctx.py + baseY + Math.sin(tailA) * Math.sin(tilt) * orbitR * 0.72,
        ctx.pz + Math.sin(tailA) * Math.cos(tilt) * orbitR,
        { size: 0.19, life: 0.4, gradient: ctx.altGradient },
      );
    }
  },

  lightningStorm(ctx) {
    const bolts = scaledCount(3, ctx.density, 2);
    const segs = 4;
    const height = 2.4 + 0.45 * ctx.s;
    for (let b = 0; b < bolts; b++) {
      const baseA = ctx.t * 3.8 + (b * TAU) / bolts;
      const r = (0.72 + ((b * 0.27) % 0.45)) * ctx.s;
      let bx = ctx.px + Math.cos(baseA) * r;
      let bz = ctx.pz + Math.sin(baseA) * r;
      for (let i = 0; i < segs; i++) {
        const y = ctx.py + 0.2 + (i / (segs - 1)) * height;
        const jx = (Math.sin(ctx.t * 21 + i * 7 + b * 13) * 0.24) * ctx.s;
        const jz = (Math.cos(ctx.t * 19 + i * 11 + b * 5) * 0.24) * ctx.s;
        emitCrisp(ctx, bx + jx, y, bz + jz, {
          size: 0.21,
          life: 0.24,
          texture: i % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
          gradient: i % 2 === 0 ? ctx.gradient : ctx.altGradient,
        });
        bx += jx * 0.25;
        bz += jz * 0.25;
      }
    }
  },

  rainCanopy(ctx) {
    const r = 1.2 * ctx.s;
    const cloudY = ctx.py + 2.55 + 0.2 * ctx.s;
    const cloudPts = scaledCount(6, ctx.density, 3);
    for (let i = 0; i < cloudPts; i++) {
      const a = (i / cloudPts) * TAU + ctx.t * 0.6;
      const rr = r * (0.4 + 0.6 * ((i * 0.61) % 1));
      emitPoint(ctx, ctx.px + Math.cos(a) * rr, cloudY, ctx.pz + Math.sin(a) * rr, {
        size: 0.36,
        life: 0.62,
        speed: 0.08,
        jitter: 0.14,
        gravity: [0, 0, 0],
        texture: ctx.aura.accentParticle,
      });
    }
    const drops = scaledCount(6, ctx.density, 3);
    for (let i = 0; i < drops; i++) {
      const a = ctx.t * 2.1 + i * 1.9;
      const rr = r * ((i + 0.5) / drops);
      emitPoint(ctx, ctx.px + Math.cos(a) * rr, cloudY - 0.15, ctx.pz + Math.sin(a) * rr, {
        size: 0.16,
        life: 0.62,
        speed: 1.5,
        dir1: [0, -1, 0],
        dir2: [0, -1.2, 0],
        gravity: [0, -2.5, 0],
      });
    }
  },

  flamePillar(ctx) {
    const n = scaledCount(12, ctx.density, 6);
    const height = 1.9 + 0.4 * ctx.s;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + ctx.t * 2.4;
      const layer = (i % 3) / 2;
      const r = (0.48 + (1 - layer) * 0.54) * ctx.s;
      const y = 0.15 + layer * height * 0.62;
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
        size: 0.25 + (1 - layer) * 0.08,
        life: 0.45,
        speed: 1.25,
        dir1: [-0.08, 1.0, -0.08],
        dir2: [0.08, 1.4, 0.08],
        gravity: [0, 0.45, 0],
        texture: i % 3 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
      });
    }
  },

  blackHole(ctx) {
    const discN = scaledCount(14, ctx.density, 7);
    const outerR = 1.5 * ctx.s;
    const tilt = 0.34;
    const cy = ctx.py + Math.max(1.05, 0.3 + outerR * tilt);
    for (let i = 0; i < discN; i++) {
      const a = (i / discN) * TAU + ctx.t * 2.9;
      const r = outerR * (0.45 + 0.55 * (i % 2 === 0 ? 1 : 0.72));
      const x = ctx.px + Math.cos(a) * r;
      const z = ctx.pz + Math.sin(a) * r;
      const y = cy + Math.sin(a) * r * tilt;
      emitPoint(ctx, x, y, z, {
        size: 0.2,
        life: 0.36,
        speed: 0.68,
        dir1: [(ctx.px - x) * 0.8, (cy - y) * 0.8, (ctx.pz - z) * 0.8],
        dir2: [(ctx.px - x) * 1.1, (cy - y) * 1.1, (ctx.pz - z) * 1.1],
        gravity: [0, 0, 0],
        texture: i % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: i % 2 === 0 ? ctx.gradient : ctx.altGradient,
      });
    }
    emitPoint(ctx, ctx.px, cy, ctx.pz, {
      size: 0.42,
      life: 0.28,
      speed: 0.05,
      gravity: [0, 0, 0],
      texture: ctx.aura.accentParticle,
      gradient: ctx.accentGradient,
    });
  },

  crystalCage(ctx) {
    const r = 1.18 * ctx.s;
    const rot = ctx.t * 0.85;
    const midY = ctx.py + 1.15;
    const top = [ctx.px, midY + 1.25 * ctx.s * 0.78, ctx.pz];
    const bot = [ctx.px, Math.max(ctx.py + 0.08, midY - 1.05 * ctx.s * 0.68), ctx.pz];
    const sides = 4;
    const verts = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * TAU + rot;
      verts.push([ctx.px + Math.cos(a) * r, midY, ctx.pz + Math.sin(a) * r]);
    }
    const stride = 2;
    const phase = ctx.frame % stride;
    for (let i = phase; i < sides; i += stride) {
      const v = verts[i];
      const next = verts[(i + 1) % sides];
      emitSegment(ctx, top, v, 3, { size: 0.17, life: 0.46 });
      emitSegment(ctx, bot, v, 3, { size: 0.17, life: 0.46, gradient: ctx.altGradient });
      emitSegment(ctx, v, next, 3, { size: 0.18, life: 0.46, texture: ctx.aura.accentParticle });
    }
  },

  shockwavePulse(ctx) {
    const pulse = (ctx.t * 1.15) % 1;
    const r = (0.3 + pulse * 1.68) * ctx.s;
    const n = scaledCount(14, ctx.density, 7);
    emitFlatRing(ctx, r, 0.16 + Math.sin(pulse * Math.PI) * 0.25, n, ctx.t * 0.5, {
      size: 0.24 * (1 - pulse * 0.45),
      life: 0.34,
      texture: pulse > 0.65 ? ctx.aura.accentParticle : ctx.aura.particle,
    });
    const pulse2 = (pulse + 0.5) % 1;
    const r2 = (0.3 + pulse2 * 1.68) * ctx.s;
    emitFlatRing(ctx, r2, 0.16, Math.max(6, Math.floor(n / 2)), -ctx.t * 0.4, {
      size: 0.18 * (1 - pulse2 * 0.4),
      life: 0.32,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
  },

  starburst(ctx) {
    const rays = scaledCount(8, ctx.density, 4);
    const r = 1.48 * ctx.s;
    const cy = ctx.py + Math.max(1.2, 0.3 + r * Math.sin(0.55));
    const start = ctx.frame % 2;
    for (let i = start; i < rays; i += 2) {
      const a = (i / rays) * TAU + ctx.t * 0.9;
      const elev = Math.sin(ctx.t * 1.4 + i * 1.3) * 0.55;
      const dx = Math.cos(a) * Math.cos(elev);
      const dy = Math.sin(elev);
      const dz = Math.sin(a) * Math.cos(elev);
      emitSegment(
        ctx,
        [ctx.px + dx * 0.25, cy + dy * 0.25, ctx.pz + dz * 0.25],
        [ctx.px + dx * r, cy + dy * r, ctx.pz + dz * r],
        4,
        {
          size: 0.2,
          life: 0.44,
          texture: i % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
          gradient: i % 2 === 0 ? ctx.gradient : ctx.altGradient,
        },
      );
    }
    emitPoint(ctx, ctx.px, cy, ctx.pz, { size: 0.34, life: 0.3, speed: 0.08, texture: ctx.aura.accentParticle });
  },

  petalSwirl(ctx) {
    const n = scaledCount(10, ctx.density, 5);
    for (let i = 0; i < n; i++) {
      const a = ctx.t * 1.6 + (i / n) * TAU;
      const r = (0.68 + Math.sin(ctx.t * 2.1 + i * 1.4) * 0.42) * ctx.s;
      const y = 0.25 + ((ctx.t * 0.45 + i / n) % 1) * (1.85 + 0.25 * ctx.s);
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
        size: 0.22,
        life: 0.58,
        speed: 0.26,
        dir1: [-Math.sin(a) * 0.4, 0.35, Math.cos(a) * 0.4],
        dir2: [-Math.sin(a) * 0.7, 0.65, Math.cos(a) * 0.7],
        gravity: [0, -0.08, 0],
        texture: i % 3 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
      });
    }
  },

  cosmicGalaxy(ctx) {
    const arms = 3;
    const ptsPerArm = scaledCount(5, ctx.density, 3);
    const maxR = 1.65 * ctx.s;
    for (let arm = 0; arm < arms; arm++) {
      const baseA = (arm * TAU) / arms + ctx.t * 1.1;
      for (let i = 1; i <= ptsPerArm; i++) {
        const f = i / ptsPerArm;
        const r = f * maxR;
        const a = baseA + f * 2.45;
        const y = 0.22 + Math.sin(a * 2 + ctx.t) * 0.24 * f + (1 - f) * 0.62;
        emitCrisp(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
          size: 0.16 + (1 - f) * 0.14,
          life: 0.46,
          texture: i === ptsPerArm ? ctx.aura.accentParticle : ctx.aura.particle,
          gradient: arm === 0 ? ctx.gradient : arm === 1 ? ctx.altGradient : ctx.accentGradient,
        });
      }
    }
  },

  divineCross(ctx) {
    const rot = ctx.t * 0.62;
    const beamH = 2.6 + 1.45 * ctx.s;
    const span = 1.45 * ctx.s;
    const barY = ctx.py + beamH * 0.64;
    const vSteps = scaledCount(6, ctx.density, 4);
    emitSegment(ctx, [ctx.px, ctx.py + 0.2, ctx.pz], [ctx.px, ctx.py + beamH, ctx.pz], vSteps, {
      includeEnd: true,
      size: 0.22,
      life: 0.46,
    });
    const dx = Math.cos(rot) * span;
    const dz = Math.sin(rot) * span;
    emitSegment(ctx, [ctx.px - dx, barY, ctx.pz - dz], [ctx.px + dx, barY, ctx.pz + dz], scaledCount(6, ctx.density, 4), {
      includeEnd: true,
      size: 0.2,
      life: 0.46,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    emitFlatRing(ctx, 1.32 * ctx.s, 0.12, scaledCount(12, ctx.density, 6), -rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.48,
      gradient: ctx.altGradient,
    });
  },

  infinityLemniscate(ctx) {
    const aScale = 1.48 * ctx.s;
    const n = scaledCount(20, ctx.density, 10);
    const rot = ctx.t * 0.55;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    for (let i = ctx.frame % 2; i < n; i += 2) {
      const th = (i / n) * TAU + ctx.t * 1.1;
      const denom = 1 + Math.sin(th) * Math.sin(th);
      const lx = (aScale * Math.cos(th)) / denom;
      const lz = (aScale * Math.sin(th) * Math.cos(th)) / denom;
      const wx = ctx.px + lx * cr - lz * sr;
      const wz = ctx.pz + lx * sr + lz * cr;
      const wy = Math.max(ctx.py + 0.14, ctx.py + 1.2 + Math.sin(th * 2 + ctx.t) * 0.28 * ctx.s * 0.65);
      emitCrisp(ctx, wx, wy, wz, {
        size: 0.21,
        life: 0.48,
        texture: i % 4 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: i % 2 === 0 ? ctx.gradient : ctx.altGradient,
      });
    }
    emitFlatRing(ctx, 1.15 * ctx.s, 0.12, scaledCount(10, ctx.density, 6), -rot * 1.3, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.46,
      texture: ctx.aura.accentParticle,
      gradient: ctx.accentGradient,
    });
  },

  // =========================================================================
  // 14 NOUVELLES FORMES GÉOMÉTRIQUES AVANCÉES (inspirées Bloxd-Particle-studio)
  // =========================================================================

  /** 23. Double cercle + étoile de Salomon 6 branches nette + 6 piliers d'autel. */
  hexagramSeal(ctx) {
    const r = 1.48 * ctx.s;
    const rot = ctx.t * 0.55;
    const ringPts = scaledCount(24, ctx.density, 12);
    emitFlatRing(ctx, r, 0.1, ringPts, rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.17,
      life: 0.5,
    });
    emitFlatRing(ctx, r * 0.78, 0.1, Math.max(10, Math.floor(ringPts * 0.75)), -rot, {
      stride: 3,
      phase: ctx.frame,
      size: 0.14,
      life: 0.5,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    // Deux triangles équilatéraux inversés ({6/2}) entrelacés sur 2 frames
    const tri = ctx.frame % 2;
    const triRot = rot * 0.8 + tri * (Math.PI / 3);
    const ptsEdge = scaledCount(5, ctx.density, 3);
    for (let i = 0; i < 3; i++) {
      const a1 = (i / 3) * TAU + triRot;
      const a2 = ((i + 1) / 3) * TAU + triRot;
      emitSegment(
        ctx,
        [ctx.px + Math.cos(a1) * r * 0.96, ctx.py + 0.13, ctx.pz + Math.sin(a1) * r * 0.96],
        [ctx.px + Math.cos(a2) * r * 0.96, ctx.py + 0.13, ctx.pz + Math.sin(a2) * r * 0.96],
        ptsEdge,
        {
          size: 0.17,
          life: 0.5,
          texture: tri === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
          gradient: tri === 0 ? ctx.gradient : ctx.altGradient,
        },
      );
    }
    // 2 sommets scintillants montants par frame
    for (let k = 0; k < 2; k++) {
      const idx = (ctx.frame * 2 + k) % 6;
      const a = (idx / 6) * TAU + rot * 0.8;
      emitPoint(ctx, ctx.px + Math.cos(a) * r, ctx.py + 0.18, ctx.pz + Math.sin(a) * r, {
        size: 0.2,
        life: 0.52,
        speed: 0.85,
        dir1: [0, 1.0, 0],
        dir2: [0, 1.4, 0],
        texture: ctx.aura.accentParticle,
        gradient: ctx.accentGradient,
      });
    }
  },

  /** 24. Rosace spirographe mathématique (hypotrochoïde `shapes-spiro.js`). */
  spirographMandala(ctx) {
    const big = 5;
    const small = 3;
    const arm = big - small;
    const reach = 2.55;
    const norm = (arm + reach);
    const radius = 1.56 * ctx.s;
    const total = scaledCount(42, ctx.density, 21);
    const stride = 3;
    const phase = ctx.frame % stride;
    const rot = ctx.t * 0.45;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    // 3 tours (`small` = 3) ferment la courbe complète
    for (let i = phase; i < total; i += stride) {
      const th = (i / total) * TAU * small;
      const k = (arm / small) * th;
      const lx = ((arm * Math.cos(th) + reach * Math.cos(k)) / norm) * radius;
      const lz = ((arm * Math.sin(th) - reach * Math.sin(k)) / norm) * radius;
      const wx = ctx.px + lx * cr - lz * sr;
      const wz = ctx.pz + lx * sr + lz * cr;
      const waveY = 0.14 + Math.abs(Math.sin(th * 0.5 + ctx.t)) * 0.16;
      emitCrisp(ctx, wx, ctx.py + waveY, wz, {
        size: 0.17,
        life: 0.56,
        texture: i % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: i % 3 === 0 ? ctx.gradient : i % 3 === 1 ? ctx.altGradient : ctx.accentGradient,
      });
    }
    // Anneau fin surélevé en contre-rotation
    emitFlatRing(ctx, radius * 0.56, 1.35 + Math.sin(ctx.t * 1.8) * 0.18, scaledCount(12, ctx.density, 6), -rot * 2.0, {
      stride: 2,
      phase: ctx.frame,
      size: 0.15,
      life: 0.46,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
  },

  /** 25. Noeud torique 3D `(p=3, q=5)` en rotation (`shapes-geo.js`). */
  torusKnot(ctx) {
    const p = 3;
    const q = 5;
    const major = 1.15 * ctx.s;
    const minor = 0.48 * ctx.s;
    const cy = ctx.py + Math.max(1.35, 0.4 + major * 0.96);
    const total = scaledCount(36, ctx.density, 18);
    const stride = 2;
    const yaw = ctx.t * 0.72;
    const pitch = Math.sin(ctx.t * 0.55) * 0.42;
    for (let i = ctx.frame % stride; i < total; i += stride) {
      const th = (i / total) * TAU + ctx.t * 0.35;
      const rr = major + minor * Math.cos(q * th);
      const lx = rr * Math.cos(p * th);
      const ly = minor * Math.sin(q * th) * 1.45;
      const lz = rr * Math.sin(p * th);
      const [rx, ry, rz] = rotYX(lx, ly, lz, yaw, pitch);
      emitCrisp(ctx, ctx.px + rx, cy + ry, ctx.pz + rz, {
        size: 0.18,
        life: 0.48,
        texture: i % 3 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: i % 2 === 0 ? ctx.gradient : ctx.altGradient,
      });
    }
  },

  /** 26. Tesseract / hypercube 3D (cube imbriqué + 8 arêtes diagonales). */
  tesseractCage(ctx) {
    const outer = 1.18 * ctx.s;
    const pulse = 0.48 + Math.sin(ctx.t * 1.7) * 0.08;
    const inner = outer * pulse;
    const cy = ctx.py + Math.max(1.3, 0.35 + outer * 1.34);
    const yaw = ctx.t * 0.65;
    const pitch = 0.28 * Math.sin(ctx.t * 0.8);

    const makeCube = (half, yawOff) => {
      const pts = [];
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const [rx, ry, rz] = rotYX(sx * half, sy * half, sz * half, yaw + yawOff, pitch);
            pts.push([ctx.px + rx, cy + ry, ctx.pz + rz]);
          }
        }
      }
      return pts;
    };

    const outV = makeCube(outer, 0);
    const inV = makeCube(inner, Math.sin(ctx.t * 0.9) * 0.25);
    const edges = [
      [0, 1], [2, 3], [4, 5], [6, 7],
      [0, 2], [1, 3], [4, 6], [5, 7],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    const phase = ctx.frame % 3;
    const steps = scaledCount(3, ctx.density, 2);
    // 4 arêtes externes + 4 internes + 2-3 diagonales par sous-frame -> 100% du tesseract en 0.45s
    for (let i = phase; i < 12; i += 3) {
      const [a, b] = edges[i];
      emitSegment(ctx, outV[a], outV[b], steps, { size: 0.16, life: 0.55 });
      emitSegment(ctx, inV[a], inV[b], 2, {
        size: 0.14,
        life: 0.55,
        texture: ctx.aura.accentParticle,
        gradient: ctx.altGradient,
      });
    }
    for (let i = phase; i < 8; i += 3) {
      emitSegment(ctx, inV[i], outV[i], 2, {
        includeEnd: true,
        size: 0.15,
        life: 0.55,
        texture: ctx.aura.accentParticle,
        gradient: ctx.accentGradient,
      });
    }
  },

  /** 27. Anneau d'épées flottantes verticales en orbite (`sword-ring`!). */
  swordRing(ctx) {
    const swords = ctx.aura.chance >= 100_000 ? 6 : 4;
    const r = 1.36 * ctx.s;
    const rot = ctx.t * 0.9;
    const hScale = Math.min(3.6, 0.58 + ctx.s * 0.54);
    // Dessine la moitié des épées par sous-frame pour des lames ultra-nettes
    for (let i = ctx.frame % 2; i < swords; i += 2) {
      const a = (i / swords) * TAU + rot;
      const bob = Math.sin(ctx.t * 2.6 + i * 1.4) * (0.16 + ctx.s * 0.05);
      const cx = ctx.px + Math.cos(a) * r;
      const cz = ctx.pz + Math.sin(a) * r;
      const tx = -Math.sin(a);
      const tz = Math.cos(a);
      const cy = ctx.py + 1.1 + hScale * 1.02 + bob;
      const tipY = cy - 0.95 * hScale;
      const guardY = cy + 0.42 * hScale;
      const pommelY = cy + 0.88 * hScale;
      const guardW = 0.36 * hScale;

      // Lame
      emitSegment(ctx, [cx, tipY, cz], [cx, guardY, cz], 5, {
        includeEnd: true,
        size: 0.18,
        life: 0.46,
      });
      // Garde horizontale tangente à l'anneau
      emitSegment(
        ctx,
        [cx - tx * guardW, guardY, cz - tz * guardW],
        [cx + tx * guardW, guardY, cz + tz * guardW],
        3,
        { includeEnd: true, size: 0.16, life: 0.46, texture: ctx.aura.accentParticle, gradient: ctx.altGradient },
      );
      // Poignée & pommeau
      emitCrisp(ctx, cx, (guardY + pommelY) * 0.5, cz, { size: 0.15, life: 0.46, gradient: ctx.altGradient });
      emitCrisp(ctx, cx, pommelY, cz, { size: 0.21, life: 0.46, texture: ctx.aura.accentParticle, gradient: ctx.accentGradient });
    }
    emitFlatRing(ctx, r * 0.95, 0.12, scaledCount(12, ctx.density, 6), -rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.15,
      life: 0.46,
      gradient: ctx.altGradient,
    });
  },

  /** 28. Bouclier fleur de lotus 3D à 8 pétales incurvés (`lotus-shield`!). */
  lotusShield(ctx) {
    const petals = 8;
    const baseR = 0.72 * ctx.s;
    const bloomR = 1.48 * ctx.s;
    const rot = ctx.t * 0.48;
    const breathe = 1 + Math.sin(ctx.t * 1.9) * 0.08;
    // 4 pétales par sous-frame -> 8 pétales fluides et complets
    for (let i = ctx.frame % 2; i < petals; i += 2) {
      const aCenter = (i / petals) * TAU + rot;
      const halfSpan = (TAU / petals) * 0.46;
      const steps = 4;
      for (let k = 0; k <= steps; k++) {
        const u = k / steps;
        const arch = Math.sin(u * Math.PI);
        const rr = (baseR + (bloomR - baseR) * arch) * breathe;
        const vy = 0.18 + Math.pow(u, 0.78) * Math.min(6.4, 0.9 + ctx.s * 0.92);
        const spread = (1 - Math.abs(2 * u - 1)) * halfSpan * 0.78;
        if (k === steps) {
          emitCrisp(ctx, ctx.px + Math.cos(aCenter) * bloomR * 0.92 * breathe, ctx.py + vy, ctx.pz + Math.sin(aCenter) * bloomR * 0.92 * breathe, {
            size: 0.21,
            life: 0.5,
            texture: ctx.aura.accentParticle,
            gradient: ctx.altGradient,
          });
        } else {
          for (const side of [-1, 1]) {
            if (k === 0 && side === 1) continue;
            const aa = aCenter + side * spread;
            emitCrisp(ctx, ctx.px + Math.cos(aa) * rr, ctx.py + vy, ctx.pz + Math.sin(aa) * rr, {
              size: 0.16,
              life: 0.5,
              gradient: u > 0.6 ? ctx.altGradient : ctx.gradient,
            });
          }
        }
      }
    }
    // Pollen ascendant doux
    const pollen = scaledCount(3, ctx.density, 2);
    for (let p = 0; p < pollen; p++) {
      const a = ctx.t * 1.7 + p * 2.1;
      const rr = baseR * 0.75;
      emitPoint(ctx, ctx.px + Math.cos(a) * rr, ctx.py + 0.35 + (p * 0.45), ctx.pz + Math.sin(a) * rr, {
        size: 0.17,
        life: 0.55,
        speed: 0.35,
        texture: ctx.aura.accentParticle,
        gradient: ctx.accentGradient,
      });
    }
  },

  /** 29. Cadran d'horloge arcanique 12 heures + aiguilles mobiles (`clock-circle`!). */
  clockworkSeal(ctx) {
    const r = 1.52 * ctx.s;
    const slowRot = ctx.t * 0.18;
    // Double cadran extérieur
    emitFlatRing(ctx, r, 0.1, scaledCount(24, ctx.density, 12), slowRot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.5,
    });
    emitFlatRing(ctx, r * 0.84, 0.1, scaledCount(18, ctx.density, 10), -slowRot, {
      stride: 3,
      phase: ctx.frame,
      size: 0.13,
      life: 0.5,
      gradient: ctx.altGradient,
    });
    // 12 index horaires (6 par sous-frame)
    for (let h = ctx.frame % 2; h < 12; h += 2) {
      const a = (h / 12) * TAU + slowRot;
      const innerF = h % 3 === 0 ? 0.66 : 0.76;
      emitCrisp(ctx, ctx.px + Math.cos(a) * r * innerF, ctx.py + 0.13, ctx.pz + Math.sin(a) * r * innerF, {
        size: h % 3 === 0 ? 0.22 : 0.15,
        life: 0.48,
        texture: h % 3 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: ctx.altGradient,
      });
    }
    // Aiguille des minutes (rapide) et des heures (lente)
    const minA = -ctx.t * 1.45;
    const hrA = -ctx.t * 0.24;
    emitSegment(
      ctx,
      [ctx.px, ctx.py + 0.16, ctx.pz],
      [ctx.px + Math.cos(minA) * r * 0.8, ctx.py + 0.16, ctx.pz + Math.sin(minA) * r * 0.8],
      5,
      { includeEnd: true, size: 0.17, life: 0.32, texture: ctx.aura.accentParticle, gradient: ctx.altGradient },
    );
    emitSegment(
      ctx,
      [ctx.px, ctx.py + 0.18, ctx.pz],
      [ctx.px + Math.cos(hrA) * r * 0.52, ctx.py + 0.18, ctx.pz + Math.sin(hrA) * r * 0.52],
      3,
      { includeEnd: true, size: 0.21, life: 0.34, gradient: ctx.accentGradient },
    );
  },

  /** 30. 6 ailes de Séraphin (3 paires étagées) + double auréole inclinée ! */
  seraphimWings(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.45);
    const tiers = [
      { yOff: 1.52, span: 1.85, arch: 1.08, back: 0.36, speed: 2.5, phase: 0.0, alt: false },
      { yOff: 1.12, span: 1.65, arch: 0.45, back: 0.44, speed: 2.5, phase: 0.8, alt: true },
      { yOff: 0.72, span: 1.25, arch: -0.22, back: 0.4, speed: 2.5, phase: 1.6, alt: false },
    ];
    const pts = scaledCount(6, ctx.density, 4);
    // Entrelace 2 paires actives sur chaque sous-frame -> 6 ailes éclatantes et fluides
    for (let ti = 0; ti < tiers.length; ti++) {
      if (ctx.density < 0.75 && ti === ctx.frame % 3) continue;
      const w = tiers[ti];
      const flap = Math.sin(ctx.t * w.speed + w.phase) * 0.22;
      for (const side of [-1, 1]) {
        for (let i = (ctx.frame + ti) % 2 === 0 ? 1 : 2; i <= pts; i += 2) {
          const u = i / pts;
          const spread = (0.32 + u * w.span) * ctx.s;
          const back = -(w.back + u * 0.45 + Math.sin(u * Math.PI) * flap) * ctx.s;
          const rise = Math.sin(u * Math.PI * 0.86) * w.arch * Math.min(4.8, 0.75 + ctx.s * 0.68);
          const x = ctx.px + basis.rx * (side * spread) + basis.fx * back;
          const z = ctx.pz + basis.rz * (side * spread) + basis.fz * back;
          const y = ctx.py + w.yOff + Math.max(0, ctx.s - 1.2) * 0.38 + rise;
          emitCrisp(ctx, x, y, z, {
            size: 0.24 * (1.16 - u * 0.24),
            life: 0.5,
            texture: w.alt ? ctx.aura.accentParticle : ctx.aura.particle,
            gradient: w.alt ? ctx.altGradient : ctx.gradient,
          });
        }
      }
    }
    // Auréole inclinée monumentale au-dessus de la tête
    const haloR = 0.72 * Math.min(4.2, 0.75 + ctx.s * 0.56);
    const haloY = ctx.py + 2.4 + 0.52 * ctx.s;
    for (let i = ctx.frame % 2; i < 10; i += 2) {
      const a = (i / 10) * TAU + ctx.t * 1.4;
      emitCrisp(
        ctx,
        ctx.px + Math.cos(a) * haloR,
        haloY + Math.sin(a) * haloR * 0.26,
        ctx.pz + Math.sin(a) * haloR,
        { size: 0.17, life: 0.46, texture: ctx.aura.accentParticle, gradient: ctx.accentGradient },
      );
    }
  },

  /** 31. Chaînes 3D entrelacées (maillons alternés plat/vertical, `chain-ring`!). */
  chainRing(ctx) {
    const links = 10;
    const baseR = 1.32 * ctx.s;
    const alongR = 0.36 * ctx.s;
    const acrossR = 0.15 * ctx.s;
    const rot = ctx.t * 0.72;
    const tilt = 0.24;
    const ptsPerLink = 6;
    // 5 maillons par sous-frame -> 10 maillons complets en continu
    for (let i = ctx.frame % 2; i < links; i += 2) {
      const a = (i / links) * TAU + rot;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const standing = i % 2 === 1;
      const ringY = ctx.py + Math.max(1.05, 0.3 + baseR * tilt + acrossR) + sa * baseR * tilt;
      for (let j = 0; j < ptsPerLink; j++) {
        const b = (j / ptsPerLink) * TAU;
        const along = alongR * Math.cos(b);
        const across = acrossR * Math.sin(b);
        const r = baseR + (standing ? 0 : across);
        const x = ctx.px + r * ca - along * sa;
        const z = ctx.pz + r * sa + along * ca;
        const y = ringY + (standing ? across : 0);
        emitCrisp(ctx, x, y, z, {
          size: 0.16,
          life: 0.48,
          texture: standing ? ctx.aura.accentParticle : ctx.aura.particle,
          gradient: standing ? ctx.altGradient : ctx.gradient,
        });
      }
    }
  },

  /** 32. Courbe papillon de Temple Fay dans le dos du joueur (`butterfly-curve`!). */
  butterflyAura(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.5);
    const total = scaledCount(40, ctx.density, 20);
    const scale = 0.56 * ctx.s;
    const flap = Math.sin(ctx.t * 3.0) * 0.26;
    const stride = 2;
    for (let i = ctx.frame % stride; i < total; i += stride) {
      const a = (i / total) * TAU;
      const s5 = Math.sin((2 * a - Math.PI) / 24);
      const r = Math.exp(Math.sin(a)) - 2 * Math.cos(4 * a) + Math.pow(s5, 5);
      // En orientant l'axe de symétrie verticalement : `x` = droite/gauche, `y` = haut/bas
      const lx = r * Math.sin(a) * scale;
      const ly = r * Math.cos(a) * scale;
      const back = -(0.42 + Math.abs(lx) * (0.28 + flap * 0.45));
      const wx = ctx.px + basis.rx * lx + basis.fx * back;
      const wz = ctx.pz + basis.rz * lx + basis.fz * back;
      const wy = ctx.py + Math.max(1.38, 0.45 + scale * 2.55) + ly * 0.85;
      emitCrisp(ctx, wx, wy, wz, {
        size: 0.18,
        life: 0.5,
        texture: i % 4 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: i % 3 === 0 ? ctx.gradient : i % 3 === 1 ? ctx.altGradient : ctx.accentGradient,
      });
    }
  },

  /** 33. Couronne solaire / éclipse à 24 pointes + arcs de plasma (`sun-seal`!). */
  sunEclipseSeal(ctx) {
    const innerR = 0.96 * ctx.s;
    const outerR = 1.66 * ctx.s;
    const rays = 12;
    const rot = ctx.t * 0.58;
    // Anneau d'éclipse central net
    emitFlatRing(ctx, innerR, 0.13, scaledCount(20, ctx.density, 10), -rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.19,
      life: 0.48,
      gradient: ctx.accentGradient,
    });
    // 12 rayons solaires en dents de scie (24 arêtes, 6 rayons par sous-frame)
    const stepA = TAU / rays;
    for (let i = ctx.frame % 2; i < rays; i += 2) {
      const a0 = i * stepA + rot;
      const aTip = (i + 0.5) * stepA + rot;
      const a1 = (i + 1) * stepA + rot;
      const tipR = i % 2 === 0 ? outerR : outerR * 0.82;
      const p0 = [ctx.px + Math.cos(a0) * innerR, ctx.py + 0.12, ctx.pz + Math.sin(a0) * innerR];
      const pTip = [ctx.px + Math.cos(aTip) * tipR, ctx.py + 0.18, ctx.pz + Math.sin(aTip) * tipR];
      const p1 = [ctx.px + Math.cos(a1) * innerR, ctx.py + 0.12, ctx.pz + Math.sin(a1) * innerR];
      emitSegment(ctx, p0, pTip, 2, { includeEnd: true, size: 0.18, life: 0.48 });
      emitSegment(ctx, pTip, p1, 2, { size: 0.16, life: 0.48, texture: ctx.aura.accentParticle, gradient: ctx.altGradient });
    }
    // Éruption verticale douce sur 2 pointes opposées
    const flareA = ctx.t * 1.4;
    for (const sgn of [-1, 1]) {
      emitPoint(ctx, ctx.px + Math.cos(flareA) * innerR * sgn, ctx.py + 0.25, ctx.pz + Math.sin(flareA) * innerR * sgn, {
        size: 0.24,
        life: 0.5,
        speed: 1.05,
        dir1: [0, 1, 0],
        dir2: [0, 1.4, 0],
        texture: ctx.aura.accentParticle,
      });
    }
  },

  /** 34. Sceau Taijitu (Yin-Yang) bicolore au sol + 2 orbes opposés (`yin-yang-seal`!). */
  yinYangSeal(ctx) {
    const r = 1.44 * ctx.s;
    const rot = ctx.t * 0.65;
    const cr = Math.cos(rot);
    const sr = Math.sin(rot);
    const place = (lx, lz, y, isLight, size = 0.18) => {
      emitCrisp(ctx, ctx.px + lx * cr - lz * sr, ctx.py + y, ctx.pz + lx * sr + lz * cr, {
        size,
        life: 0.5,
        texture: isLight ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: isLight ? ctx.lightSolid : ctx.darkSolid,
      });
    };
    // Cercle extérieur divisé en 2 moitiés contrastées
    const ringN = scaledCount(24, ctx.density, 12);
    for (let i = ctx.frame % 2; i < ringN; i += 2) {
      const a = (i / ringN) * TAU;
      place(Math.cos(a) * r, Math.sin(a) * r, 0.11, Math.sin(a) >= 0, 0.17);
    }
    // Courbe en S centrale (2 demi-cercles de rayon r/2)
    const sPts = scaledCount(10, ctx.density, 6);
    for (let i = ctx.frame % 2; i < sPts; i += 2) {
      const f = i / Math.max(1, sPts - 1);
      const a1 = -Math.PI * 0.5 + f * Math.PI;
      place(Math.cos(a1) * (r * 0.5), r * 0.5 + Math.sin(a1) * (r * 0.5), 0.13, true, 0.17);
      place(-Math.cos(a1) * (r * 0.5), -r * 0.5 + Math.sin(a1) * (r * 0.5), 0.13, false, 0.17);
    }
    // Les deux yeux contrastés + orbes flottants opposés
    place(0, r * 0.5, 0.16, false, 0.28);
    place(0, -r * 0.5, 0.16, true, 0.28);
    place(0, r * 0.52, 1.35 + Math.sin(ctx.t * 2.2) * 0.22, false, 0.26);
    place(0, -r * 0.52, 1.35 - Math.sin(ctx.t * 2.2) * 0.22, true, 0.26);
  },

  /** 35. Sphère armillaire (3 anneaux méridiens inclinés + planètes en orbite). */
  armillarySphere(ctx) {
    const r = 1.38 * ctx.s;
    const cy = ctx.py + Math.max(1.28, 0.35 + r * 0.96);
    const rings = [
      { yaw: ctx.t * 0.7, pitch: 0.45, scale: 1.0, grad: ctx.gradient, tex: ctx.aura.particle },
      { yaw: -ctx.t * 0.55 + 1.05, pitch: -0.95, scale: 0.86, grad: ctx.altGradient, tex: ctx.aura.accentParticle },
      { yaw: ctx.t * 0.9 + 2.1, pitch: 1.25, scale: 0.72, grad: ctx.accentGradient, tex: ctx.aura.particle },
    ];
    const pts = scaledCount(18, ctx.density, 10);
    for (let ri = 0; ri < rings.length; ri++) {
      const ring = rings[ri];
      const rr = r * ring.scale;
      for (let i = (ctx.frame + ri) % 3; i < pts; i += 3) {
        const a = (i / pts) * TAU;
        const [rx, ry, rz] = rotYX(Math.cos(a) * rr, 0, Math.sin(a) * rr, ring.yaw, ring.pitch);
        emitCrisp(ctx, ctx.px + rx, cy + ry, ctx.pz + rz, {
          size: 0.16,
          life: 0.52,
          texture: ring.tex,
          gradient: ring.grad,
        });
      }
      // Petite planète brillante sur chaque anneau
      const pa = ctx.t * (1.8 + ri * 0.55) + ri * 2.1;
      const [px, py, pz] = rotYX(Math.cos(pa) * rr, 0, Math.sin(pa) * rr, ring.yaw, ring.pitch);
      emitPoint(ctx, ctx.px + px, cy + py, ctx.pz + pz, {
        size: 0.29,
        life: 0.28,
        speed: 0.05,
        gravity: [0, 0, 0],
        texture: ctx.aura.accentParticle,
        gradient: ring.grad,
      });
    }
  },

  /** 36. Cristal de neige hexagonal à 6 branches chevrons (`shapes-mandalas.js`!). */
  snowCrystal(ctx) {
    const r = 1.46 * ctx.s;
    const rot = ctx.t * 0.42;
    // 3 branches complètes par sous-frame -> 6 branches nettes en continu
    for (let i = ctx.frame % 2; i < 6; i += 2) {
      const a = (i / 6) * TAU + rot;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Rayon principal
      emitSegment(
        ctx,
        [ctx.px + ca * r * 0.22, ctx.py + 0.13, ctx.pz + sa * r * 0.22],
        [ctx.px + ca * r, ctx.py + 0.13, ctx.pz + sa * r],
        4,
        { includeEnd: true, size: 0.17, life: 0.5 },
      );
      // Chevrons latéraux à 60% du rayon
      const bx = ctx.px + ca * r * 0.58;
      const bz = ctx.pz + sa * r * 0.58;
      const branchLen = r * 0.34;
      for (const side of [-1, 1]) {
        const ba = a + side * (55 * DEG);
        emitSegment(
          ctx,
          [bx, ctx.py + 0.13, bz],
          [bx + Math.cos(ba) * branchLen, ctx.py + 0.13, bz + Math.sin(ba) * branchLen],
          2,
          { includeEnd: true, size: 0.14, life: 0.5, texture: ctx.aura.accentParticle, gradient: ctx.altGradient },
        );
      }
    }
    // Coeur hexagonal + flocons lents en suspension
    emitFlatRing(ctx, r * 0.26, 0.14, 6, rot, { size: 0.17, life: 0.48, texture: ctx.aura.accentParticle, gradient: ctx.altGradient });
    for (let f = 0; f < 3; f++) {
      const fa = ctx.t * 1.1 + f * 2.1 + ctx.frame * 0.7;
      const fr = r * (0.35 + 0.55 * ((f * 0.47) % 1));
      emitPoint(ctx, ctx.px + Math.cos(fa) * fr, ctx.py + 2.35, ctx.pz + Math.sin(fa) * fr, {
        size: 0.16,
        life: 0.72,
        speed: 0.45,
        dir1: [-0.15, -0.8, -0.15],
        dir2: [0.15, -1.0, 0.15],
        gravity: [0, -0.65, 0],
        texture: ctx.aura.particle,
      });
    }
  },

  /** 37. Couronne supernova : double anneau coronal contre-rotatif, 6 arcs solaires et jet plasma. */
  supernovaCrown(ctx) {
    const pulse = 1 + Math.sin(ctx.t * 3.1) * 0.08;
    const innerR = 1.08 * ctx.s * pulse;
    const outerR = 1.82 * ctx.s;
    const cy = ctx.py + 1.58 + 0.38 * ctx.s;
    emitFlatRing(ctx, innerR, 0.14, 16, ctx.t * 1.1, {
      stride: 2,
      phase: ctx.frame,
      size: 0.22,
      life: 0.82,
      gradient: ctx.coreGradient,
    });
    emitTiltedRing(ctx, outerR, cy, 20, -ctx.t * 0.65, 0.56, ctx.t * 1.3, {
      stride: 2,
      phase: ctx.frame,
      size: 0.21,
      life: 0.82,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    emitTiltedRing(ctx, outerR * 0.84, cy, 16, ctx.t * 0.55, -0.52, -ctx.t * 1.1, {
      stride: 2,
      phase: ctx.frame + 1,
      size: 0.19,
      life: 0.78,
      texture: ctx.aura.particle,
      gradient: ctx.gradient,
    });
    for (let i = ctx.frame % 2; i < 6; i += 2) {
      const a = (i / 6) * TAU - ctx.t * 0.75;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const p0 = [ctx.px + ca * innerR * 0.85, ctx.py + 0.18, ctx.pz + sa * innerR * 0.85];
      const ctrl = [ctx.px + ca * outerR * 1.28, cy + 0.35 * ctx.s, ctx.pz + sa * outerR * 1.28];
      const p2 = [ctx.px + ca * innerR * 0.62, cy + 1.05 * ctx.s, ctx.pz + sa * innerR * 0.62];
      emitArc(ctx, p0, ctrl, p2, 4, {
        includeEnd: true,
        size: 0.2,
        life: 0.74,
        texture: i % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: i % 2 === 0 ? ctx.gradient : ctx.accentGradient,
      });
    }
    emitPoint(ctx, ctx.px, cy + 1.05 * ctx.s, ctx.pz, {
      size: 0.36,
      life: 0.72,
      speed: 1.55,
      count: 2,
      dir1: [-0.1, 1.2, -0.1],
      dir2: [0.1, 1.9, 0.1],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 38. Trône du Néant : cathédrale gothique royale derrière le joueur, obélisques runiques et sceau. */
  voidThrone(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.35);
    const span = 1.28 * ctx.s;
    const archH = 2.75 + 0.58 * ctx.s;
    const back = -0.88 * ctx.s;
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const pFoot = [ctx.px + basis.rx * (side * span) + basis.fx * back, ctx.py + 0.18, ctx.pz + basis.rz * (side * span) + basis.fz * back];
    const pCtrl = [ctx.px + basis.rx * (side * span * 0.92) + basis.fx * back, ctx.py + archH * 0.72, ctx.pz + basis.rz * (side * span * 0.92) + basis.fz * back];
    const pApex = [ctx.px + basis.fx * back, ctx.py + archH + 0.25, ctx.pz + basis.fz * back];
    emitArc(ctx, pFoot, pCtrl, pApex, 5, {
      includeEnd: true,
      size: 0.24,
      life: 0.85,
      texture: ctx.aura.particle,
      gradient: ctx.gradient,
    });
    const pInFoot = [ctx.px + basis.rx * (side * span * 0.68) + basis.fx * (back * 0.92), ctx.py + 0.22, ctx.pz + basis.rz * (side * span * 0.68) + basis.fz * (back * 0.92)];
    const pInApex = [ctx.px + basis.fx * (back * 0.92), ctx.py + archH * 0.78, ctx.pz + basis.fz * (back * 0.92)];
    emitSegment(ctx, pInFoot, pInApex, 4, {
      includeEnd: true,
      size: 0.18,
      life: 0.78,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    emitPoint(ctx, pApex[0], pApex[1] + 0.25, pApex[2], {
      size: 0.36,
      life: 0.7,
      speed: 0.3,
      count: 2,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    const obX = side * span * 1.44;
    const obBob = Math.sin(ctx.t * 2.4 + side) * 0.22;
    const ox = ctx.px + basis.rx * obX + basis.fx * (back * 0.35);
    const oz = ctx.pz + basis.rz * obX + basis.fz * (back * 0.35);
    const obTop = ctx.py + 2.0 + 0.4 * ctx.s + obBob;
    emitSegment(ctx, [ox, ctx.py + 0.45 + obBob, oz], [ox, obTop, oz], 4, {
      includeEnd: true,
      size: 0.21,
      life: 0.82,
      texture: ctx.aura.accentParticle,
      gradient: ctx.accentGradient,
    });
    emitPoint(ctx, ox, obTop + 0.18, oz, {
      size: 0.28,
      life: 0.62,
      speed: 0.22,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitStarSeal(ctx, 1.48 * ctx.s, 6, 2, 0.12, ctx.t * 0.55, 3, {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.19,
      life: 0.84,
      gradient: ctx.altGradient,
    });
    emitFlatRing(ctx, 1.62 * ctx.s, 0.1, 16, -ctx.t * 0.45, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.82,
    });
  },

  /** 39. Spirale draconique : 2 dragons sinueux sculptés avec cornes, perle zénithale et tourbillon. */
  dragonSpiral(ctx) {
    const baseR = 1.25 * ctx.s;
    const height = 2.55 + 0.62 * ctx.s;
    const pts = 11;
    emitFlatRing(ctx, baseR * 1.05, 0.14, 16, ctx.t * 1.5, {
      stride: 2,
      phase: ctx.frame,
      size: 0.19,
      life: 0.78,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    for (let d = 0; d < 2; d++) {
      const phase = d * Math.PI;
      for (let i = ctx.frame % 2; i < pts; i += 2) {
        const f = i / (pts - 1);
        const wave = Math.sin(f * Math.PI * 2.8 - ctx.t * 3.6 + phase) * 0.24 * ctx.s;
        const a = f * TAU * 1.55 + ctx.t * 1.85 + phase;
        const r = Math.max(0.38 * ctx.s, baseR * (1.08 - f * 0.34) + wave);
        const y = 0.2 + f * height + Math.cos(f * 6.5 - ctx.t * 3.2) * 0.1;
        emitCrisp(ctx, ctx.px + Math.cos(a) * r, ctx.py + y, ctx.pz + Math.sin(a) * r, {
          size: 0.14 + Math.sin(f * Math.PI * 0.85) * 0.16,
          life: 0.78,
          texture: f > 0.72 ? ctx.aura.accentParticle : ctx.aura.particle,
          gradient: d === 0 ? ctx.gradient : ctx.altGradient,
        });
      }
      const headA = TAU * 1.55 + ctx.t * 1.85 + phase;
      const headR = baseR * 0.74;
      const hx = ctx.px + Math.cos(headA) * headR;
      const hz = ctx.pz + Math.sin(headA) * headR;
      const hy = ctx.py + 0.22 + height;
      emitPoint(ctx, hx, hy, hz, {
        size: 0.36,
        life: 0.62,
        speed: 0.22,
        count: 2,
        texture: ctx.aura.accentParticle,
        gradient: ctx.coreGradient,
      });
      const hornOff = 0.18 * ctx.s;
      emitPoint(ctx, hx + Math.cos(headA + 0.4) * hornOff, hy + 0.28 * ctx.s, hz + Math.sin(headA + 0.4) * hornOff, {
        size: 0.2,
        life: 0.56,
        speed: 0.45,
        texture: "glint",
        blend: 2,
        gradient: d === 0 ? ctx.altGradient : ctx.accentGradient,
      });
    }
    emitPoint(ctx, ctx.px, ctx.py + height + 0.52 * ctx.s, ctx.pz, {
      size: 0.34,
      life: 0.64,
      speed: 0.35,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 40. Cathédrale astrale : 6 voûtes ogivales, rosace médiane tournante et flèche étoilée. */
  astralCathedral(ctx) {
    const archR = 1.6 * ctx.s;
    const apexY = 2.75 + 0.68 * ctx.s;
    const rot = ctx.t * 0.36;
    for (let rib = ctx.frame % 2; rib < 6; rib += 2) {
      const a = (rib / 6) * TAU + rot;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const p0 = [ctx.px + ca * archR, ctx.py + 0.16, ctx.pz + sa * archR];
      const ctrl = [ctx.px + ca * archR * 0.85, ctx.py + apexY * 0.74, ctx.pz + sa * archR * 0.85];
      const p2 = [ctx.px, ctx.py + apexY, ctx.pz];
      emitArc(ctx, p0, ctrl, p2, 5, {
        includeEnd: true,
        size: 0.21,
        life: 0.85,
        texture: rib % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: rib % 2 === 0 ? ctx.gradient : ctx.altGradient,
      });
    }
    emitFlatRing(ctx, archR * 0.72, apexY * 0.5, 16, -ctx.t * 0.9, {
      stride: 2,
      phase: ctx.frame,
      size: 0.19,
      life: 0.8,
      texture: ctx.aura.accentParticle,
      gradient: ctx.accentGradient,
    });
    emitFlatRing(ctx, archR, 0.12, 18, rot, {
      stride: 3,
      phase: ctx.frame,
      size: 0.18,
      life: 0.82,
      gradient: ctx.gradient,
    });
    emitPoint(ctx, ctx.px, ctx.py + apexY + 0.3, ctx.pz, {
      size: 0.4,
      life: 0.68,
      speed: 0.3,
      count: 2,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 41. Matrice cyber : octaèdre central rotatif, 4 piliers digitaux et anneau scanner laser. */
  cyberMatrix(ctx) {
    const r = 1.36 * ctx.s;
    const cy = ctx.py + 1.54 + 0.38 * ctx.s;
    const yaw = ctx.t * 1.05;
    const pitch = Math.sin(ctx.t * 0.75) * 0.45;
    const rawVerts = [
      [0, r, 0], [0, -r * 0.85, 0],
      [r, 0, 0], [-r, 0, 0], [0, 0, r], [0, 0, -r],
    ];
    const verts = rawVerts.map(([vx, vy, vz]) => {
      const [rx, ry, rz] = rotYX(vx, vy, vz, yaw, pitch);
      return [ctx.px + rx, Math.max(ctx.py + 0.16, cy + ry), ctx.pz + rz];
    });
    const edges = [
      [0, 2], [0, 3], [0, 4], [0, 5],
      [1, 2], [1, 3], [1, 4], [1, 5],
      [2, 4], [4, 3], [3, 5], [5, 2],
    ];
    for (let i = ctx.frame % 3; i < edges.length; i += 3) {
      const [a, b] = edges[i];
      emitSegment(ctx, verts[a], verts[b], 3, {
        includeEnd: true,
        size: 0.19,
        life: 0.82,
        texture: i < 8 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: i % 2 === 0 ? ctx.gradient : ctx.altGradient,
      });
    }
    const pIdx = ctx.frame % 4;
    const pa = (pIdx / 4) * TAU - ctx.t * 0.5;
    const px = ctx.px + Math.cos(pa) * r * 1.18;
    const pz = ctx.pz + Math.sin(pa) * r * 1.18;
    emitSegment(ctx, [px, ctx.py + 0.18, pz], [px, cy + r * 0.95, pz], 4, {
      includeEnd: true,
      size: 0.17,
      life: 0.78,
      texture: "square_particle",
      gradient: ctx.accentGradient,
    });
    const scanY = 0.24 + (0.5 + 0.5 * Math.sin(ctx.t * 2.4)) * (2.0 + 0.45 * ctx.s);
    emitFlatRing(ctx, r * 1.12, scanY, 16, -ctx.t * 1.6, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.74,
      texture: ctx.aura.accentParticle,
      gradient: ctx.coreGradient,
    });
  },

  /** 42. Phénix céleste : ailes flamboyantes courbées, rémiges plongeantes et halo solaire dorsal. */
  celestialPhoenix(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.5);
    const flap = Math.sin(ctx.t * 3.6) * 0.34;
    const span = 2.1 * ctx.s;
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const shoulder = [ctx.px + basis.rx * (side * 0.28) + basis.fx * (-0.3 * ctx.s), ctx.py + 1.25, ctx.pz + basis.rz * (side * 0.28) + basis.fz * (-0.3 * ctx.s)];
    const midWing = [ctx.px + basis.rx * (side * span * 0.56) + basis.fx * (-0.55 * ctx.s + flap * 0.4), ctx.py + 1.95 + 0.75 * ctx.s, ctx.pz + basis.rz * (side * span * 0.56) + basis.fz * (-0.55 * ctx.s + flap * 0.4)];
    const wingTip = [ctx.px + basis.rx * (side * span) + basis.fx * (-0.95 * ctx.s - flap), ctx.py + 1.42 + 0.32 * ctx.s, ctx.pz + basis.rz * (side * span) + basis.fz * (-0.95 * ctx.s - flap)];
    emitArc(ctx, shoulder, midWing, wingTip, 7, {
      includeEnd: true,
      size: 0.25,
      life: 0.84,
      driftY: 0.08,
      gradient: ctx.gradient,
    });
    for (let i = 2; i <= 6; i += 2) {
      const u = i / 6;
      const wx = ctx.px + basis.rx * (side * (0.32 + u * span * 0.85)) + basis.fx * (-(0.35 + u * 0.65) * ctx.s - flap * u);
      const wz = ctx.pz + basis.rz * (side * (0.32 + u * span * 0.85)) + basis.fz * (-(0.35 + u * 0.65) * ctx.s - flap * u);
      const topY = ctx.py + 1.25 + Math.sin(u * Math.PI * 0.85) * (0.95 + 0.35 * ctx.s);
      emitSegment(ctx, [wx, topY, wz], [wx, Math.max(ctx.py + 0.28, topY - 0.65 * ctx.s), wz], 2, {
        includeEnd: true,
        size: 0.2,
        life: 0.76,
        texture: ctx.aura.accentParticle,
        gradient: ctx.altGradient,
      });
    }
    const ea = ctx.t * 2.5 + (ctx.frame % 3) * (TAU / 3);
    emitPoint(ctx, ctx.px + Math.cos(ea) * 0.85 * ctx.s, ctx.py + 0.24, ctx.pz + Math.sin(ea) * 0.85 * ctx.s, {
      size: 0.26,
      life: 0.68,
      speed: 1.7,
      count: 2,
      dir1: [-0.08, 1.2, -0.08],
      dir2: [0.08, 1.85, 0.08],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitTiltedRing(ctx, 0.92 * ctx.s, ctx.py + 1.95 + 0.3 * ctx.s, 14, basis.fx ? Math.atan2(basis.fx, basis.fz) : ctx.t, 1.25, ctx.t * 1.4, {
      stride: 2,
      phase: ctx.frame,
      size: 0.19,
      life: 0.76,
      texture: ctx.aura.accentParticle,
      gradient: ctx.coreGradient,
    });
  },

  /** 43. Faille temporelle : cadran zodiacal au sol, astrolabe tournant et grande horloge animée. */
  chronoRift(ctx) {
    const r = 1.58 * ctx.s;
    const rot = ctx.t * 0.28;
    emitFlatRing(ctx, r, 0.12, 18, rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.84,
    });
    for (let h = ctx.frame % 3; h < 12; h += 3) {
      const a = (h / 12) * TAU + rot;
      emitCrisp(ctx, ctx.px + Math.cos(a) * (r * 0.84), ctx.py + 0.17, ctx.pz + Math.sin(a) * (r * 0.84), {
        size: h % 3 === 0 ? 0.27 : 0.16,
        life: 0.82,
        texture: ctx.aura.accentParticle,
        gradient: h % 3 === 0 ? ctx.coreGradient : ctx.altGradient,
      });
    }
    const cy = ctx.py + 1.68 + 0.45 * ctx.s;
    const vr = r * 0.78;
    const yaw = ctx.t * 0.52;
    emitTiltedRing(ctx, vr, cy, 18, yaw, Math.PI * 0.5 - 0.22, ctx.t * 0.8, {
      stride: 2,
      phase: ctx.frame,
      size: 0.19,
      life: 0.82,
      gradient: ctx.altGradient,
    });
    emitTiltedRing(ctx, vr * 1.12, cy, 16, -yaw * 1.3, 0.55, -ctx.t, {
      stride: 2,
      phase: ctx.frame + 1,
      size: 0.17,
      life: 0.78,
      texture: ctx.aura.accentParticle,
      gradient: ctx.accentGradient,
    });
    const secA = -ctx.t * 5.2;
    const minA = -ctx.t * 2.1;
    const hourA = -ctx.t * 0.55;
    for (const [ang, len, grad, steps] of [
      [secA, 0.92, ctx.coreGradient, 3],
      [minA, 0.76, ctx.altGradient, 3],
      [hourA, 0.5, ctx.gradient, 2],
    ]) {
      const [ax, ay, az] = rotYX(Math.cos(ang) * vr * len, Math.sin(ang) * vr * len, 0, yaw, 0.22);
      emitSegment(ctx, [ctx.px, cy, ctx.pz], [ctx.px + ax, Math.max(ctx.py + 0.2, cy + ay), ctx.pz + az], steps, {
        includeEnd: true,
        size: 0.19,
        life: 0.72,
        texture: ctx.aura.accentParticle,
        gradient: grad,
      });
    }
  },

  /** 44. Lotus de cristal : double corolle de pétales courbés et éclats prismatiques en orbite. */
  crystalLotus(ctx) {
    const bloom = 0.76 + 0.24 * Math.sin(ctx.t * 2.0);
    const innerR = 0.98 * ctx.s * bloom;
    const outerR = 1.7 * ctx.s * (0.86 + 0.16 * bloom);
    const rot = ctx.t * 0.52;
    for (let i = ctx.frame % 2; i < 8; i += 2) {
      const a = (i / 8) * TAU + rot;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      emitArc(
        ctx,
        [ctx.px + ca * innerR * 0.35, ctx.py + 0.16, ctx.pz + sa * innerR * 0.35],
        [ctx.px + ca * innerR * 1.15, ctx.py + 0.68 + 0.2 * ctx.s, ctx.pz + sa * innerR * 1.15],
        [ctx.px + ca * innerR * 0.85, ctx.py + 1.25 + 0.4 * ctx.s, ctx.pz + sa * innerR * 0.85],
        3,
        { includeEnd: true, size: 0.21, life: 0.82, gradient: ctx.gradient },
      );
      const a2 = a + Math.PI / 8;
      const c2 = Math.cos(a2);
      const s2 = Math.sin(a2);
      emitArc(
        ctx,
        [ctx.px + c2 * outerR * 0.42, ctx.py + 0.14, ctx.pz + s2 * outerR * 0.42],
        [ctx.px + c2 * outerR * 0.92, ctx.py + 0.28 + 0.1 * ctx.s, ctx.pz + s2 * outerR * 0.92],
        [ctx.px + c2 * outerR * 1.08, ctx.py + 0.68 + 0.26 * ctx.s, ctx.pz + s2 * outerR * 1.08],
        3,
        { includeEnd: true, size: 0.2, life: 0.82, texture: ctx.aura.accentParticle, gradient: ctx.altGradient },
      );
    }
    for (let k = 0; k < 3; k++) {
      const shardA = -ctx.t * 1.6 + (k * TAU) / 3;
      emitPoint(ctx, ctx.px + Math.cos(shardA) * innerR * 0.95, ctx.py + 1.95 + 0.32 * ctx.s, ctx.pz + Math.sin(shardA) * innerR * 0.95, {
        size: 0.3,
        life: 0.62,
        speed: 0.2,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
  },

  /** 45. Kraken abyssal : 8 tentacules sinueux jaillissant d'un maelström marin avec pointes lumineuses. */
  abyssalKraken(ctx) {
    const baseR = 1.42 * ctx.s;
    const height = 2.45 + 0.62 * ctx.s;
    emitFlatRing(ctx, baseR * 0.96, 0.12, 16, -ctx.t * 1.35, {
      stride: 2,
      phase: ctx.frame,
      size: 0.21,
      life: 0.82,
    });
    for (let tIdx = ctx.frame % 2; tIdx < 8; tIdx += 2) {
      const baseA = (tIdx / 8) * TAU + ctx.t * 0.4;
      for (let k = 0; k < 5; k++) {
        const f = k / 4;
        const swayA = baseA + Math.sin(ctx.t * 3.0 + tIdx * 1.15 - f * 2.6) * 0.38;
        const rr = baseR * (1.12 - f * 0.48) + Math.cos(ctx.t * 2.4 + f * 3.2 + tIdx) * 0.18 * ctx.s;
        const yy = 0.16 + f * height;
        emitCrisp(ctx, ctx.px + Math.cos(swayA) * rr, ctx.py + yy, ctx.pz + Math.sin(swayA) * rr, {
          size: 0.26 * (1.15 - f * 0.35),
          life: 0.8,
          texture: k === 4 ? "glint" : ctx.aura.particle,
          gradient: k === 4 ? ctx.coreGradient : tIdx % 2 === 0 ? ctx.gradient : ctx.altGradient,
        });
      }
    }
  },

  /** 46. Cascade de météores : ceinture céleste inclinée, 6 météores plongeants et ondes d'impact. */
  meteorCascade(ctx) {
    const r = 1.65 * ctx.s;
    const topY = 2.75 + 0.62 * ctx.s;
    emitTiltedRing(ctx, r * 0.94, ctx.py + topY, 18, ctx.t * 0.85, 0.26, ctx.t * 0.95, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.82,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    for (let m = ctx.frame % 2; m < 6; m += 2) {
      const phase = (ctx.t * 1.08 + m / 6) % 1;
      const a = (m / 6) * TAU + ctx.t * 0.48;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const headY = Math.max(0.18, (1 - phase) * topY);
      const tailY = Math.min(topY + 0.4, headY + 0.92 * ctx.s);
      const headR = r * (0.6 + phase * 0.62);
      const tailR = headR * 0.74;
      const head = [ctx.px + ca * headR, ctx.py + headY, ctx.pz + sa * headR];
      const tail = [ctx.px + ca * tailR, ctx.py + tailY, ctx.pz + sa * tailR];
      emitSegment(ctx, tail, head, 4, { includeEnd: true, size: 0.2, life: 0.68, gradient: ctx.gradient });
      emitPoint(ctx, head[0], head[1], head[2], {
        size: 0.35,
        life: 0.56,
        speed: 0.45,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    emitFlatRing(ctx, r * (0.88 + 0.32 * ((ctx.t * 1.6) % 1)), 0.12, 16, -ctx.t * 0.6, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.74,
    });
  },

  /** 47. Treillis quantique : Merkaba 3D étoilé en contre-rotation + anneaux orbitaux. */
  quantumLattice(ctx) {
    const r = 1.48 * ctx.s;
    const cy = ctx.py + 1.58 + 0.42 * ctx.s;
    const makeTetra = (signY, yaw, pitch) => {
      const h = r * 0.9 * signY;
      const br = r * 0.96;
      const local = [
        [0, h, 0],
        [br, -h * 0.5, 0],
        [-br * 0.5, -h * 0.5, br * 0.866],
        [-br * 0.5, -h * 0.5, -br * 0.866],
      ];
      return local.map(([vx, vy, vz]) => {
        const [rx, ry, rz] = rotYX(vx, vy, vz, yaw, pitch);
        return [ctx.px + rx, Math.max(ctx.py + 0.16, cy + ry), ctx.pz + rz];
      });
    };
    const tA = makeTetra(1, ctx.t * 0.95, 0.38);
    const tB = makeTetra(-1, -ctx.t * 0.95, -0.38);
    const pairs = [[0, 1], [0, 2], [0, 3], [1, 2], [2, 3], [3, 1]];
    const allEdges = [
      ...pairs.map(([i, j]) => [tA[i], tA[j], 0]),
      ...pairs.map(([i, j]) => [tB[i], tB[j], 1]),
    ];
    for (let e = ctx.frame % 3; e < allEdges.length; e += 3) {
      const [p1, p2, kind] = allEdges[e];
      emitSegment(ctx, p1, p2, 3, {
        includeEnd: true,
        size: 0.19,
        life: 0.82,
        texture: kind === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: kind === 0 ? ctx.gradient : ctx.altGradient,
      });
    }
    emitTiltedRing(ctx, r * 1.15, cy, 16, ctx.t * 0.7, 0.78, ctx.t * 1.4, {
      stride: 2,
      phase: ctx.frame,
      size: 0.17,
      life: 0.78,
      texture: ctx.aura.accentParticle,
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, r * 1.08, 0.12, 16, -ctx.t * 0.7, {
      stride: 2,
      phase: ctx.frame,
      size: 0.17,
      life: 0.78,
    });
  },

  /** 48. Prisme Bifrost : ponts arc-en-ciel croisés + étoile prismatique zénithale. */
  bifrostPrism(ctx) {
    const span = 1.68 * ctx.s;
    const archH = 2.55 + 0.62 * ctx.s;
    const yaw = ctx.t * 0.45;
    for (let b = 0; b < 2; b++) {
      const band = (ctx.frame + b) % 3;
      const bandYaw = yaw + band * (Math.PI / 3);
      const bandGrad = band === 0 ? ctx.gradient : band === 1 ? ctx.altGradient : ctx.accentGradient;
      const ca = Math.cos(bandYaw);
      const sa = Math.sin(bandYaw);
      for (let k = 0; k < 10; k++) {
        const u = (k / 9) * 2 - 1;
        const rr = u * span;
        const yy = 0.18 + (1 - u * u) * archH;
        emitCrisp(ctx, ctx.px + ca * rr, ctx.py + yy, ctx.pz + sa * rr, {
          size: 0.23,
          life: 0.84,
          texture: k % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
          gradient: bandGrad,
        });
      }
    }
    emitFlatRing(ctx, span * 0.96, 0.12, 16, -ctx.t * 0.85, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.8,
      gradient: ctx.coreGradient,
    });
    emitPoint(ctx, ctx.px, ctx.py + archH + 0.25, ctx.pz, {
      size: 0.36,
      life: 0.64,
      speed: 0.4,
      count: 2,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 49. Halo Valkyrie : ailes-lames célestes croisées, auréole inclinée et lances rayonnantes. */
  valkyrieHalo(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.4);
    const span = 1.95 * ctx.s;
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const pBase = [ctx.px + basis.rx * (side * 0.26) + basis.fx * (-0.35 * ctx.s), ctx.py + 1.25, ctx.pz + basis.rz * (side * 0.26) + basis.fz * (-0.35 * ctx.s)];
    const pMid = [ctx.px + basis.rx * (side * span * 0.65) + basis.fx * (-0.45 * ctx.s), ctx.py + 2.25 + 0.55 * ctx.s, ctx.pz + basis.rz * (side * span * 0.65) + basis.fz * (-0.45 * ctx.s)];
    const pTip = [ctx.px + basis.rx * (side * span * 1.08) + basis.fx * (-0.72 * ctx.s), ctx.py + 1.95 + 0.35 * ctx.s, ctx.pz + basis.rz * (side * span * 1.08) + basis.fz * (-0.72 * ctx.s)];
    emitArc(ctx, pBase, pMid, pTip, 6, { includeEnd: true, size: 0.24, life: 0.82, gradient: ctx.gradient });
    const pLowTip = [ctx.px + basis.rx * (side * span * 0.85) + basis.fx * (-0.65 * ctx.s), ctx.py + 0.72 + 0.15 * ctx.s, ctx.pz + basis.rz * (side * span * 0.85) + basis.fz * (-0.65 * ctx.s)];
    emitSegment(ctx, pBase, pLowTip, 4, { includeEnd: true, size: 0.2, life: 0.78, texture: ctx.aura.accentParticle, gradient: ctx.altGradient });
    emitTiltedRing(ctx, 1.05 * ctx.s, ctx.py + 2.4 + 0.35 * ctx.s, 16, ctx.t * 0.9, 0.32, ctx.t * 1.4, {
      stride: 2,
      phase: ctx.frame,
      size: 0.21,
      life: 0.8,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    const sa = (ctx.frame % 4) * (TAU / 4) + ctx.t * 0.75;
    const sr = 1.48 * ctx.s;
    const sx = ctx.px + Math.cos(sa) * sr;
    const sz = ctx.pz + Math.sin(sa) * sr;
    emitSegment(ctx, [sx, ctx.py + 2.35 + 0.45 * ctx.s, sz], [sx, ctx.py + 0.22, sz], 4, {
      includeEnd: true,
      size: 0.2,
      life: 0.74,
      texture: ctx.aura.accentParticle,
      gradient: ctx.coreGradient,
    });
  },

  /** 50. Vortex galactique : spirale logarithmique à 3 bras inclinée en 3D + cœur stellaire. */
  galacticVortex(ctx) {
    const maxR = 2.05 * ctx.s;
    const cy = ctx.py + 1.28 + 0.32 * ctx.s;
    const tiltYaw = ctx.t * 0.32;
    const tiltPitch = 0.46;
    const arms = 3;
    const steps = 7;
    for (let arm = 0; arm < arms; arm++) {
      if ((arm + ctx.frame) % 2 !== 0 && arm !== 0) continue;
      const baseA = (arm / arms) * TAU + ctx.t * 1.35;
      for (let k = 1; k <= steps; k++) {
        const f = k / steps;
        const rr = f * maxR;
        const ang = baseA + f * 2.55;
        const [rx, ry, rz] = rotYX(Math.cos(ang) * rr, 0, Math.sin(ang) * rr, tiltYaw, tiltPitch);
        emitCrisp(ctx, ctx.px + rx, Math.max(ctx.py + 0.16, cy + ry), ctx.pz + rz, {
          size: 0.26 * (1.2 - f * 0.45),
          life: 0.82,
          texture: k % 3 === 0 ? "glint" : ctx.aura.particle,
          gradient: arm === 0 ? ctx.gradient : arm === 1 ? ctx.altGradient : ctx.accentGradient,
        });
      }
    }
    emitFlatRing(ctx, maxR * 0.78, 0.12, 16, -ctx.t * 0.65, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.78,
      gradient: ctx.altGradient,
    });
    emitPoint(ctx, ctx.px, cy, ctx.pz, {
      size: 0.34,
      life: 0.64,
      speed: 0.25,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 51. Éclipse de Lune Sanglante : immense anneau d'éclipse vertical + rayons + pentagramme au sol. */
  bloodMoonEclipse(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.25);
    const moonR = 1.48 * ctx.s;
    const cy = ctx.py + 2.05 + 0.46 * ctx.s;
    const back = -1.05 * ctx.s;
    const mx = ctx.px + basis.fx * back;
    const mz = ctx.pz + basis.fz * back;
    for (let i = ctx.frame % 2; i < 20; i += 2) {
      const a = (i / 20) * TAU + ctx.t * 0.55;
      const lx = Math.cos(a) * moonR;
      const ly = Math.sin(a) * moonR;
      emitCrisp(ctx, mx + basis.rx * lx, Math.max(ctx.py + 0.2, cy + ly), mz + basis.rz * lx, {
        size: 0.26,
        life: 0.84,
        texture: i % 4 === 0 ? "glint" : ctx.aura.particle,
        gradient: i % 2 === 0 ? ctx.gradient : ctx.coreGradient,
      });
    }
    const rayIdx = ctx.frame % 6;
    const ra = (rayIdx / 6) * TAU - ctx.t * 0.8;
    const p1 = [mx + basis.rx * Math.cos(ra) * moonR, Math.max(ctx.py + 0.22, cy + Math.sin(ra) * moonR), mz + basis.rz * Math.cos(ra) * moonR];
    const p2 = [mx + basis.rx * Math.cos(ra) * moonR * 1.42, Math.max(ctx.py + 0.25, cy + Math.sin(ra) * moonR * 1.42), mz + basis.rz * Math.cos(ra) * moonR * 1.42];
    emitSegment(ctx, p1, p2, 3, { includeEnd: true, size: 0.2, life: 0.72, texture: ctx.aura.accentParticle, gradient: ctx.altGradient });
    emitStarSeal(ctx, 1.56 * ctx.s, 5, 2, 0.1, ctx.t * 0.38, 3, {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.19,
      life: 0.82,
      gradient: ctx.accentGradient,
    });
  },

  /** 52. Exosquelette Mécha : ailerons angulaires, jet propulseur, turbine dorsale et HUD au sol. */
  mechExosuit(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.3);
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const span = 1.62 * ctx.s;
    const back = -0.58 * ctx.s;
    const pRoot = [ctx.px + basis.rx * (side * 0.35) + basis.fx * back, ctx.py + 1.38, ctx.pz + basis.rz * (side * 0.35) + basis.fz * back];
    const pElbow = [ctx.px + basis.rx * (side * span * 0.65) + basis.fx * (back * 1.35), ctx.py + 1.98 + 0.28 * ctx.s, ctx.pz + basis.rz * (side * span * 0.65) + basis.fz * (back * 1.35)];
    const pTip = [ctx.px + basis.rx * (side * span * 1.05) + basis.fx * (back * 0.75), ctx.py + 1.42 + 0.18 * ctx.s, ctx.pz + basis.rz * (side * span * 1.05) + basis.fz * (back * 0.75)];
    emitSegment(ctx, pRoot, pElbow, 3, { includeEnd: true, size: 0.22, life: 0.8, texture: "square_particle", gradient: ctx.gradient });
    emitSegment(ctx, pElbow, pTip, 3, { includeEnd: true, size: 0.22, life: 0.8, texture: "square_particle", gradient: ctx.altGradient });
    emitPoint(ctx, pElbow[0], pElbow[1] - 0.15, pElbow[2], {
      size: 0.28,
      life: 0.56,
      speed: 1.4,
      dir1: [basis.fx * -0.8, -0.8, basis.fz * -0.8],
      dir2: [basis.fx * -1.3, -0.3, basis.fz * -1.3],
      texture: "critical_hit",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    const yaw = Math.atan2(basis.fx, basis.fz);
    emitTiltedRing(ctx, 0.78 * ctx.s, ctx.py + 1.55, 12, yaw, Math.PI * 0.5, ctx.t * 3.2, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.76,
      texture: "square_particle",
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, 1.35 * ctx.s, 0.12, 16, -ctx.t * 1.2, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.78,
      texture: "square_particle",
    });
  },

  /** 53. Léviathan des Tempêtes : nuée haute, anneau conducteur et éclairs fractals sol-ciel. */
  stormLeviathan(ctx) {
    const r = 1.48 * ctx.s;
    const h = 2.65 + 0.62 * ctx.s;
    emitFlatRing(ctx, r * 0.95, h, 16, ctx.t * 0.9, {
      stride: 2,
      phase: ctx.frame,
      size: 0.24,
      life: 0.82,
      gradient: ctx.altGradient,
    });
    emitFlatRing(ctx, r * 1.08, 0.12, 16, -ctx.t * 0.9, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.8,
    });
    for (let b = 0; b < 2; b++) {
      const a = b * Math.PI + ctx.t * 1.65 + (ctx.frame % 3) * 0.35;
      const p0 = [ctx.px + Math.cos(a) * r * 0.92, ctx.py + h, ctx.pz + Math.sin(a) * r * 0.92];
      const p1 = [ctx.px + Math.cos(a + 0.45) * r * 1.25, ctx.py + h * 0.62, ctx.pz + Math.sin(a + 0.45) * r * 1.25];
      const p2 = [ctx.px + Math.cos(a - 0.3) * r * 0.78, ctx.py + h * 0.3, ctx.pz + Math.sin(a - 0.3) * r * 0.78];
      const p3 = [ctx.px + Math.cos(a + 0.15) * r * 1.05, ctx.py + 0.16, ctx.pz + Math.sin(a + 0.15) * r * 1.05];
      emitSegment(ctx, p0, p1, 2, { includeEnd: true, size: 0.22, life: 0.54, texture: "critical_hit", gradient: ctx.coreGradient });
      emitSegment(ctx, p1, p2, 2, { includeEnd: true, size: 0.22, life: 0.54, texture: "glint", gradient: ctx.gradient });
      emitSegment(ctx, p2, p3, 2, { includeEnd: true, size: 0.22, life: 0.54, texture: "critical_hit", gradient: ctx.coreGradient });
    }
  },

  /** 54. Sanctuaire Sakura : portail Torii sacré derrière le joueur et tourbillon de pétales. */
  sakuraShrine(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.25);
    const halfW = 1.22 * ctx.s;
    const gateH = 2.45 + 0.48 * ctx.s;
    const back = -0.82 * ctx.s;
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const px = ctx.px + basis.rx * (side * halfW) + basis.fx * back;
    const pz = ctx.pz + basis.rz * (side * halfW) + basis.fz * back;
    emitSegment(ctx, [px, ctx.py + 0.16, pz], [px, ctx.py + gateH, pz], 5, {
      includeEnd: true,
      size: 0.23,
      life: 0.84,
      gradient: ctx.gradient,
    });
    if (ctx.frame % 2 === 0) {
      const pL = [ctx.px + basis.rx * (-halfW * 1.32) + basis.fx * back, ctx.py + gateH + 0.22, ctx.pz + basis.rz * (-halfW * 1.32) + basis.fz * back];
      const pM = [ctx.px + basis.fx * back, ctx.py + gateH - 0.05, ctx.pz + basis.fz * back];
      const pR = [ctx.px + basis.rx * (halfW * 1.32) + basis.fx * back, ctx.py + gateH + 0.22, ctx.pz + basis.rz * (halfW * 1.32) + basis.fz * back];
      emitArc(ctx, pL, pM, pR, 7, { includeEnd: true, size: 0.24, life: 0.84, texture: ctx.aura.accentParticle, gradient: ctx.coreGradient });
    } else {
      const nL = [ctx.px + basis.rx * (-halfW * 1.08) + basis.fx * back, ctx.py + gateH * 0.76, ctx.pz + basis.rz * (-halfW * 1.08) + basis.fz * back];
      const nR = [ctx.px + basis.rx * (halfW * 1.08) + basis.fx * back, ctx.py + gateH * 0.76, ctx.pz + basis.rz * (halfW * 1.08) + basis.fz * back];
      emitSegment(ctx, nL, nR, 5, { includeEnd: true, size: 0.2, life: 0.84, gradient: ctx.altGradient });
    }
    for (let p = 0; p < 3; p++) {
      const a = ctx.t * 1.9 + (p * TAU) / 3 + ctx.frame * 0.4;
      const pr = (0.85 + 0.55 * Math.sin(ctx.t * 1.4 + p)) * ctx.s;
      const py = 0.4 + ((ctx.t * 0.9 + p * 0.33) % 1) * (gateH * 0.9);
      emitPoint(ctx, ctx.px + Math.cos(a) * pr, ctx.py + py, ctx.pz + Math.sin(a) * pr, {
        size: 0.24,
        life: 0.72,
        speed: 0.55,
        texture: "heart",
        blend: 2,
        gradient: ctx.altGradient,
      });
    }
  },

  /** 55. Astrolabe cosmique : 4 anneaux cardans en rotation multi-axes + étoile centrale. */
  cosmicAstrolabe(ctx) {
    const r = 1.62 * ctx.s;
    const cy = ctx.py + 1.62 + 0.42 * ctx.s;
    const rings = [
      [r * 1.06, ctx.t * 0.65, 0.35, ctx.t * 1.1, ctx.gradient],
      [r * 0.92, -ctx.t * 0.85, 1.05, -ctx.t * 1.3, ctx.altGradient],
      [r * 0.78, ctx.t * 1.15, -0.78, ctx.t * 1.6, ctx.accentGradient],
      [r * 0.62, -ctx.t * 1.4, 1.48, -ctx.t * 1.9, ctx.coreGradient],
    ];
    for (let idx = ctx.frame % 2; idx < rings.length; idx += 2) {
      const [rr, yaw, pitch, spin, grad] = rings[idx];
      emitTiltedRing(ctx, rr, cy, 16, yaw, pitch, spin, {
        stride: 2,
        phase: ctx.frame,
        size: 0.2,
        life: 0.82,
        texture: idx === 3 ? "glint" : ctx.aura.particle,
        gradient: grad,
      });
    }
    emitFlatRing(ctx, r * 1.08, 0.12, 16, ctx.t * 0.45, {
      stride: 2,
      phase: ctx.frame,
      size: 0.19,
      life: 0.8,
      gradient: ctx.coreGradient,
    });
    emitPoint(ctx, ctx.px, cy, ctx.pz, {
      size: 0.36,
      life: 0.66,
      speed: 0.28,
      count: 2,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 56. Seigneur Infernal : cornes démoniaques géantes, cape de magma et pentacle ardent. */
  infernoDreadlord(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.35);
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const span = 1.68 * ctx.s;
    const h0 = [ctx.px + basis.rx * (side * 0.35) + basis.fx * (-0.3 * ctx.s), ctx.py + 1.85, ctx.pz + basis.rz * (side * 0.35) + basis.fz * (-0.3 * ctx.s)];
    const h1 = [ctx.px + basis.rx * (side * span * 0.88) + basis.fx * (-0.42 * ctx.s), ctx.py + 2.3 + 0.3 * ctx.s, ctx.pz + basis.rz * (side * span * 0.88) + basis.fz * (-0.42 * ctx.s)];
    const h2 = [ctx.px + basis.rx * (side * span * 0.55) + basis.fx * (0.05 * ctx.s), ctx.py + 2.95 + 0.62 * ctx.s, ctx.pz + basis.rz * (side * span * 0.55) + basis.fz * (0.05 * ctx.s)];
    emitArc(ctx, h0, h1, h2, 5, { includeEnd: true, size: 0.25, life: 0.82, texture: "critical_hit", gradient: ctx.gradient });
    const c0 = [ctx.px + basis.rx * (side * 0.3) + basis.fx * (-0.38 * ctx.s), ctx.py + 1.35, ctx.pz + basis.rz * (side * 0.3) + basis.fz * (-0.38 * ctx.s)];
    const c2 = [ctx.px + basis.rx * (side * span * 0.95) + basis.fx * (-0.98 * ctx.s), ctx.py + 0.25, ctx.pz + basis.rz * (side * span * 0.95) + basis.fz * (-0.98 * ctx.s)];
    emitSegment(ctx, c0, c2, 4, { includeEnd: true, size: 0.22, life: 0.78, driftY: 0.12, gradient: ctx.altGradient });
    emitStarSeal(ctx, 1.56 * ctx.s, 5, 2, 0.12, -ctx.t * 0.48, 3, {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.2,
      life: 0.82,
      gradient: ctx.coreGradient,
    });
    const ga = ((ctx.frame % 5) / 5) * TAU - ctx.t * 0.48;
    emitPoint(ctx, ctx.px + Math.cos(ga) * 1.56 * ctx.s, ctx.py + 0.22, ctx.pz + Math.sin(ga) * 1.56 * ctx.s, {
      size: 0.3,
      life: 0.64,
      speed: 1.8,
      dir1: [-0.08, 1.3, -0.08],
      dir2: [0.08, 2.0, 0.08],
      texture: "critical_hit",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 57. Papillon Prismatique : ailes géantes sculptées en double lobe + poussière féerique irisée. */
  prismButterfly(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.4);
    const flap = Math.sin(ctx.t * 4.0) * 0.36;
    const span = 1.98 * ctx.s;
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const back = -0.34 * ctx.s;
    const root = [ctx.px + basis.fx * back, ctx.py + 1.38, ctx.pz + basis.fz * back];
    const upCtrl = [ctx.px + basis.rx * (side * span * 0.72) + basis.fx * (back - flap * 0.6), ctx.py + 2.55 + 0.58 * ctx.s, ctx.pz + basis.rz * (side * span * 0.72) + basis.fz * (back - flap * 0.6)];
    const upTip = [ctx.px + basis.rx * (side * span) + basis.fx * (back - 0.5 * ctx.s - flap), ctx.py + 1.58 + 0.2 * ctx.s, ctx.pz + basis.rz * (side * span) + basis.fz * (back - 0.5 * ctx.s - flap)];
    emitArc(ctx, root, upCtrl, upTip, 6, { includeEnd: true, size: 0.24, life: 0.82, gradient: ctx.gradient });
    const loCtrl = [ctx.px + basis.rx * (side * span * 0.68) + basis.fx * (back - 0.45 * ctx.s - flap * 0.8), ctx.py + 0.55, ctx.pz + basis.rz * (side * span * 0.68) + basis.fz * (back - 0.45 * ctx.s - flap * 0.8)];
    const loTip = [ctx.px + basis.rx * (side * span * 0.28) + basis.fx * (back - 0.25 * ctx.s), ctx.py + 0.48, ctx.pz + basis.rz * (side * span * 0.28) + basis.fz * (back - 0.25 * ctx.s)];
    emitArc(ctx, upTip, loCtrl, loTip, 5, { includeEnd: true, size: 0.21, life: 0.82, texture: ctx.aura.accentParticle, gradient: ctx.altGradient });
    const da = ctx.t * 2.4 + side * 1.5;
    emitPoint(ctx, ctx.px + Math.cos(da) * 1.15 * ctx.s, ctx.py + 1.1 + Math.sin(ctx.t * 3.1) * 0.45, ctx.pz + Math.sin(da) * 1.15 * ctx.s, {
      size: 0.24,
      life: 0.66,
      speed: 0.42,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 58. Harpe Stellaire : double croissant harmonique dorsal, cordes vibrantes et notes célestes. */
  starlightHarp(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.3);
    const back = -0.78 * ctx.s;
    const span = 1.38 * ctx.s;
    const h = 2.68 + 0.55 * ctx.s;
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const pBot = [ctx.px + basis.rx * (side * 0.25) + basis.fx * back, ctx.py + 0.3, ctx.pz + basis.rz * (side * 0.25) + basis.fz * back];
    const pMid = [ctx.px + basis.rx * (side * span * 1.15) + basis.fx * (back * 1.1), ctx.py + h * 0.55, ctx.pz + basis.rz * (side * span * 1.15) + basis.fz * (back * 1.1)];
    const pTop = [ctx.px + basis.rx * (side * span * 0.48) + basis.fx * back, ctx.py + h, ctx.pz + basis.rz * (side * span * 0.48) + basis.fz * back];
    emitArc(ctx, pBot, pMid, pTop, 6, { includeEnd: true, size: 0.23, life: 0.84, gradient: ctx.gradient });
    for (let sIdx = 1; sIdx <= 3; sIdx++) {
      const f = sIdx / 4;
      const vib = Math.sin(ctx.t * 8.0 + sIdx * 1.4) * 0.06 * ctx.s;
      const lx = side * span * (0.28 + f * 0.62) + vib;
      const sx = ctx.px + basis.rx * lx + basis.fx * back;
      const sz = ctx.pz + basis.rz * lx + basis.fz * back;
      emitSegment(ctx, [sx, ctx.py + 0.5 + f * 0.25, sz], [sx, ctx.py + h * (0.94 - f * 0.16), sz], 3, {
        includeEnd: true,
        size: 0.15,
        life: 0.74,
        texture: "glint",
        gradient: ctx.coreGradient,
      });
    }
    const na = ctx.t * 1.8 + side;
    emitPoint(ctx, ctx.px + Math.cos(na) * 1.1 * ctx.s, ctx.py + 1.8 + 0.3 * ctx.s, ctx.pz + Math.sin(na) * 1.1 * ctx.s, {
      size: 0.28,
      life: 0.66,
      speed: 0.9,
      dir1: [0, 0.8, 0],
      dir2: [0, 1.3, 0],
      texture: "glint",
      blend: 2,
      gradient: ctx.altGradient,
    });
  },

  /** 59. Singularité Relativiste : disque d'accrétion incliné, lentille gravitationnelle et jet polaire. */
  singularityRift(ctx) {
    const r = 1.68 * ctx.s;
    const cy = ctx.py + 1.42 + 0.35 * ctx.s;
    const yaw = ctx.t * 0.48;
    emitTiltedRing(ctx, r, cy, 20, yaw, 0.38, ctx.t * 2.4, {
      stride: 2,
      phase: ctx.frame,
      size: 0.22,
      life: 0.82,
      gradient: ctx.gradient,
    });
    emitTiltedRing(ctx, r * 0.76, cy, 18, yaw + Math.PI * 0.5, Math.PI * 0.5, -ctx.t * 1.8, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.82,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    emitPoint(ctx, ctx.px, cy + r * 0.55, ctx.pz, {
      size: 0.32,
      life: 0.66,
      speed: 2.2,
      count: 2,
      dir1: [-0.08, 1.6, -0.08],
      dir2: [0.08, 2.3, 0.08],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, r * 1.04, 0.12, 16, -ctx.t * 1.2, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.78,
    });
  },

  /** 60. Regalia Souveraine : octogramme impérial, 6 épées royales en orbite et couronne zénithale. */
  sovereignRegalia(ctx) {
    const r = 1.78 * ctx.s;
    const crownY = ctx.py + 2.65 + 0.58 * ctx.s;
    emitStarSeal(ctx, r, 8, 3, 0.12, ctx.t * 0.3, 3, {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.2,
      life: 0.84,
      gradient: ctx.altGradient,
    });
    emitFlatRing(ctx, r * 1.08, 0.1, 18, -ctx.t * 0.45, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.84,
      gradient: ctx.gradient,
    });
    for (let sw = ctx.frame % 3; sw < 6; sw += 3) {
      const a = (sw / 6) * TAU + ctx.t * 0.82;
      const sr = r * 0.84;
      const sx = ctx.px + Math.cos(a) * sr;
      const sz = ctx.pz + Math.sin(a) * sr;
      const bob = Math.sin(ctx.t * 2.5 + sw) * 0.16;
      const hiltY = ctx.py + 1.05 + bob;
      const tipY = ctx.py + 2.35 + 0.32 * ctx.s + bob;
      emitSegment(ctx, [sx, hiltY, sz], [sx, tipY, sz], 4, {
        includeEnd: true,
        size: 0.21,
        life: 0.78,
        texture: sw % 2 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: sw % 2 === 0 ? ctx.coreGradient : ctx.gradient,
      });
    }
    emitFlatRing(ctx, 1.05 * ctx.s, crownY - ctx.py, 16, ctx.t * 1.2, {
      stride: 2,
      phase: ctx.frame,
      size: 0.22,
      life: 0.8,
      texture: "glint",
      gradient: ctx.coreGradient,
    });
    emitPoint(ctx, ctx.px, crownY + 0.45 * ctx.s, ctx.pz, {
      size: 0.4,
      life: 0.64,
      speed: 0.35,
      count: 2,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  // =========================================================================
  // 20 NOUVELLES FORMES 3D SCULPTURALES (61 -> 80)
  // =========================================================================

  /** 61. Katanas Croisés (orientée) : 2 lames courbes en X dans le dos + garde tsuba + arc de coupe. */
  floatingKatana(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.35);
    const back = -0.58 * Math.max(0.85, ctx.s * 0.72);
    const span = 1.05 * Math.max(0.85, ctx.s);
    const cy = ctx.py + 1.38 + 0.42 * ctx.s;
    const bob = Math.sin(ctx.t * 2.4) * 0.08;
    const toW = (lx, ly, lz) => [
      ctx.px + basis.rx * lx + basis.fx * (back + lz),
      Math.max(ctx.py + 0.14, cy + ly + bob),
      ctx.pz + basis.rz * lx + basis.fz * (back + lz),
    ];

    // Alterne lame gauche / droite par frame (toutes deux visibles en continu grâce à la rémanence)
    const side = ctx.frame % 2 === 0 ? 1 : -1;
    // Poignée (tsuka)
    emitSegment(ctx, toW(-side * span * 0.88, -span * 0.68, 0), toW(-side * span * 0.56, -span * 0.38, 0), 3, {
      includeEnd: true,
      size: 0.19,
      life: 0.82,
      gradient: ctx.altGradient,
    });
    // Garde (tsuba) dorée/contrastée
    emitSegment(ctx, toW(-side * span * 0.68, -span * 0.24, 0), toW(-side * span * 0.42, -span * 0.5, 0), 3, {
      includeEnd: true,
      size: 0.22,
      life: 0.82,
      texture: "glint",
      gradient: ctx.coreGradient,
    });
    // Lame courbée vers le haut (sori)
    emitArc(
      ctx,
      toW(-side * span * 0.52, -span * 0.34, 0),
      toW(side * span * 0.22, span * 0.18, -0.08),
      toW(side * span * 0.98, span * 0.86, 0),
      8,
      {
        includeEnd: true,
        size: 0.22,
        life: 0.86,
        texture: ctx.aura.particle,
        gradient: ctx.gradient,
      },
    );
    // Arc de coupe (slash) dynamique
    const sl = (ctx.t * 1.9) % TAU;
    const sr = 1.25 * Math.max(0.85, ctx.s);
    const s0 = toW(-sr * 0.85, Math.sin(sl) * 0.35 * ctx.s, 0.55 * ctx.s);
    const s1 = toW(0, Math.cos(sl) * 0.42 * ctx.s + 0.15, 1.05 * ctx.s);
    const s2 = toW(sr * 0.85, -Math.sin(sl) * 0.35 * ctx.s, 0.45 * ctx.s);
    emitArc(ctx, s0, s1, s2, 5, {
      includeEnd: true,
      size: 0.18,
      life: 0.62,
      texture: ctx.aura.accentParticle,
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, 1.15 * Math.max(0.8, ctx.s), 0.12, 12, ctx.t * 0.85, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.78,
      gradient: ctx.altGradient,
    });
  },

  /** 62. Queues de Kitsune (orientée) : 5 queues ondulantes en éventail + feux-follets aux pointes. */
  kitsuneTails(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.3);
    const scale = Math.max(0.85, ctx.s);
    const rootY = ctx.py + 0.72 + 0.14 * scale;
    const rootX = ctx.px - basis.fx * (0.34 * scale);
    const rootZ = ctx.pz - basis.fz * (0.34 * scale);
    const angles = [-1.05, -0.52, 0, 0.52, 1.05];
    const startIdx = ctx.frame % 2;

    for (let i = startIdx; i < 5; i += 2) {
      const spread = angles[i];
      const sway = Math.sin(ctx.t * 3.1 + i * 1.1) * 0.22 * scale;
      const lift = (1 - Math.abs(spread) * 0.28) * (1.35 * scale);
      const len = (1.55 - Math.abs(spread) * 0.12) * scale;
      const dx = Math.sin(spread);
      const dz = -Math.cos(spread);
      const wx = basis.rx * dx + basis.fx * dz;
      const wz = basis.rz * dx + basis.fz * dz;
      const perpX = basis.rx * (-dz) + basis.fx * dx;
      const perpZ = basis.rz * (-dz) + basis.fz * dx;

      const p0 = [rootX, rootY, rootZ];
      const p1 = [
        rootX + wx * (len * 0.55) + perpX * sway,
        Math.max(ctx.py + 0.2, rootY + lift * 0.28),
        rootZ + wz * (len * 0.55) + perpZ * sway,
      ];
      const p2 = [
        rootX + wx * len - perpX * (sway * 0.65),
        Math.max(ctx.py + 0.3, rootY + lift),
        rootZ + wz * len - perpZ * (sway * 0.65),
      ];
      emitArc(ctx, p0, p1, p2, 6, {
        includeEnd: true,
        size: 0.25,
        life: 0.84,
        gradient: i === 2 ? ctx.altGradient : ctx.gradient,
      });
      // Feu-follet (kitsunebi) lumineux au bout de chaque queue
      emitPoint(ctx, p2[0], p2[1] + 0.16 * scale, p2[2], {
        size: 0.3,
        life: 0.68,
        speed: 0.45,
        texture: ctx.aura.accentParticle,
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    emitFlatRing(ctx, 1.08 * scale, 0.12, 12, -ctx.t * 0.7, {
      stride: 2,
      phase: ctx.frame,
      size: 0.15,
      life: 0.76,
      gradient: ctx.altGradient,
    });
  },

  /** 63. Croissant de Lune (orientée) : double arc net formant un croissant dorsal + étoiles pendules. */
  crescentMoon(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.28);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.68 * Math.max(0.85, ctx.s * 0.75);
    const r = 1.28 * scale;
    const cy = ctx.py + 1.68 + 0.55 * scale;
    const tilt = Math.sin(ctx.t * 1.4) * 0.14;
    const ct = Math.cos(tilt);
    const st = Math.sin(tilt);
    const toW = (lx, ly) => {
      const rx = lx * ct - ly * st;
      const ry = lx * st + ly * ct;
      return [
        ctx.px + basis.rx * rx + basis.fx * back,
        Math.max(ctx.py + 0.16, cy + ry),
        ctx.pz + basis.rz * rx + basis.fz * back,
      ];
    };

    const steps = scaledCount(18, ctx.lineDensity, 14);
    const startA = -Math.PI * 0.72;
    const endA = Math.PI * 0.72;
    // Arc extérieur (entrelacé sur 2 frames)
    for (let i = ctx.frame % 2; i <= steps; i += 2) {
      const a = startA + (i / steps) * (endA - startA);
      const p = toW(Math.cos(a) * r - 0.18 * scale, Math.sin(a) * r);
      emitCrisp(ctx, p[0], p[1], p[2], {
        size: 0.24,
        life: 0.86,
        gradient: ctx.gradient,
      });
    }
    // Arc intérieur décalé -> dessine les 2 pointes effilées du croissant
    const rIn = r * 0.82;
    const shiftX = r * 0.36;
    const inSteps = Math.max(10, steps - 2);
    for (let i = (ctx.frame + 1) % 2; i <= inSteps; i += 2) {
      const a = startA * 0.84 + (i / inSteps) * (endA * 1.68);
      const p = toW(Math.cos(a) * rIn - shiftX, Math.sin(a) * rIn);
      emitCrisp(ctx, p[0], p[1], p[2], {
        size: 0.2,
        life: 0.86,
        texture: ctx.aura.accentParticle,
        gradient: ctx.coreGradient,
      });
    }
    // 2 étoiles suspendues aux cornes du croissant
    for (let k = 0; k < 2; k++) {
      const tipA = k === 0 ? endA : startA;
      const tp = toW(Math.cos(tipA) * r - 0.18 * scale, Math.sin(tipA) * r);
      const drop = (k === 0 ? 0.42 : 0.24) * scale + Math.sin(ctx.t * 3.2 + k) * 0.08;
      emitPoint(ctx, tp[0], Math.max(ctx.py + 0.2, tp[1] - drop), tp[2], {
        size: 0.26,
        life: 0.68,
        speed: 0.2,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    emitFlatRing(ctx, 1.12 * scale, 0.12, 12, ctx.t * 0.55, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.78,
      gradient: ctx.altGradient,
    });
  },

  /** 64. Cœur Cristallin (orientée) : cœur 3D paramétrique battant dans le dos + étincelles. */
  crystalHeart(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.3);
    const scale = Math.max(0.85, ctx.s);
    const pulse = 1 + 0.09 * Math.pow(Math.max(0, Math.sin(ctx.t * 4.2)), 4);
    const k = 0.072 * scale * pulse;
    const back = -0.66 * Math.max(0.85, ctx.s * 0.72);
    const cy = ctx.py + 1.56 + 0.45 * scale;
    const total = scaledCount(26, ctx.lineDensity, 20);
    const subU = (((ctx.frame >> 1) & 1) * 0.5) * (TAU / total);

    for (let i = ctx.frame % 2; i < total; i += 2) {
      const u = (i / total) * TAU + subU;
      const su = Math.sin(u);
      const hx = 16 * su * su * su * k;
      const hy = (13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u)) * k;
      emitCrisp(
        ctx,
        ctx.px + basis.rx * hx + basis.fx * back,
        Math.max(ctx.py + 0.16, cy + hy),
        ctx.pz + basis.rz * hx + basis.fz * back,
        {
          size: 0.23,
          life: 0.86,
          texture: i % 4 === 0 ? ctx.aura.accentParticle : ctx.aura.particle,
          gradient: i % 4 === 0 ? ctx.coreGradient : ctx.gradient,
        },
      );
    }
    // Petit cœur intérieur en contre-pulsation
    const ki = k * 0.52;
    const innerTotal = scaledCount(14, ctx.lineDensity, 10);
    for (let i = ctx.frame % 3; i < innerTotal; i += 3) {
      const u = (i / innerTotal) * TAU;
      const su = Math.sin(u);
      const hx = 16 * su * su * su * ki;
      const hy = (13 * Math.cos(u) - 5 * Math.cos(2 * u) - 2 * Math.cos(3 * u) - Math.cos(4 * u)) * ki;
      emitCrisp(
        ctx,
        ctx.px + basis.rx * hx + basis.fx * (back - 0.12),
        Math.max(ctx.py + 0.2, cy + hy),
        ctx.pz + basis.rz * hx + basis.fz * (back - 0.12),
        {
          size: 0.17,
          life: 0.82,
          texture: "glint",
          gradient: ctx.altGradient,
        },
      );
    }
    emitPoint(ctx, ctx.px + basis.fx * back, cy, ctx.pz + basis.fz * back, {
      size: 0.3,
      life: 0.68,
      speed: 0.65,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, 1.05 * scale, 0.12, 12, ctx.t * 0.65, {
      stride: 2,
      phase: ctx.frame,
      size: 0.15,
      life: 0.78,
      gradient: ctx.altGradient,
    });
  },

  /** 65. Portail Torii (orientée) : grand portail sacré japonais dans le dos + 2 lanternes suspendues. */
  samuraiTorii(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.25);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.82 * Math.max(0.85, ctx.s * 0.75);
    const halfW = 1.02 * scale;
    const h = 2.18 + 0.72 * scale;
    const toW = (lx, ly) => [
      ctx.px + basis.rx * lx + basis.fx * back,
      Math.max(ctx.py + 0.12, ctx.py + ly),
      ctx.pz + basis.rz * lx + basis.fz * back,
    ];

    if (ctx.frame % 2 === 0) {
      // 2 piliers (hashira) légèrement inclinés vers l'intérieur
      emitSegment(ctx, toW(-halfW * 1.06, 0.12), toW(-halfW * 0.94, h * 0.94), 6, {
        includeEnd: true,
        size: 0.24,
        life: 0.86,
        gradient: ctx.gradient,
      });
      emitSegment(ctx, toW(halfW * 1.06, 0.12), toW(halfW * 0.94, h * 0.94), 6, {
        includeEnd: true,
        size: 0.24,
        life: 0.86,
        gradient: ctx.gradient,
      });
    } else {
      // Toit supérieur recourbé (kasagi)
      emitArc(ctx, toW(-halfW * 1.48, h * 1.08), toW(0, h * 0.91), toW(halfW * 1.48, h * 1.08), 8, {
        includeEnd: true,
        size: 0.26,
        life: 0.86,
        gradient: ctx.gradient,
      });
      // Linteau inférieur (nuki)
      emitSegment(ctx, toW(-halfW * 1.24, h * 0.76), toW(halfW * 1.24, h * 0.76), 6, {
        includeEnd: true,
        size: 0.2,
        life: 0.86,
        gradient: ctx.altGradient,
      });
      // Plaque centrale (gakuzuka)
      const plaque = toW(0, h * 0.87);
      emitPoint(ctx, plaque[0], plaque[1], plaque[2], {
        size: 0.3,
        life: 0.75,
        speed: 0.12,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    // 2 lanternes suspendues sous les extrémités du linteau
    for (const sgn of [-1, 1]) {
      const sway = Math.sin(ctx.t * 2.4 + sgn) * 0.06 * scale;
      const lp = toW(sgn * halfW * 1.18 + sway, h * 0.62);
      emitPoint(ctx, lp[0], lp[1], lp[2], {
        size: 0.28,
        life: 0.7,
        speed: 0.2,
        texture: ctx.aura.accentParticle,
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    emitFlatRing(ctx, halfW * 1.28, 0.12, 12, ctx.t * 0.4, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.78,
      gradient: ctx.altGradient,
    });
  },

  /** 66. Faux du Faucheur (orientée) : long manche diagonal + lame double arc acérée + âmes fuyantes. */
  reaperScythe(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.32);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.64 * Math.max(0.85, ctx.s * 0.72);
    const bob = Math.sin(ctx.t * 2.1) * 0.1;
    const toW = (lx, ly) => [
      ctx.px + basis.rx * lx + basis.fx * back,
      Math.max(ctx.py + 0.14, ctx.py + ly + bob),
      ctx.pz + basis.rz * lx + basis.fz * back,
    ];

    const hBot = toW(-0.78 * scale, 0.28);
    const hTop = toW(0.74 * scale, 2.35 + 0.75 * scale);
    const bladeTip = toW(-1.18 * scale, 1.55 + 0.48 * scale);

    if (ctx.frame % 2 === 0) {
      // Long manche diagonal
      emitSegment(ctx, hBot, hTop, 9, {
        includeEnd: true,
        size: 0.21,
        life: 0.86,
        gradient: ctx.altGradient,
      });
      // Orbe / anneau de jonction au sommet du manche
      emitPoint(ctx, hTop[0], hTop[1], hTop[2], {
        size: 0.34,
        life: 0.72,
        speed: 0.25,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    } else {
      // Dos extérieur de la lame en croissant
      emitArc(
        ctx,
        hTop,
        toW(-0.18 * scale, 2.85 + 0.98 * scale),
        bladeTip,
        8,
        {
          includeEnd: true,
          size: 0.25,
          life: 0.86,
          gradient: ctx.gradient,
        },
      );
      // Tranchant intérieur lumineux
      emitArc(
        ctx,
        toW(0.46 * scale, 2.02 + 0.65 * scale),
        toW(-0.18 * scale, 2.42 + 0.78 * scale),
        bladeTip,
        6,
        {
          includeEnd: true,
          size: 0.19,
          life: 0.86,
          texture: ctx.aura.accentParticle,
          gradient: ctx.coreGradient,
        },
      );
    }
    // Âme / braise qui s'échappe de la pointe
    emitPoint(ctx, bladeTip[0], bladeTip[1], bladeTip[2], {
      size: 0.28,
      life: 0.66,
      speed: 0.65,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.gradient,
    });
    emitStarSeal(ctx, 1.22 * scale, 5, 2, 0.12, -ctx.t * 0.45, 2, {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.16,
      life: 0.8,
      gradient: ctx.altGradient,
    });
  },

  /** 67. Grimoire Runique (orientée) : livre ouvert en lévitation + pages arquées + glyphes ascendants. */
  runeGrimoire(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.35);
    const scale = Math.max(0.85, ctx.s);
    const orbX = basis.rx * (0.98 * scale) + basis.fx * (0.45 * scale);
    const orbZ = basis.rz * (0.98 * scale) + basis.fz * (0.45 * scale);
    const cx = ctx.px + orbX;
    const cy = ctx.py + 1.48 + 0.28 * scale + Math.sin(ctx.t * 2.8) * 0.12;
    const cz = ctx.pz + orbZ;
    const pw = 0.56 * scale;
    const ph = 0.38 * scale;
    const toBook = (lx, ly, lz) => [
      cx + basis.rx * lx + basis.fx * lz,
      Math.max(ctx.py + 0.2, cy + ly),
      cz + basis.rz * lx + basis.fz * lz,
    ];

    // Dos du livre (tranche centrale)
    emitSegment(ctx, toBook(0, -ph * 0.45, -ph * 0.4), toBook(0, ph * 0.45, ph * 0.4), 3, {
      includeEnd: true,
      size: 0.2,
      life: 0.84,
      gradient: ctx.coreGradient,
    });
    // Pages gauche et droite arquées
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    emitArc(ctx, toBook(0, -ph * 0.45, -ph * 0.4), toBook(side * pw * 0.55, -ph * 0.2, -ph * 0.32), toBook(side * pw, -ph * 0.38, -ph * 0.42), 4, {
      includeEnd: true,
      size: 0.18,
      life: 0.84,
      gradient: ctx.gradient,
    });
    emitArc(ctx, toBook(0, ph * 0.45, ph * 0.4), toBook(side * pw * 0.55, ph * 0.68, ph * 0.44), toBook(side * pw, ph * 0.5, ph * 0.38), 4, {
      includeEnd: true,
      size: 0.18,
      life: 0.84,
      gradient: ctx.gradient,
    });
    emitSegment(ctx, toBook(side * pw, -ph * 0.38, -ph * 0.42), toBook(side * pw, ph * 0.5, ph * 0.38), 3, {
      includeEnd: true,
      size: 0.18,
      life: 0.84,
      gradient: ctx.altGradient,
    });
    // Glyphes brillants jaillissant des pages
    emitPoint(ctx, cx, cy + ph * 0.65, cz, {
      size: 0.26,
      life: 0.68,
      speed: 0.9,
      dir1: [-0.2, 0.9, -0.2],
      dir2: [0.2, 1.4, 0.2],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    // Sceau hexagonal au sol autour du joueur
    emitStarSeal(ctx, 1.24 * scale, 6, 2, 0.12, ctx.t * 0.5, 2, {
      edgeStride: 2,
      edgePhase: ctx.frame,
      size: 0.17,
      life: 0.82,
      gradient: ctx.altGradient,
    });
    emitFlatRing(ctx, 1.32 * scale, 0.1, 14, -ctx.t * 0.6, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.82,
      gradient: ctx.gradient,
    });
  },

  /** 68. Ailes de Fée (orientée) : 4 lobes gracieux nervurés à battement vif + poussière magique. */
  fairyWings(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.3);
    const scale = Math.max(0.85, ctx.s);
    const flap = Math.sin(ctx.t * 7.2) * 0.34;
    const cf = Math.cos(flap);
    const sf = Math.sin(flap);
    const shY = ctx.py + 1.36 + 0.28 * scale;
    const back = -0.36 * Math.max(0.8, ctx.s * 0.65);
    const side = ctx.frame % 2 === 0 ? -1 : 1;
    const toWing = (lx, ly) => {
      const wx = side * lx * cf;
      const wz = back - lx * sf * 0.72;
      return [
        ctx.px + basis.rx * wx + basis.fx * wz,
        Math.max(ctx.py + 0.18, shY + ly),
        ctx.pz + basis.rz * wx + basis.fz * wz,
      ];
    };

    const root = toWing(0.14 * scale, 0);
    // Grand lobe supérieur pointu
    const upTip = toWing(1.52 * scale, 1.05 * scale);
    emitArc(ctx, root, toWing(0.78 * scale, 1.28 * scale), upTip, 6, {
      includeEnd: true,
      size: 0.21,
      life: 0.82,
      gradient: ctx.gradient,
    });
    emitArc(ctx, upTip, toWing(1.38 * scale, 0.12 * scale), root, 5, {
      skipStart: true,
      size: 0.19,
      life: 0.82,
      gradient: ctx.altGradient,
    });
    // Lobe inférieur en goutte
    const loTip = toWing(1.02 * scale, -0.78 * scale);
    emitArc(ctx, root, toWing(1.18 * scale, -0.18 * scale), loTip, 5, {
      includeEnd: true,
      size: 0.18,
      life: 0.82,
      gradient: ctx.altGradient,
    });
    emitArc(ctx, loTip, toWing(0.45 * scale, -0.82 * scale), root, 4, {
      skipStart: true,
      size: 0.16,
      life: 0.82,
      gradient: ctx.coreGradient,
    });
    // Nervure centrale + poussière scintillante
    emitSegment(ctx, root, toWing(1.15 * scale, 0.72 * scale), 3, {
      includeEnd: true,
      size: 0.15,
      life: 0.76,
      texture: "glint",
      gradient: ctx.coreGradient,
    });
    emitPoint(ctx, upTip[0], upTip[1], upTip[2], {
      size: 0.24,
      life: 0.66,
      speed: 0.5,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 69. Trident Royal (orientée) : hampe dressée dans le dos + 3 pointes barbelées + vague au sol. */
  tridentTempest(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.3);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.66 * Math.max(0.85, ctx.s * 0.72);
    const bob = Math.sin(ctx.t * 2.5) * 0.1;
    const baseH = 0.26;
    const forkH = 1.92 + 0.56 * scale;
    const tipH = 2.75 + 0.88 * scale;
    const w = 0.72 * scale;
    const toW = (lx, ly) => [
      ctx.px + basis.rx * lx + basis.fx * back,
      Math.max(ctx.py + 0.14, ctx.py + ly + bob),
      ctx.pz + basis.rz * lx + basis.fz * back,
    ];

    if (ctx.frame % 2 === 0) {
      // Hampe + pointe centrale plus longue
      emitSegment(ctx, toW(0, baseH), toW(0, tipH + 0.25 * scale), 10, {
        includeEnd: true,
        size: 0.22,
        life: 0.86,
        gradient: ctx.gradient,
      });
      const tip = toW(0, tipH + 0.25 * scale);
      emitPoint(ctx, tip[0], tip[1], tip[2], {
        size: 0.32,
        life: 0.7,
        speed: 0.4,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    } else {
      // Garde courbée reliant les 3 dents
      emitArc(ctx, toW(-w, forkH + 0.16 * scale), toW(0, forkH - 0.18 * scale), toW(w, forkH + 0.16 * scale), 6, {
        includeEnd: true,
        size: 0.21,
        life: 0.86,
        gradient: ctx.coreGradient,
      });
      // Dents gauche et droite légèrement courbées
      emitArc(ctx, toW(-w, forkH + 0.16 * scale), toW(-w * 1.18, (forkH + tipH) * 0.52), toW(-w * 0.86, tipH), 5, {
        includeEnd: true,
        size: 0.21,
        life: 0.86,
        gradient: ctx.altGradient,
      });
      emitArc(ctx, toW(w, forkH + 0.16 * scale), toW(w * 1.18, (forkH + tipH) * 0.52), toW(w * 0.86, tipH), 5, {
        includeEnd: true,
        size: 0.21,
        life: 0.86,
        gradient: ctx.altGradient,
      });
    }
    // Vague sinusoïdale circulaire au sol
    const r = 1.25 * scale;
    const waveN = scaledCount(18, ctx.lineDensity, 12);
    for (let i = ctx.frame % 2; i < waveN; i += 2) {
      const a = (i / waveN) * TAU + ctx.t * 1.3;
      const wy = 0.18 + Math.max(0, Math.sin(a * 4 - ctx.t * 4.5)) * 0.28 * scale;
      emitCrisp(ctx, ctx.px + Math.cos(a) * r, ctx.py + wy, ctx.pz + Math.sin(a) * r, {
        size: 0.18,
        life: 0.76,
        texture: ctx.aura.accentParticle,
        gradient: ctx.altGradient,
      });
    }
  },

  /** 70. Tambours de Raijin (orientée) : grand arc dorsal portant 7 orbes/tambours reliés d'éclairs. */
  raijinDrums(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.28);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.68 * Math.max(0.85, ctx.s * 0.72);
    const r = 1.38 * scale;
    const cy = ctx.py + 1.48 + 0.45 * scale;
    const toW = (lx, ly) => [
      ctx.px + basis.rx * lx + basis.fx * back,
      Math.max(ctx.py + 0.18, cy + ly),
      ctx.pz + basis.rz * lx + basis.fz * back,
    ];

    // Anneau dorsal principal
    const ringPts = scaledCount(22, ctx.lineDensity, 16);
    const subA = (((ctx.frame >> 1) & 1) * 0.5) * (TAU / ringPts);
    for (let i = ctx.frame % 2; i < ringPts; i += 2) {
      const a = (i / ringPts) * TAU + ctx.t * 0.35 + subA;
      const p = toW(Math.cos(a) * r, Math.sin(a) * r);
      emitCrisp(ctx, p[0], p[1], p[2], {
        size: 0.19,
        life: 0.84,
        gradient: ctx.gradient,
      });
    }
    // 7 tambours / sceaux circulaires répartis sur l'anneau (alternés 3/4 par frame)
    const drums = 7;
    const dr = 0.2 * scale;
    for (let d = ctx.frame % 2; d < drums; d += 2) {
      const a = (d / drums) * TAU - Math.PI * 0.5 + ctx.t * 0.35;
      const dx = Math.cos(a) * r;
      const dy = Math.sin(a) * r;
      const center = toW(dx, dy);
      emitPoint(ctx, center[0], center[1], center[2], {
        size: 0.32,
        life: 0.74,
        speed: 0.18,
        texture: ctx.aura.accentParticle,
        blend: 2,
        gradient: ctx.coreGradient,
      });
      // Petit anneau autour de chaque tambour (4 points cardinaux)
      for (let q = 0; q < 4; q++) {
        const qa = (q / 4) * TAU + ctx.t * 2.5;
        const qp = toW(dx + Math.cos(qa) * dr, dy + Math.sin(qa) * dr);
        emitCrisp(ctx, qp[0], qp[1], qp[2], {
          size: 0.16,
          life: 0.78,
          gradient: ctx.altGradient,
        });
      }
    }
    emitFlatRing(ctx, 1.15 * scale, 0.12, 12, -ctx.t * 0.9, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.76,
      gradient: ctx.altGradient,
    });
  },

  /** 71. Œil d'Ophanim (orientée) : grand œil céleste en amande + pupille fendue + 2 roues croisées. */
  ophanimEye(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.25);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.74 * Math.max(0.85, ctx.s * 0.72);
    const cy = ctx.py + 2.08 + 0.62 * scale + Math.sin(ctx.t * 1.9) * 0.08;
    const ew = 1.12 * scale;
    const eh = 0.58 * scale;
    const toW = (lx, ly) => [
      ctx.px + basis.rx * lx + basis.fx * back,
      Math.max(ctx.py + 0.22, cy + ly),
      ctx.pz + basis.rz * lx + basis.fz * back,
    ];

    // Paupières supérieure et inférieure (forme d'amande nette)
    if (ctx.frame % 2 === 0) {
      emitArc(ctx, toW(-ew, 0), toW(0, eh * 1.55), toW(ew, 0), 8, {
        includeEnd: true,
        size: 0.23,
        life: 0.86,
        gradient: ctx.gradient,
      });
    } else {
      emitArc(ctx, toW(-ew, 0), toW(0, -eh * 1.55), toW(ew, 0), 8, {
        includeEnd: true,
        size: 0.23,
        life: 0.86,
        gradient: ctx.gradient,
      });
    }
    // Iris circulaire + pupille verticale rayonnante
    const ir = eh * 0.56;
    const irisN = scaledCount(12, ctx.lineDensity, 8);
    for (let i = ctx.frame % 2; i < irisN; i += 2) {
      const a = (i / irisN) * TAU;
      const p = toW(Math.cos(a) * ir, Math.sin(a) * ir);
      emitCrisp(ctx, p[0], p[1], p[2], {
        size: 0.18,
        life: 0.82,
        gradient: ctx.altGradient,
      });
    }
    emitSegment(ctx, toW(0, -ir * 0.78), toW(0, ir * 0.78), 3, {
      includeEnd: true,
      size: 0.22,
      life: 0.8,
      texture: "glint",
      gradient: ctx.coreGradient,
    });
    // 2 anneaux d'Ophanim inclinés qui entourent le joueur
    const r = 1.48 * scale;
    const ringCy = ctx.py + 1.35 + 0.36 * scale;
    const which = ctx.frame % 2;
    emitTiltedRing(ctx, r, ringCy, 14, ctx.t * 0.55 + which * 1.57, which === 0 ? 0.52 : -0.52, ctx.t * 1.4, {
      stride: 2,
      phase: ctx.frame >> 1,
      size: 0.18,
      life: 0.82,
      texture: which === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
      gradient: which === 0 ? ctx.altGradient : ctx.coreGradient,
    });
  },

  /** 72. Roue Solaire (orientée) : mandorle mécanique à 8 rayons tournant dans le dos + anneau de base. */
  solarChariot(ctx) {
    const basis = getPlayerBasis(ctx.playerId, ctx.t * 0.28);
    const scale = Math.max(0.85, ctx.s);
    const back = -0.72 * Math.max(0.85, ctx.s * 0.72);
    const r = 1.42 * scale;
    const cy = ctx.py + 1.52 + 0.48 * scale;
    const spin = ctx.t * 0.95;
    const toW = (lx, ly) => [
      ctx.px + basis.rx * lx + basis.fx * back,
      Math.max(ctx.py + 0.14, cy + ly),
      ctx.pz + basis.rz * lx + basis.fz * back,
    ];

    // Jante extérieure + jante intérieure
    const outerN = scaledCount(20, ctx.lineDensity, 14);
    const subOut = (((ctx.frame >> 1) & 1) * 0.5) * (TAU / outerN);
    for (let i = ctx.frame % 2; i < outerN; i += 2) {
      const a = (i / outerN) * TAU + spin + subOut;
      const p = toW(Math.cos(a) * r, Math.sin(a) * r);
      emitCrisp(ctx, p[0], p[1], p[2], {
        size: 0.22,
        life: 0.84,
        gradient: ctx.gradient,
      });
    }
    const innerN = scaledCount(14, ctx.lineDensity, 10);
    for (let i = (ctx.frame + 1) % 2; i < innerN; i += 2) {
      const a = (i / innerN) * TAU - spin;
      const p = toW(Math.cos(a) * r * 0.48, Math.sin(a) * r * 0.48);
      emitCrisp(ctx, p[0], p[1], p[2], {
        size: 0.18,
        life: 0.84,
        gradient: ctx.coreGradient,
      });
    }
    // 8 rayons solaires avec pointes dépassantes (2 par frame)
    for (let k = ctx.frame % 4; k < 8; k += 4) {
      const a = (k / 8) * TAU + spin;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      emitSegment(ctx, toW(ca * r * 0.48, sa * r * 0.48), toW(ca * r * 1.24, sa * r * 1.24), 4, {
        includeEnd: true,
        size: 0.2,
        life: 0.82,
        texture: k % 2 === 0 ? "glint" : ctx.aura.accentParticle,
        gradient: k % 2 === 0 ? ctx.coreGradient : ctx.altGradient,
      });
    }
    emitFlatRing(ctx, 1.22 * scale, 0.12, 12, -spin * 0.7, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.78,
      gradient: ctx.altGradient,
    });
  },

  /** 73. Rose des Vents : grande boussole 8 pointes au sol + anneau gradué + aiguille nord brillante. */
  compassRose(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.48 * scale;
    const rot = ctx.t * 0.35;
    const y = ctx.py + 0.14;

    emitFlatRing(ctx, r * 0.86, 0.12, 18, -rot * 0.5, {
      stride: 2,
      phase: ctx.frame,
      size: 0.18,
      life: 0.84,
      gradient: ctx.gradient,
    });
    // 4 grandes pointes cardinales (losanges) + 4 diagonales (entrelacées)
    const start = ctx.frame % 2;
    for (let i = start; i < 8; i += 2) {
      const a = (i / 8) * TAU + rot;
      const isCardinal = i % 2 === 0;
      const len = isCardinal ? r * 1.18 : r * 0.76;
      const baseR = r * 0.24;
      const wA = isCardinal ? 0.24 : 0.18;
      const tip = [ctx.px + Math.cos(a) * len, y + (isCardinal ? 0.1 : 0.04), ctx.pz + Math.sin(a) * len];
      const left = [ctx.px + Math.cos(a - wA) * baseR, y, ctx.pz + Math.sin(a - wA) * baseR];
      const right = [ctx.px + Math.cos(a + wA) * baseR, y, ctx.pz + Math.sin(a + wA) * baseR];
      emitSegment(ctx, left, tip, isCardinal ? 3 : 2, {
        includeEnd: true,
        size: isCardinal ? 0.2 : 0.16,
        life: 0.84,
        gradient: i === 0 ? ctx.coreGradient : isCardinal ? ctx.gradient : ctx.altGradient,
      });
      emitSegment(ctx, right, tip, isCardinal ? 3 : 2, {
        size: isCardinal ? 0.2 : 0.16,
        life: 0.84,
        gradient: i === 0 ? ctx.coreGradient : ctx.altGradient,
      });
    }
    // Étoile polaire flottant au-dessus du centre
    emitPoint(ctx, ctx.px + Math.cos(rot) * r * 1.18, y + 0.32 * scale, ctx.pz + Math.sin(rot) * r * 1.18, {
      size: 0.28,
      life: 0.68,
      speed: 0.3,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 74. Pyramide Obélisque : pyramide égyptienne 3D nette autour du joueur + œil/cristal zénithal. */
  pyramidObelisk(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.48 * scale;
    const rot = ctx.t * 0.45;
    const baseY = ctx.py + 0.14;
    const apexY = ctx.py + 2.55 + 0.85 * scale;
    const apex = [ctx.px, apexY, ctx.pz];
    const corners = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + rot;
      corners.push([ctx.px + Math.cos(a) * r, baseY, ctx.pz + Math.sin(a) * r]);
    }
    // 2 faces/arêtes par frame (base + arête montante vers le sommet)
    for (let i = ctx.frame % 2; i < 4; i += 2) {
      const c1 = corners[i];
      const c2 = corners[(i + 1) % 4];
      emitSegment(ctx, c1, c2, 5, {
        size: 0.2,
        life: 0.86,
        gradient: ctx.altGradient,
      });
      emitSegment(ctx, c1, apex, 6, {
        includeEnd: true,
        size: 0.22,
        life: 0.86,
        gradient: ctx.gradient,
      });
    }
    // Anneau flottant de pyramide tronquée + cristal zénithal
    emitFlatRing(ctx, r * 0.28, apexY - ctx.py - 0.35 * scale, 10, -rot * 2, {
      stride: 2,
      phase: ctx.frame,
      size: 0.17,
      life: 0.8,
      texture: "glint",
      gradient: ctx.coreGradient,
    });
    emitPoint(ctx, ctx.px, apexY + 0.32 * scale, ctx.pz, {
      size: 0.36,
      life: 0.68,
      speed: 0.25,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 75. Atome de Bohr 3D : 3 orbites inclinées à 60° + 3 électrons rapides + noyau pulsant. */
  atomBohr(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.46 * scale;
    const cy = ctx.py + 1.42 + 0.42 * scale;
    const baseYaw = ctx.t * 0.28;
    const orbitIdx = ctx.frame % 3;

    // 1 orbite complète entrelacée par frame (les 3 brillent en continu ensemble)
    const yaw = baseYaw + (orbitIdx * Math.PI) / 3;
    const pitch = 1.05;
    emitTiltedRing(ctx, r, cy, 18, yaw, pitch, 0, {
      size: 0.18,
      life: 0.86,
      gradient: orbitIdx === 0 ? ctx.gradient : orbitIdx === 1 ? ctx.altGradient : ctx.accentGradient,
    });
    // Les 3 électrons filent à grande vitesse à chaque frame
    for (let e = 0; e < 3; e++) {
      const eyaw = baseYaw + (e * Math.PI) / 3;
      const ea = ctx.t * (3.6 + e * 0.45) + (e * TAU) / 3;
      const [rx, ry, rz] = rotYX(Math.cos(ea) * r, 0, Math.sin(ea) * r, eyaw, pitch);
      emitPoint(ctx, ctx.px + rx, Math.max(ctx.py + 0.18, cy + ry), ctx.pz + rz, {
        size: 0.32,
        life: 0.6,
        speed: 0.22,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    // Noyau lumineux au-dessus de la tête
    emitPoint(ctx, ctx.px, cy + 0.92 * scale, ctx.pz, {
      size: 0.3,
      life: 0.64,
      speed: 0.25,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.coreGradient,
    });
  },

  /** 76. Sablier Chrono : 2 cônes inversés entourant le joueur + filet d'étoiles qui s'écoule. */
  hourglassChrono(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.28 * scale;
    const botY = 0.16;
    const topY = 2.48 + 0.75 * scale;
    const midY = (botY + topY) * 0.5;
    const rot = ctx.t * 0.55;

    emitFlatRing(ctx, r, botY, 16, rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.86,
      gradient: ctx.gradient,
    });
    emitFlatRing(ctx, r, topY, 16, -rot, {
      stride: 2,
      phase: ctx.frame,
      size: 0.2,
      life: 0.86,
      gradient: ctx.gradient,
    });
    // 4 montants en X qui se croisent au col central (2 par frame)
    for (let i = ctx.frame % 2; i < 4; i += 2) {
      const a = (i / 4) * TAU + rot;
      const aOpp = a + Math.PI;
      const pTop = [ctx.px + Math.cos(a) * r, ctx.py + topY, ctx.pz + Math.sin(a) * r];
      const pBot = [ctx.px + Math.cos(aOpp) * r, ctx.py + botY, ctx.pz + Math.sin(aOpp) * r];
      emitSegment(ctx, pTop, pBot, 6, {
        size: 0.18,
        life: 0.84,
        gradient: ctx.altGradient,
      });
    }
    // Filet de sable lumineux tombant dans l'axe central
    const fall = (ctx.t * 1.4) % 1;
    const sandY = ctx.py + midY - fall * (midY - botY - 0.18);
    emitPoint(ctx, ctx.px, sandY, ctx.pz, {
      size: 0.26,
      life: 0.62,
      speed: 0.6,
      dir1: [-0.05, -0.9, -0.05],
      dir2: [0.05, -1.2, 0.05],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, r * 0.24, midY, 8, rot * 2.2, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.8,
      gradient: ctx.coreGradient,
    });
  },

  /** 77. Portée & Notes Musicales : double ruban ondulé + 3 notes de musique géométriques en orbite. */
  musicNotes(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.32 * scale;
    const spin = ctx.t * 0.9;

    // 2 lignes de portée sinusoïdales autour du joueur
    const strand = ctx.frame % 2;
    const staffN = scaledCount(14, ctx.lineDensity, 10);
    for (let i = 0; i < staffN; i++) {
      const a = (i / staffN) * TAU + spin;
      const y = 0.85 + strand * 0.38 * scale + Math.sin(a * 2 + ctx.t * 2.5) * 0.28 * scale;
      emitCrisp(ctx, ctx.px + Math.cos(a) * r, Math.max(ctx.py + 0.18, ctx.py + y), ctx.pz + Math.sin(a) * r, {
        size: 0.15,
        life: 0.82,
        gradient: strand === 0 ? ctx.altGradient : ctx.gradient,
      });
    }
    // 3 notes de musique (tête + hampe + crochet) alternées (1-2 par frame)
    const noteIdx = ctx.frame % 3;
    const na = (noteIdx / 3) * TAU - spin * 1.15;
    const nx = ctx.px + Math.cos(na) * (r * 0.96);
    const nz = ctx.pz + Math.sin(na) * (r * 0.96);
    const ny = ctx.py + 1.15 + 0.36 * scale + Math.sin(ctx.t * 3.2 + noteIdx * 2.1) * 0.26 * scale;
    const tx = -Math.sin(na);
    const tz = Math.cos(na);
    const stemH = 0.68 * scale;
    // Tête de note
    emitPoint(ctx, nx, ny, nz, {
      size: 0.34,
      life: 0.72,
      speed: 0.14,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.coreGradient,
    });
    // Hampe verticale
    emitSegment(ctx, [nx, ny, nz], [nx, ny + stemH, nz], 4, {
      includeEnd: true,
      size: 0.19,
      life: 0.84,
      gradient: ctx.gradient,
    });
    // Drapeau courbé
    emitArc(
      ctx,
      [nx, ny + stemH, nz],
      [nx + tx * 0.28 * scale, ny + stemH * 0.86, nz + tz * 0.28 * scale],
      [nx + tx * 0.34 * scale, ny + stemH * 0.48, nz + tz * 0.34 * scale],
      4,
      {
        includeEnd: true,
        size: 0.18,
        life: 0.84,
        texture: "glint",
        gradient: ctx.coreGradient,
      },
    );
  },

  /** 78. Festival des Lanternes : 6 lanternes célestes à cadre losange et flamme chaude en ascension. */
  lanternFestival(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.38 * scale;
    const maxH = 2.55 + 0.65 * scale;
    const lh = 0.24 * scale;
    const lw = 0.16 * scale;

    // 3 lanternes dessinées par frame (6 au total en continu)
    for (let i = ctx.frame % 2; i < 6; i += 2) {
      const cycle = ((ctx.t * 0.26 + i / 6) % 1);
      const a = (i / 6) * TAU + ctx.t * 0.52 + Math.sin(ctx.t * 1.6 + i) * 0.18;
      const lr = r * (0.78 + 0.28 * Math.sin(cycle * Math.PI));
      const lx = ctx.px + Math.cos(a) * lr;
      const lz = ctx.pz + Math.sin(a) * lr;
      const ly = ctx.py + 0.42 + cycle * maxH;

      // Flamme centrale chaude
      emitPoint(ctx, lx, ly, lz, {
        size: 0.3,
        life: 0.72,
        speed: 0.18,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
      // Silhouette de lanterne (haut, bas, 4 coins)
      emitCrisp(ctx, lx, ly + lh, lz, { size: 0.18, life: 0.8, gradient: ctx.gradient });
      emitCrisp(ctx, lx, Math.max(ctx.py + 0.16, ly - lh), lz, { size: 0.18, life: 0.8, gradient: ctx.altGradient });
      emitCrisp(ctx, lx + lw, ly, lz, { size: 0.17, life: 0.8, gradient: ctx.gradient });
      emitCrisp(ctx, lx - lw, ly, lz, { size: 0.17, life: 0.8, gradient: ctx.gradient });
      emitCrisp(ctx, lx, ly, lz + lw, { size: 0.17, life: 0.8, gradient: ctx.gradient });
      emitCrisp(ctx, lx, ly, lz - lw, { size: 0.17, life: 0.8, gradient: ctx.gradient });
    }
    emitFlatRing(ctx, r * 0.9, 0.12, 12, -ctx.t * 0.35, {
      stride: 2,
      phase: ctx.frame,
      size: 0.15,
      life: 0.78,
      gradient: ctx.altGradient,
    });
  },

  /** 79. Toile d'Araignée : toile octogonale géométrique au sol (8 rayons + 2 anneaux) + fils tendus. */
  spiderWeb(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.62 * scale;
    const rot = ctx.t * 0.18;
    const y = ctx.py + 0.14;
    const spokes = 8;

    // 4 rayons par frame (8 visibles)
    for (let i = ctx.frame % 2; i < spokes; i += 2) {
      const a = (i / spokes) * TAU + rot;
      const pIn = [ctx.px + Math.cos(a) * (r * 0.18), y, ctx.pz + Math.sin(a) * (r * 0.18)];
      const pOut = [ctx.px + Math.cos(a) * r, y, ctx.pz + Math.sin(a) * r];
      emitSegment(ctx, pIn, pOut, 4, {
        includeEnd: true,
        size: 0.16,
        life: 0.86,
        gradient: ctx.gradient,
      });
    }
    // 2 toiles polygonales légèrement creusées vers l'intérieur (4 arêtes par frame)
    for (let i = ctx.frame % 2; i < spokes; i += 2) {
      const a1 = (i / spokes) * TAU + rot;
      const a2 = ((i + 1) / spokes) * TAU + rot;
      const am = (a1 + a2) * 0.5;
      for (const frac of [0.54, 0.92]) {
        const rr = r * frac;
        emitArc(
          ctx,
          [ctx.px + Math.cos(a1) * rr, y, ctx.pz + Math.sin(a1) * rr],
          [ctx.px + Math.cos(am) * rr * 0.86, y + 0.04, ctx.pz + Math.sin(am) * rr * 0.86],
          [ctx.px + Math.cos(a2) * rr, y, ctx.pz + Math.sin(a2) * rr],
          2,
          {
            size: 0.15,
            life: 0.86,
            gradient: frac > 0.7 ? ctx.altGradient : ctx.coreGradient,
          },
        );
      }
    }
    // 1 fil de soie vertical scintillant en bordure
    const fa = ((ctx.frame % 4) / 4) * TAU + rot;
    const fx = ctx.px + Math.cos(fa) * r;
    const fz = ctx.pz + Math.sin(fa) * r;
    emitSegment(ctx, [fx, y, fz], [fx, ctx.py + 1.9 + 0.45 * scale, fz], 4, {
      includeEnd: true,
      size: 0.14,
      life: 0.76,
      texture: "glint",
      gradient: ctx.coreGradient,
    });
  },

  /** 80. Rideaux d'Aurore Boréale : 2 nappes sinusoïdales verticales ondulantes au-dessus du joueur. */
  auroraCurtain(ctx) {
    const scale = Math.max(0.85, ctx.s);
    const r = 1.48 * scale;
    const baseY = ctx.py + 1.25 + 0.28 * scale;
    const bandH = 1.15 + 0.42 * scale;
    const ribbon = ctx.frame % 2;
    const yawOff = ribbon * Math.PI + ctx.t * 0.35;

    // Colonnes verticales ondulant le long d'un arc de 155° (densité adaptée à la taille)
    const cols = scaledCount(7, Math.min(1.6, ctx.lineDensity), 6);
    for (let i = 0; i < cols; i++) {
      const f = i / Math.max(1, cols - 1);
      const a = yawOff + (f - 0.5) * 2.7;
      const waveR = r + Math.sin(f * 5.2 + ctx.t * 2.2 + ribbon * 1.7) * 0.32 * scale;
      const x = ctx.px + Math.cos(a) * waveR;
      const z = ctx.pz + Math.sin(a) * waveR;
      const y0 = baseY + Math.sin(f * 4.0 - ctx.t * 1.8) * 0.24 * scale;
      const colH = bandH * (0.65 + 0.35 * Math.sin(f * Math.PI));
      emitSegment(ctx, [x, Math.max(ctx.py + 0.3, y0), z], [x, y0 + colH, z], 3, {
        includeEnd: true,
        size: 0.22,
        life: 0.84,
        texture: i % 2 === 0 ? ctx.aura.particle : ctx.aura.accentParticle,
        gradient: ribbon === 0 ? (i % 2 === 0 ? ctx.gradient : ctx.altGradient) : ctx.accentGradient,
      });
    }
    emitFlatRing(ctx, r * 0.94, 0.12, 12, -ctx.t * 0.3, {
      stride: 2,
      phase: ctx.frame,
      size: 0.16,
      life: 0.78,
      gradient: ctx.coreGradient,
    });
  },
};

export const REGISTERED_SHAPES = Object.freeze(Object.keys(SHAPES));

// =========================================================================
// COUCHES SUPPLÉMENTAIRES AUTOMATIQUES SELON LA RARETÉ (Legendary -> Sovereign)
// =========================================================================

/** Ajoute des ornements lumineux et couches géométriques selon la rareté
 *  (dès Common avec micro-éclat discret jusqu'au sanctuaire Sovereign). */
function renderTierEmbellishments(ctx) {
  const chance = ctx.aura.chance;
  const s = ctx.s;
  const f = ctx.frame;
  const pulse = 1 + Math.sin(ctx.t * 2.6) * 0.045;

  // Common & Uncommon (1/2 - 1/49) : éclat subtil proche du joueur + micro-étincelle orbitale
  if (chance < 50) {
    const r = (chance >= 15 ? 0.98 : 0.72) * s * pulse;
    const a = ctx.t * (chance >= 15 ? 2.1 : 1.5) + (f % 2) * Math.PI;
    emitPoint(
      ctx,
      ctx.px + Math.cos(a) * r,
      ctx.py + 0.38 + Math.sin(ctx.t * 3.2 + f) * 0.28,
      ctx.pz + Math.sin(a) * r,
      {
        size: chance >= 15 ? 0.18 : 0.14,
        life: 0.42,
        speed: 0.48,
        jitter: 0.04,
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      },
    );
    if (chance >= 15) {
      emitFlatRing(ctx, r * 1.08, 0.07, 10, -ctx.t * 0.7, {
        stride: 5,
        phase: f,
        size: 0.14,
        life: 0.46,
        texture: ctx.aura.accentParticle,
        blend: 2,
        gradient: ctx.altGradient,
      });
    }
    return;
  }

  // Légère lueur ascendante très discrète (1 frame sur 2) pour ne pas masquer la forme en nuage
  if (f % 2 === 0 && !ctx.crowded) {
    api.playParticleEffect({
      pos1: [ctx.px - 0.34, ctx.py + 0.18, ctx.pz - 0.34],
      pos2: [ctx.px + 0.34, ctx.py + 1.4, ctx.pz + 0.34],
      dir1: [-0.08, 0.55, -0.08],
      dir2: [0.08, 0.95, 0.08],
      texture: "glint",
      minLifeTime: Math.max(0.1, 0.2 * ctx.lifeScale),
      maxLifeTime: Math.max(0.15, 0.36 * ctx.lifeScale),
      minEmitPower: 0.25,
      maxEmitPower: 0.55,
      minSize: 0.09 * Math.min(1.6, ctx.crispSizeScale || ctx.sizeScale),
      maxSize: 0.16 * Math.min(1.6, ctx.crispSizeScale || ctx.sizeScale),
      manualEmitCount: 1,
      gravity: [0, 0.4, 0],
      colorGradients: ctx.coreGradient,
      velocityGradients: [
        { timeFraction: 0, factor: 1.0, factor2: 1.1 },
        { timeFraction: 1, factor: 0.2, factor2: 0.35 },
      ],
      blendMode: 2,
      hideDist: ctx.hideDist,
    });
  }

  // Étoiles jumelles en spirale brillante autour du joueur dès Epic+ (1/200)
  if (chance >= 200) {
    const orbitR = Math.min(2.4, 0.72 + 0.28 * s) * pulse;
    const oa = ctx.t * 2.4 + (f % 2) * Math.PI;
    const oy = 0.85 + Math.sin(ctx.t * 3.1 + (f % 2) * Math.PI) * 0.65 + Math.min(0.9, s * 0.14);
    emitPoint(ctx, ctx.px + Math.cos(oa) * orbitR, ctx.py + oy, ctx.pz + Math.sin(oa) * orbitR, {
      size: 0.23,
      life: 0.44,
      speed: 0.32,
      jitter: 0.05,
      texture: f % 2 === 0 ? "glint" : "critical_hit",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  }

  // Rare & Epic (1/50 - 1/999) : anneau extérieur net + éclats montants (Epic)
  if (chance < 1_000) {
    const outerR = (chance >= 200 ? 1.62 : 1.45) * s * pulse;
    emitFlatRing(ctx, outerR, 0.09, scaledCount(14, ctx.density, 8), -ctx.t * 0.5, {
      stride: 3,
      phase: f,
      size: 0.17,
      life: 0.54,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.altGradient,
    });
    if (chance >= 200) {
      const a = (f % 4) * (TAU / 4) - ctx.t * 0.5;
      emitPoint(ctx, ctx.px + Math.cos(a) * outerR, ctx.py + 0.2, ctx.pz + Math.sin(a) * outerR, {
        size: 0.24,
        life: 0.6,
        speed: 1.45,
        dir1: [-0.08, 1.0, -0.08],
        dir2: [0.08, 1.7, 0.08],
        texture: "glint",
        blend: 2,
        gradient: ctx.coreGradient,
      });
    }
    return;
  }

  // Legendary - Mythic (1/1k - 1/24.9k) : large anneau extérieur + jets ascendants + onde au sol
  if (chance >= 1_000 && chance < 25_000) {
    const outerR = 1.82 * s * pulse;
    emitFlatRing(ctx, outerR, 0.09, scaledCount(20, ctx.density, 10), -ctx.t * 0.55, {
      stride: 3,
      phase: f,
      size: 0.19,
      life: 0.58,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.altGradient,
    });
    const sparkA = (f % 4) * (TAU / 4) - ctx.t * 0.55;
    emitPoint(ctx, ctx.px + Math.cos(sparkA) * outerR, ctx.py + 0.2, ctx.pz + Math.sin(sparkA) * outerR, {
      size: 0.26,
      life: 0.68,
      speed: 1.8,
      dir1: [-0.1, 1.15, -0.1],
      dir2: [0.1, 2.0, 0.1],
      texture: f % 2 === 0 ? "glint" : ctx.aura.accentParticle,
      blend: 2,
      gradient: f % 2 === 0 ? ctx.coreGradient : ctx.gradient,
    });
  }

  // Onde lumineuse pulsante au sol (Legendary+) : 1 éclat radial expansif qui donne de la vie
  if (chance >= 1_000 && f % 2 === 0) {
    const waveFrac = (ctx.t * 0.75) % 1;
    const waveR = (0.45 + waveFrac * 1.45) * s;
    const wa = (f * 1.15) % TAU;
    emitPoint(ctx, ctx.px + Math.cos(wa) * waveR, ctx.py + 0.1, ctx.pz + Math.sin(wa) * waveR, {
      size: 0.22 * (1 - waveFrac * 0.35),
      life: 0.42,
      speed: 0.9,
      dir1: [Math.cos(wa) * 0.8, 0.18, Math.sin(wa) * 0.8],
      dir2: [Math.cos(wa) * 1.2, 0.42, Math.sin(wa) * 1.2],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  }

  // Mythic - Exotic (1/5k - 1/99.9k) : grand pentagramme {5/2} au sol + sommets brillants + halo surélevé
  if (chance >= 5_000 && chance < 100_000) {
    const pentR = 1.86 * s;
    emitStarSeal(ctx, pentR, 5, 2, 0.1, ctx.t * 0.35, 3, {
      edgeStride: 3,
      edgePhase: f,
      size: 0.18,
      life: 0.62,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.accentGradient,
    });
    const va = ((f % 5) / 5) * TAU + ctx.t * 0.35;
    emitPoint(ctx, ctx.px + Math.cos(va) * pentR, ctx.py + 0.22, ctx.pz + Math.sin(va) * pentR, {
      size: 0.28,
      life: 0.52,
      speed: 1.5,
      dir1: [0, 1.2, 0],
      dir2: [0, 2.1, 0],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitFlatRing(ctx, 0.92 * s * pulse, 2.55 + 0.38 * s, 12, ctx.t * 0.95, {
      stride: 3,
      phase: f,
      size: 0.18,
      life: 0.56,
      texture: ctx.aura.particle,
      blend: 2,
      gradient: ctx.altGradient,
    });
  }

  // Exotic+ (1/25k) : large anneau tressé double brin (`twisted-ring`) + vague verticale ample
  if (chance >= 25_000) {
    const braidR = 1.94 * s;
    const braidAmp = Math.min(0.72, 0.16 * s);
    emitTwistedRing(ctx, braidR, braidAmp, 6, 0.2 + braidAmp, scaledCount(24, ctx.density, 12), -ctx.t * 0.6, {
      stride: 4,
      phase: f,
      strand: f % 2,
      size: 0.19,
      life: 0.64,
      texture: ctx.aura.accentParticle,
      gradient: f % 2 === 0 ? ctx.altGradient : ctx.accentGradient,
    });
  }

  // Divine+ (1/100k) : couronne royale haute + 4 piliers verticaux (et hexagramme pour Divine)
  if (chance >= 100_000) {
    const crownY = 3.2 + 0.58 * s + Math.sin(ctx.t * 1.9) * 0.16;
    emitFlatRing(ctx, 0.88 * s, crownY, scaledCount(12, ctx.density, 6), ctx.t * 1.1, {
      stride: 2,
      phase: f,
      size: 0.19,
      life: 0.56,
      texture: ctx.aura.accentParticle,
      gradient: ctx.altGradient,
    });
    if (chance < 500_000) {
      const hexR = 2.08 * s;
      emitStarSeal(ctx, hexR, 6, 2, 0.09, ctx.t * 0.28, 3, {
        edgeStride: 3,
        edgePhase: f,
        size: 0.18,
        life: 0.64,
        gradient: ctx.accentGradient,
      });
      // 1 pilier vertical montant sur 4 par sous-frame
      const pa = ((f % 4) / 4) * TAU + ctx.t * 0.28;
      const px = ctx.px + Math.cos(pa) * hexR;
      const pz = ctx.pz + Math.sin(pa) * hexR;
      emitSegment(ctx, [px, ctx.py + 0.15, pz], [px, ctx.py + 3.8 + 0.72 * s, pz], 4, {
        includeEnd: true,
        size: 0.21,
        life: 0.66,
        driftY: 0.1,
        texture: ctx.aura.accentParticle,
        gradient: ctx.altGradient,
      });
    }
  }

  // Celestial+ (1/500k) : heptagramme royal colossal {7/3} + lunes orbitales géantes
  if (chance >= 500_000) {
    const sealR = 2.2 * s;
    emitStarSeal(ctx, sealR, 7, 3, 0.09, -ctx.t * 0.26, 3, {
      edgeStride: 4,
      edgePhase: f,
      size: 0.18,
      life: 0.68,
      texture: ctx.aura.particle,
      gradient: ctx.accentGradient,
    });
    const moonIdx = f % 3;
    const ma = ctx.t * 1.2 + (moonIdx * TAU) / 3;
    const mr = 1.65 * s;
    emitPoint(
      ctx,
      ctx.px + Math.cos(ma) * mr,
      ctx.py + 2.8 + 0.55 * s + Math.sin(ctx.t * 2 + moonIdx) * 0.5,
      ctx.pz + Math.sin(ma) * mr,
      { size: 0.36, life: 0.56, speed: 0.12, texture: ctx.aura.accentParticle, gradient: ctx.altGradient },
    );
  }

  // Transcendent+ (1/2.5M) : dôme cathédrale d'arcs méridiens verticaux (`auraNet`)
  if (chance >= 2_500_000) {
    const domeR = 1.95 * s;
    const domeH = 3.8 + 1.15 * s;
    const meridianA = ((f % 4) / 4) * Math.PI + ctx.t * 0.3;
    const cm = Math.cos(meridianA);
    const sm = Math.sin(meridianA);
    for (let k = 1; k <= 5; k++) {
      const th = (k / 6) * Math.PI;
      const rr = Math.cos(th) * domeR;
      const yy = 0.2 + Math.sin(th) * domeH;
      emitCrisp(ctx, ctx.px + cm * rr, ctx.py + yy, ctx.pz + sm * rr, {
        size: 0.21,
        life: 0.68,
        texture: k === 3 ? ctx.aura.accentParticle : ctx.aura.particle,
        gradient: ctx.altGradient,
      });
    }
    // Faisceau céleste central montant droit vers le ciel + étoile zénithale brillante
    emitPoint(ctx, ctx.px, ctx.py + 0.6, ctx.pz, {
      size: 0.38,
      life: 1.05,
      speed: 3.6,
      count: 3,
      dir1: [-0.08, 2.4, -0.08],
      dir2: [0.08, 3.5, 0.08],
      gravity: [0, 0.9, 0],
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    emitPoint(ctx, ctx.px, ctx.py + 0.2 + domeH, ctx.pz, {
      size: 0.42,
      life: 0.48,
      speed: 0.55,
      count: 2,
      jitter: 0.12,
      texture: "critical_hit",
      blend: 2,
      gradient: ctx.coreGradient,
    });
  }

  // Sovereign (1/20M - 1/100M) : Sanctuaire Cosmique Colossal (~30 blocs de large, ~16.7 blocs de haut !)
  if (chance >= 20_000_000) {
    const grandR = 2.45 * s;
    emitFlatRing(ctx, grandR, 0.08, scaledCount(24, ctx.density, 12), ctx.t * 0.2, {
      stride: 4,
      phase: f,
      size: 0.24,
      life: 0.72,
      count: ctx.crowded ? 1 : 2,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: ctx.gradient,
    });
    // 6 monolithes de lumière perçant le ciel + éclat stellaire au sommet
    const pillarIdx = f % 6;
    const pa = (pillarIdx / 6) * TAU + ctx.t * 0.2;
    const px = ctx.px + Math.cos(pa) * grandR;
    const pz = ctx.pz + Math.sin(pa) * grandR;
    const pillarTopY = ctx.py + 6.8 + 1.6 * s;
    emitSegment(ctx, [px, ctx.py + 0.12, pz], [px, pillarTopY, pz], 5, {
      includeEnd: true,
      size: 0.25,
      life: 0.78,
      driftY: 0.16,
      texture: ctx.aura.accentParticle,
      blend: 2,
      gradient: pillarIdx % 2 === 0 ? ctx.altGradient : ctx.accentGradient,
    });
    emitPoint(ctx, px, pillarTopY, pz, {
      size: 0.44,
      life: 0.54,
      speed: 0.85,
      count: 2,
      texture: "glint",
      blend: 2,
      gradient: ctx.coreGradient,
    });
    // Seconde couronne royale immense en altitude
    emitFlatRing(ctx, 1.38 * s * pulse, 6.2 + 1.05 * s, 12, -ctx.t * 0.85, {
      stride: 3,
      phase: f,
      size: 0.24,
      life: 0.64,
      texture: ctx.aura.particle,
      blend: 2,
      gradient: ctx.coreGradient,
    });
  }
}

/** Émet une frame de particules 3D autour d'un joueur équipé d'une aura.
 *  La taille est calculée depuis la rareté (`aura.scale`) x bonus `Aura Size`. */
export function renderAuraFrame(playerId, aura, timeSec, onlineCount = 1, sizeMultiplier = 1) {
  if (!aura || !hasApi("playParticleEffect") || !hasApi("getPosition")) return;
  let pos;
  try {
    pos = api.getPosition(playerId);
  } catch {
    return;
  }
  if (!Array.isArray(pos) || pos.length < 3) return;

  const mult = Math.max(0.5, Math.min(2, Number(sizeMultiplier) || 1));
  const s = getAuraScale(aura) * mult;
  // Quand l'aura grandit (rareté OU upgrade Aura Size), on privilégie PLUS de particules
  // plus fines et serrées plutôt que quelques énormes boules floues, pour des traits nets.
  const excess = Math.max(0, s - AURA_FX_CONFIG.minRarityScale);
  const sizeScale = Math.min(2.75, 0.82 + Math.pow(excess, 0.84) * 0.36);
  const crispSizeScale = Math.min(2.1, 0.8 + Math.pow(excess, 0.7) * 0.28);
  const crowded = onlineCount > AURA_FX_CONFIG.crowdedLobbyThreshold;
  const baseLife = (AURA_FX_CONFIG.particleLifeScale || 0.56) + Math.min(0.16, Math.max(0, s - 1.2) * 0.032);
  const lifeScale = crowded ? baseLife * 1.22 : baseLife;
  // Densité croissante avec la taille `s` (continue de croître avec Aura Size x1.6)
  const sizeDensity = 1.08 + Math.pow(excess, 0.68) * 0.17;
  const density = crowded
    ? Math.max(0.55, AURA_FX_CONFIG.crowdedLobbyThreshold / onlineCount)
    : Math.min(1.92, sizeDensity);
  const lineDensity = crowded
    ? Math.max(0.75, AURA_FX_CONFIG.crowdedLobbyThreshold / onlineCount)
    : Math.min(2.05, 1.1 + Math.pow(excess, 0.7) * 0.2);

  const frame = (playerFrameCounters.get(playerId) || 0) + 1;
  playerFrameCounters.set(playerId, frame);

  const ctx = {
    playerId,
    aura,
    px: pos[0],
    py: pos[1],
    pz: pos[2],
    s,
    sizeScale,
    crispSizeScale,
    lifeScale,
    // Garde 4 à 6 sous-frames entrelacées visibles simultanément (lignes continues),
    // tout en restant strictement <= 0.67 s pour éviter les longues traînées en courant.
    minCrispLife: crowded ? 0.48 : 0.44,
    maxFrameLife: 0.67,
    t: timeSec,
    frame,
    density,
    lineDensity,
    crowded,
    hideDist: hideDistFor(aura.chance),
    gradient: makeColorGradient(aura.color1, aura.color2, aura.color3, 0.98),
    altGradient: makeColorGradient(aura.color2, aura.color3, aura.color1, 0.94),
    accentGradient: makeColorGradient(aura.color3, aura.color1, aura.color2, 0.9),
    coreGradient: makeCoreGradient(aura.color1, aura.color2),
    lightSolid: makeSolidGradient(aura.color2, 0.98),
    darkSolid: makeSolidGradient(aura.color3, 0.96),
  };

  const fn = SHAPES[aura.shape] || SHAPES.groundRing;
  try {
    fn(ctx);
    renderTierEmbellishments(ctx);
  } catch (error) {
    reportError(`renderAuraFrame:${aura.shape}`, error);
  }
}

// =========================================================================
// ORNEMENTS MESH 3D PERSISTANTS (`HeadMesh` Epic+ & `ParticleEmitter` Legendary+/Divine+)
// =========================================================================

export function getActiveEmitterCount() {
  let total = 0;
  for (const ids of playerEmitters.values()) {
    total += ids.length;
  }
  return total;
}

function destroyEmitter(playerId, emitterId) {
  if (emitterId === undefined || emitterId === null) return;
  if (hasApi("removeFollowingEntityFromPlayer")) {
    try { api.removeFollowingEntityFromPlayer(playerId, emitterId); } catch (_) {}
  }
  if (hasApi("deleteMeshEntity")) {
    try { api.deleteMeshEntity(emitterId); } catch (_) {}
  }
}

export function clearPlayerAuraMeshes(playerId) {
  if (!playerId) return;
  playerFrameCounters.delete(playerId);

  if (attachedOrnaments.has(playerId) && hasApi("updateEntityNodeMeshAttachment")) {
    try {
      api.updateEntityNodeMeshAttachment(playerId, "HeadMesh", null);
    } catch (_) {}
    attachedOrnaments.delete(playerId);
  }

  const ids = playerEmitters.get(playerId);
  if (Array.isArray(ids) && ids.length > 0) {
    playerEmitters.delete(playerId);
    for (let i = 0; i < ids.length; i++) {
      destroyEmitter(playerId, ids[i]);
    }
  }
}

export function clearAllAuraMeshes() {
  const all = new Set([...playerEmitters.keys(), ...attachedOrnaments.keys()]);
  for (const playerId of all) {
    clearPlayerAuraMeshes(playerId);
  }
}

/** Oublie un emitter si le moteur l'a supprimé via `onEntityDeleted`. */
export function handleDeletedEntity(entityId) {
  for (const [playerId, ids] of playerEmitters.entries()) {
    const next = ids.filter((id) => id !== entityId);
    if (next.length !== ids.length) {
      if (next.length === 0) playerEmitters.delete(playerId);
      else playerEmitters.set(playerId, next);
      break;
    }
  }
}

function attachFollowingRingEmitter(playerId, opts, offsetY) {
  if (getActiveEmitterCount() >= AURA_FX_CONFIG.maxPersistentEmitters) return null;
  if (!hasApi("attemptCreateMeshEntity") || !hasApi("addFollowingEntityToPlayer")) return null;
  const emitterId = api.attemptCreateMeshEntity("ParticleEmitter", opts);
  if (emitterId === null || emitterId === undefined) return null;
  if (hasApi("getPosition") && hasApi("setPosition")) {
    try {
      const pos = api.getPosition(playerId);
      if (Array.isArray(pos) && pos.length >= 3) {
        api.setPosition(emitterId, pos[0], pos[1] + offsetY, pos[2]);
      }
    } catch (_) {}
  }
  api.addFollowingEntityToPlayer(playerId, emitterId, [0, offsetY, 0], false);
  return emitterId;
}

/** Synchronise les ornements 3D attachés au joueur (`BloxdBlock` rotatif sur `HeadMesh`
 *  + 1 à 2 anneaux `ParticleEmitter` suivis côté client).
 *  Leurs dimensions grandissent avec la rareté et le bonus `Aura Size`. */
export function syncPlayerAuraMeshes(playerId, aura, meshEnabled, sizeMultiplier = 1) {
  clearPlayerAuraMeshes(playerId);
  if (!playerId || !aura || !meshEnabled) return;

  const tier = getTierById(aura.tier);
  const mult = Math.max(0.5, Math.min(2, Number(sizeMultiplier) || 1));
  const s = getAuraScale(aura) * mult;
  const hDist = hideDistFor(aura.chance);

  // 1. Bloc / relique rotative au-dessus de la tête pour Epic+ (devient massif sur Sovereign)
  if (tier.ornament && hasApi("updateEntityNodeMeshAttachment")) {
    try {
      const size = Math.round(Math.min(0.84, 0.22 + Math.max(0, s - 1.0) * 0.12) * 100) / 100;
      const headHeight = Math.round((0.74 + Math.max(0, s - 1.2) * 0.18) * 100) / 100;
      api.updateEntityNodeMeshAttachment(
        playerId,
        "HeadMesh",
        "BloxdBlock",
        {
          blockName: aura.block,
          size,
          autoRotate: true,
          hideDist: hDist,
        },
        [0, headHeight, 0],
        [0, 0, 0],
      );
      attachedOrnaments.set(playerId, aura.name);
    } catch (error) {
      reportError("attachOrnament:" + aura.name, error);
    }
  }

  const createdIds = [];

  // 2. Anneau `ParticleEmitter` persistant au sol pour Legendary+ (net et dense selon la taille)
  if (tier.emitterRing) {
    try {
      const diameter = Math.round(Math.min(12.5, Math.max(2.6, 2.02 * s)) * 100) / 100;
      const baseRate = aura.chance >= 20_000_000 ? 110
        : aura.chance >= 2_500_000 ? 88
          : aura.chance >= 500_000 ? 70
            : aura.chance >= 25_000 ? 54
              : 42;
      const emitRate = Math.min(150, Math.round(baseRate * Math.max(0.85, Math.min(1.45, mult))));
      const emitterId = attachFollowingRingEmitter(
        playerId,
        {
          texture: aura.accentParticle || aura.particle,
          emitterShape: "ring",
          width: diameter,
          depth: diameter,
          height: 0.08,
          emitRate,
          minLifeTime: 0.34,
          maxLifeTime: 0.56,
          minEmitPower: 0.08,
          maxEmitPower: 0.34,
          minSize: Math.round(Math.min(0.32, 0.14 + Math.max(0, s - 1.0) * 0.032) * 100) / 100,
          maxSize: Math.round(Math.min(0.48, 0.22 + Math.max(0, s - 1.0) * 0.048) * 100) / 100,
          gravity: [0, 0.32, 0],
          dir1: [-0.04, 0.28, -0.04],
          dir2: [0.04, 0.62, 0.04],
          colorGradients: makeColorGradient(aura.color1, aura.color2, aura.color3, 0.92),
          velocityGradients: [
            { timeFraction: 0, factor: 1, factor2: 1 },
            { timeFraction: 1, factor: 0.25, factor2: 0.4 },
          ],
          blendMode: aura.blend,
          hideDist: hDist,
          followTargetMeshOffset: true,
        },
        0.14,
      );
      if (emitterId !== null) createdIds.push(emitterId);
    } catch (error) {
      reportError("createAuraEmitter:" + aura.name, error);
    }
  }

  // 3. Second anneau `ParticleEmitter` céleste surélevé pour Divine+ (`>= 1/100,000`)
  if (aura.chance >= 100_000) {
    try {
      const crownDiameter = Math.round(Math.min(7.4, 1.18 * s) * 100) / 100;
      const baseCrownRate = aura.chance >= 20_000_000 ? 78 : aura.chance >= 2_500_000 ? 58 : 44;
      const crownRate = Math.min(115, Math.round(baseCrownRate * Math.max(0.85, Math.min(1.45, mult))));
      const crownOffsetY = Math.round((3.4 + Math.min(2.2, Math.max(0, s - 3.5) * 0.72)) * 100) / 100;
      const crownId = attachFollowingRingEmitter(
        playerId,
        {
          texture: aura.particle,
          emitterShape: "ring",
          width: crownDiameter,
          depth: crownDiameter,
          height: 0.08,
          emitRate: crownRate,
          minLifeTime: 0.28,
          maxLifeTime: 0.48,
          minEmitPower: 0.06,
          maxEmitPower: 0.24,
          minSize: Math.round(Math.min(0.28, 0.16 + Math.max(0, s - 3.0) * 0.03) * 100) / 100,
          maxSize: Math.round(Math.min(0.42, 0.24 + Math.max(0, s - 3.0) * 0.045) * 100) / 100,
          gravity: [0, 0.18, 0],
          dir1: [-0.03, 0.18, -0.03],
          dir2: [0.03, 0.42, 0.03],
          colorGradients: makeColorGradient(aura.color2, aura.color3, aura.color1, 0.94),
          velocityGradients: [
            { timeFraction: 0, factor: 1, factor2: 1 },
            { timeFraction: 1, factor: 0.2, factor2: 0.35 },
          ],
          blendMode: aura.blend,
          hideDist: hDist,
          followTargetMeshOffset: true,
        },
        crownOffsetY,
      );
      if (crownId !== null) createdIds.push(crownId);
    } catch (error) {
      reportError("createCrownEmitter:" + aura.name, error);
    }
  }

  // 4. Troisième anneau `ParticleEmitter` zénithal en altitude pour Transcendent+ (`>= 1/2.5M`)
  if (aura.chance >= 2_500_000) {
    try {
      const zenithDiameter = Math.round(Math.min(5.2, 0.82 * s) * 100) / 100;
      const baseZenithRate = aura.chance >= 20_000_000 ? 64 : 44;
      const zenithRate = Math.min(96, Math.round(baseZenithRate * Math.max(0.85, Math.min(1.45, mult))));
      const zenithOffsetY = Math.round((6.6 + Math.max(0, s - 5.0) * 1.8) * 100) / 100;
      const zenithId = attachFollowingRingEmitter(
        playerId,
        {
          texture: aura.accentParticle || aura.particle,
          emitterShape: "ring",
          width: zenithDiameter,
          depth: zenithDiameter,
          height: 0.08,
          emitRate: zenithRate,
          minLifeTime: 0.28,
          maxLifeTime: 0.48,
          minEmitPower: 0.06,
          maxEmitPower: 0.28,
          minSize: 0.2,
          maxSize: 0.36,
          gravity: [0, 0.24, 0],
          dir1: [-0.03, 0.2, -0.03],
          dir2: [0.03, 0.48, 0.03],
          colorGradients: makeColorGradient(aura.color3, aura.color1, aura.color2, 0.94),
          velocityGradients: [
            { timeFraction: 0, factor: 1, factor2: 1 },
            { timeFraction: 1, factor: 0.25, factor2: 0.4 },
          ],
          blendMode: aura.blend,
          hideDist: hDist,
          followTargetMeshOffset: true,
        },
        zenithOffsetY,
      );
      if (zenithId !== null) createdIds.push(zenithId);
    } catch (error) {
      reportError("createZenithEmitter:" + aura.name, error);
    }
  }

  if (createdIds.length > 0) {
    playerEmitters.set(playerId, createdIds);
  }
}

// =========================================================================
// EFFETS PONCTUELS : CÉLÉBRATION DE DROP & ANNEAU PNJ
// =========================================================================

/** Joue une célébration visuelle lors d'un drop rare :
 *  - feu d'artifice natif Bloxd (`tier.firecracker`),
 *  - onde d'étoiles rayonnante (`>= 1/50`),
 *  - sceau hexagramme net au sol (`Mythic+ >= 1/5,000`),
 *  - colonne hélicoïdale ascendante (`Divine+ >= 1/100,000`),
 *  - secousse caméra proportionnelle au palier (`shakePlayerCamera`). */
export function playRollCelebration(playerId, aura) {
  if (!playerId || !aura || !hasApi("getPosition") || !hasApi("playParticleEffect")) return;
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {
    return;
  }
  if (!Array.isArray(pos) || pos.length < 3) return;

  const [x, y, z] = pos;
  const tier = getTierById(aura.tier);
  const s = getAuraScale(aura);

  // Preset feu d'artifice natif Bloxd
  if (tier.firecracker) {
    try {
      api.playParticleEffect({
        presetId: tier.firecracker,
        pos1: [x - 0.5, y + 1.8, z - 0.5],
        pos2: [x + 0.5, y + 2.6, z + 0.5],
      });
    } catch (error) {
      reportError("firecracker:" + tier.firecracker, error);
    }
  }

  const grad = makeColorGradient(aura.color1, aura.color2, aura.color3, 1.0);
  const ctx = {
    playerId,
    aura,
    px: x,
    py: y,
    pz: z,
    s,
    sizeScale: Math.min(3.8, 0.95 + Math.max(0, s - AURA_FX_CONFIG.minRarityScale) * 0.45),
    lifeScale: 1.0,
    t: 0,
    frame: 0,
    density: 1,
    hideDist: hideDistFor(aura.chance),
    gradient: grad,
    altGradient: makeColorGradient(aura.color2, aura.color3, aura.color1, 0.96),
    accentGradient: makeColorGradient(aura.color3, aura.color1, aura.color2, 0.92),
  };

  try {
    // Onde d'étoiles rayonnante (`Rare+ >= 1/50`)
    if (aura.chance >= 50) {
      const rays = aura.chance >= 10_000 ? 16 : aura.chance >= 1_000 ? 12 : 8;
      for (let i = 0; i < rays; i++) {
        const a = (i * TAU) / rays;
        emitPoint(ctx, x + Math.cos(a) * 0.4, y + 0.9, z + Math.sin(a) * 0.4, {
          dir1: [Math.cos(a) * 1.9, 1.0, Math.sin(a) * 1.9],
          dir2: [Math.cos(a) * 2.5, 1.5, Math.sin(a) * 2.5],
          size: 0.28,
          life: 0.75,
          speed: 2.1,
          gravity: [0, -1.6, 0],
          count: 2,
        });
      }
    }

    // Sceau hexagramme net au sol dès Mythic+ (`>= 1/5,000`)
    if (aura.chance >= 5_000) {
      const r = 1.95 * s;
      emitFlatRing(ctx, r, 0.18, 20, 0, { size: 0.28, life: 1.35, driftY: 0.12, texture: aura.accentParticle });
      emitStarSeal(ctx, r * 0.94, 6, 2, 0.2, 0, 3, {
        size: 0.24,
        life: 1.35,
        texture: aura.accentParticle,
        gradient: ctx.altGradient,
      });
    }

    // Colonne de lumière hélicoïdale géante dès Divine+ (`>= 1/100,000`)
    if (aura.chance >= 100_000) {
      const colH = aura.chance >= 2_500_000 ? 11.0 : 8.0;
      const strands = aura.chance >= 2_500_000 ? 2 : 1;
      for (let st = 0; st < strands; st++) {
        for (let i = 0; i < 14; i++) {
          const f = i / 13;
          const a = f * TAU * 2.5 + st * Math.PI;
          const rr = (0.5 + (1 - f) * 0.95) * s * 0.65;
          emitCrisp(ctx, x + Math.cos(a) * rr, y + 0.25 + f * colH, z + Math.sin(a) * rr, {
            size: 0.3,
            life: 1.55,
            driftY: 0.28,
            texture: (i + st) % 2 === 0 ? aura.particle : aura.accentParticle,
            gradient: st === 0 ? ctx.altGradient : ctx.accentGradient,
          });
        }
      }
    }
  } catch (error) {
    reportError("playRollCelebration", error);
  }

  // Légère secousse caméra proportionnelle au palier
  if (tier.shake > 0 && hasApi("shakePlayerCamera")) {
    try {
      api.shakePlayerCamera(playerId, tier.shake, aura.chance >= 100_000 ? 650 : 360);
    } catch (_) {}
  }
}

/** Anneau discret au sol autour d'un PNJ pour le rendre facilement repérable. */
export function playNpcAmbientRing(pos, rgb, phase) {
  if (!Array.isArray(pos) || pos.length < 3 || !hasApi("playParticleEffect")) return;
  const [x, y, z] = pos;
  const r = 0.85;
  const light = [Math.min(255, rgb[0] + 45), Math.min(255, rgb[1] + 45), Math.min(255, rgb[2] + 45)];
  const grad = [
    { timeFraction: 0, minColor: rgba(rgb, 0.85), maxColor: rgba(light, 0.9) },
    { timeFraction: 1, minColor: rgba(rgb, 0), maxColor: rgba(light, 0) },
  ];
  for (let i = 0; i < 4; i++) {
    const a = phase + (i * TAU) / 4;
    try {
      api.playParticleEffect({
        pos1: [x + Math.cos(a) * r - 0.02, y + 0.08, z + Math.sin(a) * r - 0.02],
        pos2: [x + Math.cos(a) * r + 0.02, y + 0.12, z + Math.sin(a) * r + 0.02],
        dir1: [-0.08, 0.35, -0.08],
        dir2: [0.08, 0.65, 0.08],
        texture: "glint",
        minLifeTime: 0.45,
        maxLifeTime: 0.75,
        minEmitPower: 0.35,
        maxEmitPower: 0.55,
        minSize: 0.14,
        maxSize: 0.2,
        manualEmitCount: 1,
        gravity: [0, 0.5, 0],
        colorGradients: grad,
        velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
        blendMode: 2,
        hideDist: 28,
      });
    } catch (_) {}
  }
}
