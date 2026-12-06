/* Validation des 80 formes d'auras 3D animées, couches de rareté automatiques
 * et mise à l'échelle par rareté (`src/game/auraShapes.js`). */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { AURAS, getAuraByName, SHAPE_NAMES } from "../src/data/auras.js";
import {
  clearAllAuraMeshes,
  getActiveEmitterCount,
  getAuraScale,
  playNpcAmbientRing,
  playRollCelebration,
  REGISTERED_SHAPES,
  renderAuraFrame,
  syncPlayerAuraMeshes,
} from "../src/game/auraShapes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "support", "assets-snapshot.json"), "utf8"),
);
const texturesSet = new Set(SNAPSHOT.particleTextures);

test("Les 80 formes d'auras émettent des particules valides sur toutes les sous-frames (RGBA, zéro NaN, texture officielle)", () => {
  assert.equal(REGISTERED_SHAPES.length, 80);
  assert.deepEqual([...REGISTERED_SHAPES].sort(), [...SHAPE_NAMES].sort());

  const emitted = [];
  globalThis.api = {
    getPosition: () => [10, 5, -4],
    getPlayerFacingInfo: () => ({ dir: [0.6, 0, 0.8] }),
    playParticleEffect: (opts) => emitted.push(opts),
    log: () => {},
  };

  for (const shape of SHAPE_NAMES) {
    const aura = AURAS.find((a) => a.shape === shape);
    assert.ok(aura, `Aucune aura trouvée pour la forme ${shape}`);

    // Teste 6 sous-frames consécutives pour couvrir tous les modulos d'entrelacement
    for (let f = 0; f < 6; f++) {
      emitted.length = 0;
      renderAuraFrame("p1", aura, 1.0 + f * 0.15, 1);
      assert.ok(emitted.length >= 1, `La forme ${shape} (frame ${f}) n'a émis aucune particule`);
      assert.ok(emitted.length <= 95, `Trop d'appels playParticleEffect sur ${shape} (${aura.name}): ${emitted.length}`);

      for (const fx of emitted) {
        assert.ok(texturesSet.has(fx.texture), `Texture invalide sur ${shape}: ${fx.texture}`);
        assert.ok(fx.pos1.every(Number.isFinite), `pos1 NaN sur ${shape}`);
        assert.ok(fx.pos2.every(Number.isFinite), `pos2 NaN sur ${shape}`);
        assert.ok(fx.minSize > 0 && fx.maxSize >= fx.minSize, `Taille invalide sur ${shape}`);
        assert.ok(fx.minLifeTime > 0 && fx.maxLifeTime >= fx.minLifeTime, `Durée de vie invalide sur ${shape}`);
        assert.ok(fx.maxLifeTime <= 0.7, `Durée de vie trop longue sur ${shape} (${aura.name}): ${fx.maxLifeTime}`);
        assert.ok(fx.blendMode >= 0 && fx.blendMode <= 4, `blendMode invalide sur ${shape}: ${fx.blendMode}`);
        assert.ok(Number.isFinite(fx.manualEmitCount) && fx.manualEmitCount >= 1);
        assert.ok(Array.isArray(fx.colorGradients) && fx.colorGradients.length >= 2);
        for (const stop of fx.colorGradients) {
          assert.equal(stop.minColor.length, 4, `colorGradient.minColor doit avoir 4 éléments [r,g,b,a] (${shape})`);
          assert.equal(stop.maxColor.length, 4, `colorGradient.maxColor doit avoir 4 éléments [r,g,b,a] (${shape})`);
          for (let c = 0; c < 3; c++) {
            assert.ok(stop.minColor[c] >= 0 && stop.minColor[c] <= 255);
            assert.ok(stop.maxColor[c] >= 0 && stop.maxColor[c] <= 255);
          }
          assert.ok(stop.minColor[3] >= 0 && stop.minColor[3] <= 1);
          assert.ok(stop.maxColor[3] >= 0 && stop.maxColor[3] <= 1);
        }
      }
    }
  }

  // Vérifie le budget de particules d'Omniverse (1/100M) + célébrations rares
  const omniverse = getAuraByName("Omniverse");
  for (let f = 0; f < 6; f++) {
    emitted.length = 0;
    renderAuraFrame("p1", omniverse, f * 0.15, 1);
    assert.ok(emitted.length <= 95, `Omniverse frame ${f} trop lourde: ${emitted.length}`);
  }
  emitted.length = 0;
  playRollCelebration("p1", omniverse);
  assert.ok(emitted.length >= 30, "Célébration Sovereign doit inclure firecracker, onde, hexagramme et spirale");

  emitted.length = 0;
  playNpcAmbientRing([6, 1, 0], [250, 204, 21], 0.5);
  assert.ok(emitted.length >= 2);
  delete globalThis.api;
});

