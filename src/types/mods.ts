import type { CharacterSpec } from "./character";

export type RuleLighting = "neon" | "dusk" | "void" | "glitch";

export interface RuleMod {
  id: string;
  name: string;
  creator: string;
  creatorId?: string;
  gravity: number; // 0.1 - 2.0
  speedMult: number; // 0.5 - 3.0
  damageMult: number; // 0.5 - 3.0
  jumpMult: number; // 0.5 - 3.0
  size: number; // 0.5 - 2.0
  projectileSpeed: number; // 0.3 - 2.0
  lighting: RuleLighting;
  chaos: number; // 0 - 100
  createdAt?: number;
}

export interface ModPack {
  id: string;
  name: string;
  creator: string;
  creatorId?: string;
  character: CharacterSpec;
  rule: RuleMod;
  createdAt: number;
}

export const RULE_BOUNDS = {
  gravity: { min: 0.1, max: 2.0, step: 0.05 },
  speedMult: { min: 0.5, max: 3.0, step: 0.1 },
  damageMult: { min: 0.5, max: 3.0, step: 0.1 },
  jumpMult: { min: 0.5, max: 3.0, step: 0.1 },
  size: { min: 0.5, max: 2.0, step: 0.05 },
  projectileSpeed: { min: 0.3, max: 2.0, step: 0.1 },
  chaos: { min: 0, max: 100, step: 5 },
} as const;

export const LIGHTING_PRESETS: Record<
  RuleLighting,
  {
    label: string;
    fogColor: number;
    fogDensity: number;
    hemiSky: number;
    hemiGround: number;
    hemiInt: number;
    dirColor: number;
    rimColor: number;
    floorColor: number;
    gridPrimary: number;
    pillarEmissive: number;
    accentHex: string;
  }
> = {
  neon: {
    label: "Neon Cyber",
    fogColor: 0x050814,
    fogDensity: 0.02,
    hemiSky: 0x7dd3fc,
    hemiGround: 0x1e1b4b,
    hemiInt: 1.35,
    dirColor: 0xffeedd,
    rimColor: 0x22d3ee,
    floorColor: 0x0b1120,
    gridPrimary: 0x22d3ee,
    pillarEmissive: 0x22d3ee,
    accentHex: "#22d3ee",
  },
  dusk: {
    label: "Solar Dusk",
    fogColor: 0x1e1024,
    fogDensity: 0.024,
    hemiSky: 0xfdba74,
    hemiGround: 0x3b0764,
    hemiInt: 1.4,
    dirColor: 0xff9e5e,
    rimColor: 0xf43f5e,
    floorColor: 0x180e1c,
    gridPrimary: 0xf97316,
    pillarEmissive: 0xf59e0b,
    accentHex: "#f97316",
  },
  void: {
    label: "Deep Void",
    fogColor: 0x030208,
    fogDensity: 0.028,
    hemiSky: 0xa78bfa,
    hemiGround: 0x09090b,
    hemiInt: 1.15,
    dirColor: 0xc4b5fd,
    rimColor: 0x8b5cf6,
    floorColor: 0x070510,
    gridPrimary: 0x8b5cf6,
    pillarEmissive: 0xa855f7,
    accentHex: "#a855f7",
  },
  glitch: {
    label: "Glitch Pulse",
    fogColor: 0x051614,
    fogDensity: 0.022,
    hemiSky: 0x6ee7b7,
    hemiGround: 0x3b0764,
    hemiInt: 1.45,
    dirColor: 0x34d399,
    rimColor: 0xec4899,
    floorColor: 0x081414,
    gridPrimary: 0x10b981,
    pillarEmissive: 0xec4899,
    accentHex: "#34d399",
  },
};

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
}

