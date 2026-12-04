import type { BodyArmor, CharacterSpec, ElementType, HeadGear, TriggerType, WeaponType } from "./character";
import type { AwakenedClassId, BrewId } from "./loot";
import type { RuleMod } from "./mods";
import {
  SKILL_BUDGET_MAX,
  SKILL_ELEMENT_COLORS,
  clampCustomSkill,
  computeSkillBudget,
  type CustomSkill,
  type SkillElement,
  type SkillIconName,
  type SkillShape,
} from "./skills";

export type BotArchetype = "chaser" | "shooter" | "tank" | "caster" | "assassin" | "support";
export type BotDifficulty = "easy" | "medium" | "hard";

export const BOT_ARCHETYPES: BotArchetype[] = [
  "chaser",
  "shooter",
  "tank",
  "caster",
  "assassin",
  "support",
];

export interface BotDifficultyConfig {
  id: BotDifficulty;
  label: string;
  reactionMinMs: number;
  reactionMaxMs: number;
  aimErrorRad: number;
  mistakeChance: number;
  skillUseProb: number;
  domeProb: number;
  brewProb: number;
  classChance: number;
  skillCountRange: [number, number];
}

export const BOT_DIFFICULTY_PARAMS: Record<BotDifficulty, BotDifficultyConfig> = {
  easy: {
    id: "easy",
    label: "Rookie",
    reactionMinMs: 310,
    reactionMaxMs: 400,
    aimErrorRad: 0.22,
    mistakeChance: 0.14,
    skillUseProb: 0.45,
    domeProb: 0.35,
    brewProb: 0.35,
    classChance: 0.15,
    skillCountRange: [1, 2],
  },
  medium: {
    id: "medium",
    label: "Adaptive",
    reactionMinMs: 240,
    reactionMaxMs: 320,
    aimErrorRad: 0.11,
    mistakeChance: 0.08,
    skillUseProb: 0.72,
    domeProb: 0.65,
    brewProb: 0.6,
    classChance: 0.4,
    skillCountRange: [2, 3],
  },
  hard: {
    id: "hard",
    label: "Apex",
    reactionMinMs: 180,
    reactionMaxMs: 250,
    aimErrorRad: 0.05,
    mistakeChance: 0.03,
    skillUseProb: 0.92,
    domeProb: 0.9,
    brewProb: 0.85,
    classChance: 0.72,
    skillCountRange: [3, 4],
  },
};

export function difficultyFromAvgLevel(avgRealLevel: number): BotDifficulty {
  if (!Number.isFinite(avgRealLevel) || avgRealLevel < 4) return "easy";
  if (avgRealLevel < 8) return "medium";
  return "hard";
}

export interface BotArchetypeProfile {
  archetype: BotArchetype;
  shortTag: string;
  preferredRange: [number, number]; // [minDesired, maxDesired]
  retreatHpFrac: number;
  weapons: WeaponType[];
  armors: BodyArmor[];
  headGears: HeadGear[];
  colors: Array<{ primary: string; aura: string }>;
  elements: ElementType[];
  triggers: TriggerType[];
  skillShapes: SkillShape[];
  skillElements: SkillElement[];
  brews: BrewId[];
  classes: AwakenedClassId[];
  statBias: { speed: number; health: number; power: number };
  preferredCardStats: string[];
}

