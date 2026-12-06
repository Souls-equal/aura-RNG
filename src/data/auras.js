/* Catalogue complet des 270 auras d'Aura RNG v2.
 *
 * Les 58 auras du code d'origine sont toutes conservées (avec leurs noms et
 * raretés d'origine pour préserver les anciens inventaires et sauvegardes).
 * 212 nouvelles auras viennent enrichir chaque palier, de 1/2 jusqu'à 1/100,000,000.
 *
 * Chaque aura définit :
 *   - name           : nom unique (clé métier)
 *   - chance         : dénominateur de rareté (1 / chance)
 *   - block          : nom de bloc Bloxd officiel vérifié (BLOCK_NAMES.txt)
 *   - shape          : une des 80 formes 3D animées (src/game/auraShapes.js)
 *   - particle       : texture principale (PARTICLES.md)
 *   - accentParticle : texture secondaire pour les couches d'effets
 *   - color1/2/3     : palette RGB [r, g, b] pour les dégradés multi-étapes
 *   - nameColor      : couleur hex claire et lisible sur fond sombre
 *   - blend          : ParticleSystemBlendMode (0=OneOne, 1=Standard, 2=Add)
 *   - tier           : palier calculé automatiquement depuis chance
 *   - intensity      : amplitude visuelle progressive selon le palier
 */

import { getTierForChance } from "./tiers.js";

export const SHAPE_NAMES = [
  "groundRing",
  "risingOrbit",
  "doubleHelix",
  "tripleHelix",
  "vortex",
  "haloCrown",
  "angelWings",
  "demonWings",
  "phoenixWings",
  "runeCircle",
  "orbitalSpheres",
  "lightningStorm",
  "rainCanopy",
  "flamePillar",
  "blackHole",
  "crystalCage",
  "shockwavePulse",
  "starburst",
  "petalSwirl",
  "cosmicGalaxy",
  "divineCross",
  "infinityLemniscate",
  // 14 formes géométriques avancées (inspirées de Bloxd-Particle-studio)
  "hexagramSeal",
  "spirographMandala",
  "torusKnot",
  "tesseractCage",
  "swordRing",
  "lotusShield",
  "clockworkSeal",
  "seraphimWings",
  "chainRing",
  "butterflyAura",
  "sunEclipseSeal",
  "yinYangSeal",
  "armillarySphere",
  "snowCrystal",
  // 24 formes spéciales 3D monumentales (v2.1)
  "supernovaCrown",
  "voidThrone",
  "dragonSpiral",
  "astralCathedral",
  "cyberMatrix",
  "celestialPhoenix",
  "chronoRift",
  "crystalLotus",
  "abyssalKraken",
  "meteorCascade",
  "quantumLattice",
  "bifrostPrism",
  "valkyrieHalo",
  "galacticVortex",
  "bloodMoonEclipse",
  "mechExosuit",
  "stormLeviathan",
  "sakuraShrine",
  "cosmicAstrolabe",
  "infernoDreadlord",
  "prismButterfly",
  "starlightHarp",
  "singularityRift",
  "sovereignRegalia",
  // 20 formes sculpturales 3D iconiques (accessibles dès Common/Uncommon jusqu'à Sovereign)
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
  "compassRose",
  "pyramidObelisk",
  "atomBohr",
  "hourglassChrono",
  "musicNotes",
  "lanternFestival",
  "spiderWeb",
  "auroraCurtain",
];

/** Calcule automatiquement l'échelle 3D d'une aura selon sa rareté (`1/chance`).
 *  Courbe exponentielle douce, strictement croissante de 0.70x (`1/2`, discrète)
 *  jusqu'à 6.20x (`1/100M`, véritable monument de lobby). */
export function getAuraScaleForChance(chance) {
  const safe = Math.max(2, Number(chance) || 2);
  const logMin = Math.log10(2);
  const logMax = Math.log10(100_000_000);
  const u = Math.max(0, Math.min(1, (Math.log10(safe) - logMin) / (logMax - logMin)));
  // Contraste fort : Common/Uncommon compacts, Rare/Epic/Legendary+ très imposantes
  const curved = Math.pow(u, 1.32);
  return Math.round((0.7 + curved * (6.2 - 0.7)) * 100) / 100;
}

function intensityForChance(chance) {
  return getAuraScaleForChance(chance);
}

function makeAura(
  name,
  chance,
  block,
  shape,
  particle,
  accentParticle,
  color1,
  color2,
  color3,
  nameColor,
  blend = 1,
  valueOverride = null,
) {
  const tier = getTierForChance(chance);
  const scale = getAuraScaleForChance(chance);
  return {
    name,
    chance,
    block,
    shape,
    particle,
    accentParticle,
    color1,
    color2,
    color3,
    nameColor,
    blend,
    tier: tier.id,
    tierLabel: tier.label,
    scale,
    intensity: intensityForChance(chance),
    valueOverride,
  };
}

