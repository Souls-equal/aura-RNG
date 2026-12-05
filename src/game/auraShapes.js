/* Moteur d'auras 3D — 22 formes géométriques animées + ornements 3D + émetteurs.
 *
 * Remplace l'ancien bloc cubique générique de particules par de vraies
 * silhouettes reconnaissables et fluides autour de chaque joueur :
 *   groundRing, risingOrbit, doubleHelix, tripleHelix, vortex, haloCrown,
 *   angelWings, demonWings, phoenixWings, runeCircle, orbitalSpheres,
 *   lightningStorm, rainCanopy, flamePillar, blackHole, crystalCage,
 *   shockwavePulse, starburst, petalSwirl, cosmicGalaxy, divineCross,
 *   infinityLemniscate.
 *
 * Optimisations Bloxd 2026 :
 *   - Gradients RGBA [r, g, b, a] multi-étapes (fade-in / transition / fade-out) ;
 *   - `hideDist` adapté à la rareté pour préserver les FPS des joueurs lointains ;
 *   - Réduction douce de densité dans les lobbies très peuplés ;
 *   - Orientation dynamique des ailes selon l'orientation horizontale du joueur ;
 *   - Ornements 3D sur la tête/torse via `updateEntityNodeMeshAttachment` (Epic+) ;
 *   - Anneau `ParticleEmitter` persistant suivi côté client (Legendary+) sous
 *     plafond strict pour rester très loin de la limite des 400 mesh entities.
 */

import { AURA_FX_CONFIG } from "../config.js";
import { getTierById } from "../data/tiers.js";
import { hasApi, reportError } from "../utils/safe.js";

const TAU = Math.PI * 2;

/** `ParticleEmitter` persistants attachés aux joueurs : playerId -> entityId. */
const playerEmitters = new Map();
/** Joueurs portant actuellement un ornement 3D attaché. */
const attachedOrnaments = new Map();

function rgba(rgb, alpha) {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] || 0))),
    Math.max(0, Math.min(255, Math.round(rgb[1] || 0))),
    Math.max(0, Math.min(255, Math.round(rgb[2] || 0))),
    Math.max(0, Math.min(1, alpha)),
  ];
}

function makeColorGrad(c1, c2, c3, alphaStart = 0.95, alphaMid = 0.85) {
  return [
    { timeFraction: 0, minColor: rgba(c1, alphaStart), maxColor: rgba(c2, alphaStart) },
    { timeFraction: 0.55, minColor: rgba(c2, alphaMid), maxColor: rgba(c3 || c2, alphaMid) },
    { timeFraction: 1, minColor: rgba(c3 || c1, 0), maxColor: rgba(c2, 0) },
  ];
}

function hideDistFor(aura) {
  if (aura.chance >= 5_000) return AURA_FX_CONFIG.mythicHideDist;
  if (aura.chance >= 200) return AURA_FX_CONFIG.rareHideDist;
  return AURA_FX_CONFIG.baseHideDist;
}

function emitPoint(pos, dir, texture, size, life, power, gravity, aura, count = 1, jitter = 0.04, colors = null, blendOverride = null) {
  if (!hasApi("playParticleEffect")) return;
  const [px, py, pz] = pos;
  const [dx, dy, dz] = dir;
  const grad = colors || makeColorGrad(aura.color1, aura.color2, aura.color3);
  try {
    api.playParticleEffect({
      pos1: [px - jitter, py - jitter, pz - jitter],
      pos2: [px + jitter, py + jitter, pz + jitter],
      dir1: [dx - 0.12, dy - 0.1, dz - 0.12],
      dir2: [dx + 0.12, dy + 0.1, dz + 0.12],
      texture,
      minLifeTime: life * 0.82,
      maxLifeTime: life * 1.15,
      minEmitPower: power * 0.85,
      maxEmitPower: power * 1.15,
      minSize: size * 0.85,
      maxSize: size * 1.15,
      manualEmitCount: Math.max(1, Math.round(count)),
      gravity,
      colorGradients: grad,
      velocityGradients: [
        { timeFraction: 0, factor: 1, factor2: 1 },
        { timeFraction: 1, factor: 0.25, factor2: 0.45 },
      ],
      blendMode: blendOverride !== null ? blendOverride : aura.blend,
      hideDist: hideDistFor(aura),
    });
  } catch (error) {
    reportError("playParticleEffect", error);
  }
}

function emitBox(pos1, pos2, dir1, dir2, texture, minSize, maxSize, minLife, maxLife, power, gravity, aura, count, colors = null, blendOverride = null) {
  if (!hasApi("playParticleEffect")) return;
  try {
    api.playParticleEffect({
      pos1,
      pos2,
      dir1,
      dir2,
      texture,
      minLifeTime: minLife,
      maxLifeTime: maxLife,
      minEmitPower: power * 0.8,
      maxEmitPower: power * 1.2,
      minSize,
      maxSize,
      manualEmitCount: Math.max(1, Math.round(count)),
      gravity,
      colorGradients: colors || makeColorGrad(aura.color1, aura.color2, aura.color3),
      velocityGradients: [
        { timeFraction: 0, factor: 1, factor2: 1 },
        { timeFraction: 1, factor: 0.35, factor2: 0.55 },
      ],
      blendMode: blendOverride !== null ? blendOverride : aura.blend,
      hideDist: hideDistFor(aura),
    });
  } catch (error) {
    reportError("playParticleEffect:box", error);
  }
}