export const BOT_ARCHETYPE_PROFILES: Record<BotArchetype, BotArchetypeProfile> = {
  chaser: {
    archetype: "chaser",
    shortTag: "CHASER",
    preferredRange: [1.4, 2.5],
    retreatHpFrac: 0.22,
    weapons: ["blade", "gauntlet"],
    armors: ["slim", "rogue"],
    headGears: ["visor", "standard"],
    colors: [
      { primary: "#ff5a2c", aura: "#ff7a33" },
      { primary: "#f43f5e", aura: "#fb7185" },
    ],
    elements: ["fire", "gravity"],
    triggers: ["ON_ATTACK", "ON_DASH"],
    skillShapes: ["dash", "cone", "ring"],
    skillElements: ["fire", "lightning", "gravity"],
    brews: ["haste", "glitch-step"],
    classes: ["striker", "trickster"],
    statBias: { speed: 44, health: 24, power: 32 },
    preferredCardStats: ["speed", "damage"],
  },
  shooter: {
    archetype: "shooter",
    shortTag: "SHOOTER",
    preferredRange: [6.0, 11.5],
    retreatHpFrac: 0.3,
    weapons: ["bow"],
    armors: ["slim", "rogue"],
    headGears: ["visor", "hood"],
    colors: [
      { primary: "#38bdf8", aura: "#7dd3fc" },
      { primary: "#06b6d4", aura: "#67e8f9" },
    ],
    elements: ["ice", "fire"],
    triggers: ["ON_DASH", "ON_ATTACK"],
    skillShapes: ["projectile", "dash", "cone"],
    skillElements: ["ice", "lightning", "fire"],
    brews: ["haste", "focus"],
    classes: ["striker", "trickster"],
    statBias: { speed: 38, health: 24, power: 38 },
    preferredCardStats: ["projSpeed", "damage", "speed"],
  },
  tank: {
    archetype: "tank",
    shortTag: "TANK",
    preferredRange: [1.8, 3.2],
    retreatHpFrac: 0.16,
    weapons: ["gauntlet", "blade"],
    armors: ["mech"],
    headGears: ["crown", "standard"],
    colors: [
      { primary: "#8b5cf6", aura: "#c084fc" },
      { primary: "#10b981", aura: "#34d399" },
    ],
    elements: ["gravity", "ice"],
    triggers: ["ON_JUMP", "ON_ATTACK"],
    skillShapes: ["shield", "ring", "pull"],
    skillElements: ["gravity", "ice", "void"],
    brews: ["shield", "echo-call"],
    classes: ["warden"],
    statBias: { speed: 22, health: 52, power: 26 },
    preferredCardStats: ["health", "domeCharge"],
  },
  caster: {
    archetype: "caster",
    shortTag: "CASTER",
    preferredRange: [5.5, 10.0],
    retreatHpFrac: 0.32,
    weapons: ["staff"],
    armors: ["rogue", "slim"],
    headGears: ["crown", "hood"],
    colors: [
      { primary: "#a855f7", aura: "#e879f9" },
      { primary: "#6366f1", aura: "#818cf8" },
    ],
    elements: ["gravity", "fire", "ice"],
    triggers: ["ON_ATTACK", "ON_JUMP"],
    skillShapes: ["projectile", "ring", "summon-orb", "pull"],
    skillElements: ["void", "fire", "lightning", "ice"],
    brews: ["focus", "echo-call"],
    classes: ["architect", "trickster"],
    statBias: { speed: 28, health: 26, power: 46 },
    preferredCardStats: ["cooldown", "damage", "domeCharge"],
  },
  assassin: {
    archetype: "assassin",
    shortTag: "ASSASSIN",
    preferredRange: [1.3, 2.4],
    retreatHpFrac: 0.34,
    weapons: ["blade"],
    armors: ["rogue"],
    headGears: ["hood", "visor"],
    colors: [
      { primary: "#ec4899", aura: "#f472b6" },
      { primary: "#e11d48", aura: "#fda4af" },
    ],
    elements: ["fire", "gravity"],
    triggers: ["ON_DASH", "ON_ATTACK"],
    skillShapes: ["dash", "cone", "projectile"],
    skillElements: ["void", "lightning", "fire"],
    brews: ["glitch-step", "haste"],
    classes: ["trickster", "striker"],
    statBias: { speed: 50, health: 18, power: 32 },
    preferredCardStats: ["speed", "cooldown", "damage"],
  },
  support: {
    archetype: "support",
    shortTag: "SUPPORT",
    preferredRange: [5.0, 9.5],
    retreatHpFrac: 0.42,
    weapons: ["staff", "bow"],
    armors: ["slim", "mech"],
    headGears: ["visor", "crown"],
    colors: [
      { primary: "#14b8a6", aura: "#5eead4" },
      { primary: "#22c55e", aura: "#86efac" },
    ],
    elements: ["ice", "gravity"],
    triggers: ["ON_JUMP", "ON_DASH"],
    skillShapes: ["shield", "summon-orb", "pull", "ring"],
    skillElements: ["ice", "gravity", "void"],
    brews: ["echo-call", "shield", "focus"],
    classes: ["warden", "architect"],
    statBias: { speed: 32, health: 42, power: 26 },
    preferredCardStats: ["health", "cooldown", "domeCharge"],
  },
};

function pickRand<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * Generates a randomized stat spread summing to EXACTLY 100, each stat in [10, 60].
 */
