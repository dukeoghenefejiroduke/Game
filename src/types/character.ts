import type { AwakenedClassId, WeaponTrait } from "./loot";

export type HeadGear = "standard" | "visor" | "crown" | "hood";
export type BodyArmor = "slim" | "mech" | "rogue";
export type WeaponType = "blade" | "bow" | "gauntlet" | "staff";
export type ElementType = "fire" | "ice" | "gravity";
export type TriggerType = "ON_DASH" | "ON_JUMP" | "ON_ATTACK";

export interface PowerScript {
  trigger: TriggerType;
  element: ElementType;
}

export interface CharacterStats {
  speed: number;
  health: number;
  power: number;
}

export interface CharacterSpec {
  id: string;
  name: string;
  creator: string;
  headGear: HeadGear;
  bodyArmor: BodyArmor;
  weapon?: WeaponType;
  weaponTrait?: WeaponTrait | null;
  awakenedClass?: AwakenedClassId | null;
  primaryColor: string;
  auraColor: string;
  stats: CharacterStats;
  power: PowerScript;
}

export const HEAD_GEAR_LABELS: Record<HeadGear, string> = {
  standard: "Standard",
  visor: "Cyber Visor",
  crown: "Crown Horns",
  hood: "Ninja Hood",
};

export const BODY_ARMOR_LABELS: Record<BodyArmor, string> = {
  slim: "Slim Exosuit",
  mech: "Heavy Mech",
  rogue: "Rogue Cloak",
};

export const WEAPON_LABELS: Record<WeaponType, string> = {
  blade: "Energy Blade",
  bow: "Pulse Bow",
  gauntlet: "Shock Gauntlet",
  staff: "Arcane Staff",
};

export const WEAPON_DESCRIPTIONS: Record<WeaponType, string> = {
  blade: "Fast melee cleave arc · 3.6m reach · Rapid 260ms swings",
  bow: "Precision long-range bolts · 20m range · Fast arrows",
  gauntlet: "Heavy close-range rush punch · Extra knockback",
  staff: "Medium-range arcane orbs · Wide bolt radius",
};

export const ELEMENT_LABELS: Record<ElementType, string> = {
  fire: "Fire — burning damage ring",
  ice: "Ice — slows nearby enemies",
  gravity: "Gravity — knockback shockwave",
};

export const ELEMENT_COLORS: Record<ElementType, string> = {
  fire: "#ff5a2c",
  ice: "#4cd2ff",
  gravity: "#b86bff",
};

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  ON_DASH: "On Dash",
  ON_JUMP: "On Jump",
  ON_ATTACK: "On Attack",
};

export const STAT_TOTAL = 100;
export const STAT_MIN = 10;
export const STAT_MAX = 60;

export function statArchetype(stats: CharacterStats): string {
  const { speed, health, power } = stats;
  if (power >= 50 && health <= 25) return "Glass Cannon";
  if (speed >= 45 && power <= 30) return "Speedster";
  if (health >= 50 && speed <= 25) return "Juggernaut";
  if (speed >= 35 && power >= 35) return "Skirmisher";
  if (health >= 35 && power >= 35) return "Bruiser";
  return "Balanced";
}

export function newDefaultCharacter(): CharacterSpec {
  return {
    id: "self",
    name: "Your Build",
    creator: "You",
    headGear: "visor",
    bodyArmor: "slim",
    primaryColor: "#22d3ee",
    auraColor: "#22d3ee",
    stats: { speed: 35, health: 35, power: 30 },
    power: { trigger: "ON_DASH", element: "fire" },
  };
}

export const SHOP_SEED: CharacterSpec[] = [
  {
    id: "seed-ignis",
    name: "Ignis Runner",
    creator: "Ada",
    headGear: "crown",
    bodyArmor: "slim",
    primaryColor: "#ff5a2c",
    auraColor: "#ff7a33",
    stats: { speed: 45, health: 20, power: 35 },
    power: { trigger: "ON_DASH", element: "fire" },
  },
  {
    id: "seed-frost",
    name: "Frost Warden",
    creator: "Kofi",
    headGear: "visor",
    bodyArmor: "mech",
    primaryColor: "#4cd2ff",
    auraColor: "#7defff",
    stats: { speed: 20, health: 45, power: 35 },
    power: { trigger: "ON_ATTACK", element: "ice" },
  },
  {
    id: "seed-void",
    name: "Void Striker",
    creator: "Fatima",
    headGear: "hood",
    bodyArmor: "rogue",
    primaryColor: "#b86bff",
    auraColor: "#d4a8ff",
    stats: { speed: 40, health: 25, power: 35 },
    power: { trigger: "ON_JUMP", element: "gravity" },
  },
];

export const BOT_PRESETS: CharacterSpec[] = [
  ...SHOP_SEED,
  {
    id: "bot-ember",
    name: "Ember Knight",
    creator: "Bot",
    headGear: "crown",
    bodyArmor: "mech",
    primaryColor: "#ff8a3c",
    auraColor: "#ffae5c",
    stats: { speed: 30, health: 35, power: 35 },
    power: { trigger: "ON_ATTACK", element: "fire" },
  },
  {
    id: "bot-glacier",
    name: "Glacier Guard",
    creator: "Bot",
    headGear: "visor",
    bodyArmor: "slim",
    primaryColor: "#3aa6ff",
    auraColor: "#6cc4ff",
    stats: { speed: 35, health: 30, power: 35 },
    power: { trigger: "ON_DASH", element: "ice" },
  },
];
