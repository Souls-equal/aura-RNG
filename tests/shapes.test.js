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
      assert.ok(emitted.length <= 160, `Trop d'appels playParticleEffect sur ${shape} (${aura.name}): ${emitted.length}`);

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

  // Vérifie le budget de particules d'Omniverse (1/100M) + mode lobby peuplé + célébrations rares
  const omniverse = getAuraByName("Omniverse");
  for (let f = 0; f < 6; f++) {
    emitted.length = 0;
    renderAuraFrame("p1", omniverse, f * 0.15, 1);
    assert.ok(emitted.length <= 160, `Omniverse frame ${f} trop lourde: ${emitted.length}`);
    emitted.length = 0;
    renderAuraFrame("p1_crowd", omniverse, f * 0.15, 12, 1.6);
    assert.ok(emitted.length <= 90, `Omniverse crowded frame ${f} trop lourde: ${emitted.length}`);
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
      renderAuraFrame("p_ground_max_" + aura.name, aura, f * 0.27, 1, 1.6);
    }
    assert.ok(minY >= -0.15, `${aura.name} (${aura.shape}, ${aura.scale}x) clippe sous le sol : minY=${minY.toFixed(2)}`);
  }
  delete globalThis.api;
  assert.ok(maxSovereignH >= 15.0, `Sovereign doit culminer >= 15 blocs, obtenu ${maxSovereignH.toFixed(2)}`);
});

test("Densité adaptative & traits nets : plus de particules quand la taille grandit, durée de vie >= 0.44 s et quinconce", () => {
  const sample = (auraName, sizeMult = 1.0, frames = 6, online = 1) => {
    const aura = getAuraByName(auraName);
    const emitted = [];
    globalThis.api = {
      getPosition: () => [0, 0, 0],
      getPlayerFacingInfo: () => ({ dir: [0, 0, 1] }),
      playParticleEffect: (o) => emitted.push(o),
      log: () => {},
    };
    const pid = `p_dens_${auraName}_${sizeMult}_${online}`;
    let calls = 0;
    let particles = 0;
    const perFrame = [];
    for (let f = 0; f < frames; f++) {
      emitted.length = 0;
      renderAuraFrame(pid, aura, 1.0, online, sizeMult);
      calls += emitted.length;
      particles += emitted.reduce((sum, o) => sum + o.manualEmitCount, 0);
      perFrame.push([...emitted]);
    }
    delete globalThis.api;
    return { calls, particles, perFrame };
  };

  // Même forme (`floatingKatana`), rareté croissante -> plus d'appels & plus de particules
  const smallKatana = sample("Wooden Katana", 1.0);
  const mythicKatana = sample("Shogun", 1.0);
  const sovKatana = sample("Divine Shogun", 1.0);
  assert.ok(mythicKatana.calls > smallKatana.calls, `Shogun (${mythicKatana.calls}) > Wooden Katana (${smallKatana.calls})`);
  assert.ok(sovKatana.calls > mythicKatana.calls, `Divine Shogun (${sovKatana.calls}) > Shogun (${mythicKatana.calls})`);
  assert.ok(sovKatana.particles > mythicKatana.particles && mythicKatana.particles > smallKatana.particles);

  // Même aura, upgrade `Aura Size` x1.0 -> x1.6 -> plus d'appels ET plus de particules
  for (const name of ["Ronin", "Dimension", "Chronos", "Omniverse"]) {
    const base = sample(name, 1.0);
    const big = sample(name, 1.6);
    assert.ok(big.calls > base.calls, `${name} x1.6 (${big.calls}c) doit émettre plus d'appels que x1.0 (${base.calls}c)`);
    assert.ok(big.particles > base.particles, `${name} x1.6 (${big.particles}p) doit émettre plus de particules que x1.0 (${base.particles}p)`);
  }

  // Les traits `emitCrisp` (pos1 === pos2) vivent >= 0.44 s (<= 0.70 s) pour garder les sous-frames visibles ensemble
  const seraph = sample("Seraph", 1.0, 2);
  const crispFx = seraph.perFrame[0].filter(
    (o) => o.pos1[0] === o.pos2[0] && o.pos1[1] === o.pos2[1] && o.pos1[2] === o.pos2[2],
  );
  assert.ok(crispFx.length >= 20, "Seraph doit tracer des lignes nettes emitCrisp");
  for (const o of crispFx) {
    assert.ok(o.maxLifeTime >= 0.44 && o.maxLifeTime <= 0.7, `Lifetime crisp hors plage: ${o.maxLifeTime}`);
  }

  // Quinconce inter-frames : à temps figé, deux passages d'une même parité sur `Sand Pyramid`
  // placent les points intérieurs des arêtes à des positions distinctes (double la netteté des traits)
  const pyr = sample("Sand Pyramid", 1.0, 4);
  const sig = (arr) => arr.map((o) => o.pos1.map((v) => v.toFixed(3)).join(",")).join("|");
  assert.notEqual(sig(pyr.perFrame[0]), sig(pyr.perFrame[2]), "Les traits doivent être décalés en quinconce entre cycles");
});