export function generateBalancedStats(bias: { speed: number; health: number; power: number }): {
  speed: number;
  health: number;
  power: number;
} {
  let speed = Math.max(10, Math.min(60, bias.speed + Math.round((Math.random() - 0.5) * 12)));
  let health = Math.max(10, Math.min(60, bias.health + Math.round((Math.random() - 0.5) * 12)));
  let power = 100 - (speed + health);
  if (power < 10) {
    const deficit = 10 - power;
    if (speed >= health) speed = Math.max(10, speed - deficit);
    else health = Math.max(10, health - deficit);
    power = 100 - (speed + health);
  } else if (power > 60) {
    const excess = power - 60;
    if (speed <= health) speed = Math.min(60, speed + excess);
    else health = Math.min(60, health + excess);
    power = 100 - (speed + health);
  }
  return { speed, health, power };
}

const SHAPE_ICONS: Record<SkillShape, SkillIconName[]> = {
  projectile: ["Flame", "Crosshair", "Target", "Sparkles"],
  cone: ["Triangle", "Wind", "Swords"],
  ring: ["Waves", "Sun", "Radio"],
  dash: ["Zap", "Wind", "Rocket"],
  shield: ["Shield", "ShieldAlert", "HeartPulse"],
  pull: ["Magnet", "Orbit", "Compass"],
  "summon-orb": ["Atom", "Eye", "Star"],
};

/**
 * Builds a single skill strictly within the 20-point Skill Forge budget.
 */
export function buildBoundedBotSkill(
  id: string,
  creatorName: string,
  shape: SkillShape,
  element: SkillElement,
): CustomSkill {
  let power = 4 + Math.floor(Math.random() * 4); // 4..7
  let range = 4 + Math.floor(Math.random() * 4); // 4..7
  let speed = 4 + Math.floor(Math.random() * 3); // 4..6
  const cooldownOptions = [5, 8, 11, 14];
  const cooldown = cooldownOptions[Math.floor(Math.random() * cooldownOptions.length)];
  const icon = pickRand(SHAPE_ICONS[shape] || ["Zap"]);

  // Trim points down cleanly so computeSkillBudget(...).used <= 20
  let guard = 0;
  while (guard++ < 30) {
    const check = computeSkillBudget({ power, range, speed, cooldown }, SKILL_BUDGET_MAX);
    if (!check.overBudget && check.used <= SKILL_BUDGET_MAX) break;
    if (power >= range && power >= speed && power > 2) power--;
    else if (range >= speed && range > 2) range--;
    else if (speed > 2) speed--;
    else break;
  }

  return clampCustomSkill(
    {
      id,
      name: `${element.toUpperCase()} ${shape.toUpperCase()}`,
      creator: creatorName,
      icon,
      color: SKILL_ELEMENT_COLORS[element],
      shape,
      element,
      power,
      range,
      speed,
      cooldown,
    },
    creatorName,
    SKILL_BUDGET_MAX,
  );
}

export interface BotLoadout {
  archetype: BotArchetype;
  difficulty: BotDifficulty;
  spec: CharacterSpec;
  skills: CustomSkill[];
  awakenedClass: AwakenedClassId | null;
  brewId: BrewId;
  brewCharges: number;
  domeRule: RuleMod;
}