/** Retourne le vecteur horizontal (avant + droite) du joueur pour orienter les ailes. */
function getPlayerBasis(playerId) {
  let heading = 0;
  if (hasApi("getEntityHeading")) {
    try {
      const h = api.getEntityHeading(playerId);
      if (typeof h === "number" && Number.isFinite(h)) heading = h;
    } catch (_) {}
  } else if (hasApi("getPlayerFacingInfo")) {
    try {
      const info = api.getPlayerFacingInfo(playerId);
      if (info && Array.isArray(info.dir)) {
        heading = Math.atan2(info.dir[0], info.dir[2]);
      }
    } catch (_) {}
  }
  const fx = Math.sin(heading);
  const fz = Math.cos(heading);
  // Droite perpendiculaire dans le plan XZ
  const rx = Math.cos(heading);
  const rz = -Math.sin(heading);
  return { fx, fz, rx, rz };
}

/** Convertit un point local (droite, haut, avant) en coordonnées monde. */
function localToWorld(x, y, z, basis, right, up, forward) {
  return [
    x + basis.rx * right + basis.fx * forward,
    y + up,
    z + basis.rz * right + basis.fz * forward,
  ];
}

// =========================================================================
// DÉFINITION DES 22 FORMES 3D
// =========================================================================

const SHAPES = {
  /** 1. Anneau tournant au ras du sol + étincelles montantes. */
  groundRing(x, y, z, s, t, aura, d) {
    const radius = 0.95 * s;
    const pts = Math.max(4, Math.round(8 * d));
    for (let i = 0; i < pts; i++) {
      const a = t * 1.4 + (i * TAU) / pts;
      const px = x + Math.cos(a) * radius;
      const pz = z + Math.sin(a) * radius;
      emitPoint([px, y + 0.12, pz], [-Math.sin(a) * 0.4, 0.5, Math.cos(a) * 0.4], aura.particle, 0.2 * s, 0.55, 0.6, [0, 0.9, 0], aura, 1);
    }
    const accentAngle = -t * 2.2;
    emitPoint(
      [x + Math.cos(accentAngle) * radius * 0.72, y + 0.25, z + Math.sin(accentAngle) * radius * 0.72],
      [0, 1.4, 0],
      aura.accentParticle,
      0.18 * s,
      0.65,
      1.0,
      [0, 1.5, 0],
      aura,
      Math.max(1, Math.round(2 * d)),
    );
  },

  /** 2. Deux orbites inclinées croisées qui gravitent autour du joueur. */
  risingOrbit(x, y, z, s, t, aura, d) {
    const r = 1.05 * s;
    const pts = Math.max(3, Math.round(5 * d));
    for (let i = 0; i < pts; i++) {
      const a = t * 2.0 + (i * TAU) / pts;
      const yOff = 1.05 + Math.sin(a) * 0.65 * s;
      emitPoint([x + Math.cos(a) * r, y + yOff, z + Math.sin(a) * r], [0, 0.4, 0], aura.particle, 0.2 * s, 0.5, 0.45, [0, 0.3, 0], aura, 1);

      const b = -t * 1.6 + (i * TAU) / pts;
      const yOff2 = 1.05 + Math.cos(b) * 0.65 * s;
      emitPoint([x + Math.cos(b) * r * 0.85, y + yOff2, z + Math.sin(b) * r * 0.85], [0, 0.3, 0], aura.accentParticle, 0.16 * s, 0.48, 0.35, [0, 0.2, 0], aura, 1);
    }
  },

  /** 3. Double hélice ADN bicolore ascendante. */
  doubleHelix(x, y, z, s, t, aura, d) {
    const r = 0.88 * s;
    const steps = Math.max(3, Math.round(6 * d));
    const gradA = makeColorGrad(aura.color1, aura.color2, aura.color1);
    const gradB = makeColorGrad(aura.color2, aura.color3, aura.color2);
    for (let i = 0; i < steps; i++) {
      const frac = i / steps;
      const h = 0.1 + frac * 2.35 * s;
      const a = t * 2.6 + frac * TAU * 1.3;
      emitPoint([x + Math.cos(a) * r, y + h, z + Math.sin(a) * r], [0, 0.8, 0], aura.particle, 0.2 * s, 0.45, 0.5, [0, 0.6, 0], aura, 1, 0.03, gradA);
      emitPoint([x + Math.cos(a + Math.PI) * r, y + h, z + Math.sin(a + Math.PI) * r], [0, 0.8, 0], aura.accentParticle, 0.19 * s, 0.45, 0.5, [0, 0.6, 0], aura, 1, 0.03, gradB);
    }
  },

  /** 4. Triple hélice prismatique haute énergie. */
  tripleHelix(x, y, z, s, t, aura, d) {
    const r = 1.05 * s;
    const steps = Math.max(3, Math.round(5 * d));
    const cols = [
      makeColorGrad(aura.color1, aura.color2, aura.color3),
      makeColorGrad(aura.color2, aura.color3, aura.color1),
      makeColorGrad(aura.color3, aura.color1, aura.color2),
    ];
    for (let strand = 0; strand < 3; strand++) {
      const base = (strand * TAU) / 3;
      for (let i = 0; i < steps; i++) {
        const frac = i / steps;
        const h = 0.1 + frac * 2.75 * s;
        const a = t * 3.1 + base + frac * TAU * 1.5;
        const tex = strand === 0 ? aura.particle : aura.accentParticle;
        emitPoint([x + Math.cos(a) * r, y + h, z + Math.sin(a) * r], [0, 1.0, 0], tex, 0.21 * s, 0.45, 0.55, [0, 0.8, 0], aura, 1, 0.03, cols[strand]);
      }
    }
  },

  /** 5. Tornade / cône spiralé ascendant. */
  vortex(x, y, z, s, t, aura, d) {
    const layers = Math.max(4, Math.round(8 * d));
    for (let i = 0; i < layers; i++) {
      const frac = i / layers;
      const r = (0.45 + frac * 1.15) * s;
      const h = 0.08 + frac * 2.5 * s;
      const a = t * (3.2 - frac * 0.8) + frac * TAU * 2.1;
      const tex = i % 2 === 0 ? aura.particle : aura.accentParticle;
      emitPoint(
        [x + Math.cos(a) * r, y + h, z + Math.sin(a) * r],
        [-Math.sin(a) * 1.1, 1.2, Math.cos(a) * 1.1],
        tex,
        (0.16 + frac * 0.12) * s,
        0.5,
        0.9,
        [0, 1.4, 0],
        aura,
        1,
      );
    }
  },

  /** 6. Auréole royale au-dessus de la tête + couronne au sol. */
  haloCrown(x, y, z, s, t, aura, d) {
    const haloY = y + 2.22 + Math.sin(t * 2.4) * 0.1;
    const haloR = 0.62 * s;
    const pts = Math.max(6, Math.round(10 * d));
    for (let i = 0; i < pts; i++) {
      const a = t * 1.8 + (i * TAU) / pts;
      emitPoint([x + Math.cos(a) * haloR, haloY, z + Math.sin(a) * haloR], [0, 0.15, 0], aura.particle, 0.18 * s, 0.42, 0.18, [0, -0.35, 0], aura, 1, 0.02);
    }
    // Anneau doux au sol + quelques gouttes de lumière
    const baseR = 0.9 * s;
    const basePts = Math.max(3, Math.round(4 * d));
    for (let i = 0; i < basePts; i++) {
      const a = -t * 1.1 + (i * TAU) / basePts;
      emitPoint([x + Math.cos(a) * baseR, y + 0.12, z + Math.sin(a) * baseR], [0, 1.1, 0], aura.accentParticle, 0.15 * s, 0.6, 0.7, [0, 0.8, 0], aura, 1);
    }
  },

  /** 7. Ailes d'ange symétriques déployées dans le dos du joueur. */
  angelWings(x, y, z, s, t, aura, d, basis) {
    const flap = Math.sin(t * 2.6) * 0.28;
    const feathers = Math.max(5, Math.round(9 * d));
    for (const side of [-1, 1]) {
      for (let i = 0; i < feathers; i++) {
        const u = (i + 1) / feathers;
        // Courbe gracieuse en arc supérieur d'aile
        const span = (0.28 + u * 1.55) * s;
        const arch = (1.15 + Math.sin(u * Math.PI * 0.92) * 0.95 - (u > 0.65 ? (u - 0.65) * 0.6 : 0)) * s;
        const back = (-0.42 - u * 0.45 - Math.abs(flap) * u * 0.35) * s;
        const p = localToWorld(x, y, z, basis, side * span, arch + flap * u * 0.45, back);
        emitPoint(p, [0, -0.25, 0], aura.particle, (0.24 - u * 0.06) * s, 0.42, 0.22, [0, -0.45, 0], aura, 1, 0.03);

        // Rangée inférieure de plumes
        if (i % 2 === 0 && u > 0.22) {
          const pLow = localToWorld(x, y, z, basis, side * span * 0.86, arch - 0.36 * s + flap * u * 0.3, back - 0.08 * s);
          emitPoint(pLow, [0, -0.35, 0], aura.accentParticle, 0.16 * s, 0.45, 0.25, [0, -0.6, 0], aura, 1, 0.03);
        }
      }
    }
    // Petite auréole d'accompagnement
    const ha = t * 2.0;
    emitPoint([x + Math.cos(ha) * 0.42 * s, y + 2.28, z + Math.sin(ha) * 0.42 * s], [0, 0.1, 0], aura.accentParticle, 0.15 * s, 0.38, 0.15, [0, 0, 0], aura, 1);
  },

  /** 8. Ailes de démon acérées et courbées + braises sombres. */
  demonWings(x, y, z, s, t, aura, d, basis) {
    const beat = Math.sin(t * 2.9) * 0.26;
    const pts = Math.max(5, Math.round(8 * d));
    for (const side of [-1, 1]) {
      for (let i = 0; i < pts; i++) {
        const u = (i + 1) / pts;
        const span = (0.3 + u * 1.65) * s;
        // Crête pointue (forme de chauve-souris / démon)
        const spike = u < 0.55 ? u * 2.0 : 1.1 - (u - 0.55) * 1.7;
        const height = (0.95 + spike * 1.15) * s + beat * u * 0.4;
        const back = (-0.42 - u * 0.5) * s;
        const p = localToWorld(x, y, z, basis, side * span, height, back);
        emitPoint(p, [0, 0.15, 0], aura.particle, 0.22 * s, 0.44, 0.3, [0, 0.4, 0], aura, 1, 0.03);

        // Griffes/nervures tombantes
        if (i === 2 || i === 5 || i === pts - 1) {
          const pRib = localToWorld(x, y, z, basis, side * span * 0.92, height - 0.55 * s, back - 0.05);
          emitPoint(pRib, [0, -0.5, 0], aura.accentParticle, 0.17 * s, 0.48, 0.35, [0, -0.8, 0], aura, 1, 0.03);
        }
      }
    }
    // Anneau de fumée sombre aux pieds
    const a = -t * 2.2;
    emitPoint([x + Math.cos(a) * 0.95 * s, y + 0.15, z + Math.sin(a) * 0.95 * s], [0, 0.8, 0], aura.accentParticle, 0.22 * s, 0.55, 0.6, [0, 1.1, 0], aura, 2);
  },

  /** 9. Ailes de phénix incandescentes + panache ascendant. */
  phoenixWings(x, y, z, s, t, aura, d, basis) {
    const flap = Math.sin(t * 3.4) * 0.38;
    const pts = Math.max(5, Math.round(9 * d));
    const grad = makeColorGrad(aura.color3, aura.color2, aura.color1);
    for (const side of [-1, 1]) {
      for (let i = 0; i < pts; i++) {
        const u = (i + 1) / pts;
        const span = (0.32 + u * 1.85) * s;
        const rise = (0.85 + Math.pow(u, 0.85) * 1.45 + Math.sin(u * Math.PI) * 0.45) * s + flap * u * 0.55;
        const back = (-0.42 - u * 0.52) * s;
        const p = localToWorld(x, y, z, basis, side * span, rise, back);
        emitPoint(p, [side * basis.rx * 0.2, 1.1, side * basis.rz * 0.2], i % 2 === 0 ? aura.particle : aura.accentParticle, (0.26 - u * 0.05) * s, 0.48, 0.65, [0, 1.8, 0], aura, 1, 0.04, grad);
      }
    }
    // Queue de flammes centrale
    const tail = localToWorld(x, y, z, basis, 0, 0.55 * s, -0.65 * s);
    emitPoint(tail, [-basis.fx * 0.5, 1.6, -basis.fz * 0.5], aura.accentParticle, 0.25 * s, 0.55, 1.0, [0, 2.2, 0], aura, Math.max(1, Math.round(3 * d)));
  },

  /** 10. Cercle runique au sol + étoile à 5 branches + piliers aux sommets. */
  runeCircle(x, y, z, s, t, aura, d) {
    const r = 1.45 * s;
    const ringPts = Math.max(6, Math.round(10 * d));
    for (let i = 0; i < ringPts; i++) {
      const a = t * 0.8 + (i * TAU) / ringPts;
      emitPoint([x + Math.cos(a) * r, y + 0.08, z + Math.sin(a) * r], [0, 0.15, 0], aura.particle, 0.17 * s, 0.52, 0.15, [0, 0.1, 0], aura, 1, 0.02);
    }
    // 5 sommets d'étoile avec mini-piliers ascendants
    for (let k = 0; k < 5; k++) {
      const a1 = -t * 0.6 + (k * TAU) / 5;
      const a2 = -t * 0.6 + (((k + 2) % 5) * TAU) / 5;
      const vx = x + Math.cos(a1) * r;
      const vz = z + Math.sin(a1) * r;
      emitPoint([vx, y + 0.14, vz], [0, 2.0, 0], aura.accentParticle, 0.19 * s, 0.6, 1.2, [0, 2.0, 0], aura, 1, 0.02);
      // Point mobile le long de l'arête de l'étoile
      const frac = (t * 0.9 + k * 0.2) % 1;
      const ex = vx + (x + Math.cos(a2) * r - vx) * frac;
      const ez = vz + (z + Math.sin(a2) * r - vz) * frac;
      emitPoint([ex, y + 0.1, ez], [0, 0.1, 0], aura.particle, 0.14 * s, 0.4, 0.1, [0, 0, 0], aura, 1, 0.01);
    }
  },

  /** 11. Modèle atomique / planètes tournant sur 3 plans inclinés. */
  orbitalSpheres(x, y, z, s, t, aura, d) {
    const r = 1.25 * s;
    const cy = y + 1.15;
    for (let orbit = 0; orbit < 3; orbit++) {
      const tilt = (orbit * Math.PI) / 3;
      const speed = 2.4 + orbit * 0.55;
      const a = t * speed + orbit * 2.1;
      const lx = Math.cos(a) * r;
      const ly = Math.sin(a) * r * Math.sin(tilt);
      const lz = Math.sin(a) * r * Math.cos(tilt);
      // Satellite lumineux
      emitPoint([x + lx, cy + ly, z + lz], [0, 0, 0], aura.particle, 0.28 * s, 0.35, 0.12, [0, 0, 0], aura, Math.max(1, Math.round(2 * d)), 0.03);
      // Traînée
      const aTrail = a - 0.35;
      emitPoint(
        [x + Math.cos(aTrail) * r, cy + Math.sin(aTrail) * r * Math.sin(tilt), z + Math.sin(aTrail) * r * Math.cos(tilt)],
        [0, 0, 0],
        aura.accentParticle,
        0.16 * s,
        0.45,
        0.08,
        [0, 0, 0],
        aura,
        1,
        0.02,
      );
      // Point opposé de l'anneau
      emitPoint([x - lx, cy - ly, z - lz], [0, 0, 0], aura.accentParticle, 0.14 * s, 0.4, 0.08, [0, 0, 0], aura, 1, 0.02);
    }
  },

  /** 12. Nuage d'orage au-dessus + éclairs crépitants en zigzag. */
  lightningStorm(x, y, z, s, t, aura, d) {
    const cloudY = y + 2.55 * s;
    const cloudR = 1.05 * s;
    emitBox(
      [x - cloudR, cloudY, z - cloudR],
      [x + cloudR, cloudY + 0.32, z + cloudR],
      [-0.3, -0.1, -0.3],
      [0.3, 0.2, 0.3],
      "effect_5",
      0.32 * s,
      0.46 * s,
      0.45,
      0.7,
      0.3,
      [0, 0.1, 0],
      aura,
      Math.max(3, Math.round(5 * d)),
      makeColorGrad([90, 102, 130], aura.color1, [60, 72, 98], 0.7, 0.45),
      1,
    );
    // Éclair zigzagant autour du joueur
    const boltAngle = t * 5.7;
    const bx = x + Math.cos(boltAngle) * 0.9 * s;
    const bz = z + Math.sin(boltAngle) * 0.9 * s;
    const segs = 5;
    for (let i = 0; i < segs; i++) {
      const frac = i / (segs - 1);
      const zig = (i % 2 === 0 ? 1 : -1) * 0.18 * s;
      emitPoint(
        [bx + zig, cloudY - frac * (2.4 * s), bz - zig * 0.7],
        [0, -1.0, 0],
        aura.particle,
        0.21 * s,
        0.24,
        0.45,
        [0, 0, 0],
        aura,
        1,
        0.02,
      );
    }
    // Étincelle au sol à l'impact
    emitPoint([bx, y + 0.12, bz], [0, 0.9, 0], aura.accentParticle, 0.24 * s, 0.35, 1.3, [0, -2.5, 0], aura, Math.max(2, Math.round(3 * d)), 0.08);
  },

  /** 13. Canopée / nuage doux + pluie / neige / cendre tombante. */
  rainCanopy(x, y, z, s, t, aura, d) {
    const topY = y + 2.5 * s;
    const r = 1.05 * s;
    emitBox(
      [x - r, topY, z - r],
      [x + r, topY + 0.25, z + r],
      [-0.25, 0, -0.25],
      [0.25, 0.15, 0.25],
      "effect_5",
      0.26 * s,
      0.38 * s,
      0.55,
      0.85,
      0.2,
      [0, 0.05, 0],
      aura,
      Math.max(2, Math.round(4 * d)),
    );
    emitBox(
      [x - r * 0.95, topY - 0.1, z - r * 0.95],
      [x + r * 0.95, topY, z + r * 0.95],
      [-0.15, -2.2, -0.15],
      [0.15, -1.4, 0.15],
      aura.particle,
      0.14 * s,
      0.22 * s,
      0.65,
      0.95,
      1.6,
      [0, -4.5, 0],
      aura,
      Math.max(4, Math.round(8 * d)),
    );
    // Clapotis au sol
    const a = t * 3.2;
    emitPoint([x + Math.cos(a) * r * 0.7, y + 0.08, z + Math.sin(a) * r * 0.7], [0, 0.6, 0], aura.accentParticle, 0.15 * s, 0.35, 0.5, [0, -1.5, 0], aura, 1);
  },

  /** 14. Colonne de flammes spiralée + anneau de braises. */
  flamePillar(x, y, z, s, t, aura, d) {
    const r = 0.78 * s;
    const pts = Math.max(4, Math.round(7 * d));
    for (let i = 0; i < pts; i++) {
      const a = t * 2.8 + (i * TAU) / pts;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      emitPoint([px, y + 0.15, pz], [-Math.sin(a) * 0.5, 2.2, Math.cos(a) * 0.5], aura.particle, 0.25 * s, 0.65, 1.25, [0, 3.2, 0], aura, 1, 0.06);
    }
    emitBox(
      [x - r * 1.2, y + 0.1, z - r * 1.2],
      [x + r * 1.2, y + 0.35, z + r * 1.2],
      [-0.4, 1.2, -0.4],
      [0.4, 2.4, 0.4],
      aura.accentParticle,
      0.14 * s,
      0.22 * s,
      0.6,
      1.05,
      0.9,
      [0, 2.5, 0],
      aura,
      Math.max(2, Math.round(4 * d)),
    );
  },

  /** 15. Trou noir : particules aspirées vers le centre + disque d'accrétion incliné. */
  blackHole(x, y, z, s, t, aura, d) {
    const cy = y + 1.25;
    const outerR = 1.65 * s;
    const pts = Math.max(5, Math.round(8 * d));
    for (let i = 0; i < pts; i++) {
      const a = t * 2.1 + (i * TAU) / pts;
      const tiltY = Math.sin(a) * 0.38 * s;
      const ox = Math.cos(a) * outerR;
      const oz = Math.sin(a) * outerR;
      // Particule aspirée vers le noyau central
      emitPoint([x + ox, cy + tiltY, z + oz], [-ox * 1.15, -tiltY * 1.15, -oz * 1.15], aura.particle, 0.2 * s, 0.52, 1.35, [0, 0, 0], aura, 1, 0.04);
    }
    // Noyau dense sombre / lumineux en rotation rapide
    const innerR = 0.42 * s;
    const ia = -t * 4.5;
    emitPoint([x + Math.cos(ia) * innerR, cy, z + Math.sin(ia) * innerR], [0, 0.2, 0], aura.accentParticle, 0.28 * s, 0.35, 0.25, [0, 0, 0], aura, Math.max(2, Math.round(3 * d)), 0.05);
  },

  /** 16. Cage de cristaux en octaèdre lévitant autour du joueur. */
  crystalCage(x, y, z, s, t, aura, d) {
    const r = 1.12 * s;
    const cy = y + 1.18 + Math.sin(t * 2.0) * 0.14;
    const tipH = 1.35 * s;
    const sides = 4;
    for (let i = 0; i < sides; i++) {
      const a = t * 1.2 + (i * TAU) / sides;
      const vx = x + Math.cos(a) * r;
      const vz = z + Math.sin(a) * r;
      // Sommets équatoriaux
      emitPoint([vx, cy, vz], [0, 0.1, 0], aura.particle, 0.24 * s, 0.44, 0.1, [0, 0, 0], aura, 1, 0.02);
      // Points sur les arêtes vers le sommet supérieur et inférieur
      const midTop = [(vx + x) * 0.5, cy + tipH * 0.5, (vz + z) * 0.5];
      const midBot = [(vx + x) * 0.5, cy - tipH * 0.5, (vz + z) * 0.5];
      emitPoint(midTop, [0, 0.15, 0], aura.accentParticle, 0.16 * s, 0.4, 0.08, [0, 0, 0], aura, 1, 0.02);
      if (d >= 0.7) {
        emitPoint(midBot, [0, -0.1, 0], aura.accentParticle, 0.16 * s, 0.4, 0.08, [0, 0, 0], aura, 1, 0.02);
      }
    }
    // Sommets haut et bas
    emitPoint([x, cy + tipH, z], [0, 0.3, 0], aura.particle, 0.25 * s, 0.42, 0.15, [0, 0.2, 0], aura, 1, 0.02);
    emitPoint([x, cy - tipH * 0.78, z], [0, 0.1, 0], aura.particle, 0.22 * s, 0.42, 0.1, [0, 0, 0], aura, 1, 0.02);
  },

  /** 17. Ondes de choc concentriques qui s'étendent au sol. */
  shockwavePulse(x, y, z, s, t, aura, d) {
    const wave = (t * 0.85) % 1;
    const r = (0.35 + wave * 1.65) * s;
    const pts = Math.max(6, Math.round(12 * d));
    for (let i = 0; i < pts; i++) {
      const a = (i * TAU) / pts + t * 0.4;
      emitPoint(
        [x + Math.cos(a) * r, y + 0.16 + (1 - wave) * 0.2, z + Math.sin(a) * r],
        [Math.cos(a) * 1.2, 0.15, Math.sin(a) * 1.2],
        aura.particle,
        (0.24 - wave * 0.08) * s,
        0.38,
        0.95,
        [0, 0.1, 0],
        aura,
        1,
        0.02,
      );
    }
    // Seconde onde déphasée au niveau du torse
    const wave2 = (wave + 0.5) % 1;
    const r2 = (0.4 + wave2 * 0.85) * s;
    for (let i = 0; i < 4; i++) {
      const a = -t * 1.5 + (i * TAU) / 4;
      emitPoint([x + Math.cos(a) * r2, y + 1.1, z + Math.sin(a) * r2], [Math.cos(a) * 0.6, 0, Math.sin(a) * 0.6], aura.accentParticle, 0.16 * s, 0.35, 0.45, [0, 0, 0], aura, 1);
    }
  },

  /** 18. Étoile 3D rayonnante / supernova pulsante. */
  starburst(x, y, z, s, t, aura, d) {
    const cy = y + 1.25;
    const pulse = 0.75 + Math.sin(t * 3.2) * 0.28;
    const rays = Math.max(6, Math.round(10 * d));
    for (let i = 0; i < rays; i++) {
      const theta = t * 1.1 + (i * TAU) / rays;
      const phi = Math.sin(i * 1.9 + t * 1.3) * 0.85;
      const dx = Math.cos(phi) * Math.cos(theta);
      const dy = Math.sin(phi);
      const dz = Math.cos(phi) * Math.sin(theta);
      const dist = 0.45 * s * pulse;
      emitPoint(
        [x + dx * dist, cy + dy * dist, z + dz * dist],
        [dx * 1.9, dy * 1.9, dz * 1.9],
        i % 2 === 0 ? aura.particle : aura.accentParticle,
        0.22 * s,
        0.48,
        1.55,
        [0, 0, 0],
        aura,
        1,
        0.03,
      );
    }
    // Couronne dorée au sol
    const gr = 1.25 * s * pulse;
    for (let i = 0; i < 4; i++) {
      const a = -t * 1.8 + (i * TAU) / 4;
      emitPoint([x + Math.cos(a) * gr, y + 0.12, z + Math.sin(a) * gr], [0, 0.7, 0], aura.accentParticle, 0.18 * s, 0.45, 0.5, [0, 0.5, 0], aura, 1);
    }
  },

  /** 19. Tourbillon poétique de pétales / feuilles / cœurs en vague. */
  petalSwirl(x, y, z, s, t, aura, d) {
    const pts = Math.max(4, Math.round(7 * d));
    for (let i = 0; i < pts; i++) {
      const a = t * 1.45 + (i * TAU) / pts;
      const r = (0.78 + Math.sin(t * 2.1 + i * 1.4) * 0.35) * s;
      const h = 0.35 + ((i / pts + t * 0.18) % 1) * 1.95 * s;
      emitPoint(
        [x + Math.cos(a) * r, y + h, z + Math.sin(a) * r],
        [-Math.sin(a) * 0.6, 0.25, Math.cos(a) * 0.6],
        i % 3 === 0 ? aura.accentParticle : aura.particle,
        0.2 * s,
        0.8,
        0.45,
        [0, -0.35, 0],
        aura,
        1,
        0.06,
      );
    }
  },

  /** 20. Galaxie spirale à 3 bras inclinée + poussière d'étoiles. */
  cosmicGalaxy(x, y, z, s, t, aura, d) {
    const cy = y + 0.55;
    const arms = 3;
    const perArm = Math.max(3, Math.round(4 * d));
    const tilt = 0.32;
    for (let arm = 0; arm < arms; arm++) {
      const armBase = (arm * TAU) / arms;
      for (let j = 1; j <= perArm; j++) {
        const frac = j / perArm;
        const r = (0.35 + frac * 1.55) * s;
        const a = t * 1.35 + armBase + frac * 1.85;
        const lx = Math.cos(a) * r;
        const lz = Math.sin(a) * r;
        const ly = lz * Math.sin(tilt);
        const tex = j === perArm ? aura.accentParticle : aura.particle;
        emitPoint([x + lx, cy + ly, z + lz * Math.cos(tilt)], [0, 0.18, 0], tex, (0.24 - frac * 0.08) * s, 0.52, 0.2, [0, 0.12, 0], aura, 1, 0.04);
      }
    }
    // Étoile flottante haute
    const sa = -t * 1.9;
    emitPoint([x + Math.cos(sa) * 0.8 * s, y + 2.25 * s, z + Math.sin(sa) * 0.8 * s], [0, 0.2, 0], aura.accentParticle, 0.18 * s, 0.55, 0.2, [0, 0, 0], aura, 1);
  },

  /** 21. Sceau céleste : anneau sacré + 4 piliers cardinaux + halo + faisceau. */
  divineCross(x, y, z, s, t, aura, d) {
    const r = 1.45 * s;
    const pillars = 4;
    for (let i = 0; i < pillars; i++) {
      const a = t * 0.7 + (i * TAU) / pillars;
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      emitPoint([px, y + 0.15, pz], [0, 2.8, 0], aura.particle, 0.23 * s, 0.72, 1.55, [0, 2.6, 0], aura, Math.max(1, Math.round(2 * d)), 0.03);
      // Ligne au sol vers le centre (croix)
      const mid = 0.55 * r;
      emitPoint([x + Math.cos(a) * mid, y + 0.1, z + Math.sin(a) * mid], [0, 0.3, 0], aura.accentParticle, 0.16 * s, 0.45, 0.2, [0, 0.2, 0], aura, 1, 0.02);
    }
    // Double halo au-dessus
    const haloPts = Math.max(4, Math.round(6 * d));
    for (let i = 0; i < haloPts; i++) {
      const a = -t * 1.8 + (i * TAU) / haloPts;
      emitPoint([x + Math.cos(a) * 0.72 * s, y + 2.38, z + Math.sin(a) * 0.72 * s], [0, 0.35, 0], aura.accentParticle, 0.19 * s, 0.45, 0.25, [0, 0.3, 0], aura, 1, 0.02);
    }
    // Faisceau central discret
    emitPoint([x, y + 2.75 * s, z], [0, 2.4, 0], aura.particle, 0.26 * s, 0.65, 1.4, [0, 2.0, 0], aura, 1, 0.05);
  },

  /** 22. Lemniscate infinie 3D (∞) + double couronne céleste. */
  infinityLemniscate(x, y, z, s, t, aura, d) {
    const span = 1.65 * s;
    const cy = y + 1.35;
    const pts = Math.max(6, Math.round(10 * d));
    const yaw = t * 0.85;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let i = 0; i < pts; i++) {
      const u = t * 2.2 + (i * TAU) / pts;
      const denom = 1 + Math.sin(u) * Math.sin(u);
      const lx = (span * Math.cos(u)) / denom;
      const ly = (span * 0.62 * Math.sin(u) * Math.cos(u)) / denom;
      const lz = Math.sin(u) * 0.38 * s;
      // Rotation autour de l'axe vertical
      const wx = x + lx * cosY - lz * sinY;
      const wz = z + lx * sinY + lz * cosY;
      const tex = i % 2 === 0 ? aura.particle : aura.accentParticle;
      emitPoint([wx, cy + ly, wz], [0, 0.18, 0], tex, 0.22 * s, 0.44, 0.16, [0, 0.1, 0], aura, 1, 0.02);
    }
    // Anneau au sol + couronne haute
    const gr = 1.45 * s;
    for (let i = 0; i < 4; i++) {
      const a = -t * 1.4 + (i * TAU) / 4;
      emitPoint([x + Math.cos(a) * gr, y + 0.12, z + Math.sin(a) * gr], [0, 1.2, 0], aura.accentParticle, 0.2 * s, 0.55, 0.8, [0, 1.0, 0], aura, 1, 0.02);
      emitPoint([x + Math.cos(-a) * 0.65 * s, y + 2.45, z + Math.sin(-a) * 0.65 * s], [0, 0.2, 0], aura.particle, 0.18 * s, 0.42, 0.18, [0, 0.1, 0], aura, 1, 0.02);
    }
  },
};