/** Liste triée par rareté croissante (1/2 -> 1/100,000,000). */
export const AURAS = [
  // =========================================================================
  // 1. COMMON (1/2 - 1/14) — 30 auras
  // =========================================================================
  makeAura("Earth", 2, "Dirt", "groundRing", "square_particle", "generic_2", [145, 98, 56], [186, 134, 82], [110, 74, 42], "#D2A679", 1),
  makeAura("Water", 3, "Blue Wool", "risingOrbit", "bubble", "drift", [70, 140, 255], [130, 195, 255], [185, 225, 255], "#60A5FA", 1),
  makeAura("Clover", 3, "Lily Pad", "fairyWings", "effect_5", "glint", [112, 238, 148], [194, 255, 206], [72, 196, 118], "#6EE7B7", 1),
  makeAura("Wind", 4, "White Wool", "vortex", "drift", "effect_5", [225, 232, 240], [190, 205, 220], [248, 250, 252], "#E2E8F0", 1),
  makeAura("Firefly", 4, "Dandelion", "lanternFestival", "glint", "drift", [255, 234, 96], [255, 250, 182], [198, 238, 92], "#FEF08A", 2),
  makeAura("Stone", 5, "Stone", "groundRing", "generic_2", "square_particle", [148, 155, 165], [190, 198, 208], [120, 128, 138], "#CBD5E1", 1),
  makeAura("Petal Heart", 5, "Pink Tulip", "crystalHeart", "heart", "glint", [255, 162, 208], [255, 218, 238], [244, 114, 182], "#FBCFE8", 1),
  makeAura("Sand", 6, "Sand", "vortex", "generic_2", "drift", [242, 220, 158], [255, 238, 190], [218, 192, 128], "#FDE68A", 1),
  makeAura("Breeze Note", 6, "Bluebell", "musicNotes", "glint", "bubble", [122, 198, 255], [204, 236, 255], [168, 162, 255], "#BAE6FD", 1),
  makeAura("Leaf", 7, "Maple Leaves", "petalSwirl", "effect_5", "drift", [82, 185, 92], [134, 224, 132], [60, 148, 72], "#4ADE80", 1),
  makeAura("Silver Web", 7, "Cobweb", "spiderWeb", "drift", "glint", [218, 228, 242], [248, 250, 255], [168, 182, 204], "#E2E8F0", 1),
  makeAura("Rain", 8, "Cyan Wool", "rainCanopy", "bubble", "drift", [105, 180, 240], [165, 218, 255], [80, 145, 215], "#7DD3FC", 1),
  makeAura("Tiny Compass", 8, "Compass", "compassRose", "square_particle", "glint", [228, 192, 122], [255, 232, 168], [148, 192, 232], "#FDE68A", 1),
  makeAura("Dust", 9, "Brown Wool", "groundRing", "generic_2", "drift", [175, 130, 88], [212, 170, 128], [140, 102, 68], "#D6B08C", 1),
  makeAura("Sand Pyramid", 9, "Sandstone", "pyramidObelisk", "square_particle", "glint", [244, 212, 132], [255, 240, 188], [204, 162, 88], "#FCD34D", 1),
  makeAura("Grass", 10, "Grass Block", "petalSwirl", "effect_5", "square_particle", [95, 205, 95], [150, 238, 125], [64, 165, 76], "#6EE7B7", 1),
  makeAura("Paper Lantern", 10, "Orange Tulip", "lanternFestival", "glint", "effect_5", [255, 152, 78], [255, 222, 138], [244, 98, 62], "#FDBA74", 2),
  makeAura("Ice", 11, "Ice", "crystalCage", "bubble", "glint", [178, 234, 255], [224, 248, 255], [135, 210, 248], "#BAE6FD", 2),
  makeAura("Crescent", 11, "White Tulip", "crescentMoon", "glint", "drift", [224, 236, 255], [255, 255, 255], [176, 198, 248], "#E0E7FF", 2),
  makeAura("Smoke", 12, "Gray Wool", "vortex", "effect_5", "drift", [140, 148, 160], [185, 194, 206], [105, 112, 124], "#B0BAC7", 1),
  makeAura("Sandglass", 12, "Smooth Sandstone", "hourglassChrono", "generic_2", "glint", [246, 216, 138], [255, 244, 198], [182, 224, 248], "#FDE68A", 1),
  makeAura("Clay", 13, "Clay", "groundRing", "square_particle", "generic_2", [168, 178, 192], [202, 212, 226], [138, 148, 162], "#CBD5E1", 1),
  makeAura("Spark Atom", 13, "Yellow Glass", "atomBohr", "glint", "critical_hit", [255, 232, 92], [138, 242, 255], [255, 252, 204], "#FEF08A", 2),
  makeAura("Bamboo Gate", 13, "Maple Log", "samuraiTorii", "effect_5", "glint", [118, 212, 112], [218, 174, 116], [178, 248, 168], "#86EFAC", 1),
  makeAura("Spark", 14, "Yellow Wool", "shockwavePulse", "critical_hit", "glint", [255, 224, 85], [255, 248, 165], [255, 185, 45], "#FDE047", 2),
  makeAura("Pebble", 14, "Gravel", "risingOrbit", "generic_2", "square_particle", [156, 163, 175], [209, 213, 219], [120, 126, 136], "#D1D5DB", 1),
  makeAura("Dew", 14, "Light Blue Chalk", "rainCanopy", "bubble", "glint", [155, 225, 255], [210, 245, 255], [120, 200, 245], "#A5F3FC", 1),
  makeAura("Moss", 14, "Mossy Stone Bricks", "groundRing", "effect_5", "generic_2", [92, 178, 108], [142, 216, 148], [68, 142, 84], "#86EFAC", 1),
  makeAura("Ash", 14, "Ash", "rainCanopy", "drift", "generic_2", [165, 162, 168], [210, 206, 214], [128, 124, 132], "#D4D4D8", 1),
  makeAura("Polar Mist", 14, "Cyan Glass", "auroraCurtain", "drift", "glint", [102, 242, 224], [148, 218, 255], [186, 255, 238], "#99F6E4", 2),

  // =========================================================================
  // 2. UNCOMMON (1/15 - 1/49) — 37 auras
  // =========================================================================
  makeAura("Breeze", 15, "White Chalk", "risingOrbit", "drift", "glint", [210, 240, 255], [240, 250, 255], [175, 220, 245], "#E0F2FE", 1),
  makeAura("Frost", 16, "Light Blue Wool", "rainCanopy", "bubble", "glint", [150, 224, 255], [212, 246, 255], [112, 198, 250], "#7DD3FC", 2),
  makeAura("Wooden Katana", 16, "Cherry Log", "floatingKatana", "drift", "glint", [244, 178, 142], [255, 216, 226], [192, 122, 86], "#FED7AA", 2),
  makeAura("Pine", 17, "Pine Leaves", "petalSwirl", "effect_5", "drift", [72, 168, 122], [116, 212, 162], [48, 132, 92], "#6EE7B7", 1),
  makeAura("Shadow", 18, "Black Wool", "vortex", "soul_0", "effect_5", [68, 72, 94], [118, 124, 152], [42, 46, 62], "#A5B4FC", 1),
  makeAura("Foxfire", 18, "Orange Glass", "kitsuneTails", "glint", "critical_hit", [255, 132, 48], [255, 214, 118], [138, 238, 255], "#FDBA74", 2),
  makeAura("Amber", 19, "Orange Chalk", "risingOrbit", "glint", "generic_2", [245, 166, 52], [255, 208, 112], [215, 124, 28], "#FCD34D", 2),
  makeAura("Flame", 20, "Orange Wool", "flamePillar", "critical_hit", "effect_5", [255, 138, 20], [255, 196, 72], [255, 82, 16], "#FDBA74", 2),
  makeAura("Spellbook", 21, "Book", "runeGrimoire", "glint", "square_particle", [148, 178, 255], [255, 228, 142], [198, 156, 255], "#BFDBFE", 2),
  makeAura("Glow", 22, "Lime Wool", "haloCrown", "glint", "effect_5", [122, 255, 132], [192, 255, 196], [74, 222, 128], "#86EFAC", 2),
  makeAura("Pixie", 23, "Lime Glass", "fairyWings", "glint", "effect_5", [132, 255, 178], [224, 255, 212], [255, 234, 148], "#A7F3D0", 2),
  makeAura("Crystal", 24, "Glass", "crystalCage", "glint", "square_particle", [192, 238, 255], [240, 252, 255], [146, 212, 252], "#E0F2FE", 2),
  makeAura("Honey", 25, "Yellow Chalk", "petalSwirl", "bubble", "glint", [250, 204, 52], [255, 232, 128], [234, 168, 24], "#FDE047", 1),
  makeAura("Dusk Scythe", 25, "Gray Glass", "reaperScythe", "soul_0", "glint", [142, 124, 212], [196, 184, 248], [88, 76, 142], "#C4B5FD", 2),
  makeAura("Ember", 26, "Red Wool", "flamePillar", "critical_hit", "drift", [255, 98, 56], [255, 168, 108], [225, 56, 36], "#FDA4AF", 2),
  makeAura("Tide Fork", 27, "Blue Glass", "tridentTempest", "bubble", "glint", [72, 186, 255], [168, 236, 255], [48, 128, 238], "#7DD3FC", 2),
  makeAura("Snowfall", 28, "Snow", "rainCanopy", "glint", "bubble", [232, 244, 255], [255, 255, 255], [195, 226, 252], "#F0F9FF", 1),
  makeAura("Moonbeam", 29, "Light Blue Glass", "crescentMoon", "glint", "bubble", [158, 218, 255], [238, 248, 255], [168, 162, 255], "#BAE6FD", 2),
  makeAura("Mist", 30, "Light Gray Wool", "groundRing", "effect_5", "drift", [194, 204, 218], [230, 238, 248], [160, 174, 192], "#E2E8F0", 1),
  makeAura("Rose Heart", 31, "Red Tulip", "crystalHeart", "heart", "glint", [248, 72, 118], [255, 168, 198], [255, 224, 238], "#FDA4AF", 2),
  makeAura("Copper", 32, "Copper Block", "risingOrbit", "square_particle", "glint", [224, 134, 88], [248, 176, 132], [178, 96, 58], "#FDBA74", 1),
  makeAura("Thunder", 33, "Yellow Baked Clay", "lightningStorm", "critical_hit", "glint", [255, 248, 98], [255, 255, 190], [250, 204, 21], "#FEF08A", 2),
  makeAura("Melody", 34, "Choir Bell", "musicNotes", "glint", "heart", [255, 218, 108], [255, 244, 188], [168, 222, 255], "#FDE68A", 2),
  makeAura("Echo", 35, "Purple Wool", "shockwavePulse", "square_particle", "soul_0", [176, 132, 238], [216, 184, 255], [138, 92, 212], "#D8B4FE", 2),
  makeAura("Coral", 36, "Pink Chalk", "petalSwirl", "bubble", "effect_5", [255, 138, 152], [255, 188, 196], [244, 102, 124], "#FDA4AF", 1),
  makeAura("Thunder Drum", 37, "Yellow Ceramic", "raijinDrums", "critical_hit", "glint", [255, 224, 78], [138, 232, 255], [255, 252, 204], "#FEF08A", 2),
  makeAura("Lava", 38, "Red Baked Clay", "flamePillar", "critical_hit", "square_particle", [255, 86, 12], [255, 154, 48], [220, 38, 18], "#FB923C", 2),
  makeAura("Sun Wheel", 39, "Orange Ceramic", "solarChariot", "glint", "critical_hit", [255, 168, 52], [255, 232, 128], [255, 112, 42], "#FDBA74", 2),
  makeAura("Bloom", 40, "Pink Wool", "petalSwirl", "effect_5", "heart", [255, 162, 206], [255, 210, 234], [244, 114, 182], "#F9A8D4", 1),
  makeAura("Watcher Eye", 41, "Allium", "ophanimEye", "glint", "soul_0", [186, 132, 255], [132, 238, 255], [255, 236, 172], "#D8B4FE", 2),
  makeAura("Autumn", 42, "Autumn Maple Leaves", "petalSwirl", "drift", "effect_5", [242, 124, 44], [252, 186, 72], [208, 78, 32], "#FDBA74", 1),
  makeAura("Wayfinder", 43, "Engraved Stone", "compassRose", "glint", "square_particle", [96, 214, 255], [255, 224, 122], [186, 238, 255], "#7DD3FC", 2),
  makeAura("Jade", 44, "Green Wool", "crystalCage", "glint", "effect_5", [64, 212, 148], [134, 244, 192], [36, 168, 114], "#6EE7B7", 2),
  makeAura("Pulse", 45, "Magenta Wool", "shockwavePulse", "square_particle", "glint", [255, 92, 204], [255, 164, 228], [219, 39, 119], "#F472B6", 2),
  makeAura("Sakura", 46, "Cherry Leaves", "petalSwirl", "heart", "drift", [255, 182, 216], [255, 224, 240], [244, 142, 192], "#FBCFE8", 1),
  makeAura("Silk Web", 47, "White Glass", "spiderWeb", "glint", "soul_0", [218, 206, 255], [255, 255, 255], [156, 128, 238], "#E9D5FF", 2),
  makeAura("Aurora", 48, "Cyan Baked Clay", "doubleHelix", "glint", "drift", [92, 255, 206], [164, 240, 255], [142, 184, 255], "#5EEAD4", 2),

  // =========================================================================
  // 3. RARE (1/50 - 1/199) — 32 auras
  // =========================================================================
  makeAura("Tide", 50, "Blue Concrete", "shockwavePulse", "bubble", "glint", [56, 162, 248], [125, 211, 252], [37, 99, 235], "#7DD3FC", 2),
  makeAura("Ronin", 52, "Iron Spikes", "floatingKatana", "critical_hit", "glint", [224, 234, 248], [255, 86, 108], [148, 163, 184], "#FCA5A5", 2),
  makeAura("Void", 55, "Obsidian", "blackHole", "soul_0", "square_particle", [76, 44, 138], [139, 92, 246], [34, 24, 68], "#C4B5FD", 1),
  makeAura("Kitsune", 58, "Cherry Block", "kitsuneTails", "glint", "heart", [255, 244, 248], [255, 104, 118], [255, 206, 112], "#FECDD3", 2),
  makeAura("Plasma", 60, "Pink Baked Clay", "doubleHelix", "critical_hit", "glint", [255, 108, 248], [255, 186, 255], [192, 72, 255], "#F5D0FE", 2),
  makeAura("Glacier", 64, "Ice Bricks", "snowCrystal", "glint", "bubble", [132, 222, 255], [216, 246, 255], [82, 180, 244], "#BAE6FD", 2),
  makeAura("Red Torii", 66, "Red Banner", "samuraiTorii", "glint", "drift", [244, 64, 78], [255, 214, 118], [255, 182, 208], "#FDA4AF", 2),
  makeAura("Comet", 69, "White Baked Clay", "risingOrbit", "glint", "critical_hit", [212, 238, 255], [255, 255, 255], [147, 197, 253], "#F0F9FF", 2),
  makeAura("Grimoire", 72, "Bookshelf", "runeGrimoire", "glint", "soul_0", [112, 168, 255], [255, 224, 108], [186, 118, 255], "#93C5FD", 2),
  makeAura("Venom", 74, "Lime Concrete", "doubleHelix", "bubble", "effect_5", [112, 244, 66], [190, 255, 128], [52, 192, 34], "#BEF264", 2),
  makeAura("Storm", 80, "Blue Baked Clay", "lightningStorm", "critical_hit", "bubble", [92, 148, 255], [176, 214, 255], [255, 248, 138], "#93C5FD", 2),
  makeAura("Grim", 82, "Black Ceramic", "reaperScythe", "soul_0", "critical_hit", [112, 238, 255], [148, 92, 238], [52, 44, 88], "#67E8F9", 2),
  makeAura("Cinder", 85, "Molten Darkstone Bricks", "flamePillar", "critical_hit", "soul_0", [255, 104, 34], [255, 178, 84], [192, 48, 24], "#FB923C", 2),
  makeAura("Inferno", 90, "Magma", "flamePillar", "critical_hit", "glint", [255, 68, 12], [255, 152, 62], [255, 222, 112], "#FDBA74", 2),
  makeAura("Pharaoh", 92, "Engraved Sandstone", "pyramidObelisk", "glint", "square_particle", [255, 214, 72], [56, 232, 212], [255, 248, 192], "#FDE047", 2),
  makeAura("Magnet", 95, "Cyan Concrete", "orbitalSpheres", "square_particle", "critical_hit", [56, 218, 244], [244, 96, 128], [164, 242, 255], "#67E8F9", 2),
  makeAura("Blaze", 100, "Orange Baked Clay", "vortex", "critical_hit", "glint", [255, 128, 36], [255, 196, 92], [255, 236, 156], "#FDBA74", 2),
  makeAura("Nucleus", 105, "Lime Ceramic", "atomBohr", "glint", "square_particle", [102, 255, 128], [86, 242, 255], [224, 255, 186], "#86EFAC", 2),
  makeAura("Heart", 110, "Pink Concrete", "petalSwirl", "heart", "glint", [255, 112, 158], [255, 186, 212], [244, 63, 94], "#FDA4AF", 2),
  makeAura("Cupid", 115, "Pink Banner", "crystalHeart", "heart", "glint", [255, 128, 196], [255, 228, 132], [255, 244, 248], "#F9A8D4", 2),
  makeAura("Volt", 120, "Voltite Ore", "lightningStorm", "critical_hit", "square_particle", [98, 232, 255], [255, 246, 128], [56, 189, 248], "#67E8F9", 2),
  makeAura("Chronoglass", 125, "Engraved Diorite", "hourglassChrono", "glint", "square_particle", [132, 218, 255], [255, 218, 108], [238, 248, 255], "#BAE6FD", 2),
  makeAura("Mirage", 130, "Smooth Red Sandstone", "doubleHelix", "drift", "glint", [252, 176, 108], [255, 226, 168], [196, 148, 255], "#FED7AA", 2),
  makeAura("Quartz", 140, "Chiseled Block of Quartz", "crystalCage", "glint", "square_particle", [244, 240, 248], [255, 255, 255], [218, 210, 232], "#F8FAFC", 2),
  makeAura("Sylph", 145, "Spectral Grass", "fairyWings", "glint", "bubble", [92, 248, 224], [196, 255, 248], [148, 198, 255], "#5EEAD4", 2),
  makeAura("Quantum", 150, "Purple Baked Clay", "torusKnot", "square_particle", "glint", [156, 118, 255], [212, 182, 255], [96, 212, 255], "#C4B5FD", 2),
  makeAura("Cyclone", 160, "Light Blue Concrete", "vortex", "drift", "bubble", [122, 208, 255], [202, 238, 255], [86, 170, 244], "#7DD3FC", 2),
  makeAura("Sky Lantern", 165, "Jack o'Lantern", "lanternFestival", "glint", "critical_hit", [255, 192, 68], [255, 242, 156], [255, 118, 56], "#FDE047", 2),
  makeAura("Emerald", 175, "Block of Emerald", "crystalCage", "glint", "square_particle", [52, 232, 142], [146, 255, 196], [16, 185, 129], "#6EE7B7", 2),
  makeAura("Sapphire", 185, "Block of Lapis Lazuli", "haloCrown", "glint", "bubble", [68, 128, 255], [142, 192, 255], [96, 165, 250], "#93C5FD", 2),
  makeAura("Borealis", 190, "Cyan Banner", "auroraCurtain", "glint", "drift", [78, 255, 198], [112, 196, 255], [204, 128, 255], "#5EEAD4", 2),
  makeAura("Crimson", 195, "Red Concrete", "runeCircle", "critical_hit", "soul_0", [244, 68, 92], [255, 138, 152], [190, 24, 52], "#FDA4AF", 2),

  // =========================================================================
  // 4. EPIC (1/200 - 1/999) — 37 auras
  // =========================================================================
  makeAura("Prism", 200, "Block of Quartz", "tripleHelix", "glint", "square_particle", [255, 168, 248], [156, 244, 255], [255, 242, 158], "#FAE8FF", 0),
  makeAura("Lunar Arc", 215, "White Banner", "crescentMoon", "glint", "soul_0", [198, 224, 255], [255, 255, 255], [148, 132, 255], "#E0E7FF", 0),
  makeAura("Spectral", 225, "Spectral Leaves", "vortex", "soul_0", "glint", [112, 248, 224], [194, 255, 244], [92, 192, 255], "#99F6E4", 2),
  makeAura("Celestial", 250, "Block of Diamond", "haloCrown", "glint", "critical_hit", [198, 226, 255], [255, 255, 255], [255, 238, 168], "#E0E7FF", 0),
  makeAura("Navigator", 260, "Wood Trophy", "compassRose", "glint", "square_particle", [255, 218, 96], [112, 224, 255], [255, 252, 228], "#FDE68A", 0),
  makeAura("Amethyst", 280, "Purple Glass", "crystalCage", "glint", "soul_0", [184, 118, 255], [232, 192, 255], [142, 78, 232], "#D8B4FE", 2),
  makeAura("Solaris", 310, "Yellow Concrete", "starburst", "critical_hit", "glint", [255, 206, 68], [255, 244, 156], [255, 138, 42], "#FEF08A", 0),
  makeAura("Symphony", 320, "Purple Banner", "musicNotes", "glint", "heart", [214, 128, 255], [112, 238, 255], [255, 178, 232], "#E879F9", 0),
  makeAura("Neon Matrix", 333, "Patterned Lime Glass", "cyberMatrix", "square_particle", "glint", [56, 255, 162], [128, 255, 224], [34, 211, 238], "#4ADE80", 0),
  makeAura("Cosmic", 350, "Block of Moonstone", "cosmicGalaxy", "square_particle", "glint", [112, 168, 255], [196, 224, 255], [176, 132, 255], "#93C5FD", 2),
  makeAura("Lunaris", 390, "Lunite Ore", "haloCrown", "glint", "bubble", [168, 212, 255], [228, 242, 255], [134, 156, 255], "#BFDBFE", 2),
  makeAura("Widow Silk", 410, "Shadow Rose", "spiderWeb", "soul_0", "critical_hit", [232, 56, 118], [168, 72, 244], [255, 192, 218], "#FB7185", 2),
  makeAura("Sakura Shrine", 420, "Cherry Item Pedestal", "sakuraShrine", "heart", "glint", [255, 152, 206], [255, 224, 242], [255, 206, 112], "#F9A8D4", 2),
  makeAura("Tempest", 430, "Patterned Cyan Glass", "lightningStorm", "critical_hit", "drift", [78, 214, 255], [218, 248, 255], [134, 168, 255], "#67E8F9", 2),
  makeAura("Valkyrie", 460, "Golden Decoration", "swordRing", "glint", "critical_hit", [255, 232, 132], [255, 252, 224], [244, 192, 72], "#FEF08A", 0),
  makeAura("Poseidon", 480, "Blue Banner", "tridentTempest", "bubble", "glint", [56, 188, 255], [122, 248, 242], [255, 228, 128], "#38BDF8", 0),
  makeAura("Eclipse", 500, "Black Baked Clay", "yinYangSeal", "soul_0", "glint", [152, 92, 244], [255, 184, 92], [54, 34, 98], "#C084FC", 2),
  makeAura("Uranium", 550, "Uranium Ore", "orbitalSpheres", "effect_5", "glint", [112, 255, 92], [202, 255, 168], [46, 212, 62], "#86EFAC", 0),
  makeAura("Sakura Lotus", 555, "Pink Ceramic", "crystalLotus", "heart", "glint", [255, 168, 218], [255, 224, 242], [244, 114, 182], "#FBCFE8", 2),
  makeAura("Raijin", 575, "Yellow Banner", "raijinDrums", "critical_hit", "glint", [255, 224, 56], [96, 238, 255], [255, 255, 224], "#FDE047", 0),
  makeAura("Sonic", 600, "Patterned Blue Glass", "shockwavePulse", "arrow", "glint", [92, 192, 255], [202, 238, 255], [148, 128, 255], "#7DD3FC", 2),
  makeAura("Morpho Prism", 640, "Patterned Light Blue Glass", "prismButterfly", "glint", "bubble", [68, 212, 255], [138, 148, 255], [244, 128, 255], "#7DD3FC", 0),
  makeAura("Meteor", 666, "Dark Red Stone", "flamePillar", "critical_hit", "square_particle", [255, 92, 42], [255, 184, 78], [212, 42, 32], "#FB923C", 2),
  makeAura("Seraph Eye", 690, "Wood Enchanting Table", "ophanimEye", "glint", "critical_hit", [255, 234, 128], [255, 255, 244], [156, 228, 255], "#FEF08A", 0),
  makeAura("Arcane", 710, "Patterned Purple Glass", "runeCircle", "glint", "soul_0", [176, 118, 255], [112, 228, 255], [236, 192, 255], "#D8B4FE", 2),
  makeAura("Tidal Kraken", 720, "Blue Ceramic", "abyssalKraken", "bubble", "soul_0", [42, 168, 255], [96, 238, 255], [30, 88, 198], "#38BDF8", 2),
  makeAura("Lucky", 777, "Gold Ore", "starburst", "glint", "critical_hit", [255, 215, 0], [255, 244, 128], [134, 239, 172], "#FDE047", 0),
  makeAura("Helios Wheel", 790, "Orange Banner", "solarChariot", "glint", "critical_hit", [255, 164, 48], [255, 238, 128], [255, 96, 48], "#FDBA74", 0),
  makeAura("Blizzard", 820, "Packed Snow", "snowCrystal", "glint", "drift", [186, 236, 255], [255, 255, 255], [128, 198, 248], "#E0F2FE", 2),
  makeAura("Wraith", 850, "Smoke Block", "demonWings", "soul_0", "drift", [122, 168, 212], [186, 222, 252], [72, 92, 134], "#CBD5E1", 1),
  makeAura("Solaris Harp", 860, "Patterned Yellow Glass", "starlightHarp", "glint", "effect_5", [255, 214, 78], [255, 246, 186], [255, 168, 82], "#FDE047", 0),
  makeAura("Starlight", 888, "Emerald Ore", "haloCrown", "glint", "effect_5", [255, 242, 178], [255, 255, 232], [186, 242, 255], "#FEF3C7", 0),
  makeAura("Ghost Blade", 900, "Spectral Log", "floatingKatana", "soul_0", "glint", [86, 248, 218], [198, 255, 244], [96, 186, 255], "#5EEAD4", 0),
  makeAura("Prism Bridge", 910, "Patterned Magenta Glass", "bifrostPrism", "glint", "square_particle", [255, 138, 212], [128, 248, 255], [255, 238, 128], "#F5D0FE", 0),
  makeAura("Lotus", 930, "Patterned Pink Glass", "lotusShield", "heart", "glint", [255, 168, 224], [255, 224, 246], [192, 168, 255], "#FBCFE8", 2),
  makeAura("Seraph", 960, "Patterned White Glass", "angelWings", "glint", "drift", [244, 248, 255], [255, 242, 192], [196, 232, 255], "#F8FAFC", 0),
  makeAura("Ender", 999, "Yellowstone", "orbitalSpheres", "soul_0", "glint", [216, 162, 255], [244, 236, 198], [148, 78, 232], "#E9D5FF", 2),

  // =========================================================================
  // 5. LEGENDARY (1/1,000 - 1/4,999) — 32 auras
  // =========================================================================
  makeAura("Nebula", 1000, "Brown Baked Clay", "cosmicGalaxy", "glint", "soul_0", [192, 128, 255], [255, 148, 222], [112, 206, 255], "#E879F9", 0),
  makeAura("Mecha Striker", 1150, "Red Ceramic", "mechExosuit", "square_particle", "critical_hit", [255, 72, 92], [86, 242, 255], [255, 255, 255], "#FB7185", 0),
  makeAura("Phoenix", 1200, "Orange Concrete", "phoenixWings", "critical_hit", "glint", [255, 112, 28], [255, 204, 68], [255, 244, 168], "#FDBA74", 0),
  makeAura("Nine-Tail", 1250, "Red Wave", "kitsuneTails", "critical_hit", "glint", [255, 92, 42], [255, 218, 86], [255, 248, 224], "#FDBA74", 0),
  makeAura("Voltite", 1350, "Voltite Block", "lightningStorm", "critical_hit", "glint", [72, 232, 255], [255, 246, 142], [134, 198, 255], "#67E8F9", 0),
  makeAura("Jade Dragon", 1400, "Green Wave", "dragonSpiral", "glint", "critical_hit", [48, 244, 152], [156, 255, 208], [24, 188, 122], "#4ADE80", 0),
  makeAura("Dimension", 1500, "Bedrock", "tesseractCage", "soul_0", "square_particle", [148, 78, 255], [214, 158, 255], [88, 212, 255], "#C4B5FD", 2),
  makeAura("Storm Raijin", 1650, "Voltite Deposit", "stormLeviathan", "critical_hit", "glint", [72, 224, 255], [255, 238, 98], [168, 244, 255], "#67E8F9", 0),
  makeAura("Frostbite", 1750, "Light Blue Ceramic", "snowCrystal", "glint", "critical_hit", [122, 226, 255], [228, 252, 255], [68, 162, 248], "#7DD3FC", 0),
  makeAura("Arcane Tome", 1850, "Iron Enchanting Table", "runeGrimoire", "glint", "square_particle", [168, 118, 255], [96, 242, 255], [255, 232, 138], "#D8B4FE", 0),
  makeAura("Obsidian Throne", 1900, "Engraved Darkstone", "voidThrone", "soul_0", "glint", [132, 68, 244], [204, 138, 255], [48, 28, 96], "#C4B5FD", 2),
  makeAura("Astral", 2000, "Light Gray Baked Clay", "cosmicGalaxy", "square_particle", "glint", [206, 152, 255], [255, 214, 255], [156, 220, 255], "#E9D5FF", 0),
  makeAura("Maelstrom", 2250, "Blue Wave", "vortex", "bubble", "critical_hit", [56, 168, 255], [112, 244, 238], [198, 246, 255], "#38BDF8", 2),
  makeAura("Blood Scythe", 2300, "Black Banner", "reaperScythe", "soul_0", "critical_hit", [244, 38, 72], [255, 118, 138], [112, 18, 42], "#FB7185", 2),
  makeAura("Starfall Cascade", 2400, "Light Blue Wave", "meteorCascade", "critical_hit", "glint", [132, 218, 255], [255, 238, 168], [255, 156, 224], "#BAE6FD", 0),
  makeAura("Solstice", 2500, "Yellow Wave", "divineCross", "glint", "critical_hit", [255, 206, 72], [255, 246, 178], [255, 148, 62], "#FDE047", 0),
  makeAura("Crimson Eclipse", 2700, "Patterned Red Glass", "bloodMoonEclipse", "soul_0", "critical_hit", [238, 38, 72], [255, 112, 98], [96, 14, 38], "#FB7185", 2),
  makeAura("Radiant", 2750, "Glow Lamp", "starburst", "glint", "effect_5", [255, 244, 168], [255, 255, 242], [252, 211, 77], "#FEF9C3", 0),
  makeAura("Obsidian Pyramid", 2900, "Engraved Red Sandstone", "pyramidObelisk", "glint", "soul_0", [168, 92, 255], [255, 214, 82], [68, 32, 112], "#D8B4FE", 0),
  makeAura("Gravity", 3000, "Iron Ore", "blackHole", "generic_2", "square_particle", [134, 148, 196], [196, 208, 248], [86, 98, 148], "#CBD5E1", 2),
  makeAura("Merkaba", 3100, "Purple Ceramic", "quantumLattice", "glint", "square_particle", [168, 128, 255], [112, 248, 255], [248, 192, 255], "#D8B4FE", 0),
  makeAura("Chromatic", 3333, "Rainbow Banner", "spirographMandala", "glint", "critical_hit", [255, 112, 168], [112, 255, 198], [122, 168, 255], "#F5D0FE", 0),
  makeAura("Fae Queen", 3450, "Plum Item Pedestal", "fairyWings", "heart", "glint", [255, 148, 232], [138, 255, 224], [255, 238, 152], "#FBCFE8", 0),
  makeAura("Lunite", 3600, "Block of Lunite", "orbitalSpheres", "glint", "soul_0", [148, 196, 255], [218, 238, 255], [186, 148, 255], "#BAE6FD", 0),
  makeAura("Sunfire Phoenix", 3800, "Patterned Orange Glass", "celestialPhoenix", "critical_hit", "glint", [255, 128, 32], [255, 224, 98], [255, 68, 42], "#FDBA74", 0),
  makeAura("Valkyrie Crest", 3900, "Gold Enchanting Table", "valkyrieHalo", "glint", "critical_hit", [255, 224, 108], [255, 252, 228], [138, 228, 255], "#FEF08A", 0),
  makeAura("Singularity", 4000, "Coal Ore", "blackHole", "soul_0", "glint", [112, 68, 214], [198, 142, 255], [32, 18, 68], "#A5B4FC", 2),
  makeAura("Quantum Atom", 4200, "Uranium Deposit", "atomBohr", "square_particle", "glint", [244, 102, 255], [88, 248, 255], [255, 255, 255], "#F5D0FE", 0),
  makeAura("Bloodmoon", 4300, "Red Wave", "runeCircle", "soul_0", "critical_hit", [244, 56, 82], [255, 128, 142], [148, 22, 46], "#FDA4AF", 2),
  makeAura("Hourglass", 4500, "Yellow Ceramic", "chronoRift", "glint", "square_particle", [255, 218, 96], [168, 238, 255], [244, 168, 72], "#FCD34D", 0),
  makeAura("Crystalline", 4600, "Crystal Block", "tesseractCage", "glint", "bubble", [168, 246, 255], [244, 212, 255], [255, 255, 255], "#A5F3FC", 0),
  makeAura("Vulcan", 4850, "Orange Wave", "phoenixWings", "critical_hit", "square_particle", [255, 92, 22], [255, 178, 56], [255, 234, 138], "#FB923C", 0),

  // =========================================================================
  // 6. MYTHIC (1/5,000 - 1/24,999) — 27 auras
  // =========================================================================
  makeAura("Supernova", 5000, "Block of Gold", "starburst", "critical_hit", "glint", [255, 204, 98], [255, 252, 198], [255, 128, 62], "#FDE68A", 0),
  makeAura("Archangel", 5800, "White Wave", "seraphimWings", "glint", "effect_5", [255, 248, 212], [255, 255, 255], [186, 234, 255], "#FEF9C3", 0),
  makeAura("Shogun", 6200, "Generator Spawn Block (Red)", "floatingKatana", "critical_hit", "glint", [255, 68, 98], [255, 218, 92], [255, 248, 248], "#FB7185", 0),
  makeAura("Reactor", 6500, "Uranium Block", "tripleHelix", "critical_hit", "square_particle", [102, 255, 118], [204, 255, 182], [56, 232, 198], "#86EFAC", 0),
  makeAura("Cyber Overlord", 6800, "Reactor Controller", "cyberMatrix", "square_particle", "critical_hit", [68, 244, 255], [244, 98, 255], [255, 255, 255], "#67E8F9", 0),
  makeAura("Fortune", 7777, "Diamond Ore", "haloCrown", "glint", "critical_hit", [255, 214, 78], [255, 246, 156], [112, 244, 178], "#FCD34D", 0),
  makeAura("Infernal Dreadlord", 7800, "Fireball Block", "infernoDreadlord", "critical_hit", "soul_0", [255, 78, 24], [255, 178, 52], [220, 28, 58], "#FB923C", 0),
  makeAura("Eternity", 8888, "Darkstone", "clockworkSeal", "square_particle", "glint", [244, 232, 172], [255, 252, 224], [198, 218, 255], "#FEF9C3", 0),
  makeAura("Abyssal Leviathan", 9500, "Cyan Ceramic", "abyssalKraken", "soul_0", "bubble", [56, 128, 255], [132, 248, 255], [148, 78, 238], "#67E8F9", 2),
  makeAura("Phantom", 9999, "Gray Baked Clay", "demonWings", "soul_0", "glint", [148, 102, 224], [206, 168, 255], [88, 62, 148], "#D8B4FE", 2),
  makeAura("Divine", 10000, "Sponge", "divineCross", "glint", "critical_hit", [255, 222, 82], [255, 250, 192], [255, 255, 255], "#FDE047", 0),
  makeAura("Abyssal Trident", 10800, "Generator Spawn Block (Blue)", "tridentTempest", "bubble", "critical_hit", [48, 158, 255], [112, 248, 255], [186, 132, 255], "#67E8F9", 0),
  makeAura("Spiral Andromeda", 11500, "Magenta Wave", "galacticVortex", "glint", "soul_0", [176, 98, 255], [96, 238, 255], [255, 142, 224], "#E879F9", 0),
  makeAura("Leviathan", 12000, "Cyan Wave", "doubleHelix", "bubble", "glint", [48, 214, 238], [134, 244, 255], [56, 138, 248], "#67E8F9", 0),
  makeAura("Crystal Sanctuary", 13500, "Crystal Vat", "astralCathedral", "glint", "bubble", [168, 244, 255], [238, 198, 255], [255, 255, 255], "#A5F3FC", 0),
  makeAura("Dreadlord", 14000, "Black Wave", "chainRing", "scary_face", "soul_0", [214, 56, 98], [148, 72, 232], [56, 32, 78], "#FDA4AF", 2),
  makeAura("Thunder God", 15200, "Generator Spawn Block (Yellow)", "raijinDrums", "critical_hit", "glint", [255, 232, 68], [108, 244, 255], [218, 148, 255], "#FEF08A", 0),
  makeAura("Pulsar", 16000, "Purple Wave", "shockwavePulse", "glint", "critical_hit", [168, 112, 255], [112, 242, 255], [255, 255, 255], "#C4B5FD", 0),
  makeAura("Celestial Astrolabe", 16000, "Gold Deposit", "cosmicAstrolabe", "glint", "square_particle", [255, 218, 112], [118, 196, 255], [255, 255, 242], "#FDE68A", 0),
  makeAura("Crimson Wyrm", 17500, "Dark Red Brick", "dragonSpiral", "critical_hit", "soul_0", [255, 58, 86], [255, 168, 82], [168, 24, 58], "#FB7185", 0),
  makeAura("Hyperion", 18000, "Pure Gold Ore", "swordRing", "glint", "critical_hit", [255, 218, 86], [255, 250, 196], [132, 222, 255], "#FDE047", 0),
  makeAura("Solar Chariot", 19500, "Gold Antlers", "solarChariot", "glint", "critical_hit", [255, 206, 56], [255, 252, 204], [255, 112, 48], "#FDE047", 0),
  makeAura("Cometheart", 20000, "Comet Ore", "orbitalSpheres", "glint", "critical_hit", [112, 224, 255], [232, 178, 255], [255, 255, 255], "#A5F3FC", 0),
  makeAura("Corona", 21500, "Solar Panel", "supernovaCrown", "glint", "critical_hit", [255, 208, 72], [255, 252, 204], [255, 128, 48], "#FDE047", 0),
  makeAura("Sakura Bloom", 22222, "Pink Wave", "butterflyAura", "heart", "glint", [255, 164, 218], [255, 226, 244], [255, 246, 202], "#FBCFE8", 0),
  makeAura("Singularity Core", 22500, "Charge Vault", "singularityRift", "soul_0", "glint", [122, 72, 255], [78, 232, 255], [255, 255, 255], "#C4B5FD", 2),
  makeAura("Riftwalker", 24000, "Purple Portal", "hexagramSeal", "soul_0", "glint", [192, 92, 255], [112, 218, 255], [244, 182, 255], "#E879F9", 0),

  // =========================================================================
  // 7. EXOTIC (1/25,000 - 1/99,999) — 21 auras
  // =========================================================================
  makeAura("Abyssal", 25000, "Blue Neon", "blackHole", "soul_0", "bubble", [62, 134, 244], [122, 198, 255], [32, 68, 148], "#93C5FD", 2),
  makeAura("Starburst", 30000, "Yellow Neon", "starburst", "glint", "critical_hit", [255, 232, 92], [255, 255, 218], [255, 168, 68], "#FEF08A", 0),
  makeAura("Diamond Lotus", 32000, "Diamond Enchanting Table", "crystalLotus", "glint", "heart", [156, 248, 255], [255, 255, 255], [186, 208, 255], "#A5F3FC", 0),
  makeAura("Crimson Torii", 33000, "Stone Trophy", "samuraiTorii", "glint", "heart", [255, 58, 78], [255, 218, 96], [255, 168, 218], "#FB7185", 0),
  makeAura("Aether", 35000, "Cyan Neon", "angelWings", "glint", "drift", [112, 248, 255], [218, 255, 255], [168, 198, 255], "#67E8F9", 0),
  makeAura("Imperial Regalia", 36000, "Gold Spikes", "sovereignRegalia", "glint", "critical_hit", [255, 224, 96], [132, 244, 255], [212, 138, 255], "#FDE047", 0),
  makeAura("Helios", 42000, "Orange Neon", "sunEclipseSeal", "glint", "critical_hit", [255, 156, 48], [255, 232, 118], [255, 255, 224], "#FDBA74", 0),
  makeAura("Bifrost", 48000, "Lime Wave", "bifrostPrism", "glint", "critical_hit", [255, 122, 192], [112, 255, 232], [255, 236, 98], "#6EE7B7", 0),
  makeAura("Transcendent", 50000, "Purple Neon", "spirographMandala", "glint", "square_particle", [176, 252, 255], [238, 192, 255], [255, 255, 255], "#67E8F9", 0),
  makeAura("Amaterasu Shrine", 54000, "Lantern", "sakuraShrine", "glint", "critical_hit", [255, 96, 48], [255, 214, 98], [255, 178, 218], "#FDBA74", 0),
  makeAura("Quasar", 58000, "Magenta Neon", "armillarySphere", "critical_hit", "glint", [244, 96, 255], [112, 238, 255], [255, 238, 168], "#F5D0FE", 0),
  makeAura("Ophanim", 61000, "Generator Spawn Block (White)", "ophanimEye", "glint", "critical_hit", [255, 244, 156], [255, 255, 255], [138, 236, 255], "#FEF9C3", 0),
  makeAura("Nightmare", 66666, "Red Neon", "chainRing", "scary_face", "critical_hit", [255, 56, 86], [192, 48, 142], [255, 168, 178], "#FB7185", 2),
  makeAura("Shadow Monarch", 69000, "Patterned Black Glass", "voidThrone", "soul_0", "critical_hit", [148, 82, 255], [92, 218, 255], [36, 24, 72], "#A5B4FC", 2),
  makeAura("Seraphic Butterfly", 74000, "Pink Portal", "prismButterfly", "heart", "glint", [255, 148, 224], [148, 248, 255], [255, 236, 152], "#FBCFE8", 0),
  makeAura("Jackpot", 77777, "Block of Iron", "starburst", "glint", "critical_hit", [255, 224, 42], [255, 252, 168], [92, 255, 168], "#FDE047", 0),
  makeAura("Astral Borealis", 81000, "Generator Spawn Block (Cyan)", "auroraCurtain", "glint", "bubble", [82, 255, 218], [168, 132, 255], [255, 168, 238], "#67E8F9", 0),
  makeAura("Andromeda", 84000, "Cyan Portal", "armillarySphere", "glint", "soul_0", [96, 226, 255], [186, 142, 255], [255, 212, 248], "#A5F3FC", 0),
  makeAura("Comet Tempest", 88000, "Moonstone Ore", "meteorCascade", "critical_hit", "glint", [112, 238, 255], [255, 148, 238], [255, 248, 178], "#7DD3FC", 0),
  makeAura("Seraphim", 92000, "Pink Neon", "seraphimWings", "glint", "heart", [255, 178, 232], [255, 248, 214], [255, 255, 255], "#FBCFE8", 0),
  makeAura("Overdrive", 96000, "Green Neon", "lightningStorm", "critical_hit", "square_particle", [86, 255, 142], [186, 255, 222], [112, 238, 255], "#86EFAC", 0),

  // =========================================================================
  // 8. DIVINE (1/100,000 - 1/499,999) — 19 auras
  // =========================================================================
  makeAura("Eternal", 100000, "Gray Neon", "clockworkSeal", "critical_hit", "glint", [244, 164, 96], [255, 224, 168], [214, 128, 82], "#FED7AA", 0),
  makeAura("Sanctuary", 125000, "Beacon", "lotusShield", "glint", "bubble", [255, 242, 168], [168, 248, 255], [255, 255, 255], "#FEF9C3", 0),
  makeAura("Astral Cathedral", 140000, "Spectral Item Pedestal", "astralCathedral", "glint", "critical_hit", [186, 224, 255], [255, 248, 198], [224, 182, 255], "#E0E7FF", 0),
  makeAura("Isotope", 150000, "Uranium Glass", "torusKnot", "glint", "effect_5", [128, 255, 142], [122, 248, 255], [238, 255, 186], "#BBF7D0", 0),
  makeAura("Celestial Lyre", 165000, "White Ceramic", "starlightHarp", "glint", "bubble", [244, 250, 255], [168, 238, 255], [255, 228, 148], "#F8FAFC", 0),
  makeAura("Solar Crown", 180000, "Yellow Portal", "sunEclipseSeal", "glint", "critical_hit", [255, 214, 56], [255, 248, 178], [255, 158, 62], "#FDE047", 0),
  makeAura("Soul Reaper", 195000, "Gray Portal", "reaperScythe", "soul_0", "critical_hit", [112, 248, 255], [198, 112, 255], [255, 255, 255], "#67E8F9", 0),
  makeAura("Starforge", 210000, "Starframe", "hexagramSeal", "critical_hit", "glint", [148, 206, 255], [255, 214, 134], [255, 255, 255], "#E0F2FE", 0),
  makeAura("Quantum Singularity", 240000, "Lime Portal", "quantumLattice", "square_particle", "glint", [96, 255, 186], [112, 232, 255], [224, 255, 244], "#6EE7B7", 0),
  makeAura("Origin", 250000, "Black Neon", "infinityLemniscate", "square_particle", "glint", [255, 255, 220], [128, 248, 255], [198, 168, 255], "#67E8F9", 0),
  makeAura("Cyber Valkyrie", 280000, "Volt Engine", "mechExosuit", "square_particle", "critical_hit", [68, 232, 255], [255, 96, 218], [255, 255, 255], "#67E8F9", 0),
  makeAura("Hypernova", 300000, "Orange Portal", "sunEclipseSeal", "critical_hit", "glint", [255, 134, 48], [255, 238, 128], [255, 168, 238], "#FDBA74", 0),
  makeAura("Solar Seraph", 333333, "Super Lucky Block", "celestialPhoenix", "glint", "critical_hit", [255, 224, 82], [255, 255, 224], [255, 148, 68], "#FEF08A", 0),
  makeAura("Chronos", 350000, "Gold Trophy", "clockworkSeal", "glint", "square_particle", [255, 224, 112], [148, 228, 255], [255, 255, 242], "#FEF08A", 0),
  makeAura("Amaterasu", 370000, "Stone Enchanting Table", "solarChariot", "glint", "critical_hit", [255, 218, 72], [255, 96, 72], [255, 252, 232], "#FEF08A", 0),
  makeAura("Tempest Ouroboros", 390000, "Green Portal", "stormLeviathan", "critical_hit", "glint", [88, 238, 255], [255, 228, 92], [178, 132, 255], "#67E8F9", 0),
  makeAura("Valkyrion", 420000, "Pure Diamond Ore", "swordRing", "glint", "critical_hit", [168, 244, 255], [255, 255, 255], [255, 234, 156], "#BAE6FD", 0),
  makeAura("Temporal Sovereign", 444444, "Iron Trophy", "chronoRift", "glint", "square_particle", [148, 238, 255], [255, 224, 132], [255, 255, 255], "#BAE6FD", 0),
  makeAura("Eclipse King", 460000, "Black Portal", "yinYangSeal", "soul_0", "glint", [176, 98, 255], [255, 198, 86], [236, 202, 255], "#D8B4FE", 0),

  // =========================================================================
  // 9. CELESTIAL (1/500,000 - 1/2,499,999) — 16 auras
  // =========================================================================
  makeAura("Omnipotent", 500000, "Light Gray Neon", "divineCross", "glint", "soul_0", [176, 112, 255], [238, 198, 255], [148, 242, 255], "#D8B4FE", 0),
  makeAura("Bloodmoon Nemesis", 580000, "Red Portal", "bloodMoonEclipse", "soul_0", "critical_hit", [248, 42, 78], [186, 68, 255], [255, 198, 112], "#FB7185", 0),
  makeAura("Moonborn", 620000, "Pure Moonstone Ore", "armillarySphere", "glint", "bubble", [158, 212, 255], [224, 186, 255], [255, 255, 255], "#BAE6FD", 0),
  makeAura("Supernova Prime", 750000, "Nova Bomb", "supernovaCrown", "glint", "critical_hit", [255, 238, 112], [148, 248, 255], [255, 168, 248], "#FEF08A", 0),
  makeAura("Miracle", 777777, "Light Blue Neon", "butterflyAura", "glint", "heart", [192, 255, 255], [255, 255, 255], [255, 236, 172], "#A5F3FC", 0),
  makeAura("Archangel Valkyrie", 890000, "Diamond Spikes", "valkyrieHalo", "glint", "critical_hit", [255, 232, 118], [255, 255, 244], [148, 242, 255], "#FEF9C3", 0),
  makeAura("Genesis", 1000000, "Lime Neon", "yinYangSeal", "square_particle", "glint", [112, 255, 232], [186, 255, 168], [168, 238, 255], "#5EEAD4", 0),
  makeAura("Celestial Kitsune", 1150000, "Generator Spawn Block (Pink)", "kitsuneTails", "glint", "heart", [255, 152, 224], [255, 236, 132], [138, 244, 255], "#FBCFE8", 0),
  makeAura("Event Horizon", 1250000, "Comet Heart", "blackHole", "soul_0", "critical_hit", [255, 152, 62], [176, 108, 255], [255, 248, 214], "#FDE68A", 0),
  makeAura("Azure Bahamut", 1350000, "Generator Spawn Block (Moonstone)", "dragonSpiral", "glint", "critical_hit", [92, 212, 255], [212, 248, 255], [168, 132, 255], "#7DD3FC", 0),
  makeAura("Prismatica", 1500000, "Magenta Portal", "tesseractCage", "glint", "critical_hit", [255, 148, 242], [128, 248, 255], [255, 244, 148], "#F5D0FE", 0),
  makeAura("Milky Way Vortex", 1650000, "Light Gray Portal", "galacticVortex", "glint", "critical_hit", [132, 232, 255], [255, 168, 244], [255, 238, 156], "#F5D0FE", 0),
  makeAura("Astral Sovereign", 1850000, "Blue Portal", "armillarySphere", "glint", "critical_hit", [112, 192, 255], [218, 168, 255], [255, 252, 224], "#93C5FD", 0),
  makeAura("Eldritch Abyss", 2100000, "Ghost Lucky Block", "abyssalKraken", "soul_0", "glint", [186, 92, 255], [98, 238, 255], [255, 112, 198], "#E879F9", 0),
  makeAura("Elysium", 2200000, "Diamond Trophy", "lotusShield", "glint", "heart", [168, 248, 255], [255, 242, 186], [255, 206, 244], "#E0F2FE", 0),
  makeAura("Hellfire Sovereign", 2300000, "Reactor Slag", "infernoDreadlord", "critical_hit", "glint", [255, 112, 28], [255, 218, 72], [255, 255, 224], "#FB923C", 0),

  // =========================================================================
  // 10. TRANSCENDENT (1/2,500,000 - 1/19,999,999) — 11 auras
  // =========================================================================
  makeAura("Paradox", 2500000, "Isotope Comet Ore", "torusKnot", "square_particle", "critical_hit", [112, 255, 244], [255, 118, 224], [255, 255, 255], "#A5F3FC", 0),
  makeAura("Archon", 4000000, "Moonstone Trophy", "hexagramSeal", "glint", "critical_hit", [186, 224, 255], [255, 234, 148], [232, 192, 255], "#E0E7FF", 0),
  makeAura("Chromatic Eternity", 5555555, "Rare Lucky Block", "bifrostPrism", "glint", "critical_hit", [255, 132, 232], [118, 248, 255], [255, 244, 152], "#F5D0FE", 0),
  makeAura("Celestia", 6000000, "Light Blue Portal", "seraphimWings", "glint", "bubble", [198, 244, 255], [255, 255, 255], [255, 218, 248], "#F0F9FF", 0),
  makeAura("Orrery of Eternity", 6666666, "Homestead Core", "cosmicAstrolabe", "glint", "square_particle", [255, 228, 118], [128, 244, 255], [218, 168, 255], "#FEF08A", 0),
  makeAura("Lucky Seven", 7777777, "Ultra Lucky Block", "spirographMandala", "glint", "critical_hit", [255, 224, 48], [112, 255, 178], [255, 255, 238], "#FDE047", 0),
  makeAura("Throne of Eyes", 8888888, "Moonstone Chest", "ophanimEye", "glint", "critical_hit", [255, 238, 128], [168, 244, 255], [238, 158, 255], "#FEF08A", 0),
  makeAura("Infinity", 10000000, "White Neon", "infinityLemniscate", "glint", "square_particle", [255, 255, 255], [186, 248, 255], [232, 212, 255], "#FFFFFF", 0),
  makeAura("Hyperion Matrix", 12500000, "Pure Uranium Ore", "cyberMatrix", "square_particle", "glint", [112, 255, 218], [255, 248, 158], [255, 255, 255], "#99F6E4", 0),
  makeAura("Apotheosis", 15000000, "White Portal", "divineCross", "glint", "critical_hit", [255, 248, 214], [198, 244, 255], [255, 255, 255], "#FEF9C3", 0),
  makeAura("Hypervoid Rift", 15500000, "Reactor Glass", "singularityRift", "soul_0", "critical_hit", [158, 92, 255], [96, 244, 255], [255, 255, 255], "#C4B5FD", 0),

  // =========================================================================
  // 11. SOVEREIGN (1/20,000,000 - 1/100,000,000) — 8 auras
  // =========================================================================
  makeAura("Aetherion", 25000000, "Isotope Comet Heart", "seraphimWings", "glint", "critical_hit", [112, 255, 255], [218, 168, 255], [255, 246, 178], "#A5F3FC", 0),
  makeAura("Chronos Apex", 35000000, "Generator Spawn Block (Diamond)", "chronoRift", "glint", "critical_hit", [148, 248, 255], [255, 224, 128], [255, 186, 255], "#BAE6FD", 0),
  makeAura("Oblivion", 45000000, "Evil Lucky Block", "chainRing", "soul_0", "critical_hit", [244, 72, 182], [148, 92, 255], [255, 222, 148], "#F5D0FE", 0),
  makeAura("Divine Shogun", 60000000, "Lunite Auto Crafter", "floatingKatana", "critical_hit", "glint", [255, 86, 128], [255, 232, 112], [138, 248, 255], "#FDE047", 0),
  makeAura("Sol Invictus", 75000000, "Pure Voltite Ore", "sunEclipseSeal", "glint", "critical_hit", [255, 234, 98], [255, 255, 240], [128, 246, 255], "#FEF08A", 0),
  makeAura("Eclipse Overlord", 88888888, "Moonstone Explosive", "voidThrone", "glint", "critical_hit", [238, 112, 255], [112, 248, 255], [255, 244, 186], "#F0ABFC", 0),
  makeAura("Astral Empress", 99999999, "Crystal", "sovereignRegalia", "glint", "critical_hit", [255, 228, 108], [138, 248, 255], [255, 138, 238], "#FEF08A", 0),
  makeAura("Omniverse", 100000000, "Nova Trophy", "spirographMandala", "glint", "critical_hit", [255, 186, 255], [148, 248, 255], [255, 248, 186], "#FAE8FF", 0),
];

export const AURA_BY_NAME = Object.fromEntries(AURAS.map((aura) => [aura.name, aura]));
export const AURA_BY_LOWER = Object.fromEntries(AURAS.map((aura) => [aura.name.toLowerCase(), aura]));

export function getAuraByName(name) {
  if (!name || typeof name !== "string") return null;
  return AURA_BY_NAME[name] || AURA_BY_LOWER[name.trim().toLowerCase()] || null;
}

export function getAuraCount() {
  return AURAS.length;
}