test("Les auras plus rares sont automatiquement plus grandes (rayon max, hideDist et ornements 3D)", () => {
  const measureMaxRadius = (auraName) => {
    const aura = getAuraByName(auraName);
    const emitted = [];
    globalThis.api = {
      getPosition: () => [0, 0, 0],
      getPlayerFacingInfo: () => ({ dir: [0, 0, 1] }),
      playParticleEffect: (opts) => emitted.push(opts),
      log: () => {},
    };
    for (let f = 0; f < 4; f++) {
      renderAuraFrame("p_" + auraName, aura, 0.4 + f * 0.15, 1);
    }
    delete globalThis.api;
    let maxR = 0;
    let maxHide = 0;
    for (const fx of emitted) {
      const r = Math.hypot(fx.pos1[0], fx.pos1[2]);
      if (r > maxR) maxR = r;
      if (fx.hideDist > maxHide) maxHide = fx.hideDist;
    }
    return { scale: getAuraScale(aura), maxR, maxHide };
  };

  const earth = measureMaxRadius("Earth");
  const nebula = measureMaxRadius("Nebula");
  const chronos = measureMaxRadius("Chronos");
  const omniverse = measureMaxRadius("Omniverse");

  assert.ok(earth.scale < nebula.scale && nebula.scale < chronos.scale && chronos.scale < omniverse.scale);
  assert.ok(earth.maxR < nebula.maxR, `Earth (${earth.maxR.toFixed(2)}) < Nebula (${nebula.maxR.toFixed(2)})`);
  assert.ok(nebula.maxR < chronos.maxR, `Nebula (${nebula.maxR.toFixed(2)}) < Chronos (${chronos.maxR.toFixed(2)})`);
  assert.ok(chronos.maxR < omniverse.maxR, `Chronos (${chronos.maxR.toFixed(2)}) < Omniverse (${omniverse.maxR.toFixed(2)})`);
  assert.ok(omniverse.maxR >= 14.0, `Omniverse doit déployer un sanctuaire colossal (>= 14 blocs de rayon), obtenu ${omniverse.maxR.toFixed(2)}`);
  assert.ok(earth.maxHide < nebula.maxHide && nebula.maxHide < chronos.maxHide && chronos.maxHide < omniverse.maxHide);
});

