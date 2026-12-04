export type SkillShape = "projectile" | "cone" | "ring" | "dash" | "shield" | "pull" | "summon-orb";
export type SkillElement = "fire" | "ice" | "gravity" | "lightning" | "void";

export const SKILL_SHAPES: SkillShape[] = [
  "projectile",
  "cone",
  "ring",
  "dash",
  "shield",
  "pull",
  "summon-orb",
];

export const SKILL_SHAPE_LABELS: Record<SkillShape, string> = {
  projectile: "Projectile",
  cone: "Cone Blast",
  ring: "Area Ring",
  dash: "Phase Dash",
  shield: "Barrier Shield",
  pull: "Gravity Pull",
  "summon-orb": "Summon Orb",
};

export const SKILL_ELEMENTS: SkillElement[] = ["fire", "ice", "gravity", "lightning", "void"];

export const SKILL_ELEMENT_COLORS: Record<SkillElement, string> = {
  fire: "#ff5a2c",
  ice: "#4cd2ff",
  gravity: "#b86bff",
  lightning: "#facc15",
  void: "#e879f9",
};

export const SKILL_ELEMENT_LABELS: Record<SkillElement, string> = {
  fire: "Fire — searing scorch burst",
  ice: "Ice — cryo chill wave",
  gravity: "Gravity — kinetic force",
  lightning: "Lightning — high-volt arc",
  void: "Void — rift distortion",
};

export const STARTER_SKILL_ICON_NAMES = [
  "Flame",
  "Snowflake",
  "Zap",
  "Sparkles",
  "Orbit",
  "Shield",
  "Wind",
  "Crosshair",
  "Swords",
  "Target",
  "RefreshCw",
  "CircleDot",
  "Compass",
  "Magnet",
  "Sun",
  "Moon",
  "Star",
  "Crown",
  "Skull",
  "Ghost",
  "Eye",
  "Atom",
  "Waves",
  "Anchor",
  "Feather",
  "Hammer",
  "Gem",
  "Hexagon",
  "Triangle",
  "Radar",
  "Radio",
  "Disc",
  "Droplet",
  "Leaf",
  "CloudLightning",
  "Mountain",
  "Rocket",
  "Bomb",
  "Bolt",
  "Aperture",
] as const;

export const BONUS_SKILL_ICON_NAMES = [
  "Sword",
  "Wand2",
  "Cpu",
  "Infinity",
  "Biohazard",
  "Trophy",
  "Award",
  "Sparkle",
] as const;

export const SKILL_ICON_NAMES = [
  ...STARTER_SKILL_ICON_NAMES,
  ...BONUS_SKILL_ICON_NAMES,
] as const;

export type SkillIconName = (typeof SKILL_ICON_NAMES)[number];

export const SKILL_BUDGET_MAX = 20;
export const SKILL_BUDGET_HARD_CAP = 23; // +3 max via Mod Parts

export type SkillElementVariant = "standard" | "crimson" | "prismatic" | "abyssal";

export interface CustomSkill {
  id: string;
  name: string;
  creator: string;
  creatorId?: string;
  icon: SkillIconName;
  color: string;
  shape: SkillShape;
  element: SkillElement;
  elementVariant?: SkillElementVariant;
  power: number; // 1..10
  range: number; // 1..10
  speed: number; // 1..10
  cooldown: number; // 2..20s
  cost: number; // energy 10..45
  budgetBonus?: number; // 0..3 unlocked via Mod Parts
  description?: string;
  createdAt?: number;
}

export function cooldownBudgetCost(cooldownSec: number): number {
  const cd = Math.max(2, Math.min(20, Number.isFinite(cooldownSec) ? cooldownSec : 8));
  return Math.max(0, Math.round((20 - cd) / 3));
}

export function computeSkillBudget(
  skill: Pick<CustomSkill, "power" | "range" | "speed" | "cooldown" | "budgetBonus">,
  maxBudget?: number,
): {
  used: number;
  cdCost: number;
  max: number;
  overBudget: boolean;
} {
  const p = Math.max(1, Math.min(10, Math.round(Number(skill.power) || 1)));
  const r = Math.max(1, Math.min(10, Math.round(Number(skill.range) || 1)));
  const s = Math.max(1, Math.min(10, Math.round(Number(skill.speed) || 1)));
  const cdCost = cooldownBudgetCost(skill.cooldown);
  const bonus = Math.max(0, Math.min(3, Math.round(Number(skill.budgetBonus) || 0)));
  const effectiveMax = Math.min(
    SKILL_BUDGET_HARD_CAP,
    Math.max(SKILL_BUDGET_MAX, maxBudget ?? SKILL_BUDGET_MAX + bonus),
  );
  const used = p + r + s + cdCost;
  return { used, cdCost, max: effectiveMax, overBudget: used > effectiveMax };
}

