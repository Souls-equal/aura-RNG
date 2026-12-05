/* Catalogue des 12 événements mondiaux d'Aura RNG v2.
 *
 * Les 6 événements d'origine (Lunar Blessing, Solar Flare, Void Storm,
 * Cosmic Tide, Time Freeze, Chaos Rift) sont conservés et équilibrés pour
 * que chacun apporte un vrai bonus excitant (plus de luckMultiplier à 0).
 * 6 nouveaux événements enrichissent le cycle.
 */

export const EVENTS = [
  {
    name: "Lunar Blessing",
    weight: 1 / 100,
    duration: 1800,
    luckMultiplier: 2.0,
    speedMultiplier: 1.0,
    rollSpeedMultiplier: 1.15,
    skyBox: "space_blue",
    skyLight: "#93C5FD",
    color: "#93C5FD",
    icon: "fa-solid fa-moon",
    tagline: "Doubled luck beneath a sapphire sky.",
  },
  {
    name: "Solar Flare",
    weight: 1 / 140,
    duration: 1300,
    luckMultiplier: 1.25,
    speedMultiplier: 1.45,
    rollSpeedMultiplier: 1.8,
    skyBox: "space_red",
    skyLight: "#FCA5A5",
    color: "#FDBA74",
    icon: "fa-solid fa-sun-bright",
    tagline: "Blazing rolls and boosted movement speed.",
  },
  {
    name: "Void Storm",
    weight: 1 / 180,
    duration: 1200,
    luckMultiplier: 2.4,
    speedMultiplier: 0.85,
    rollSpeedMultiplier: 1.0,
    skyBox: "interstellar",
    skyLight: "#C4B5FD",
    color: "#C4B5FD",
    icon: "VoidJump",
    tagline: "Gravity deepens while rare auras surface.",
  },
  {
    name: "Cosmic Tide",
    weight: 1 / 200,
    duration: 1600,
    luckMultiplier: 1.75,
    speedMultiplier: 1.2,
    rollSpeedMultiplier: 1.35,
    skyBox: "space_lightblue",
    skyLight: "#7DD3FC",
    color: "#7DD3FC",
    icon: "fa-solid fa-planet-ringed",
    tagline: "Balanced surge of cosmic fortune and pace.",
  },
  {
    name: "Time Freeze",
    weight: 1 / 280,
    duration: 900,
    luckMultiplier: 3.2,
    speedMultiplier: 0.65,
    rollSpeedMultiplier: 0.85,
    skyBox: "underwater",
    skyLight: "#67E8F9",
    color: "#67E8F9",
    icon: "fa-solid fa-hourglass",
    tagline: "Time slows down for massive luck gains.",
  },
  {
    name: "Chaos Rift",
    weight: 1 / 380,
    duration: 1800,
    luckMultiplier: 1.8,
    speedMultiplier: 1.65,
    rollSpeedMultiplier: 2.0,
    skyBox: "space_red",
    skyLight: "#FDA4AF",
    color: "#FB7185",
    icon: "fa-solid fa-bolt",
    tagline: "Hyper-speed rolling through unstable space.",
  },
  {
    name: "Starfall Shower",
    weight: 1 / 160,
    duration: 1500,
    luckMultiplier: 2.2,
    speedMultiplier: 1.1,
    rollSpeedMultiplier: 1.25,
    skyBox: "interstellar",
    skyLight: "#E0E7FF",
    color: "#E0E7FF",
    icon: "fa-solid fa-star",
    tagline: "Falling stars amplify every aura roll.",
  },
  {
    name: "Golden Hour",
    weight: 1 / 220,
    duration: 1400,
    luckMultiplier: 2.5,
    speedMultiplier: 1.15,
    rollSpeedMultiplier: 1.3,
    skyBox: "default",
    skyLight: "#FDE68A",
    color: "#FDE047",
    icon: "Gold Coin",
    tagline: "Warm golden glow with rich fortune.",
  },
  {
    name: "Aurora Borealis",
    weight: 1 / 190,
    duration: 1600,
    luckMultiplier: 2.1,
    speedMultiplier: 1.1,
    rollSpeedMultiplier: 1.4,
    skyBox: "space_blue",
    skyLight: "#99F6E4",
    color: "#5EEAD4",
    icon: "Glowing",
    tagline: "Shifting emerald ribbons energise your rolls.",
  },
  {
    name: "Emerald Solstice",
    weight: 1 / 240,
    duration: 1400,
    luckMultiplier: 2.6,
    speedMultiplier: 1.2,
    rollSpeedMultiplier: 1.2,
    skyBox: "default",
    skyLight: "#A7F3D0",
    color: "#6EE7B7",
    icon: "Lucky Clover",
    tagline: "Clover-blessed skies favour rare discoveries.",
  },
  {
    name: "Prismatic Eclipse",
    weight: 1 / 420,
    duration: 1200,
    luckMultiplier: 3.5,
    speedMultiplier: 1.15,
    rollSpeedMultiplier: 1.5,
    skyBox: "interstellar",
    skyLight: "#F5D0FE",
    color: "#F0ABFC",
    icon: "Rainbow Wool",
    tagline: "A rare alignment showering prismatic luck.",
  },
  {
    name: "Astral Convergence",
    weight: 1 / 600,
    duration: 1200,
    luckMultiplier: 4.5,
    speedMultiplier: 1.35,
    rollSpeedMultiplier: 1.75,
    skyBox: "space_lightblue",
    skyLight: "#FEF9C3",
    color: "#FEF08A",
    icon: "Astral Shard",
    tagline: "Mythic convergence — peak luck and roll speed.",
  },
];

export function getEventByName(name) {
  if (!name || typeof name !== "string") return null;
  const lower = name.trim().toLowerCase();
  return EVENTS.find((e) => e.name.toLowerCase() === lower) || null;
}

export function pickWeightedEvent(rng = Math.random) {
  let total = 0;
  for (let i = 0; i < EVENTS.length; i++) total += EVENTS[i].weight;
  let roll = rng() * total;
  for (let i = 0; i < EVENTS.length; i++) {
    roll -= EVENTS[i].weight;
    if (roll <= 0) return EVENTS[i];
  }
  return EVENTS[0];
}
