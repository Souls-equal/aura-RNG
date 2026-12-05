/* Paliers de rareté (tiers) des auras.
 *
 * 11 paliers du plus commun (1/2) au plus rarissime (1/100,000,000), chacun
 * avec une couleur claire bien lisible, une icône Bloxd/FA vérifiée, un son,
 * un preset de feu d'artifice optionnel et un style de bordure de nametag.
 */

export const TIERS = [
  {
    id: "common",
    label: "Common",
    short: "CMN",
    minChance: 1,
    color: "#CBD5E1",
    accent: "#E2E8F0",
    icon: "fa-solid fa-cube",
    rollSound: "pickUp",
    rollPitch: 1.0,
    borderStyle: null,
    firecracker: null,
    ornament: false,
    emitterRing: false,
    shake: 0,
  },
  {
    id: "uncommon",
    label: "Uncommon",
    short: "UNC",
    minChance: 15,
    color: "#4ADE80",
    accent: "#86EFAC",
    icon: "fa-solid fa-sparkle",
    rollSound: "exp_collect",
    rollPitch: 1.05,
    borderStyle: null,
    firecracker: null,
    ornament: false,
    emitterRing: false,
    shake: 0,
  },
  {
    id: "rare",
    label: "Rare",
    short: "RARE",
    minChance: 50,
    color: "#38BDF8",
    accent: "#7DD3FC",
    icon: "fa-solid fa-gem",
    rollSound: "harp_pling",
    rollPitch: 1.15,
    borderStyle: "solid",
    firecracker: null,
    ornament: false,
    emitterRing: false,
    shake: 0,
  },
  {
    id: "epic",
    label: "Epic",
    short: "EPIC",
    minChance: 200,
    color: "#C084FC",
    accent: "#E9D5FF",
    icon: "fa-solid fa-star",
    rollSound: "magicAccent1",
    rollPitch: 1.05,
    borderStyle: "solid",
    firecracker: "purpleFirecrackerSmall",
    ornament: true,
    emitterRing: false,
    shake: 0.12,
  },
  {
    id: "legendary",
    label: "Legendary",
    short: "LEG",
    minChance: 1000,
    color: "#FACC15",
    accent: "#FEF08A",
    icon: "fa-solid fa-crown",
    rollSound: "levelup",
    rollPitch: 1.0,
    borderStyle: "glow",
    firecracker: "yellowFirecrackerSmall",
    ornament: true,
    emitterRing: true,
    shake: 0.25,
  },
  {
    id: "mythic",
    label: "Mythic",
    short: "MYTH",
    minChance: 5000,
    color: "#FB7185",
    accent: "#FECDD3",
    icon: "fa-solid fa-fire",
    rollSound: "exp_levelup",
    rollPitch: 1.05,
    borderStyle: "glow",
    firecracker: "pinkFirecrackerLarge",
    ornament: true,
    emitterRing: true,
    shake: 0.38,
  },
  {
    id: "exotic",
    label: "Exotic",
    short: "EXO",
    minChance: 25000,
    color: "#22D3EE",
    accent: "#A5F3FC",
    icon: "fa-solid fa-bolt",
    rollSound: "magicAccent3",
    rollPitch: 0.95,
    borderStyle: "glow",
    firecracker: "cyanFirecrackerLarge",
    ornament: true,
    emitterRing: true,
    shake: 0.48,
  },
  {
    id: "divine",
    label: "Divine",
    short: "DIV",
    minChance: 100000,
    color: "#FDE047",
    accent: "#FEF9C3",
    icon: "fa-solid fa-sun-bright",
    rollSound: "trumpetFlare",
    rollPitch: 1.0,
    borderStyle: "double",
    firecracker: "yellowFirecrackerLarge",
    ornament: true,
    emitterRing: true,
    shake: 0.58,
  },
  {
    id: "celestial",
    label: "Celestial",
    short: "CEL",
    minChance: 500000,
    color: "#A5F3FC",
    accent: "#E0F2FE",
    icon: "fa-solid fa-planet-ringed",
    rollSound: "trumpetFlare",
    rollPitch: 1.15,
    borderStyle: "double",
    firecracker: "lightBlueFirecrackerLarge",
    ornament: true,
    emitterRing: true,
    shake: 0.7,
  },
  {
    id: "transcendent",
    label: "Transcendent",
    short: "TRN",
    minChance: 2500000,
    color: "#F8FAFC",
    accent: "#E0E7FF",
    icon: "fa-solid fa-ranking-star",
    rollSound: "jobComplete",
    rollPitch: 0.9,
    borderStyle: "double",
    firecracker: "whiteFirecrackerLarge",
    ornament: true,
    emitterRing: true,
    shake: 0.82,
  },
  {
    id: "sovereign",
    label: "Sovereign",
    short: "SOV",
    minChance: 20000000,
    color: "#F0ABFC",
    accent: "#FAE8FF",
    icon: "fa-solid fa-trophy",
    rollSound: "crowdCheer",
    rollPitch: 1.0,
    borderStyle: "double",
    firecracker: "magentaFirecrackerLarge",
    ornament: true,
    emitterRing: true,
    shake: 0.95,
  },
];

const TIER_BY_ID = Object.fromEntries(TIERS.map((tier) => [tier.id, tier]));

/** Retourne le palier correspondant à une rareté `1/chance`. */
export function getTierForChance(chance) {
  let matched = TIERS[0];
  for (let i = 0; i < TIERS.length; i++) {
    if (chance >= TIERS[i].minChance) matched = TIERS[i];
    else break;
  }
  return matched;
}

export function getTierById(id) {
  return TIER_BY_ID[id] || TIERS[0];
}

/** Retourne la borne supérieure exclusive (`chance < max`) pour vendre toutes
 *  les auras d'un palier donné et en dessous (`Infinity` pour le dernier). */
export function getTierMaxChanceExclusive(tierId) {
  const idx = TIERS.findIndex((tier) => tier.id === tierId);
  if (idx < 0) return TIERS[1]?.minChance ?? Infinity;
  return idx + 1 < TIERS.length ? TIERS[idx + 1].minChance : Infinity;
}