export function describeCustomSkill(skill: CustomSkill): string {
  const el = skill.element.charAt(0).toUpperCase() + skill.element.slice(1);
  const variantTag =
    skill.elementVariant && skill.elementVariant !== "standard" ? ` [${skill.elementVariant.toUpperCase()}]` : "";
  const meters = (2.5 + skill.range * 1.1).toFixed(1);
  if (skill.shape === "shield") {
    return `Projects a ${el}${variantTag} Barrier absorbing incoming hits for ${(1.4 + skill.power * 0.16).toFixed(1)}s. ${skill.cooldown}s CD · ${skill.cost} EN.`;
  }
  if (skill.shape === "dash") {
    return `Surges ${meters}m in a ${el}${variantTag} flash, striking foes along the path (10% HP cap). ${skill.cooldown}s CD · ${skill.cost} EN.`;
  }
  if (skill.shape === "pull") {
    return `Creates a ${el}${variantTag} singularity pulling enemies within ${meters}m inward. ${skill.cooldown}s CD · ${skill.cost} EN.`;
  }
  if (skill.shape === "summon-orb") {
    return `Deploys an autonomous ${el}${variantTag} turret orb firing rapid bolts up to ${meters}m. ${skill.cooldown}s CD · ${skill.cost} EN.`;
  }
  if (skill.shape === "cone") {
    return `Unleashes a wide ${el}${variantTag} wave arc reaching ${meters}m (Power ${skill.power}). ${skill.cooldown}s CD · ${skill.cost} EN.`;
  }
  if (skill.shape === "ring") {
    return `Detonates a ground ${el}${variantTag} shock ring across ${meters}m radius. ${skill.cooldown}s CD · ${skill.cost} EN.`;
  }
  return `Fires a ${el}${variantTag} bolt at speed ${skill.speed} up to ${meters}m (Power ${skill.power}). ${skill.cooldown}s CD · ${skill.cost} EN.`;
}

export function clampCustomSkill(
  raw: Partial<CustomSkill>,
  fallbackCreator = "Runner",
  maxBudgetOverride?: number,
): CustomSkill {
  const shape: SkillShape = SKILL_SHAPES.includes(raw.shape as SkillShape) ? (raw.shape as SkillShape) : "projectile";
  const element: SkillElement = SKILL_ELEMENTS.includes(raw.element as SkillElement) ? (raw.element as SkillElement) : "fire";
  const icon: SkillIconName = SKILL_ICON_NAMES.includes(raw.icon as SkillIconName)
    ? (raw.icon as SkillIconName)
    : "Flame";
  const variant: SkillElementVariant =
    raw.elementVariant === "crimson" || raw.elementVariant === "prismatic" || raw.elementVariant === "abyssal"
      ? raw.elementVariant
      : "standard";
  const hexRe = /^#[0-9a-fA-F]{6}$/;
  const color = typeof raw.color === "string" && hexRe.test(raw.color) ? raw.color : SKILL_ELEMENT_COLORS[element];

  const budgetBonus = Math.max(0, Math.min(3, Math.round(Number(raw.budgetBonus) || 0)));
  const maxBudget = Math.min(
    SKILL_BUDGET_HARD_CAP,
    Math.max(SKILL_BUDGET_MAX, maxBudgetOverride ?? SKILL_BUDGET_MAX + budgetBonus),
  );

  let power = Math.max(1, Math.min(10, Math.round(Number(raw.power) || 5)));
  let range = Math.max(1, Math.min(10, Math.round(Number(raw.range) || 5)));
  let speed = Math.max(1, Math.min(10, Math.round(Number(raw.speed) || 5)));
  let cooldown = Math.max(2, Math.min(20, Math.round(Number(raw.cooldown) || 8)));

  // Normalize if auto-clamping AI/untrusted inputs over budget
  while (power + range + speed + cooldownBudgetCost(cooldown) > maxBudget) {
    if (cooldown < 20 && cooldownBudgetCost(cooldown) > 0) cooldown = Math.min(20, cooldown + 3);
    else if (power >= range && power >= speed && power > 1) power--;
    else if (range >= speed && range > 1) range--;
    else if (speed > 1) speed--;
    else break;
  }

  const derivedCost = Math.max(12, Math.min(45, Math.round(14 + power * 1.4 + speed * 0.6)));
  const cost = Math.max(10, Math.min(45, Math.round(Number(raw.cost) || derivedCost)));
  const name = (typeof raw.name === "string" ? raw.name.trim() : "").slice(0, 28) || `${element.toUpperCase()} ${SKILL_SHAPE_LABELS[shape]}`;

  const skill: CustomSkill = {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 48) : `skill-${Date.now().toString(36)}`,
    name,
    creator: (typeof raw.creator === "string" ? raw.creator.trim() : "").slice(0, 24) || fallbackCreator,
    creatorId: typeof raw.creatorId === "string" ? raw.creatorId.slice(0, 48) : undefined,
    icon,
    color,
    shape,
    element,
    elementVariant: variant,
    power,
    range,
    speed,
    cooldown,
    cost,
    budgetBonus,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
  };
  skill.description = typeof raw.description === "string" && raw.description.trim()
    ? raw.description.trim().slice(0, 140)
    : describeCustomSkill(skill);
  return skill;
}