export function getRegisteredShapeNames() {
  return Object.keys(SHAPES);
}

/** Joue une frame de la forme 3D d'une aura autour d'un joueur. */
export function renderAuraFrame(playerId, aura, playerScale, timeSeconds, playerCount = 1) {
  if (!playerId || !aura || !hasApi("getPosition")) return false;
  let pos = null;
  try {
    pos = api.getPosition(playerId);
  } catch (_) {
    return false;
  }
  if (!Array.isArray(pos) || pos.length < 3 || !Number.isFinite(pos[0])) return false;

  const [x, y, z] = pos;
  const effectiveScale = Math.max(0.5, Math.min(3.2, (playerScale || AURA_FX_CONFIG.defaultScale) * (aura.intensity || 1) * 0.78));
  // Réduit la densité si le lobby est bondé pour préserver 60 FPS
  const density = playerCount > AURA_FX_CONFIG.crowdedLobbyThreshold
    ? Math.max(0.45, AURA_FX_CONFIG.crowdedLobbyThreshold / playerCount)
    : 1;

  const shapeFn = SHAPES[aura.shape] || SHAPES.groundRing;
  const needsBasis = aura.shape === "angelWings" || aura.shape === "demonWings" || aura.shape === "phoenixWings";
  const basis = needsBasis ? getPlayerBasis(playerId) : null;

  shapeFn(x, y, z, effectiveScale, timeSeconds, aura, density, basis);
  return true;
}

