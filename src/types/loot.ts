import type { WeaponType } from "./character";
import type { SkillElement, SkillIconName } from "./skills";

export type PartKind = "shard" | "core" | "essence";

export interface PartCounts {
  shard: number;
  core: number;
  essence: number;
}

export const PART_LABELS: Record<PartKind, { name: string; rarity: string; color: string }> = {
  shard: { name: "Mod Shard", rarity: "Common", color: "#38bdf8" },
  core: { name: "Flux Core", rarity: "Rare", color: "#c084fc" },
  essence: { name: "Aether Essence", rarity: "Epic", color: "#f59e0b" },
};

export interface WeaponTrait {
  elementTint: SkillElement;
  bonusStat: "range" | "speed";
  bonusPct: 5;
}

export interface DroppedWeapon {
  id: string;
  name: string;
  weapon: WeaponType;
  trait: WeaponTrait;
  droppedAt: number;
  source: string;
}

export type BrewId = "haste" | "shield" | "focus" | "echo-call" | "glitch-step";

export interface BrewRecipe {
  id: BrewId;
  name: string;
  durationSec: number;
  cooldownSec: 60;
  cost: PartCounts;
  color: string;
  effectSummary: string;
}

export const BREW_COOLDOWN_MS = 60_000;

export const BREW_RECIPES: Record<BrewId, BrewRecipe> = {
  haste: {
    id: "haste",
    name: "Haste Brew",
    durationSec: 25,
    cooldownSec: 60,
    cost: { shard: 4, core: 1, essence: 0 },
    color: "#38bdf8",
    effectSummary: "+14% move & attack tempo for 25s",
  },
  shield: {
    id: "shield",
    name: "Shield Brew",
    durationSec: 25,
    cooldownSec: 60,
    cost: { shard: 4, core: 1, essence: 0 },
    color: "#34d399",
    effectSummary: "-12% incoming hit force (obeys caps) for 25s",
  },
  focus: {
    id: "focus",
    name: "Focus Brew",
    durationSec: 30,
    cooldownSec: 60,
    cost: { shard: 5, core: 1, essence: 0 },
    color: "#a78bfa",
    effectSummary: "+40% energy regen & -15% skill EN cost for 30s",
  },
  "echo-call": {
    id: "echo-call",
    name: "Echo-Call Brew",
    durationSec: 24,
    cooldownSec: 60,
    cost: { shard: 3, core: 2, essence: 1 },
    color: "#f472b6",
    effectSummary: "Summons an allied Echo sentinel immediately for 24s",
  },
  "glitch-step": {
    id: "glitch-step",
    name: "Glitch-Step Brew",
    durationSec: 20,
    cooldownSec: 60,
    cost: { shard: 3, core: 2, essence: 1 },
    color: "#facc15",
    effectSummary: "-25% dash cooldown & +12% burst sprint for 20s",
  },
};

export const BREW_ORDER: BrewId[] = ["haste", "shield", "focus", "echo-call", "glitch-step"];

export const EXTRA_FORGE_ICONS: SkillIconName[] = [
  "Sword",
  "Wand2",
  "Cpu",
  "Infinity",
  "Biohazard",
  "Trophy",
  "Award",
  "Sparkle",
];

export const EXTRA_ICON_COST: PartCounts = { shard: 3, core: 1, essence: 0 };

export type ElementVariantId = "standard" | "crimson" | "prismatic" | "abyssal";

export interface ElementVariantDef {
  id: ElementVariantId;
  name: string;
  accentHex: string;
  cost: PartCounts;
  summary: string;
}

export const ELEMENT_VARIANTS: Record<ElementVariantId, ElementVariantDef> = {
  standard: {
    id: "standard",
    name: "Standard Pulse",
    accentHex: "#ffffff",
    cost: { shard: 0, core: 0, essence: 0 },
    summary: "Baseline element discharge",
  },
  crimson: {
    id: "crimson",
    name: "Solar Flare Variant",
    accentHex: "#fb7185",
    cost: { shard: 5, core: 1, essence: 0 },
    summary: "Overheated plasma ember visual surge",
  },
  prismatic: {
    id: "prismatic",
    name: "Prismatic Arc Variant",
    accentHex: "#67e8f9",
    cost: { shard: 4, core: 2, essence: 0 },
    summary: "Refracted neon spectrum burst trails",
  },
  abyssal: {
    id: "abyssal",
    name: "Abyssal Rift Variant",
    accentHex: "#c084fc",
    cost: { shard: 4, core: 2, essence: 1 },
    summary: "Deep harmonic resonance distortion",
  },
};

export const SKILL_BUDGET_BOOST_MAX = 3;

export function getSkillBudgetBoostCost(nextLevel: 1 | 2 | 3): PartCounts {
  if (nextLevel === 1) return { shard: 5, core: 1, essence: 0 };
  if (nextLevel === 2) return { shard: 6, core: 2, essence: 0 };
  return { shard: 8, core: 2, essence: 1 };
}

export type AwakenedClassId = "striker" | "warden" | "trickster" | "architect";