export const STARTER_SKILLS: CustomSkill[] = [
  {
    id: "skill-solar-lance",
    name: "Solar Lance",
    creator: "Ada",
    icon: "Flame",
    color: "#ff5a2c",
    shape: "projectile",
    element: "fire",
    power: 6,
    range: 6,
    speed: 5,
    cooldown: 11,
    cost: 24,
    description: "Fires a Fire bolt at speed 5 up to 9.1m (Power 6). 11s CD · 24 EN.",
    createdAt: 1700000000000,
  },
  {
    id: "skill-cryo-ring",
    name: "Cryo Pulse",
    creator: "Kofi",
    icon: "Snowflake",
    color: "#4cd2ff",
    shape: "ring",
    element: "ice",
    power: 5,
    range: 6,
    speed: 5,
    cooldown: 8,
    cost: 22,
    description: "Detonates a ground Ice shock ring across 9.1m radius. 8s CD · 22 EN.",
    createdAt: 1700000001000,
  },
  {
    id: "skill-void-pull",
    name: "Void Vortex",
    creator: "Fatima",
    icon: "Orbit",
    color: "#e879f9",
    shape: "pull",
    element: "void",
    power: 4,
    range: 7,
    speed: 4,
    cooldown: 5,
    cost: 22,
    description: "Creates a Void singularity pulling enemies within 10.2m inward. 5s CD · 22 EN.",
    createdAt: 1700000002000,
  },
];

const SKILLS_STORAGE_KEY = "charaverse_custom_skills";
const EQUIPPED_SKILLS_KEY = "charaverse_equipped_skills";

export function loadSavedSkills(): CustomSkill[] {
  try {
    const raw = localStorage.getItem(SKILLS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((s) => clampCustomSkill(s));
      }
    }
  } catch {
    /* ignore */
  }
  return [...STARTER_SKILLS];
}

export function saveCustomSkills(list: CustomSkill[]): void {
  try {
    localStorage.setItem(SKILLS_STORAGE_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    /* ignore */
  }
}

export type EquippedSkillSlots = [CustomSkill, CustomSkill, CustomSkill, CustomSkill?];

export function loadEquippedSkills(): EquippedSkillSlots {
  try {
    const raw = localStorage.getItem(EQUIPPED_SKILLS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length >= 3) {
        const s0 = clampCustomSkill(parsed[0]);
        const s1 = clampCustomSkill(parsed[1]);
        const s2 = clampCustomSkill(parsed[2]);
        const s3 = parsed[3] ? clampCustomSkill(parsed[3]) : undefined;
        return s3 ? [s0, s1, s2, s3] : [s0, s1, s2];
      }
    }
  } catch {
    /* ignore */
  }
  return [STARTER_SKILLS[0], STARTER_SKILLS[1], STARTER_SKILLS[2]];
}

export function saveEquippedSkills(slots: EquippedSkillSlots): void {
  try {
    const clean = slots.slice(0, 4).filter(Boolean);
    localStorage.setItem(EQUIPPED_SKILLS_KEY, JSON.stringify(clean));
  } catch {
    /* ignore */
  }
}