test("Les ornements HeadMesh grandissent fortement et Divine+/Transcendent+ obtiennent 2 à 3 anneaux ParticleEmitter", () => {
  let nextId = 1;
  const created = new Map();
  const attachments = new Map();
  globalThis.api = {
    getPosition: () => [0, 1, 0],
    setPosition: () => {},
    updateEntityNodeMeshAttachment: (pid, node, type, opts) => {
      if (type === null) attachments.delete(pid);
      else attachments.set(pid, opts);
    },
    attemptCreateMeshEntity: (type, opts) => {
      const id = "m" + nextId++;
      created.set(id, opts);
      return id;
    },
    addFollowingEntityToPlayer: () => {},
    removeFollowingEntityFromPlayer: () => {},
    deleteMeshEntity: (id) => created.delete(id),
    log: () => {},
  };

  syncPlayerAuraMeshes("p1", getAuraByName("Nebula"), true);
  const nebulaHead = attachments.get("p1").size;
  const nebulaRings = [...created.values()];
  assert.equal(nebulaRings.length, 1);

  syncPlayerAuraMeshes("p2", getAuraByName("Chronos"), true);
  assert.equal(getActiveEmitterCount(), 3); // 1 (Nebula) + 2 (Chronos Divine)

  syncPlayerAuraMeshes("p3", getAuraByName("Omniverse"), true);
  const omniHead = attachments.get("p3").size;
  assert.equal(getActiveEmitterCount(), 6); // 1 + 2 + 3 (Omniverse Sovereign : sol + couronne + zénith)
  assert.ok(omniHead >= 0.75 && omniHead > nebulaHead * 2, `HeadMesh Omniverse (${omniHead}) >> Nebula (${nebulaHead})`);

  const omniGround = [...created.values()].find((o) => o.width >= 11.5);
  assert.ok(omniGround && omniGround.width > nebulaRings[0].width * 2, "L'anneau au sol d'Omniverse doit être gigantesque");

  clearAllAuraMeshes();
  assert.equal(getActiveEmitterCount(), 0);
  delete globalThis.api;
});

test("Les formes orientées pivotent selon le regard du joueur", () => {
  for (const shape of [
    "angelWings",
    "seraphimWings",
    "butterflyAura",
    "voidThrone",
    "celestialPhoenix",
    "valkyrieHalo",
    "bloodMoonEclipse",
    "mechExosuit",
    "sakuraShrine",
    "infernoDreadlord",
    "prismButterfly",
    "starlightHarp",
    "floatingKatana",
    "kitsuneTails",
    "crescentMoon",
    "crystalHeart",
    "samuraiTorii",
    "reaperScythe",
    "runeGrimoire",
    "fairyWings",
    "tridentTempest",
    "raijinDrums",
    "ophanimEye",
    "solarChariot",
  ]) {
    const aura = AURAS.find((a) => a.shape === shape);
    const samples = [];
    for (const dir of [[0, 0, 1], [1, 0, 0]]) {
      const emitted = [];
      globalThis.api = {
        getPosition: () => [0, 1, 0],
        getPlayerFacingInfo: () => ({ dir }),
        playParticleEffect: (opts) => emitted.push(opts),
        log: () => {},
      };
      renderAuraFrame("p_orient_" + dir[0], aura, 0.5, 1);
      samples.push(emitted[0].pos1);
    }
    delete globalThis.api;

    const dx = Math.abs(samples[0][0] - samples[1][0]);
    const dz = Math.abs(samples[0][2] - samples[1][2]);
    assert.ok(dx > 0.05 || dz > 0.05, `${shape} doit pivoter avec la direction du joueur`);
  }
});

test("Aucune des 270 auras (même géantes) ne s'enfonce sous le sol et Sovereign culmine au-dessus de 15 blocs", () => {
  let maxSovereignH = 0;
  for (const aura of AURAS) {
    let minY = Infinity;
    for (let f = 0; f < 12; f++) {
      globalThis.api = {
        getPosition: () => [0, 0, 0],
        getPlayerFacingInfo: () => ({ dir: [0, 0, 1] }),
        playParticleEffect: (o) => {
          const y = o.pos1[1];
          if (y < minY) minY = y;
          if (aura.chance >= 20_000_000 && y > maxSovereignH) maxSovereignH = y;
        },
        log: () => {},
      };
      renderAuraFrame("p_ground_" + aura.name, aura, f * 0.27, 1);
    }
    assert.ok(minY >= -0.15, `${aura.name} (${aura.shape}, ${aura.scale}x) clippe sous le sol : minY=${minY.toFixed(2)}`);
  }
  delete globalThis.api;
  assert.ok(maxSovereignH >= 15.0, `Sovereign doit culminer >= 15 blocs, obtenu ${maxSovereignH.toFixed(2)}`);
});