// =========================================================================
// ORNEMENTS 3D & ÉMETTEURS PERSISTANTS (API Mesh Entities 2026)
// =========================================================================

/** Synchronise l'ornement 3D (tête) et l'anneau `ParticleEmitter` suivi d'un joueur. */
export function syncPlayerAuraMeshes(playerId, aura, meshEnabled = true) {
  clearPlayerAuraMeshes(playerId);
  if (!playerId || !aura || !meshEnabled) return;

  const tier = getTierById(aura.tier);

  // 1. Petit bloc / cristal rotatif au-dessus de la tête pour Epic+
  if (tier.ornament && hasApi("updateEntityNodeMeshAttachment")) {
    try {
      const size = aura.chance >= 100_000 ? 0.3 : aura.chance >= 5_000 ? 0.26 : 0.22;
      api.updateEntityNodeMeshAttachment(
        playerId,
        "HeadMesh",
        "BloxdBlock",
        {
          blockName: aura.block,
          size,
          autoRotate: true,
          hideDist: hideDistFor(aura),
        },
        [0, 0.72, 0],
        [0, 0, 0],
      );
      attachedOrnaments.set(playerId, aura.name);
    } catch (error) {
      reportError("attachOrnament:" + aura.name, error);
    }
  }

  // 2. Anneau ParticleEmitter persistant suivi côté client pour Legendary+
  if (
    tier.emitterRing &&
    playerEmitters.size < AURA_FX_CONFIG.maxPersistentEmitters &&
    hasApi("attemptCreateMeshEntity") &&
    hasApi("addFollowingEntityToPlayer")
  ) {
    try {
      const diameter = aura.chance >= 1_000_000 ? 3.2 : aura.chance >= 25_000 ? 2.6 : 2.1;
      const emitterId = api.attemptCreateMeshEntity("ParticleEmitter", {
        texture: aura.accentParticle || aura.particle,
        emitterShape: "ring",
        width: diameter,
        depth: diameter,
        height: 0.15,
        emitRate: aura.chance >= 500_000 ? 18 : 12,
        minLifeTime: 0.65,
        maxLifeTime: 1.15,
        minEmitPower: 0.35,
        maxEmitPower: 0.75,
        minSize: 0.14,
        maxSize: 0.24,
        gravity: [0, 1.4, 0],
        dir1: [-0.25, 0.5, -0.25],
        dir2: [0.25, 1.2, 0.25],
        colorGradients: makeColorGrad(aura.color1, aura.color2, aura.color3, 0.85, 0.65),
        velocityGradients: [
          { timeFraction: 0, factor: 1, factor2: 1 },
          { timeFraction: 1, factor: 0.3, factor2: 0.5 },
        ],
        blendMode: aura.blend,
        hideDist: hideDistFor(aura),
        followTargetMeshOffset: true,
      });

      if (emitterId !== null && emitterId !== undefined) {
        if (hasApi("getPosition") && hasApi("setPosition")) {
          const pos = api.getPosition(playerId);
          if (Array.isArray(pos) && pos.length >= 3) {
            api.setPosition(emitterId, pos[0], pos[1] + 0.15, pos[2]);
          }
        }
        api.addFollowingEntityToPlayer(playerId, emitterId, [0, 0.15, 0], false);
        playerEmitters.set(playerId, emitterId);
      }
    } catch (error) {
      reportError("createAuraEmitter:" + aura.name, error);
    }
  }
}