export interface AwakenedClassDef {
  id: AwakenedClassId;
  name: string;
  shortTag: string;
  color: string;
  passiveTitle: string;
  passiveDesc: string;
  extraSlot: "+1 Custom Skill Slot";
}

export const AWAKENED_CLASSES: Record<AwakenedClassId, AwakenedClassDef> = {
  striker: {
    id: "striker",
    name: "Striker",
    shortTag: "STR",
    color: "#fb7185",
    passiveTitle: "Momentum Surge",
    passiveDesc: "+10 EN refunded on hit & +8% sprint speed for 3.5s on kill (10% damage cap preserved).",
    extraSlot: "+1 Custom Skill Slot",
  },
  warden: {
    id: "warden",
    name: "Warden",
    shortTag: "WRD",
    color: "#34d399",
    passiveTitle: "Aegis Frame",
    passiveDesc: "+10% Max HP & -8% chip hit mitigation (strictly respects 10-hit minimum caps).",
    extraSlot: "+1 Custom Skill Slot",
  },
  trickster: {
    id: "trickster",
    name: "Trickster",
    shortTag: "TRK",
    color: "#38bdf8",
    passiveTitle: "PhaseTempo",
    passiveDesc: "-15% custom skill cooldown recovery & glitch dash trails.",
    extraSlot: "+1 Custom Skill Slot",
  },
  architect: {
    id: "architect",
    name: "Architect",
    shortTag: "ARC",
    color: "#f59e0b",
    passiveTitle: "World Shaper",
    passiveDesc: "Propose World Rules at 75 pts (-25%) & draw 4 Rule Card choices instead of 3.",
    extraSlot: "+1 Custom Skill Slot",
  },
};

export interface AwakeningStep {
  id: "hits" | "dome_or_brew" | "glitches_or_skills";
  title: string;
  progress: number;
  target: number;
  done: boolean;
}

export interface AwakeningState {
  unlocked: boolean; // level >= 10
  startedAt: number | null;
  completed: boolean;
  steps: [AwakeningStep, AwakeningStep, AwakeningStep];
}

export interface LootDropLogEntry {
  id: string;
  ts: number;
  source: string;
  parts: PartCounts;
  weapon?: DroppedWeapon | null;
}

export interface ServerPlayerProfile {
  playerId: string;
  name: string;
  level: number;
  xp: number;
  parts: PartCounts;
  brews: Record<BrewId, number>;
  weapons: DroppedWeapon[];
  equippedWeaponId: string | null;
  unlockedIcons: string[];
  unlockedVariants: ElementVariantId[];
  skillBudgetBoosts: Record<string, number>;
  awakening: AwakeningState;
  awakenedClass: AwakenedClassId | null;
  lastRespecDayKey: string;
  recentDrops: LootDropLogEntry[];
  claimedQuestsToday: { dayKey: string; questIds: string[] };
  updatedAt: number;
}

export function getRuleProposeCost(awakenedClass?: AwakenedClassId | null): number {
  return awakenedClass === "architect" ? 75 : 100;
}

export function formatWeaponTraitLabel(trait?: WeaponTrait | null): string {
  if (!trait) return "Standard Issue";
  const el = trait.elementTint.charAt(0).toUpperCase() + trait.elementTint.slice(1);
  const stat = trait.bonusStat === "range" ? "+5% Range" : "+5% Speed";
  return `${el} Tint · ${stat}`;
}

export function canAffordParts(have: PartCounts, cost: PartCounts): boolean {
  return (
    (have.shard || 0) >= (cost.shard || 0) &&
    (have.core || 0) >= (cost.core || 0) &&
    (have.essence || 0) >= (cost.essence || 0)
  );
}

export function buildPlayerHeaders(extra?: Record<string, string>): Record<string, string> {
  let playerId = "g-player";
  let playerName = "Runner";
  let sessionId = "s-session";
  try {
    const rawGuest = localStorage.getItem("charaverse_guest");
    if (rawGuest) {
      const g = JSON.parse(rawGuest);
      if (g?.id) playerId = g.id;
      if (g?.name) playerName = g.name;
    }
    const rawSid = sessionStorage.getItem("charaverse_session_id");
    if (rawSid) sessionId = rawSid;
  } catch {
    /* ignore */
  }
  return {
    "Content-Type": "application/json",
    "x-player-id": playerId,
    "x-player-name": playerName,
    "x-session-id": sessionId,
    ...(extra || {}),
  };
}

export async function fetchServerPlayerProfile(levelHint?: number, xpHint?: number): Promise<ServerPlayerProfile | null> {
  try {
    const qs = new URLSearchParams();
    if (typeof levelHint === "number") qs.set("level", String(levelHint));
    if (typeof xpHint === "number") qs.set("xp", String(xpHint));
    const url = `/api/player/state${qs.toString() ? `?${qs.toString()}` : ""}`;
    const res = await fetch(url, { headers: buildPlayerHeaders() });
    if (!res.ok) return null;
    const data = (await res.json()) as { profile?: ServerPlayerProfile };
    return data.profile || null;
  } catch {
    return null;
  }
}
