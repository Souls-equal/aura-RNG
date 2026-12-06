/* Moteur de formes 3D d'auras — 60 formes animées + couches de rareté automatiques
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

/** Dégradé 5 paliers vif et lumineux : apparition nette dès `t=0` (crucial avec
 *  les durées de vie courtes), flash cœur brillant, corps saturé et fondu doux. */
function makeColorGradient(c1, c2, c3, peakAlpha = 0.96) {
  const hot1 = mixWhite(c1, 0.28);
  const hot2 = mixWhite(c2, 0.18);
  const peak = Math.min(1, peakAlpha);
  return [
    { timeFraction: 0.0, minColor: rgba(c1, peak * 0.72), maxColor: rgba(hot1, 1.0) },
    { timeFraction: 0.18, minColor: rgba(hot1, peak * 0.92), maxColor: rgba(hot2, 1.0) },
    { timeFraction: 0.5, minColor: rgba(c2, peak * 0.88), maxColor: rgba(hot2, peak) },
    { timeFraction: 0.82, minColor: rgba(c3, 0.34), maxColor: rgba(c3, 0.66) },
    { timeFraction: 1.0, minColor: rgba(c3, 0.0), maxColor: rgba(c3, 0.0) },
  ];
}

/** Dégradé « cœur étincelant » blanc-teinté pour les éclats, étoiles et halos. */
function makeCoreGradient(c1, c2) {
  const spark = mixWhite(c1, 0.68);
  const bloom = mixWhite(c2 || c1, 0.36);
  return [
    { timeFraction: 0.0, minColor: rgba(spark, 0.92), maxColor: rgba([255, 255, 255], 1.0) },
    { timeFraction: 0.32, minColor: rgba(bloom, 0.9), maxColor: rgba(spark, 1.0) },
    { timeFraction: 0.78, minColor: rgba(c1, 0.35), maxColor: rgba(bloom, 0.62) },
    { timeFraction: 1.0, minColor: rgba(c2 || c1, 0.0), maxColor: rgba(c2 || c1, 0.0) },
  ];
}

