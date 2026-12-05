#!/usr/bin/env node
// tools/build-world-code.mjs
//
// Le World Code de Bloxd est UN seul script, collé dans F8, limité à 512 000
// caractères. Les sources lisibles de `src/` sont assemblées ici en un bundle
// compact et autonome dans `world-code/worldCode.js`.
//
// Usage :
//   npm run build    écrit world-code/worldCode.js
//   npm run check    vérifie que le bundle est à jour sans écrire (CI)
//   npm run watch    reconstruit automatiquement à chaque sauvegarde

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "src", "worldCode.js");
const OUT_DIR = path.join(ROOT, "world-code");
const OUT_FILE = path.join(OUT_DIR, "worldCode.js");

const CHECK_ONLY = process.argv.includes("--check");
const WATCH = process.argv.includes("--watch");

/** Limite officielle Bloxd.io du World Code (relevée de 64k à 512k en août 2026). */
const WORLD_LIMIT = 512_000;

/** Callbacks attendus par le moteur Bloxd : un renommage accidentel fait échouer le build. */
const CALLBACKS = [
  "tick",
  "onPlayerJoin",
  "onPlayerLeave",
  "onInventoryUpdated",
  "onPlayerAltAction",
  "onPlayerClick",
  "onPlayerPressedButton",
  "onPlayerToggledShopMenu",
  "onPlayerBoughtShopItem",
  "onPlayerAttemptChangeBlock",
  "onPlayerChangeBlock",
  "onPlayerDropItem",
  "onPlayerChat",
  "onEntityDeleted",
  "playerCommand",
  "doPeriodicSave",
  "onClose",
];

/** Appels d'API essentiels devant être présents dans le bundle. */
const REQUIRED_CALLS = [
  "playParticleEffect",
  "attemptCreateMeshEntity",
  "configureShopCategory",
  "createShopItemForPlayer",
  "openShop",
  "sendOverShopInfo",
  "setCurrency",
  "getCurrencyAmount",
  "giveCurrencyAmount",
  "setItemSlot",
  "getPlayerDbValue",
  "setPlayerDbValue",
  "getLobbyDbValue",
  "setLobbyDbValue",
];

function validate(code) {
  if (/^\s*(?:import|export)\b/m.test(code)) {
    throw new Error("Le World Code généré ne doit contenir aucun import/export.");
  }
  for (const callback of CALLBACKS) {
    const assignment = new RegExp(`(?:^|[;,\\s{}])${callback}\\s*=`);
    if (!assignment.test(code)) {
      throw new Error(`Callback perdu au bundling : ${callback}`);
    }
  }
  for (const call of REQUIRED_CALLS) {
    if (!code.includes(call)) {
      throw new Error(`api.${call} n'est appelé nulle part dans le bundle.`);
    }
  }
  if (code.length > WORLD_LIMIT) {
    throw new Error(`Le World Code fait ${code.length} caractères, au-delà de la limite Bloxd (${WORLD_LIMIT}).`);
  }
}

function buildOptions() {
  return {
    entryPoints: [ENTRY],
    outfile: OUT_FILE,
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: "es2020",
    // Garde les identifiants lisibles pour faciliter le débogage dans Bloxd.
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    legalComments: "none",
    charset: "ascii",
    logLevel: "warning",
  };
}

function extractCode(result) {
  const output = result.outputFiles?.find((file) => path.resolve(file.path) === OUT_FILE);
  if (!output) throw new Error("esbuild n'a pas produit world-code/worldCode.js");
  const code = output.text.trim() + "\n";
  validate(code);
  return code;
}

function writeOutput(code) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(OUT_FILE, code, "utf8");
  const pct = ((code.length / WORLD_LIMIT) * 100).toFixed(1);
  console.log(`world-code/worldCode.js écrit (${code.length.toLocaleString("en-US")} / ${WORLD_LIMIT.toLocaleString("en-US")} caractères, ${pct}%).`);
}

if (WATCH && CHECK_ONLY) {
  throw new Error("Utiliser --watch ou --check, pas les deux.");
}

if (WATCH) {
  const ctx = await esbuild.context({
    ...buildOptions(),
    plugins: [
      {
        name: "write-validated-world-code",
        setup(build) {
          build.onEnd((result) => {
            if (result.errors.length > 0) return;
            try {
              writeOutput(extractCode(result));
            } catch (error) {
              console.error(error.message || error);
            }
          });
        },
      },
    ],
  });
  await ctx.watch();
  console.log("Watch actif : src/ -> world-code/worldCode.js");
} else {
  const result = await esbuild.build(buildOptions());
  const code = extractCode(result);
  if (CHECK_ONLY) {
    const current = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, "utf8") : "";
    if (current.trim() !== code.trim()) {
      console.error("world-code/worldCode.js n'est pas à jour : lancer `npm run build`.");
      process.exit(1);
    }
    const pct = ((code.length / WORLD_LIMIT) * 100).toFixed(1);
    console.log(`world-code/worldCode.js est à jour (${code.length.toLocaleString("en-US")} caractères, ${pct}%).`);
  } else {
    writeOutput(code);
  }
}