export function clearPlayerAuraMeshes(playerId) {
  if (!playerId) return;

  if (attachedOrnaments.has(playerId) && hasApi("updateEntityNodeMeshAttachment")) {
    try {
      api.updateEntityNodeMeshAttachment(playerId, "HeadMesh", null);
    } catch (_) {}
    attachedOrnaments.delete(playerId);
  }

  const emitterId = playerEmitters.get(playerId);
  if (emitterId !== undefined && emitterId !== null) {
    playerEmitters.delete(playerId);
    if (hasApi("removeFollowingEntityFromPlayer")) {
      try { api.removeFollowingEntityFromPlayer(playerId, emitterId); } catch (_) {}
    }
    if (hasApi("deleteMeshEntity")) {
      try { api.deleteMeshEntity(emitterId); } catch (_) {}
    }
  }
}

export function clearAllAuraMeshes() {
  for (const playerId of [...playerEmitters.keys(), ...attachedOrnaments.keys()]) {
    clearPlayerAuraMeshes(playerId);
  }
}

export function getActiveEmitterCount() {
  return playerEmitters.size;
}

/** Oublie un emitter si le moteur l'a supprimé via `onEntityDeleted`. */
export function handleDeletedEntity(entityId) {
  for (const [playerId, eId] of playerEmitters.entries()) {
    if (eId === entityId) {
      playerEmitters.delete(playerId);
      break;
    }
  }
}

// =========================================================================
// EFFETS PONCTUELS : CÉLÉBRATION DE DROP & ANNEAU PNJ
// =========================================================================

/** Joue une célébration visuelle lors d'un drop rare (Epic+). */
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

  // Onde d'étoiles rayonnante
  if (aura.chance >= 50) {
    const rays = aura.chance >= 10_000 ? 16 : aura.chance >= 1_000 ? 12 : 8;
    for (let i = 0; i < rays; i++) {
      const a = (i * TAU) / rays;
      emitPoint(
        [x + Math.cos(a) * 0.4, y + 0.9, z + Math.sin(a) * 0.4],
        [Math.cos(a) * 2.4, 1.3, Math.sin(a) * 2.4],
        aura.particle,
        0.28,
        0.75,
        2.1,
        [0, -1.6, 0],
        aura,
        2,
        0.04,
      );
    }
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