function makeSolidGradient(rgb, peakAlpha = 0.98) {
  const bright = mixWhite(rgb, 0.24);
  const peak = Math.min(1, peakAlpha);
  return [
    { timeFraction: 0.0, minColor: rgba(rgb, peak * 0.85), maxColor: rgba(bright, 1.0) },
    { timeFraction: 0.58, minColor: rgba(bright, peak * 0.92), maxColor: rgba(bright, peak) },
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
  const jitter = opts.jitter ?? 0.055;
  const rawLife = Math.max(0.08, (opts.life ?? 0.42) * (ctx.lifeScale || 1));
  const life = ctx.maxFrameLife ? Math.min(ctx.maxFrameLife / 1.16, rawLife) : rawLife;
  const size = (opts.size ?? 0.25) * ctx.sizeScale * 1.08;
  const speed = opts.speed ?? 0.35;
  const dir1 = opts.dir1 || DEFAULT_POINT_DIR1;
  const dir2 = opts.dir2 || DEFAULT_POINT_DIR2;
  const gravity = opts.gravity || DEFAULT_POINT_GRAVITY;
  const texture = opts.texture || ctx.aura.particle;
  const blend = opts.blend ?? ctx.aura.blend;
  const rawCount = opts.count ?? 1;
  // Double/épaissit sans aucun appel API supplémentaire (plus volumétrique & lumineux)
  const count = ctx.crowded
    ? rawCount
    : rawCount === 1
      ? (opts.single ? 1 : 2)
      : Math.min(8, Math.round(rawCount * 1.4));
  const gradient = opts.gradient || ctx.gradient;

  api.playParticleEffect({
    dir1,
    dir2,
    pos1: [x - jitter, Math.max(ctx.py, y - jitter), z - jitter],
    pos2: [x + jitter, y + jitter, z + jitter],
    texture,
    minLifeTime: life * 0.76,
    maxLifeTime: life * 1.15,
    minEmitPower: speed * 0.52,
    maxEmitPower: speed * 1.08,
    minSize: size * 0.76,
    maxSize: size * 1.22,
    manualEmitCount: count,
    gravity,
    colorGradients: gradient,
    velocityGradients: opts.velGrad || DEFAULT_POINT_VEL_GRAD,
    blendMode: blend,
    hideDist: ctx.hideDist,
  });
}

/** Émission nette façon Bloxd-Particle-studio (`pos1 === pos2`, quasi-stationnaire)
 *  pour tracer des sceaux, étoiles, épées, spirographes et polyèdres impeccables. */
function emitCrisp(ctx, x, y, z, opts = {}) {
  if (shouldAbortEmit(ctx)) return;
  const rawLife = Math.max(0.09, (opts.life ?? 0.46) * (ctx.lifeScale || 1));
  const life = ctx.maxFrameLife ? Math.min(ctx.maxFrameLife / 1.09, rawLife) : rawLife;
  const size = (opts.size ?? 0.2) * ctx.sizeScale * 1.1;
  const driftY = opts.driftY ?? 0.02;
  const texture = opts.texture || ctx.aura.particle;
  const blend = opts.blend ?? ctx.aura.blend;
  const gradient = opts.gradient || ctx.gradient;
  const count = opts.count ?? 1;
  const p = [x, y, z];

  api.playParticleEffect({
    dir1: [0, driftY, 0],
    dir2: [0, driftY, 0],
    pos1: p,
    pos2: p,
    texture,
    minLifeTime: life * 0.9,
    maxLifeTime: life * 1.08,
    minEmitPower: driftY > 0.04 ? 0.16 : 0.01,
    maxEmitPower: driftY > 0.04 ? 0.28 : 0.025,
    minSize: size * 0.9,
    maxSize: size * 1.12,
    manualEmitCount: count,
    gravity: ZERO_GRAVITY,
    colorGradients: gradient,
    velocityGradients: DEFAULT_CRISP_VEL_GRAD,
    blendMode: blend,
    hideDist: ctx.hideDist,
  });
}

/** Trace un segment net entre deux points 3D (avec entrelacement optionnel). */
function emitSegment(ctx, a, b, steps, opts = {}) {
  const n = Math.max(1, steps);
  const start = opts.skipStart ? 1 : 0;
  const end = opts.includeEnd ? n : n - 1;
  for (let i = start; i <= end; i++) {
    const f = i / n;
    emitCrisp(
      ctx,
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
      opts,
    );
  }
}

/** Trace un arc de Bézier quadratique net `p0 -> p1 (contrôle) -> p2`. */
function emitArc(ctx, p0, p1, p2, steps, opts = {}) {
  const n = Math.max(2, steps);
  const start = opts.skipStart ? 1 : 0;
  const end = opts.includeEnd ? n : n - 1;
  for (let i = start; i <= end; i++) {
    const t = i / n;
    const u = 1 - t;
    const x = u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0];
    const y = u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1];
    const z = u * u * p0[2] + 2 * u * t * p1[2] + t * t * p2[2];
    emitCrisp(ctx, x, Math.max(ctx.py + 0.12, y), z, opts);
  }
}

/** Trace un cercle horizontal net (option `phase`/`stride` pour entrelacement). */
function emitFlatRing(ctx, radius, y, totalPoints, rot, opts = {}) {
  const stride = opts.stride ?? 1;
  const phase = (opts.phase ?? 0) % stride;
  for (let i = phase; i < totalPoints; i += stride) {
    const a = (i / totalPoints) * TAU + rot;
    emitCrisp(ctx, ctx.px + Math.cos(a) * radius, ctx.py + y, ctx.pz + Math.sin(a) * radius, opts);
  }
}