export function generateBotLoadout(
  id: string,
  idx: number,
  archetype: BotArchetype,
  difficulty: BotDifficulty,
): BotLoadout {
  const prof = BOT_ARCHETYPE_PROFILES[archetype];
  const diffCfg = BOT_DIFFICULTY_PARAMS[difficulty];
  const palette = pickRand(prof.colors);
  const weapon = pickRand(prof.weapons);
  const stats = generateBalancedStats(prof.statBias);

  const hasClass = Math.random() < diffCfg.classChance;
  const awakenedClass: AwakenedClassId | null = hasClass ? pickRand(prof.classes) : null;
  const maxAllowedSkills = awakenedClass ? 4 : 3;
  const [minSk, maxSk] = diffCfg.skillCountRange;
  const targetSkillCount = Math.min(
    maxAllowedSkills,
    Math.max(1, minSk + Math.floor(Math.random() * (maxSk - minSk + 1))),
  );

  const skills: CustomSkill[] = [];
  for (let i = 0; i < targetSkillCount; i++) {
    const shape = prof.skillShapes[i % prof.skillShapes.length] || pickRand(prof.skillShapes);
    const element = pickRand(prof.skillElements);
    skills.push(buildBoundedBotSkill(`${id}-sk-${i}`, `${prof.shortTag} #${idx + 1}`, shape, element));
  }

  const name = `${prof.shortTag} #${idx + 1}`;
  const spec: CharacterSpec = {
    id,
    name,
    creator: "Colony AI",
    headGear: pickRand(prof.headGears),
    bodyArmor: pickRand(prof.armors),
    weapon,
    awakenedClass,
    primaryColor: palette.primary,
    auraColor: palette.aura,
    stats,
    power: {
      trigger: pickRand(prof.triggers),
      element: pickRand(prof.elements),
    },
  };

  const brewId = pickRand(prof.brews);
  const brewCharges = difficulty === "hard" ? 2 : 1;

  const lightingByArch: Record<BotArchetype, RuleMod["lighting"]> = {
    chaser: "dusk",
    shooter: "neon",
    tank: "void",
    caster: "glitch",
    assassin: "void",
    support: "neon",
  };

  const domeRule: RuleMod = {
    id: `${id}-dome-rule`,
    name: `${prof.shortTag} Protocol`,
    creator: name,
    gravity: archetype === "tank" ? 1.3 : archetype === "assassin" ? 0.75 : 1.0,
    speedMult: archetype === "chaser" || archetype === "assassin" ? 1.45 : archetype === "tank" ? 0.85 : 1.15,
    damageMult: archetype === "caster" ? 1.35 : 1.1,
    jumpMult: archetype === "assassin" ? 1.4 : 1.0,
    size: archetype === "tank" ? 1.25 : 1.0,
    projectileSpeed: archetype === "shooter" ? 1.5 : 1.0,
    lighting: lightingByArch[archetype],
    chaos: archetype === "caster" ? 55 : 30,
  };

  return {
    archetype,
    difficulty,
    spec,
    skills,
    awakenedClass,
    brewId,
    brewCharges,
    domeRule,
  };
}

export function pickBestCardForArchetype<
  T extends { id: string; buff: { stat: string; pct: number }; drawback: { stat: string; pct: number } },
>(cards: T[], archetype: BotArchetype): T {
  const prefs = BOT_ARCHETYPE_PROFILES[archetype].preferredCardStats;
  let best = cards[0];
  let bestScore = -999;
  for (const c of cards) {
    let score = c.buff.pct * (prefs.includes(c.buff.stat) ? 1.5 : 1.0) - c.drawback.pct * (prefs.includes(c.drawback.stat) ? 1.2 : 0.8);
    // Slight human imperfection on card choice
    score += (Math.random() - 0.5) * 14;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export interface CoverPillar {
  x: number;
  z: number;
  r: number;
}

export const ARENA_COVER_PILLARS: readonly CoverPillar[] = [
  { x: 7.5, z: 7.5, r: 0.95 },
  { x: -7.5, z: 7.5, r: 0.95 },
  { x: 7.5, z: -7.5, r: 0.95 },
  { x: -7.5, z: -7.5, r: 0.95 },
];

export function segmentIntersectsCircle(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  cx: number,
  cz: number,
  r: number,
): boolean {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) {
    return (x1 - cx) * (x1 - cx) + (z1 - cz) * (z1 - cz) <= r * r;
  }
  const t = Math.max(0, Math.min(1, ((cx - x1) * dx + (cz - z1) * dz) / lenSq));
  const px = x1 + t * dx;
  const pz = z1 + t * dz;
  const distSq = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
  return distSq <= r * r;
}

export function hasLineOfSight(x1: number, z1: number, x2: number, z2: number): boolean {
  for (const p of ARENA_COVER_PILLARS) {
    if (segmentIntersectsCircle(x1, z1, x2, z2, p.x, p.z, p.r)) {
      return false;
    }
  }
  return true;
}

export function resolveCoverCollision(
  x: number,
  z: number,
  entityRadius = 0.55,
): { x: number; z: number; collided: boolean } {
  let outX = x;
  let outZ = z;
  let collided = false;
  for (const p of ARENA_COVER_PILLARS) {
    const minDist = p.r + entityRadius;
    const dx = outX - p.x;
    const dz = outZ - p.z;
    const d = Math.hypot(dx, dz);
    if (d < minDist) {
      collided = true;
      if (d > 1e-4) {
        outX = p.x + (dx / d) * minDist;
        outZ = p.z + (dz / d) * minDist;
      } else {
        outX = p.x + minDist;
      }
    }
  }
  return { x: outX, z: outZ, collided };
}