export function clampRuleMod(raw: Partial<RuleMod>, fallbackName = "Custom Rule"): RuleMod {
  const lighting: RuleLighting =
    raw.lighting === "neon" || raw.lighting === "dusk" || raw.lighting === "void" || raw.lighting === "glitch"
      ? raw.lighting
      : "neon";

  const name = (typeof raw.name === "string" ? raw.name.trim() : "").slice(0, 32) || fallbackName;
  const creator = (typeof raw.creator === "string" ? raw.creator.trim() : "").slice(0, 24) || "Creator";

  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 48) : `rule-${Date.now()}`,
    name,
    creator,
    creatorId: typeof raw.creatorId === "string" ? raw.creatorId.slice(0, 48) : undefined,
    gravity: clampNum(raw.gravity, RULE_BOUNDS.gravity.min, RULE_BOUNDS.gravity.max, 1.0),
    speedMult: clampNum(raw.speedMult, RULE_BOUNDS.speedMult.min, RULE_BOUNDS.speedMult.max, 1.0),
    damageMult: clampNum(raw.damageMult, RULE_BOUNDS.damageMult.min, RULE_BOUNDS.damageMult.max, 1.0),
    jumpMult: clampNum(raw.jumpMult, RULE_BOUNDS.jumpMult.min, RULE_BOUNDS.jumpMult.max, 1.0),
    size: clampNum(raw.size, RULE_BOUNDS.size.min, RULE_BOUNDS.size.max, 1.0),
    projectileSpeed: clampNum(raw.projectileSpeed, RULE_BOUNDS.projectileSpeed.min, RULE_BOUNDS.projectileSpeed.max, 1.0),
    lighting,
    chaos: Math.round(clampNum(raw.chaos, RULE_BOUNDS.chaos.min, RULE_BOUNDS.chaos.max, 20)),
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
  };
}

export function newDefaultRule(creator = "You"): RuleMod {
  return {
    id: "self-rule",
    name: "Standard Colony",
    creator,
    gravity: 1.0,
    speedMult: 1.0,
    damageMult: 1.0,
    jumpMult: 1.0,
    size: 1.0,
    projectileSpeed: 1.0,
    lighting: "neon",
    chaos: 15,
  };
}

export const SEED_RULES: RuleMod[] = [
  {
    id: "rule-lowgravity",
    name: "Moonrunner Protocol",
    creator: "Ada",
    gravity: 0.35,
    speedMult: 1.15,
    damageMult: 1.0,
    jumpMult: 2.2,
    size: 1.0,
    projectileSpeed: 0.85,
    lighting: "void",
    chaos: 30,
  },
  {
    id: "rule-hyperspeed",
    name: "Lagos Express 2x",
    creator: "Kofi",
    gravity: 1.1,
    speedMult: 2.2,
    damageMult: 1.15,
    jumpMult: 1.3,
    size: 0.9,
    projectileSpeed: 1.7,
    lighting: "neon",
    chaos: 45,
  },
  {
    id: "rule-overdrive",
    name: "Solar Overdrive",
    creator: "Fatima",
    gravity: 1.2,
    speedMult: 1.25,
    damageMult: 2.4,
    jumpMult: 1.1,
    size: 1.25,
    projectileSpeed: 1.5,
    lighting: "dusk",
    chaos: 65,
  },
  {
    id: "rule-chaos",
    name: "Glitch Titan Chaos",
    creator: "Tunde",
    gravity: 0.7,
    speedMult: 1.8,
    damageMult: 1.7,
    jumpMult: 1.8,
    size: 1.45,
    projectileSpeed: 1.9,
    lighting: "glitch",
    chaos: 90,
  },
];

export interface DomeState {
  id: string;
  ownerId: string;
  ownerName: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  rule: RuleMod;
  expiresAt: number;
}

export type CardStat = "damage" | "speed" | "jump" | "cooldown" | "health" | "projSpeed" | "domeCharge";
export type CardRarity = "common" | "rare" | "epic" | "legendary";

export interface RuleCard {
  id: string;
  name: string;
  rarity: CardRarity;
  buff: { stat: CardStat; pct: number };
  drawback: { stat: CardStat; pct: number };
  netScore: number;
}

export const COLORBLIND_ACCENTS: Record<RuleLighting, string> = {
  neon: "#56B4E9", // Sky Blue (Okabe-Ito)
  dusk: "#E69F00", // Orange (Okabe-Ito)
  void: "#CC79A7", // Reddish Purple (Okabe-Ito)
  glitch: "#F0E442", // Yellow (Okabe-Ito)
};

export function getLightingAccent(lighting: RuleLighting, colorblindSafe = false): string {
  if (colorblindSafe) return COLORBLIND_ACCENTS[lighting] || "#56B4E9";
  return (LIGHTING_PRESETS[lighting] || LIGHTING_PRESETS.neon).accentHex;
}