/** Trace un anneau incliné 3D (`yaw`, `pitch`, `spin`) avec garde-fou sol. */
function emitTiltedRing(ctx, radius, cy, totalPoints, yaw, pitch, spin, opts = {}) {
  const stride = opts.stride ?? 1;
  const phase = (opts.phase ?? 0) % stride;
  for (let i = phase; i < totalPoints; i += stride) {
    const a = (i / totalPoints) * TAU + spin;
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
  const phase = (opts.phase ?? 0) % stride;
  const strand = opts.strand ?? 0;
  for (let i = phase; i < totalPoints; i += stride) {
    const a = (i / totalPoints) * TAU + rot;
    const b = twists * (i / totalPoints) * TAU + Math.PI * strand;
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
// 60 FORMES 3D ANIMÉES (22 historiques + 14 géométriques + 24 spéciales)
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
          emitCrisp(ctx, x, yUpper - (0.34 + u * 0.34) * ctx.s, z, {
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
        const y = ctx.py + 1.05 + ridge + hornDip;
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
      const wy = ctx.py + 1.2 + Math.sin(th * 2 + ctx.t) * 0.28 * ctx.s * 0.65;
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

  // Voile lumineux ascendant autour du corps pour TOUTES les auras Rare+ (1 appel, 2-3 particules)
  api.playParticleEffect({
    pos1: [ctx.px - 0.42, ctx.py + 0.16, ctx.pz - 0.42],
    pos2: [ctx.px + 0.42, ctx.py + 1.55, ctx.pz + 0.42],
    dir1: [-0.22, 0.75, -0.22],
    dir2: [0.22, 1.45, 0.22],
    texture: f % 3 === 0 ? "glint" : (ctx.aura.accentParticle || "glint"),
    minLifeTime: Math.max(0.09, 0.24 * ctx.lifeScale),
    maxLifeTime: Math.max(0.14, 0.46 * ctx.lifeScale),
    minEmitPower: 0.35,
    maxEmitPower: 0.85,
    minSize: 0.12 * Math.min(2.2, ctx.sizeScale),
    maxSize: 0.24 * Math.min(2.2, ctx.sizeScale),
    manualEmitCount: ctx.crowded ? 1 : (chance >= 5_000 ? 3 : 2),
    gravity: [0, 0.65, 0],
    colorGradients: f % 2 === 0 ? ctx.coreGradient : ctx.altGradient,
    velocityGradients: [
      { timeFraction: 0, factor: 1.1, factor2: 1.2 },
      { timeFraction: 1, factor: 0.2, factor2: 0.35 },
    ],
    blendMode: 2,
    hideDist: ctx.hideDist,
  });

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
  // Particules épaisses sur les auras géantes, mais durée de vie courte pour
  // un rendu net, fluide et sans longue traînée quand le joueur se déplace.
  const excess = Math.max(0, s - AURA_FX_CONFIG.minRarityScale);
  const sizeScale = Math.min(4.2, 0.82 + Math.pow(excess, 1.08) * 0.56);
  const crowded = onlineCount > AURA_FX_CONFIG.crowdedLobbyThreshold;
  const baseLife = (AURA_FX_CONFIG.particleLifeScale || 0.38) + Math.min(0.12, Math.max(0, s - 1.5) * 0.025);
  const lifeScale = crowded ? baseLife * 1.35 : baseLife;
  const density = crowded
    ? Math.max(0.5, AURA_FX_CONFIG.crowdedLobbyThreshold / onlineCount)
    : 1.0;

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
    lifeScale,
    maxFrameLife: 0.65,
    t: timeSec,
    frame,
    density,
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

  // 2. Anneau `ParticleEmitter` persistant au sol pour Legendary+ (jusqu'à 12.5 blocs de large !)
  if (tier.emitterRing) {
    try {
      const diameter = Math.round(Math.min(12.5, Math.max(2.6, 2.02 * s)) * 100) / 100;
      const emitRate = aura.chance >= 20_000_000 ? 92
        : aura.chance >= 2_500_000 ? 74
          : aura.chance >= 500_000 ? 58
            : aura.chance >= 25_000 ? 44
              : 34;
      const emitterId = attachFollowingRingEmitter(
        playerId,
        {
          texture: aura.accentParticle || aura.particle,
          emitterShape: "ring",
          width: diameter,
          depth: diameter,
          height: 0.22,
          emitRate,
          minLifeTime: 0.36,
          maxLifeTime: 0.68,
          minEmitPower: 0.45,
          maxEmitPower: 1.15 + Math.min(0.9, (s - 1.5) * 0.18),
          minSize: Math.round(Math.min(0.5, 0.16 + Math.max(0, s - 1.0) * 0.065) * 100) / 100,
          maxSize: Math.round(Math.min(0.84, 0.28 + Math.max(0, s - 1.0) * 0.11) * 100) / 100,
          gravity: [0, 1.85, 0],
          dir1: [-0.25, 0.65, -0.25],
          dir2: [0.25, 1.5, 0.25],
          colorGradients: makeColorGradient(aura.color1, aura.color2, aura.color3, 0.88),
          velocityGradients: [
            { timeFraction: 0, factor: 1, factor2: 1 },
            { timeFraction: 1, factor: 0.35, factor2: 0.55 },
          ],
          blendMode: aura.blend,
          hideDist: hDist,
          followTargetMeshOffset: true,
        },
        0.18,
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
      const crownRate = aura.chance >= 20_000_000 ? 64 : aura.chance >= 2_500_000 ? 48 : 36;
      const crownOffsetY = Math.round((3.4 + Math.min(2.2, Math.max(0, s - 3.5) * 0.72)) * 100) / 100;
      const crownId = attachFollowingRingEmitter(
        playerId,
        {
          texture: aura.particle,
          emitterShape: "ring",
          width: crownDiameter,
          depth: crownDiameter,
          height: 0.16,
          emitRate: crownRate,
          minLifeTime: 0.28,
          maxLifeTime: 0.5,
          minEmitPower: 0.2,
          maxEmitPower: 0.55,
          minSize: Math.round(Math.min(0.42, 0.2 + Math.max(0, s - 3.0) * 0.06) * 100) / 100,
          maxSize: Math.round(Math.min(0.68, 0.34 + Math.max(0, s - 3.0) * 0.1) * 100) / 100,
          gravity: [0, 0.45, 0],
          dir1: [-0.15, 0.3, -0.15],
          dir2: [0.15, 0.85, 0.15],
          colorGradients: makeColorGradient(aura.color2, aura.color3, aura.color1, 0.9),
          velocityGradients: [
            { timeFraction: 0, factor: 1, factor2: 1 },
            { timeFraction: 1, factor: 0.25, factor2: 0.45 },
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
      const zenithRate = aura.chance >= 20_000_000 ? 52 : 36;
      const zenithOffsetY = Math.round((6.6 + Math.max(0, s - 5.0) * 1.8) * 100) / 100;
      const zenithId = attachFollowingRingEmitter(
        playerId,
        {
          texture: aura.accentParticle || aura.particle,
          emitterShape: "ring",
          width: zenithDiameter,
          depth: zenithDiameter,
          height: 0.14,
          emitRate: zenithRate,
          minLifeTime: 0.3,
          maxLifeTime: 0.54,
          minEmitPower: 0.25,
          maxEmitPower: 0.7,
          minSize: 0.28,
          maxSize: 0.56,
          gravity: [0, 0.7, 0],
          dir1: [-0.12, 0.4, -0.12],
          dir2: [0.12, 1.1, 0.12],
          colorGradients: makeColorGradient(aura.color3, aura.color1, aura.color2, 0.92),
          velocityGradients: [
            { timeFraction: 0, factor: 1, factor2: 1 },
            { timeFraction: 1, factor: 0.3, factor2: 0.5 },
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
