/* Validation 100 % officielle des assets Bloxd.io + vérification zéro emoji.
 *
 * Compare chaque bloc, item, icône, texture de particule, preset, son,
 * musique, skin de PNJ et pose contre `tests/support/assets-snapshot.json`
 * (extrait de `github.com/Bloxdy/code-api`).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CUSTOM_BUTTONS, DEFAULT_NPCS, MUSIC_TRACKS, PALETTE } from "../src/config.js";
import { AURAS } from "../src/data/auras.js";
import { EVENTS } from "../src/data/events.js";
import { TIERS } from "../src/data/tiers.js";
import { getShopStaticImages } from "../src/game/shop.js";
import { EMOJI_REGEX, isPlainCssColor } from "./support/harness.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = JSON.parse(
  fs.readFileSync(path.join(ROOT, "tests", "support", "assets-snapshot.json"), "utf8"),
);

const blocksSet = new Set(SNAPSHOT.blocks);
const itemsSet = new Set(SNAPSHOT.items);
const validItemOrBlock = (name) => blocksSet.has(name) || itemsSet.has(name);
const ingameIconsSet = new Set(SNAPSHOT.ingameIcons);
const faIconsSet = new Set(SNAPSHOT.faIcons);
const texturesSet = new Set(SNAPSHOT.particleTextures);
const presetsSet = new Set(SNAPSHOT.particlePresets);
const soundsSet = new Set(SNAPSHOT.sounds);
const songsSet = new Set(SNAPSHOT.songs);
const posesSet = new Set(SNAPSHOT.poses);
const npcSkinsSet = new Set(SNAPSHOT.npcSkins);

function isValidIcon(iconName) {
  return (
    faIconsSet.has(iconName) ||
    ingameIconsSet.has(iconName) ||
    validItemOrBlock(iconName)
  );
}

function listJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listJsFiles(full, out);
    else if (entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

test("Aucun emoji dans aucun fichier source de src/", () => {
  const files = listJsFiles(path.join(ROOT, "src"));
  const hits = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(EMOJI_REGEX);
      if (m) hits.push(`${path.relative(ROOT, file)}:${i + 1} -> ${JSON.stringify(m[0])}`);
    }
  }
  assert.deepEqual(hits, [], `Emojis détectés dans src/ :\n${hits.join("\n")}`);
});

test("Tous les blocs d'auras (150) existent dans le registre Bloxd", () => {
  const bad = AURAS.filter((a) => !validItemOrBlock(a.block)).map((a) => `${a.name}: "${a.block}"`);
  assert.deepEqual(bad, [], `Blocs invalides :\n${bad.join("\n")}`);
});

test("Toutes les textures de particules d'auras existent dans le registre Bloxd", () => {
  const bad = [];
  for (const a of AURAS) {
    if (!texturesSet.has(a.particle)) bad.push(`${a.name}.particle: "${a.particle}"`);
    if (a.accentParticle && !texturesSet.has(a.accentParticle)) {
      bad.push(`${a.name}.accentParticle: "${a.accentParticle}"`);
    }
  }
  assert.deepEqual(bad, [], `Textures invalides :\n${bad.join("\n")}`);
});

test("Toutes les images statiques du Shop existent dans le registre Bloxd", () => {
  const bad = getShopStaticImages().filter((img) => !validItemOrBlock(img));
  assert.deepEqual(bad, [], `Images shop invalides : ${bad.join(", ")}`);
});

test("Toutes les icônes, sons et presets des paliers (TIERS) sont valides", () => {
  const badIcons = TIERS.filter((tier) => !isValidIcon(tier.icon)).map((t) => `${t.id}: "${t.icon}"`);
  const badSounds = TIERS.filter((tier) => !soundsSet.has(tier.rollSound)).map((t) => `${t.id}: "${t.rollSound}"`);
  const badPresets = TIERS.filter((tier) => tier.firecracker && !presetsSet.has(tier.firecracker)).map(
    (t) => `${t.id}: "${t.firecracker}"`,
  );
  assert.deepEqual(badIcons, [], `Icônes tier invalides : ${badIcons.join(", ")}`);
  assert.deepEqual(badSounds, [], `Sons tier invalides : ${badSounds.join(", ")}`);
  assert.deepEqual(badPresets, [], `Presets tier invalides : ${badPresets.join(", ")}`);
});

test("Toutes les icônes des événements mondiaux sont valides", () => {
  const badIcons = EVENTS.filter((ev) => !isValidIcon(ev.icon)).map((e) => `${e.name}: "${e.icon}"`);
  assert.deepEqual(badIcons, [], `Icônes event invalides : ${badIcons.join(", ")}`);
});

test("PNJ : skins, poses et icônes de prompt valides", () => {
  for (const [key, def] of Object.entries(DEFAULT_NPCS)) {
    assert.ok(npcSkinsSet.has(def.skin), `Skin PNJ invalide (${key}): "${def.skin}"`);
    assert.ok(posesSet.has(def.pose), `Pose PNJ invalide (${key}): "${def.pose}"`);
    assert.ok(isValidIcon(def.promptIcon), `Icône prompt PNJ invalide (${key}): "${def.promptIcon}"`);
  }
});

test("Boutons personnalisés & pistes musicales valides", () => {
  for (const btn of CUSTOM_BUTTONS) {
    // `customButtons` utilise le nom Font Awesome nu (ex. "dice" -> "fa-solid fa-dice")
    const ok = isValidIcon(btn.icon) || faIconsSet.has(`fa-solid fa-${btn.icon}`);
    assert.ok(ok, `Icône bouton invalide (${btn.id}): "${btn.icon}"`);
  }
  for (const track of MUSIC_TRACKS) {
    if (track.song) {
      assert.ok(songsSet.has(track.song), `Musique invalide : "${track.song}"`);
    }
  }
});

test("Toutes les icônes `icon(...)` et sons `playSound/broadcastSound` dans src/ sont valides", () => {
  const files = listJsFiles(path.join(ROOT, "src"));
  const badIcons = [];
  const badSounds = [];
  const badTextures = [];

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const code = fs.readFileSync(file, "utf8");

    for (const m of code.matchAll(/\bicon\(\s*"([^"]+)"/g)) {
      if (!isValidIcon(m[1])) badIcons.push(`${rel}: "${m[1]}"`);
    }
    for (const m of code.matchAll(/\bplaySound\(\s*[^,]+,\s*"([^"]+)"/g)) {
      if (!soundsSet.has(m[1])) badSounds.push(`${rel}: "${m[1]}"`);
    }
    for (const m of code.matchAll(/\bbroadcastSound\(\s*"([^"]+)"/g)) {
      if (!soundsSet.has(m[1])) badSounds.push(`${rel}: "${m[1]}"`);
    }
    for (const m of code.matchAll(/\btexture:\s*"([^"]+)"/g)) {
      if (!texturesSet.has(m[1])) badTextures.push(`${rel}: "${m[1]}"`);
    }
    for (const m of code.matchAll(/"(fa-(?:solid|regular|brands)\s+fa-[a-z0-9-]+)"/g)) {
      if (!faIconsSet.has(m[1])) badIcons.push(`${rel}: "${m[1]}"`);
    }
  }

  assert.deepEqual(badIcons, [], `Icônes invalides dans src/ :\n${badIcons.join("\n")}`);
  assert.deepEqual(badSounds, [], `Sons invalides dans src/ :\n${badSounds.join("\n")}`);
  assert.deepEqual(badTextures, [], `Textures invalides dans src/ :\n${badTextures.join("\n")}`);
});

test("Toutes les couleurs CSS de PALETTE, TIERS, AURAS et EVENTS sont des couleurs CSS simples", () => {
  const bad = [];
  for (const [k, v] of Object.entries(PALETTE)) {
    if (!isPlainCssColor(v)) bad.push(`PALETTE.${k} = "${v}"`);
  }
  for (const tier of TIERS) {
    if (!isPlainCssColor(tier.color)) bad.push(`TIER.${tier.id}.color = "${tier.color}"`);
    if (tier.border?.colour && !isPlainCssColor(tier.border.colour)) {
      bad.push(`TIER.${tier.id}.border.colour = "${tier.border.colour}"`);
    }
  }
  for (const aura of AURAS) {
    if (!isPlainCssColor(aura.nameColor)) bad.push(`AURA.${aura.name}.nameColor = "${aura.nameColor}"`);
  }
  for (const ev of EVENTS) {
    if (!isPlainCssColor(ev.color)) bad.push(`EVENT.${ev.name}.color = "${ev.color}"`);
    if (ev.skyLight && !isPlainCssColor(ev.skyLight)) bad.push(`EVENT.${ev.name}.skyLight = "${ev.skyLight}"`);
  }
  assert.deepEqual(bad, [], `Couleurs CSS invalides :\n${bad.join("\n")}`);
});
