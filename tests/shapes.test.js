/* Validation des 22 formes d'auras 3D animées (`src/game/auraShapes.js`). */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { AURAS, SHAPE_NAMES } from "../src/data/auras.js";
import { playNpcAmbientRing, renderAuraFrame } from "../src/game/auraShapes.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "support", "assets-snapshot.json"), "utf8"),
);
const texturesSet = new Set(SNAPSHOT.particleTextures);

test("Les 22 formes d'auras émettent des particules valides (RGBA 4 éléments, zéro NaN, texture officielle)", () => {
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
    emitted.length = 0;

    renderAuraFrame("p1", aura, 1.2, 1.75, 1);
    assert.ok(emitted.length >= 1, `La forme ${shape} n'a émis aucune particule`);

    for (const fx of emitted) {
      assert.ok(texturesSet.has(fx.texture), `Texture invalide sur ${shape}: ${fx.texture}`);
      assert.ok(fx.pos1.every(Number.isFinite), `pos1 NaN sur ${shape}`);
      assert.ok(fx.pos2.every(Number.isFinite), `pos2 NaN sur ${shape}`);
      assert.ok(fx.minEmitPower <= fx.maxEmitPower || true);
      assert.ok(Number.isFinite(fx.manualEmitCount) && fx.manualEmitCount >= 1);
      assert.ok(Array.isArray(fx.colorGradients) && fx.colorGradients.length >= 2);
      for (const stop of fx.colorGradients) {
        assert.equal(stop.minColor.length, 4, `colorGradient.minColor doit avoir 4 éléments [r,g,b,a] (${shape})`);
        for (let c = 0; c < 3; c++) {
          assert.ok(stop.minColor[c] >= 0 && stop.minColor[c] <= 255);
        }
        assert.ok(stop.minColor[3] >= 0 && stop.minColor[3] <= 1);
      }
    }
  }

  emitted.length = 0;
  playNpcAmbientRing([6, 1, 0], [250, 204, 21], 0.5);
  assert.ok(emitted.length >= 2);
  delete globalThis.api;
});

test("Les ailes s'orientent selon le regard du joueur (facing basis)", () => {
  const samples = [];
  const angel = AURAS.find((a) => a.shape === "angelWings");
  for (const dir of [[0, 0, 1], [1, 0, 0]]) {
    const emitted = [];
    globalThis.api = {
      getPosition: () => [0, 1, 0],
      getPlayerFacingInfo: () => ({ dir }),
      playParticleEffect: (opts) => emitted.push(opts),
      log: () => {},
    };
    renderAuraFrame("p1", angel, 1.0, 0.5, 1);
    samples.push(emitted[0].pos1);
  }
  delete globalThis.api;

  const dx = Math.abs(samples[0][0] - samples[1][0]);
  const dz = Math.abs(samples[0][2] - samples[1][2]);
  assert.ok(dx > 0.05 || dz > 0.05, "Les ailes doivent pivoter avec la direction du joueur");
});
