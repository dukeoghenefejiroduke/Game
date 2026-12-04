import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import crypto from "crypto";
import OpenAI from "openai";
import {
  JsonFileStorage,
  type StorageAdapter,
  type StoredAwakenedClassId,
  type StoredAwakeningStep,
  type StoredBrewId,
  type StoredCharacterBuild,
  type StoredCustomSkill,
  type StoredDroppedWeapon,
  type StoredModPack,
  type StoredPlayerProfile,
  type StoredRuleMod,
  type StoredWeaponTrait,
} from "./server/storage.ts";
import {
  IFRAME_MS,
  computeBaseDamage,
  computeCombinedMultiplier,
  computeComboMultiplier,
  computeMaxHealth,
  type AttackSource,
  type CombatHitDebug,
} from "./src/types/combat.ts";
import {
  SKILL_BUDGET_HARD_CAP,
  SKILL_BUDGET_MAX,
  SKILL_ELEMENTS,
  SKILL_ELEMENT_COLORS,
  SKILL_ICON_NAMES,
  SKILL_SHAPES,
  STARTER_SKILLS,
  clampCustomSkill,
  computeSkillBudget,
  describeCustomSkill,
  type CustomSkill,
} from "./src/types/skills.ts";
import {
  AWAKENED_CLASSES,
  BREW_COOLDOWN_MS,
  BREW_RECIPES,
  ELEMENT_VARIANTS,
  EXTRA_FORGE_ICONS,
  EXTRA_ICON_COST,
  SKILL_BUDGET_BOOST_MAX,
  getRuleProposeCost,
  getSkillBudgetBoostCost,
  type AwakenedClassId,
  type BrewId,
  type ElementVariantId,
  type PartCounts,
} from "./src/types/loot.ts";
import {
  BOT_ARCHETYPES,
  BOT_ARCHETYPE_PROFILES,
  BOT_DIFFICULTY_PARAMS,
  difficultyFromAvgLevel,
  generateBotLoadout,
  hasLineOfSight,
  pickBestCardForArchetype,
  resolveCoverCollision,
  type BotArchetype,
  type BotDifficulty,
} from "./src/types/bots.ts";
import { generateDailyQuests, xpForNextLevel } from "./src/utils/progression.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";

const storage: StorageAdapter = new JsonFileStorage(join(__dirname, "data"));

const GROQ_MODEL = "openai/gpt-oss-20b";
const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
let sharedGroqClient: OpenAI | null = null;

function getGroqClient(): OpenAI | null {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return null;
  if (!sharedGroqClient) {
    sharedGroqClient = new OpenAI({
      apiKey,
      baseURL: GROQ_BASE_URL,
    });
  }
  return sharedGroqClient;
}

function parseJsonResponse(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) throw new Error("Empty model response");
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(stripped) as Record<string, unknown>;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Invalid JSON schema");
  }
  return parsed;
}

// --- Profanity Filter (Server) ---
const PROFANITY_WORDS = [
  "fuck",
  "shit",
  "bitch",
  "asshole",
  "bastard",
  "dick",
  "pussy",
  "cunt",
  "nigger",
  "faggot",
  "slut",
  "whore",
  "retard",
  "rape",
  "nazi",
];
const PROFANITY_RE = new RegExp(`\\b(${PROFANITY_WORDS.join("|")})\\b`, "gi");

function containsProfanity(text: string): boolean {
  if (!text) return false;
  PROFANITY_RE.lastIndex = 0;
  return PROFANITY_RE.test(text);
}

function sanitizeText(text: unknown, maxLen = 36, fallback = "Runner"): string {
  if (typeof text !== "string") return fallback;
  PROFANITY_RE.lastIndex = 0;
  const cleaned = text.replace(PROFANITY_RE, (m) => "*".repeat(m.length)).replace(/[<>]/g, "").trim();
  return cleaned.slice(0, maxLen) || fallback;
}

// --- Validation & Clamping ---
function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100;
}

function validateAndClampRule(raw: Record<string, unknown>, fallbackName = "Custom Rule"): StoredRuleMod {
  const validLighting = ["neon", "dusk", "void", "glitch"] as const;
  const lighting = validLighting.includes(raw.lighting as (typeof validLighting)[number])
    ? (raw.lighting as StoredRuleMod["lighting"])
    : "neon";

  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 48) : `rule-${Date.now()}`,
    name: sanitizeText(raw.name, 32, fallbackName),
    creator: sanitizeText(raw.creator, 24, "Creator"),
    creatorId: typeof raw.creatorId === "string" ? raw.creatorId.slice(0, 48) : undefined,
    gravity: clampNum(raw.gravity, 0.1, 2.0, 1.0),
    speedMult: clampNum(raw.speedMult, 0.5, 3.0, 1.0),
    damageMult: clampNum(raw.damageMult, 0.5, 3.0, 1.0),
    jumpMult: clampNum(raw.jumpMult, 0.5, 3.0, 1.0),
    size: clampNum(raw.size, 0.5, 2.0, 1.0),
    projectileSpeed: clampNum(raw.projectileSpeed, 0.3, 2.0, 1.0),
    lighting,
    chaos: Math.round(clampNum(raw.chaos, 0, 100, 20)),
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
  };
}

function validateAndClampBuild(raw: Record<string, unknown>): StoredCharacterBuild {
  const validHeads = ["standard", "visor", "crown", "hood"] as const;
  const validArmors = ["slim", "mech", "rogue"] as const;
  const validWeapons = ["blade", "bow", "gauntlet", "staff"] as const;
  const validTriggers = ["ON_DASH", "ON_JUMP", "ON_ATTACK"] as const;
  const validElements = ["fire", "ice", "gravity"] as const;

  const statsRaw = (raw.stats || {}) as Record<string, unknown>;
  let speed = Math.max(10, Math.min(60, Math.round(Number(statsRaw.speed) || 35)));
  let health = Math.max(10, Math.min(60, Math.round(Number(statsRaw.health) || 35)));
  let power = Math.max(10, Math.min(60, Math.round(Number(statsRaw.power) || 30)));
  const sum = speed + health + power;
  if (sum !== 100 && sum > 0) {
    speed = Math.round((speed / sum) * 100);
    health = Math.round((health / sum) * 100);
    power = 100 - (speed + health);
  }

  const powerRaw = (raw.power || {}) as Record<string, unknown>;
  const hexRe = /^#[0-9a-fA-F]{6}$/;

  return {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 48) : `pub-${Date.now()}`,
    name: sanitizeText(raw.name, 28, "Custom Fighter"),
    creator: sanitizeText(raw.creator, 24, "Creator"),
    headGear: validHeads.includes(raw.headGear as (typeof validHeads)[number]) ? (raw.headGear as StoredCharacterBuild["headGear"]) : "visor",
    bodyArmor: validArmors.includes(raw.bodyArmor as (typeof validArmors)[number]) ? (raw.bodyArmor as StoredCharacterBuild["bodyArmor"]) : "slim",
    weapon: validWeapons.includes(raw.weapon as (typeof validWeapons)[number]) ? (raw.weapon as StoredCharacterBuild["weapon"]) : "blade",
    primaryColor: typeof raw.primaryColor === "string" && hexRe.test(raw.primaryColor) ? raw.primaryColor : "#22d3ee",
    auraColor: typeof raw.auraColor === "string" && hexRe.test(raw.auraColor) ? raw.auraColor : "#22d3ee",
    stats: { speed, health, power },
    power: {
      trigger: validTriggers.includes(powerRaw.trigger as (typeof validTriggers)[number])
        ? (powerRaw.trigger as StoredCharacterBuild["power"]["trigger"])
        : "ON_DASH",
      element: validElements.includes(powerRaw.element as (typeof validElements)[number])
        ? (powerRaw.element as StoredCharacterBuild["power"]["element"])
        : "fire",
    },
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
  };
}

// --- Server Player Profiles, Mod Parts Loot (Anti-Abuse), Brews & Lv 10 Class Awakening ---
const victimDropCooldowns = new Map<string, number>(); // `${playerId}:${victimKey}` -> last drop ms (120s)
const playerDropTimestamps = new Map<string, number[]>(); // playerId -> drop timestamps in 60s window
const waveDropCooldowns = new Map<string, number>(); // playerId -> last wave loot drop ms

function extractPlayerId(req: express.Request): string | null {
  const hdr = req.headers["x-player-id"];
  const bodyId = req.body?.playerId;
  const queryId = req.query?.playerId;
  const raw = typeof hdr === "string" ? hdr : typeof bodyId === "string" ? bodyId : typeof queryId === "string" ? queryId : "";
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return clean.length >= 3 ? clean : null;
}

function defaultAwakeningSteps(): [StoredAwakeningStep, StoredAwakeningStep, StoredAwakeningStep] {
  return [
    { id: "hits", title: "Land 15 Arena Combat Hits", progress: 0, target: 15, done: false },
    { id: "dome_or_brew", title: "Activate a Rule Dome or Drink a Brew", progress: 0, target: 1, done: false },
    { id: "glitches_or_skills", title: "Land 2 Skill Finishes or Glitch Shards", progress: 0, target: 2, done: false },
  ];
}

function getOrInitPlayerProfile(
  playerId: string,
  nameHint = "Runner",
  levelHint?: number,
  xpHint?: number,
): StoredPlayerProfile {
  const existing = storage.getPlayerProfile(playerId);
  const now = Date.now();
  const cleanName = sanitizeText(nameHint, 22, "Runner");
  if (existing) {
    let dirty = false;
    if (cleanName && cleanName !== "Runner" && existing.name !== cleanName) {
      existing.name = cleanName;
      dirty = true;
    }
    if (typeof levelHint === "number" && Number.isFinite(levelHint)) {
      const clampedLv = Math.max(1, Math.min(60, Math.round(levelHint)));
      if (clampedLv > existing.level) {
        existing.level = clampedLv;
        existing.xp = Math.max(0, Math.round(Number(xpHint) || 0));
        dirty = true;
      }
    }
    if (existing.level >= 10 && !existing.awakening.unlocked) {
      existing.awakening.unlocked = true;
      existing.awakening.startedAt = existing.awakening.startedAt || now;
      dirty = true;
    }
    if (!existing.brews) {
      existing.brews = { haste: 0, shield: 0, focus: 0, "echo-call": 0, "glitch-step": 0 };
      dirty = true;
    }
    if (!Array.isArray(existing.weapons)) {
      existing.weapons = [];
      dirty = true;
    }
    if (!Array.isArray(existing.unlockedVariants) || !existing.unlockedVariants.includes("standard")) {
      existing.unlockedVariants = ["standard", ...(existing.unlockedVariants || [])];
      dirty = true;
    }
    if (!existing.skillBudgetBoosts) {
      existing.skillBudgetBoosts = {};
      dirty = true;
    }
    if (dirty) return storage.savePlayerProfile(existing);
    return existing;
  }

  const initLevel =
    typeof levelHint === "number" && Number.isFinite(levelHint) ? Math.max(1, Math.min(60, Math.round(levelHint))) : 1;
  const initXp = typeof xpHint === "number" && Number.isFinite(xpHint) ? Math.max(0, Math.round(xpHint)) : 0;
  const fresh: StoredPlayerProfile = {
    playerId,
    name: cleanName,
    level: initLevel,
    xp: initXp,
    parts: { shard: 0, core: 0, essence: 0 },
    brews: { haste: 0, shield: 0, focus: 0, "echo-call": 0, "glitch-step": 0 },
    weapons: [],
    equippedWeaponId: null,
    unlockedIcons: [],
    unlockedVariants: ["standard"],
    skillBudgetBoosts: {},
    awakening: {
      unlocked: initLevel >= 10,
      startedAt: initLevel >= 10 ? now : null,
      completed: false,
      steps: defaultAwakeningSteps(),
    },
    awakenedClass: null,
    lastRespecDayKey: "",
    recentDrops: [],
    claimedQuestsToday: { dayKey: new Date().toISOString().slice(0, 10), questIds: [] },
    updatedAt: now,
  };
  return storage.savePlayerProfile(fresh);
}

function hasEnoughParts(have: PartCounts, cost: PartCounts): boolean {
  return have.shard >= cost.shard && have.core >= cost.core && have.essence >= cost.essence;
}

function spendParts(have: PartCounts, cost: PartCounts): PartCounts {
  return {
    shard: Math.max(0, have.shard - cost.shard),
    core: Math.max(0, have.core - cost.core),
    essence: Math.max(0, have.essence - cost.essence),
  };
}

function rollWeaponDrop(source: string): StoredDroppedWeapon {
  const weapons: Array<"blade" | "bow" | "gauntlet" | "staff"> = ["blade", "bow", "gauntlet", "staff"];
  const weapon = weapons[Math.floor(Math.random() * weapons.length)];
  const elements: StoredWeaponTrait["elementTint"][] = ["fire", "ice", "gravity", "lightning", "void"];
  const elementTint = elements[Math.floor(Math.random() * elements.length)];
  // Strictly ONE bounded trait (+5% range OR +5% speed, never both, zero flat damage boost)
  const bonusStat: "range" | "speed" = Math.random() < 0.5 ? "range" : "speed";
  const prefixMap: Record<StoredWeaponTrait["elementTint"], string> = {
    fire: "Ember",
    ice: "Cryo",
    gravity: "Grav",
    lightning: "Volt",
    void: "Rift",
  };
  const weaponTitleMap: Record<typeof weapon, string> = {
    blade: "Energy Blade",
    bow: "Pulse Bow",
    gauntlet: "Shock Gauntlet",
    staff: "Arcane Staff",
  };
  return {
    id: `wpn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${prefixMap[elementTint]} ${weaponTitleMap[weapon]}`,
    weapon,
    trait: { elementTint, bonusStat, bonusPct: 5 },
    droppedAt: Date.now(),
    source,
  };
}

function rollLootDrop(
  playerId: string,
  source: string,
  tier: "kill" | "bot_kill" | "quest" | "wave",
  opts?: { victimKey?: string; attackerSessionId?: string; victimSessionId?: string },
): {
  profile: StoredPlayerProfile;
  drop: StoredPlayerProfile["recentDrops"][number];
} | null {
  const now = Date.now();
  const isKillTier = tier === "kill" || tier === "bot_kill";
  if (isKillTier) {
    // Anti-abuse #1: Block drops from same-session / same-party kills
    if (opts?.attackerSessionId && opts?.victimSessionId && opts.attackerSessionId === opts.victimSessionId) {
      return null;
    }
    // Anti-abuse #2: Block repeated drops from same victim within 120s
    if (opts?.victimKey) {
      const pairKey = `${playerId}:${opts.victimKey}`;
      const lastTs = victimDropCooldowns.get(pairKey) || 0;
      if (now - lastTs < 120_000) {
        return null;
      }
      victimDropCooldowns.set(pairKey, now);
      if (victimDropCooldowns.size > 4000) {
        const first = victimDropCooldowns.keys().next().value;
        if (first) victimDropCooldowns.delete(first);
      }
    }
  }

  // Anti-abuse #3: Diminishing returns after 5 drops within 60s sliding window
  const recent = (playerDropTimestamps.get(playerId) || []).filter((ts) => now - ts < 60_000);
  const diminished = isKillTier && recent.length >= 5;
  if (diminished && Math.random() > 0.2) {
    return null;
  }

  let parts: PartCounts;
  let weaponDrop: StoredDroppedWeapon | null = null;
  if (diminished) {
    parts = { shard: 1, core: 0, essence: 0 };
  } else if (tier === "quest") {
    parts = {
      shard: 2 + (Math.random() < 0.55 ? 1 : 0),
      core: 1,
      essence: Math.random() < 0.25 ? 1 : 0,
    };
    if (Math.random() < 0.22) weaponDrop = rollWeaponDrop(source);
  } else if (tier === "wave") {
    parts = {
      shard: 2,
      core: Math.random() < 0.65 ? 1 : 0,
      essence: Math.random() < 0.18 ? 1 : 0,
    };
    if (Math.random() < 0.18) weaponDrop = rollWeaponDrop(source);
  } else if (tier === "bot_kill") {
    // Kills on bots yield reduced parts compared to real-player kills
    parts = {
      shard: 1,
      core: Math.random() < 0.1 ? 1 : 0,
      essence: 0,
    };
    if (Math.random() < 0.05) weaponDrop = rollWeaponDrop(source);
  } else {
    parts = {
      shard: 1 + (Math.random() < 0.45 ? 1 : 0),
      core: Math.random() < 0.28 ? 1 : 0,
      essence: Math.random() < 0.08 ? 1 : 0,
    };
    if (Math.random() < 0.14) weaponDrop = rollWeaponDrop(source);
  }

  recent.push(now);
  playerDropTimestamps.set(playerId, recent.slice(-20));

  const profile = getOrInitPlayerProfile(playerId);
  profile.parts = {
    shard: profile.parts.shard + parts.shard,
    core: profile.parts.core + parts.core,
    essence: profile.parts.essence + parts.essence,
  };
  if (weaponDrop) {
    profile.weapons = [weaponDrop, ...profile.weapons].slice(0, 24);
  }
  const entry: StoredPlayerProfile["recentDrops"][number] = {
    id: `drop-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    ts: now,
    source,
    parts,
    weapon: weaponDrop,
  };
  profile.recentDrops = [entry, ...profile.recentDrops].slice(0, 20);
  const saved = storage.savePlayerProfile(profile);
  return { profile: saved, drop: entry };
}

function grantServerXpAndProgress(
  playerId: string,
  xpDelta: number,
  stepId?: StoredAwakeningStep["id"],
  stepDelta = 1,
): { profile: StoredPlayerProfile; awakenedCompletedNow: boolean; stepUpdated: StoredAwakeningStep | null } {
  const profile = getOrInitPlayerProfile(playerId);
  let dirty = false;
  let awakenedCompletedNow = false;
  let stepUpdated: StoredAwakeningStep | null = null;

  if (xpDelta > 0) {
    profile.xp += Math.round(xpDelta);
    while (profile.xp >= xpForNextLevel(profile.level)) {
      profile.xp -= xpForNextLevel(profile.level);
      profile.level += 1;
    }
    if (profile.level >= 10 && !profile.awakening.unlocked) {
      profile.awakening.unlocked = true;
      profile.awakening.startedAt = Date.now();
    }
    dirty = true;
  }

  if (stepId && profile.awakening.unlocked && !profile.awakening.completed) {
    const step = profile.awakening.steps.find((s) => s.id === stepId);
    if (step && !step.done) {
      step.progress = Math.min(step.target, step.progress + stepDelta);
      step.done = step.progress >= step.target;
      stepUpdated = { ...step };
      dirty = true;
      if (profile.awakening.steps.every((s) => s.done)) {
        profile.awakening.completed = true;
        awakenedCompletedNow = true;
      }
    }
  }

  const saved = dirty ? storage.savePlayerProfile(profile) : profile;
  return { profile: saved, awakenedCompletedNow, stepUpdated };
}

function getEquippedWeaponTrait(profile: StoredPlayerProfile | null): StoredWeaponTrait | null {
  if (!profile?.equippedWeaponId) return null;
  const w = profile.weapons.find((item) => item.id === profile.equippedWeaponId);
  return w ? w.trait : null;
}

// --- Sliding-Window Rate Limiter ---
const apiRateBuckets = new Map<string, number[]>();
const aiRateBuckets = new Map<string, number[]>();
const aiCharCache = new Map<string, Record<string, unknown>>();
const aiRuleCache = new Map<string, StoredRuleMod>();
const aiSkillCache = new Map<string, StoredCustomSkill>();

function keywordSkillFallback(prompt: string): StoredCustomSkill {
  const lower = prompt.toLowerCase();
  let element: StoredCustomSkill["element"] = "fire";
  let shape: StoredCustomSkill["shape"] = "projectile";
  let icon = "Flame";
  let power = 6;
  let range = 6;
  let speed = 5;
  let cooldown = 11;

  if (lower.includes("ice") || lower.includes("frost") || lower.includes("freeze") || lower.includes("cold")) {
    element = "ice";
    icon = "Snowflake";
  } else if (lower.includes("lightning") || lower.includes("thunder") || lower.includes("volt") || lower.includes("shock")) {
    element = "lightning";
    icon = "Zap";
    speed = 7;
    power = 5;
  } else if (lower.includes("void") || lower.includes("dark") || lower.includes("rift") || lower.includes("shadow")) {
    element = "void";
    icon = "Orbit";
  } else if (lower.includes("gravity") || lower.includes("pull") || lower.includes("magnet") || lower.includes("black hole")) {
    element = "gravity";
    icon = "Magnet";
  }

  if (lower.includes("shield") || lower.includes("barrier") || lower.includes("guard") || lower.includes("block")) {
    shape = "shield";
    icon = "Shield";
    power = 6;
    range = 4;
    speed = 4;
    cooldown = 8;
  } else if (lower.includes("dash") || lower.includes("blink") || lower.includes("flash") || lower.includes("rush")) {
    shape = "dash";
    icon = "Wind";
    speed = 8;
    range = 5;
    power = 4;
    cooldown = 11;
  } else if (lower.includes("ring") || lower.includes("nova") || lower.includes("slam") || lower.includes("quake")) {
    shape = "ring";
    icon = "Waves";
    range = 7;
    power = 6;
    speed = 4;
    cooldown = 11;
  } else if (lower.includes("cone") || lower.includes("wave") || lower.includes("breath") || lower.includes("sweep")) {
    shape = "cone";
    icon = "Triangle";
    range = 6;
    power = 6;
    speed = 5;
    cooldown = 11;
  } else if (lower.includes("pull") || lower.includes("vortex") || lower.includes("suck")) {
    shape = "pull";
    icon = "Orbit";
    range = 7;
    power = 4;
    speed = 5;
    cooldown = 8;
  } else if (lower.includes("orb") || lower.includes("turret") || lower.includes("summon") || lower.includes("drone")) {
    shape = "summon-orb";
    icon = "Atom";
    power = 5;
    range = 6;
    speed = 5;
    cooldown = 8;
  }

  const clamped = clampCustomSkill(
    {
      id: `skill-${Date.now().toString(36)}`,
      name: sanitizeText(prompt, 24, "AI Skill"),
      creator: "AI Skill Forge",
      icon: icon as CustomSkill["icon"],
      color: SKILL_ELEMENT_COLORS[element],
      shape,
      element,
      power,
      range,
      speed,
      cooldown,
    },
    "AI Skill Forge",
  );
  return { ...clamped, createdAt: clamped.createdAt ?? Date.now() };
}

function checkRateLimit(buckets: Map<string, number[]>, key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
  if (arr.length >= maxRequests) {
    buckets.set(key, arr);
    return false;
  }
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 2000) {
    // prune oldest
    const firstKey = buckets.keys().next().value;
    if (firstKey) buckets.delete(firstKey);
  }
  return true;
}

function getClientKey(req: express.Request): string {
  const sid = req.headers["x-session-id"];
  if (typeof sid === "string" && sid.trim()) return sid.trim().slice(0, 48);
  return req.ip || req.socket.remoteAddress || "anon";
}

function keywordRuleFallback(text: string): StoredRuleMod {
  const lower = text.toLowerCase();
  let gravity = 1.0;
  let speedMult = 1.0;
  let damageMult = 1.0;
  let jumpMult = 1.0;
  let size = 1.0;
  let projectileSpeed = 1.0;
  let lighting: StoredRuleMod["lighting"] = "neon";
  let chaos = 25;

  if (lower.includes("moon") || lower.includes("float") || lower.includes("space") || lower.includes("low grav") || lower.includes("fly")) {
    gravity = 0.3;
    jumpMult = 2.4;
    lighting = "void";
    chaos = 40;
  }
  if (lower.includes("fast") || lower.includes("flash") || lower.includes("hyper") || lower.includes("rush") || lower.includes("speed")) {
    speedMult = 2.4;
    projectileSpeed = 1.8;
    lighting = "neon";
    chaos = 55;
  }
  if (lower.includes("giant") || lower.includes("big") || lower.includes("titan") || lower.includes("heavy")) {
    size = 1.75;
    gravity = 1.5;
    damageMult = 1.8;
    lighting = "dusk";
  }
  if (lower.includes("tiny") || lower.includes("small") || lower.includes("mini") || lower.includes("ant")) {
    size = 0.6;
    speedMult = 1.9;
    jumpMult = 1.6;
  }
  if (lower.includes("one shot") || lower.includes("deadly") || lower.includes("hardcore") || lower.includes("glass") || lower.includes("fire")) {
    damageMult = 2.8;
    lighting = "dusk";
    chaos = 70;
  }
  if (lower.includes("chaos") || lower.includes("glitch") || lower.includes("mad") || lower.includes("crazy") || lower.includes("wahala")) {
    chaos = 95;
    speedMult = 2.0;
    jumpMult = 2.0;
    projectileSpeed = 1.9;
    lighting = "glitch";
  }
  if (lower.includes("slow") || lower.includes("matrix") || lower.includes("bullet")) {
    projectileSpeed = 0.35;
    speedMult = 0.8;
    lighting = "void";
  }

  return validateAndClampRule({
    id: `rule-${Date.now()}`,
    name: sanitizeText(text, 28, "Custom Chaos"),
    creator: "AI Forge",
    gravity,
    speedMult,
    damageMult,
    jumpMult,
    size,
    projectileSpeed,
    lighting,
    chaos,
  });
}

// --- Bounded Rule Cards (Server-Generated & Net-Power Budget Validated) ---
type CardStat = "damage" | "speed" | "jump" | "cooldown" | "health" | "projSpeed" | "domeCharge";
type CardRarity = "common" | "rare" | "epic" | "legendary";

interface ServerRuleCard {
  id: string;
  name: string;
  rarity: CardRarity;
  buff: { stat: CardStat; pct: number };
  drawback: { stat: CardStat; pct: number };
  netScore: number;
}

const STAT_WEIGHTS: Record<CardStat, number> = {
  damage: 1.0,
  speed: 0.9,
  health: 0.95,
  cooldown: 0.95,
  jump: 0.6,
  projSpeed: 0.7,
  domeCharge: 0.65,
};

const CARD_TEMPLATES: Array<{
  name: string;
  rarity: CardRarity;
  buff: { stat: CardStat; pct: number };
  drawback: { stat: CardStat; pct: number };
}> = [
  { name: "Glass Cannon", rarity: "epic", buff: { stat: "damage", pct: 40 }, drawback: { stat: "health", pct: 25 } },
  { name: "Overclock Legs", rarity: "rare", buff: { stat: "speed", pct: 30 }, drawback: { stat: "health", pct: 20 } },
  { name: "Titan Frame", rarity: "rare", buff: { stat: "health", pct: 35 }, drawback: { stat: "speed", pct: 22 } },
  { name: "Reactor Vent", rarity: "epic", buff: { stat: "cooldown", pct: 32 }, drawback: { stat: "damage", pct: 20 } },
  { name: "Sky Vault", rarity: "common", buff: { stat: "jump", pct: 38 }, drawback: { stat: "projSpeed", pct: 20 } },
  { name: "Rail Accelerator", rarity: "rare", buff: { stat: "projSpeed", pct: 36 }, drawback: { stat: "cooldown", pct: 22 } },
  { name: "Dome Battery", rarity: "legendary", buff: { stat: "domeCharge", pct: 42 }, drawback: { stat: "health", pct: 22 } },
  { name: "Apex Striker", rarity: "legendary", buff: { stat: "damage", pct: 35 }, drawback: { stat: "speed", pct: 24 } },
  { name: "Phase Runner", rarity: "common", buff: { stat: "speed", pct: 24 }, drawback: { stat: "jump", pct: 20 } },
  { name: "Siphon Shield", rarity: "epic", buff: { stat: "health", pct: 28 }, drawback: { stat: "cooldown", pct: 22 } },
];

function validateAndClampCard(tpl: {
  id: string;
  name: string;
  rarity: CardRarity;
  buff: { stat: CardStat; pct: number };
  drawback: { stat: CardStat; pct: number };
}): ServerRuleCard {
  const buffPct = Math.round(clampNum(tpl.buff.pct, 15, 45, 25));
  const wBuff = STAT_WEIGHTS[tpl.buff.stat] ?? 1;
  const wDraw = STAT_WEIGHTS[tpl.drawback.stat] ?? 1;

  // Enforce net-power budget [-5, +12] so no card is strictly superior
  let drawPct = Math.round(clampNum(tpl.drawback.pct, 12, 38, 20));
  let net = Math.round(buffPct * wBuff - drawPct * wDraw);
  if (net > 12) {
    drawPct = Math.min(38, Math.max(12, Math.ceil((buffPct * wBuff - 10) / wDraw)));
    net = Math.round(buffPct * wBuff - drawPct * wDraw);
  } else if (net < -5) {
    drawPct = Math.max(12, Math.min(38, Math.floor((buffPct * wBuff + 4) / wDraw)));
    net = Math.round(buffPct * wBuff - drawPct * wDraw);
  }

  return {
    id: tpl.id,
    name: sanitizeText(tpl.name, 28, "Mod Card"),
    rarity: tpl.rarity,
    buff: { stat: tpl.buff.stat, pct: buffPct },
    drawback: { stat: tpl.drawback.stat, pct: drawPct },
    netScore: net,
  };
}

const pendingCardOffers = new Map<string, ServerRuleCard[]>();
const issuedCardsById = new Map<string, ServerRuleCard>();

function drawCardsForSession(sessionKey: string, count: 3 | 4 = 3): ServerRuleCard[] {
  const pool = [...CARD_TEMPLATES].sort(() => Math.random() - 0.5).slice(0, count);
  const cards = pool.map((tpl, idx) =>
    validateAndClampCard({
      id: `card-${Date.now().toString(36)}-${idx}`,
      name: tpl.name,
      rarity: tpl.rarity,
      buff: tpl.buff,
      drawback: tpl.drawback,
    }),
  );
  pendingCardOffers.set(sessionKey, cards);
  for (const c of cards) {
    issuedCardsById.set(c.id, c);
  }
  if (pendingCardOffers.size > 2000) {
    const first = pendingCardOffers.keys().next().value;
    if (first) pendingCardOffers.delete(first);
  }
  if (issuedCardsById.size > 6000) {
    const first = issuedCardsById.keys().next().value;
    if (first) issuedCardsById.delete(first);
  }
  return cards;
}

// --- Authoritative Multiplayer Rooms (Max 12 players, 20Hz Delta Sync) ---
const MAX_ROOM_PLAYERS = 12;
const ARENA_BOUND = 16.8;
const DOME_RADIUS = 8;
const DOME_DURATION_MS = 10_000;

interface ServerDome {
  id: string;
  ownerId: string;
  ownerName: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  rule: StoredRuleMod;
  expiresAt: number;
}

interface ServerSummonOrb {
  id: string;
  skill: StoredCustomSkill;
  x: number;
  z: number;
  expiresAt: number;
  lastFireAt: number;
}

interface ServerPlayer {
  id: string;
  playerId?: string;
  name: string;
  spec: StoredCharacterBuild & {
    weaponTrait?: StoredWeaponTrait | null;
    awakenedClass?: StoredAwakenedClassId | null;
  };
  x: number;
  y: number;
  z: number;
  facing: number;
  health: number;
  maxHealth: number;
  energy: number;
  score: number;
  kills: number;
  level: number;
  matchXp: number;
  alive: boolean;
  respawnAt: number;
  lastPosAt: number;
  lastMeleeAt: number;
  lastAbilityAt: number;
  lastProjectileAt: number;
  lastDomeAt: number;
  lastHealAt: number;
  lastDashAt: number;
  shieldUntil: number;
  skillCooldowns: Map<string, number>;
  summonOrbs: ServerSummonOrb[];
  lastMeleeAttackId?: string;
  lastShockAttackId?: string;
  lastProjAttackId?: string;
  invulnUntil: number;
  hitAttackIds: Map<string, number>;
  damageHistory: Array<{ at: number; amount: number }>;
  hitsTakenThisLife: number;
  comboCount: number;
  lastKillAt: number;
  cardDmgMult: number;
  cardSpeedMult: number;
  cardHpMult: number;
  cardCdMult: number;
  cardProjSpeedMult: number;
  cardDomeChargeMult: number;
  cardJumpMult: number;
  awakenedClass: StoredAwakenedClassId | null;
  weaponTrait: StoredWeaponTrait | null;
  activeBrew: { id: StoredBrewId; expiresAt: number } | null;
  lastBrewAt: number;
  sprintUntil: number;
  domeCharge: number;
  rulePoints: number;
  waveKills: number;
  waveTimer: number;
  sessionId?: string;
  isBot?: boolean;
  isDummy?: boolean;
  isEcho?: boolean;
  echoOwnerId?: string;
  echoExpiresAt?: number;
  telegraphUntil?: number;
  telegraphPending?: { kind: "shockwave" | "projectile" | "melee"; targetX: number; targetZ: number; fireAt: number };
  botType?: "chaser" | "shooter" | "tank";
  archetype?: BotArchetype;
  difficulty?: BotDifficulty;
  skills: StoredCustomSkill[];
  botBrewId?: StoredBrewId;
  botBrewCharges: number;
  domeRule?: StoredRuleMod;
  lastSeenByTarget: Map<string, { x: number; z: number; at: number; spottedAt: number }>;
  nextReactAt: number;
  mistakeUntil: number;
  strafeDir: number;
  aimOffset: number;
  vx?: number;
  vz?: number;
  dirty: boolean;
}

interface ServerProjectile {
  id: string;
  attackId: string;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  el: "fire" | "ice" | "gravity" | "lightning" | "void";
  source?: AttackSource;
  skillPower?: number;
  expiresAt: number;
}

interface ServerGlitchShard {
  active: boolean;
  x: number;
  z: number;
  nextSpawnAt: number;
}

interface ServerRuleVote {
  id: string;
  rule: StoredRuleMod;
  proposerId: string;
  proposerName: string;
  proposerIsBot: boolean;
  approveWeight: number;
  rejectWeight: number;
  realApproveCount: number;
  realRejectCount: number;
  botApproveCount: number;
  botRejectCount: number;
  voters: Set<string>;
  botVotesAt: Map<string, { at: number; approve: boolean }>;
  expiresAt: number;
}

interface ServerRoom {
  id: string;
  label: string;
  players: Map<string, ServerPlayer>;
  bots: Map<string, ServerPlayer>;
  projectiles: ServerProjectile[];
  botSeq: number;
  activeRule: StoredRuleMod | null;
  ruleExpiresAt: number;
  ruleDirty: boolean;
  domes: ServerDome[];
  domesDirty: boolean;
  glitchShard: ServerGlitchShard;
  activeVote: ServerRuleVote | null;
}

function getDomeAtCoords(room: ServerRoom, x: number, z: number): ServerDome | null {
  const now = Date.now();
  for (let i = room.domes.length - 1; i >= 0; i--) {
    const d = room.domes[i];
    if (now >= d.expiresAt) continue;
    const dx = x - d.x;
    const dz = z - d.z;
    if (dx * dx + dz * dz <= d.radius * d.radius) {
      return d;
    }
  }
  return null;
}

function getEffectiveRuleAt(room: ServerRoom, x: number, z: number): StoredRuleMod | null {
  const dome = getDomeAtCoords(room, x, z);
  return dome ? dome.rule : room.activeRule;
}

const rooms = new Map<string, ServerRoom>();

function getRoomAvgRealLevel(room: ServerRoom): number {
  if (room.players.size === 0) return 1;
  let sum = 0;
  for (const p of room.players.values()) {
    sum += Math.max(1, p.level || 1);
  }
  return sum / room.players.size;
}

function mapArchetypeToLegacyBotType(arch: BotArchetype): "chaser" | "shooter" | "tank" {
  if (arch === "tank") return "tank";
  if (arch === "shooter" || arch === "caster" || arch === "support") return "shooter";
  return "chaser";
}

function createServerBot(roomId: string, idx: number, total: number, avgRealLevel = 1): ServerPlayer {
  const arch: BotArchetype =
    idx < BOT_ARCHETYPES.length
      ? BOT_ARCHETYPES[idx]
      : BOT_ARCHETYPES[Math.floor(Math.random() * BOT_ARCHETYPES.length)];
  const difficulty = difficultyFromAvgLevel(avgRealLevel);
  const rawId = `${roomId}-bot-${idx}`;
  const loadout = generateBotLoadout(rawId, idx, arch, difficulty);
  const cleanSpec = validateAndClampBuild(loadout.spec as unknown as Record<string, unknown>);
  const botSpec: ServerPlayer["spec"] = {
    ...cleanSpec,
    id: rawId,
    name: loadout.spec.name,
    weapon: loadout.spec.weapon,
    awakenedClass: loadout.awakenedClass,
    weaponTrait: null,
  };
  const classHpMult = loadout.awakenedClass === "warden" ? 1.1 : 1.0;
  const maxHp = computeMaxHealth(botSpec.stats.health, classHpMult);
  const angle = (idx / Math.max(1, total)) * Math.PI * 2;
  const rawSpawn = resolveCoverCollision(
    Math.round(Math.cos(angle) * 9 * 100) / 100,
    Math.round(Math.sin(angle) * 9 * 100) / 100,
  );
  return {
    id: rawId,
    name: botSpec.name,
    spec: botSpec,
    x: rawSpawn.x,
    y: 0,
    z: rawSpawn.z,
    facing: 0,
    health: maxHp,
    maxHealth: maxHp,
    energy: 100,
    score: 0,
    kills: 0,
    level: Math.max(1, Math.min(20, Math.round(avgRealLevel))),
    matchXp: 0,
    alive: true,
    respawnAt: 0,
    lastPosAt: Date.now(),
    lastMeleeAt: 0,
    lastAbilityAt: 0,
    lastProjectileAt: 0,
    lastDomeAt: 0,
    lastHealAt: 0,
    lastDashAt: 0,
    shieldUntil: 0,
    skillCooldowns: new Map(),
    summonOrbs: [],
    invulnUntil: 0,
    hitAttackIds: new Map(),
    damageHistory: [],
    hitsTakenThisLife: 0,
    comboCount: 0,
    lastKillAt: 0,
    cardDmgMult: 1,
    cardSpeedMult: 1,
    cardHpMult: 1,
    cardCdMult: 1,
    cardProjSpeedMult: 1,
    cardDomeChargeMult: 1,
    cardJumpMult: 1,
    awakenedClass: loadout.awakenedClass,
    weaponTrait: null,
    activeBrew: null,
    lastBrewAt: 0,
    sprintUntil: 0,
    domeCharge: 0,
    rulePoints: 0,
    waveKills: 0,
    waveTimer: 0,
    isBot: true,
    isDummy: false,
    botType: mapArchetypeToLegacyBotType(arch),
    archetype: arch,
    difficulty,
    skills: loadout.skills.map((s) => ({ ...s, createdAt: s.createdAt ?? Date.now() })),
    botBrewId: loadout.brewId,
    botBrewCharges: loadout.brewCharges,
    domeRule: validateAndClampRule(loadout.domeRule as unknown as Record<string, unknown>, `${botSpec.name} Dome`),
    lastSeenByTarget: new Map(),
    nextReactAt: Date.now() + 250,
    mistakeUntil: 0,
    strafeDir: Math.random() < 0.5 ? 1 : -1,
    aimOffset: 0,
    vx: 0,
    vz: 0,
    dirty: false,
  };
}

function createTestDummies(roomId: string): Map<string, ServerPlayer> {
  const map = new Map<string, ServerPlayer>();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const spec: StoredCharacterBuild = {
      id: `${roomId}-dummy-${i}`,
      name: `Dummy #${i + 1}`,
      creator: "Arena",
      headGear: "standard",
      bodyArmor: "mech",
      weapon: "gauntlet",
      primaryColor: "#6b7280",
      auraColor: "#9ca3af",
      stats: { speed: 15, health: 35, power: 30 },
      power: { trigger: "ON_ATTACK", element: "fire" },
    };
    map.set(spec.id, {
      id: spec.id,
      name: spec.name,
      spec,
      x: Math.round(Math.cos(a) * 5 * 100) / 100,
      y: 0,
      z: Math.round((Math.sin(a) * 5 - 2) * 100) / 100,
      facing: 0,
      health: 110,
      maxHealth: 110,
      energy: 100,
      score: 0,
      kills: 0,
      level: 1,
      matchXp: 0,
      alive: true,
      respawnAt: 0,
      lastPosAt: Date.now(),
      lastMeleeAt: 0,
      lastAbilityAt: 0,
      lastProjectileAt: 0,
      lastDomeAt: 0,
      lastHealAt: 0,
      lastDashAt: 0,
      shieldUntil: 0,
      skillCooldowns: new Map(),
      summonOrbs: [],
      invulnUntil: 0,
      hitAttackIds: new Map(),
      damageHistory: [],
      hitsTakenThisLife: 0,
      comboCount: 0,
      lastKillAt: 0,
      cardDmgMult: 1,
      cardSpeedMult: 1,
      cardHpMult: 1,
      cardCdMult: 1,
      cardProjSpeedMult: 1,
      cardDomeChargeMult: 1,
      cardJumpMult: 1,
      awakenedClass: null,
      weaponTrait: null,
      activeBrew: null,
      lastBrewAt: 0,
      sprintUntil: 0,
      domeCharge: 0,
      rulePoints: 0,
      waveKills: 0,
      waveTimer: 0,
      isBot: true,
      isDummy: true,
      botType: "tank",
      skills: [],
      botBrewCharges: 0,
      lastSeenByTarget: new Map(),
      nextReactAt: 0,
      mistakeUntil: 0,
      strafeDir: 1,
      aimOffset: 0,
      dirty: false,
    });
  }
  return map;
}

function getColonyBotCount(room: ServerRoom): number {
  let count = 0;
  for (const b of room.bots.values()) {
    if (!b.isEcho && !b.isDummy) count++;
  }
  return count;
}

function reconcileRoomBots(room: ServerRoom, io?: Server) {
  if (room.id.startsWith("test-")) {
    if (room.bots.size === 0) {
      room.bots = createTestDummies(room.id);
    }
    return;
  }
  if (!room.id.startsWith("colony-")) return;

  // Fill empty slots targeting at least 6 fighters (always >= 4 and max 12 total); remove a bot when a real player joins
  const targetFighters = 6;
  const desiredBots = Math.max(0, Math.min(MAX_ROOM_PLAYERS - room.players.size, targetFighters - room.players.size));
  const avgLv = getRoomAvgRealLevel(room);
  const targetDiff = difficultyFromAvgLevel(avgLv);

  const nonEchoBotIds = Array.from(room.bots.values())
    .filter((b) => !b.isEcho && !b.isDummy)
    .map((b) => b.id);

  for (const b of room.bots.values()) {
    if (!b.isEcho && !b.isDummy) {
      b.difficulty = targetDiff;
    }
  }

  if (nonEchoBotIds.length < desiredBots) {
    let idx = 0;
    while (getColonyBotCount(room) < desiredBots && idx < 24) {
      const id = `${room.id}-bot-${idx}`;
      if (!room.bots.has(id)) {
        const bot = createServerBot(room.id, idx, Math.max(4, desiredBots), avgLv);
        room.bots.set(id, bot);
        io?.to(room.id).emit("player-joined", {
          id: bot.id,
          name: bot.name,
          spec: bot.spec,
          x: bot.x,
          y: bot.y,
          z: bot.z,
          facing: bot.facing,
          health: bot.health,
          maxHealth: bot.maxHealth,
          score: bot.score,
          alive: bot.alive,
          isBot: true,
          isDummy: false,
          botType: bot.botType,
          archetype: bot.archetype,
          difficulty: bot.difficulty,
        });
      }
      idx++;
    }
  } else if (nonEchoBotIds.length > desiredBots) {
    let toRemove = nonEchoBotIds.length - desiredBots;
    for (let i = nonEchoBotIds.length - 1; i >= 0 && toRemove > 0; i--) {
      const remId = nonEchoBotIds[i];
      room.bots.delete(remId);
      io?.to(room.id).emit("player-left", { id: remId });
      toRemove--;
    }
  }
}

function getOrCreateRoom(roomId: string): ServerRoom {
  let r = rooms.get(roomId);
  if (!r) {
    r = {
      id: roomId,
      label: roomId.replace("colony-", "Colony #"),
      players: new Map(),
      bots: new Map(),
      projectiles: [],
      botSeq: 0,
      activeRule: null,
      ruleExpiresAt: 0,
      ruleDirty: false,
      domes: [],
      domesDirty: false,
      glitchShard: {
        active: roomId.startsWith("colony-"),
        x: 0,
        z: 0,
        nextSpawnAt: 0,
      },
      activeVote: null,
    };
    reconcileRoomBots(r);
    rooms.set(roomId, r);
  }
  return r;
}

function applyRuleCardToFighter(
  room: ServerRoom,
  fighter: ServerPlayer,
  card: ServerRuleCard,
  socket?: import("socket.io").Socket,
) {
  const applyStat = (stat: CardStat, multDelta: number) => {
    if (stat === "damage") fighter.cardDmgMult = Math.max(0.5, Math.min(2.2, fighter.cardDmgMult * multDelta));
    if (stat === "speed") fighter.cardSpeedMult = Math.max(0.5, Math.min(2.0, fighter.cardSpeedMult * multDelta));
    if (stat === "jump") fighter.cardJumpMult = Math.max(0.5, Math.min(2.0, fighter.cardJumpMult * multDelta));
    if (stat === "cooldown") fighter.cardCdMult = Math.max(0.5, Math.min(1.8, fighter.cardCdMult / multDelta));
    if (stat === "projSpeed") fighter.cardProjSpeedMult = Math.max(0.5, Math.min(2.0, fighter.cardProjSpeedMult * multDelta));
    if (stat === "domeCharge") fighter.cardDomeChargeMult = Math.max(0.6, Math.min(2.0, fighter.cardDomeChargeMult * multDelta));
    if (stat === "health") {
      fighter.cardHpMult = Math.max(0.5, Math.min(2.2, fighter.cardHpMult * multDelta));
      const classHpMult = fighter.awakenedClass === "warden" ? 1.1 : 1.0;
      fighter.maxHealth = computeMaxHealth(fighter.spec.stats.health, fighter.cardHpMult * classHpMult);
      fighter.health = Math.min(fighter.maxHealth, Math.max(15, Math.round(fighter.health * multDelta)));
      fighter.dirty = true;
    }
  };
  applyStat(card.buff.stat, 1 + card.buff.pct / 100);
  applyStat(card.drawback.stat, 1 - card.drawback.pct / 100);
  if (socket && !fighter.isBot) {
    socket.emit("card-confirmed", { card, maxHealth: fighter.maxHealth, health: fighter.health });
  }
  void room;
}

function executeUseSkill(
  room: ServerRoom,
  caster: ServerPlayer,
  slot: number,
  rawSkill: Partial<CustomSkill>,
  profile: StoredPlayerProfile | null,
  now: number,
  io: Server,
  socket?: import("socket.io").Socket,
): boolean {
  if (!caster.alive) return false;
  const rawId = typeof rawSkill.id === "string" ? rawSkill.id.trim().slice(0, 48) : "";
  const unlockedBoost = Math.min(
    SKILL_BUDGET_BOOST_MAX,
    Math.max(0, (!caster.isBot && rawId && profile?.skillBudgetBoosts?.[rawId]) || 0),
  );
  const allowedMaxBudget = Math.min(SKILL_BUDGET_HARD_CAP, SKILL_BUDGET_MAX + unlockedBoost);

  const skill = clampCustomSkill(rawSkill, caster.name, allowedMaxBudget);
  const budget = computeSkillBudget({ ...skill, budgetBonus: unlockedBoost }, allowedMaxBudget);
  if (budget.overBudget || budget.used > allowedMaxBudget) return false;

  const cdKey = skill.id || `slot-${Number(slot) || 0}`;
  const readyAt = caster.skillCooldowns.get(cdKey) || 0;
  if (now < readyAt) {
    socket?.emit("skill-rejected", { reason: "cooldown", remainingMs: readyAt - now, slot });
    return false;
  }

  const isFocusBrew = Boolean(caster.activeBrew && now < caster.activeBrew.expiresAt && caster.activeBrew.id === "focus");
  const effectiveCost = isFocusBrew ? Math.max(5, Math.round(skill.cost * 0.85)) : skill.cost;
  if (caster.energy < effectiveCost) {
    socket?.emit("skill-rejected", { reason: "energy", energy: Math.round(caster.energy), cost: effectiveCost, slot });
    return false;
  }

  const rule = getEffectiveRuleAt(room, caster.x, caster.z);
  const ruleCdMult = rule ? Math.max(0.25, 1 - rule.chaos * 0.006) : 1.0;
  const cdScale = (caster.awakenedClass === "trickster" ? 0.85 : 1.0) * caster.cardCdMult * ruleCdMult;
  caster.energy = Math.max(0, caster.energy - effectiveCost);
  caster.skillCooldowns.set(cdKey, now + Math.max(1500, Math.round(skill.cooldown * 1000 * cdScale)));
  caster.dirty = true;

  const traitRangeMult = caster.weaponTrait?.bonusStat === "range" ? 1.05 : 1.0;
  const traitSpeedMult = caster.weaponTrait?.bonusStat === "speed" ? 1.05 : 1.0;
  const meters = (2.5 + skill.range * 1.1) * (rule?.size ?? 1.0) * traitRangeMult;
  const atkId = `skill-${caster.id}-${++room.botSeq}`;
  const fwdX = Math.sin(caster.facing);
  const fwdZ = Math.cos(caster.facing);

  io.to(room.id).emit("skill-cast", {
    casterId: caster.id,
    casterName: caster.name,
    slot: slot ?? 0,
    skill,
    x: caster.x,
    y: caster.y,
    z: caster.z,
    facing: caster.facing,
    energy: Math.round(caster.energy),
  });

  const potentialTargets = [...room.players.values(), ...room.bots.values()].filter(
    (t) =>
      t.id !== caster.id &&
      t.alive &&
      !t.isDummy &&
      !(t.isEcho && t.echoOwnerId === caster.id) &&
      !(caster.isEcho && (t.id === caster.echoOwnerId || t.isEcho)),
  );

  if (skill.shape === "shield") {
    caster.shieldUntil = now + 1400 + skill.power * 160;
  } else if (skill.shape === "summon-orb") {
    caster.summonOrbs.push({
      id: atkId,
      skill: { ...skill, createdAt: skill.createdAt ?? now },
      x: caster.x + fwdX * 1.2,
      z: caster.z + fwdZ * 1.2,
      expiresAt: now + 5500,
      lastFireAt: 0,
    });
    if (caster.summonOrbs.length > 2) caster.summonOrbs.shift();
  } else if (skill.shape === "projectile") {
    const pSpd = (12 + skill.speed * 1.2) * (rule?.projectileSpeed ?? 1.0) * caster.cardProjSpeedMult * traitSpeedMult;
    const proj: ServerProjectile = {
      id: atkId,
      attackId: atkId,
      ownerId: caster.id,
      x: caster.x + fwdX * 0.85,
      y: 0.9,
      z: caster.z + fwdZ * 0.85,
      vx: fwdX * pSpd,
      vz: fwdZ * pSpd,
      el: skill.element,
      source: "skill",
      skillPower: skill.power,
      expiresAt: now + Math.min(2200, Math.max(700, Math.round((meters / pSpd) * 1000))),
    };
    room.projectiles.push(proj);
    io.to(room.id).emit("bot-projectile", proj);
  } else if (skill.shape === "dash") {
    const dashDist = Math.min(11, meters * 0.72);
    const startX = caster.x;
    const startZ = caster.z;
    const targetPos = resolveCoverCollision(
      Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, caster.x + fwdX * dashDist)),
      Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, caster.z + fwdZ * dashDist)),
    );
    caster.x = targetPos.x;
    caster.z = targetPos.z;
    caster.dirty = true;
    for (const t of potentialTargets) {
      const dEnd = Math.hypot(t.x - caster.x, t.z - caster.z);
      const dMid = Math.hypot(t.x - (startX + caster.x) * 0.5, t.z - (startZ + caster.z) * 0.5);
      if (Math.min(dEnd, dMid) <= 2.6 && hasLineOfSight(caster.x, caster.z, t.x, t.z)) {
        resolveServerDamage(room, caster, t, "skill", atkId, now, io, skill.power, skill.element);
      }
    }
  } else if (skill.shape === "cone") {
    for (const t of potentialTargets) {
      const dx = t.x - caster.x;
      const dz = t.z - caster.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= meters && dist > 0.01 && hasLineOfSight(caster.x, caster.z, t.x, t.z)) {
        const dot = (dx / dist) * fwdX + (dz / dist) * fwdZ;
        if (dot >= 0.35) {
          resolveServerDamage(room, caster, t, "skill", atkId, now, io, skill.power, skill.element);
        }
      }
    }
  } else {
    // "ring" or "pull"
    for (const t of potentialTargets) {
      const dist = Math.hypot(t.x - caster.x, t.z - caster.z);
      if (dist <= meters && hasLineOfSight(caster.x, caster.z, t.x, t.z)) {
        resolveServerDamage(room, caster, t, "skill", atkId, now, io, skill.power, skill.element);
        if (skill.shape === "pull" && t.isBot && !t.isDummy && dist > 0.8) {
          const pulled = resolveCoverCollision(
            t.x + ((caster.x - t.x) / dist) * Math.min(3.5, dist * 0.5),
            t.z + ((caster.z - t.z) / dist) * Math.min(3.5, dist * 0.5),
          );
          t.x = pulled.x;
          t.z = pulled.z;
          t.dirty = true;
        }
      }
    }
  }
  return true;
}

function executeUseUtility(
  room: ServerRoom,
  caster: ServerPlayer,
  kind: "heal" | "emote",
  now: number,
  io: Server,
): boolean {
  if (!caster.alive) return false;
  if (kind === "heal") {
    if (now - caster.lastHealAt < 12_000 || caster.energy < 25) return false;
    caster.lastHealAt = now;
    caster.energy = Math.max(0, caster.energy - 25);
    const healAmt = Math.max(8, Math.round(caster.maxHealth * 0.18));
    caster.health = Math.min(caster.maxHealth, caster.health + healAmt);
    caster.dirty = true;
    io.to(room.id).emit("utility-cast", {
      casterId: caster.id,
      casterName: caster.name,
      kind: "heal",
      amount: healAmt,
      health: caster.health,
      energy: Math.round(caster.energy),
      x: caster.x,
      z: caster.z,
    });
    return true;
  }
  if (now - caster.lastHealAt < 2500) return false;
  caster.lastHealAt = now;
  io.to(room.id).emit("utility-cast", {
    casterId: caster.id,
    casterName: caster.name,
    kind: "emote",
    x: caster.x,
    z: caster.z,
  });
  return true;
}

function executeUseBrew(
  room: ServerRoom,
  caster: ServerPlayer,
  brewId: BrewId,
  now: number,
  io: Server,
  socket?: import("socket.io").Socket,
): boolean {
  if (!caster.alive) return false;
  const recipe = BREW_RECIPES[brewId];
  if (!recipe) {
    socket?.emit("brew-rejected", { reason: "Invalid brew recipe" });
    return false;
  }
  if (caster.activeBrew && now < caster.activeBrew.expiresAt) {
    socket?.emit("brew-rejected", { reason: "Only one Brew may be active at a time." });
    return false;
  }
  if (now - caster.lastBrewAt < BREW_COOLDOWN_MS) {
    const rem = Math.ceil((BREW_COOLDOWN_MS - (now - caster.lastBrewAt)) / 1000);
    socket?.emit("brew-rejected", { reason: `Brew cooldown active (${rem}s).` });
    return false;
  }

  let savedProfile: StoredPlayerProfile | null = null;
  if (caster.isBot) {
    if (caster.botBrewCharges <= 0 || (caster.botBrewId && caster.botBrewId !== brewId)) return false;
    caster.botBrewCharges -= 1;
  } else {
    if (!caster.playerId) return false;
    const profile = getOrInitPlayerProfile(caster.playerId);
    if ((profile.brews[recipe.id] || 0) <= 0) {
      socket?.emit("brew-rejected", { reason: `No ${recipe.name} charges crafted.` });
      return false;
    }
    profile.brews[recipe.id] -= 1;
    savedProfile = storage.savePlayerProfile(profile);
  }

  caster.lastBrewAt = now;
  caster.activeBrew = { id: recipe.id, expiresAt: now + recipe.durationSec * 1000 };

  if (recipe.id === "echo-call" && !caster.isEcho) {
    const echoId = `echo-${caster.id}`;
    if (room.bots.has(echoId)) {
      room.bots.delete(echoId);
      io.to(room.id).emit("player-left", { id: echoId });
    }
    const echoBot = createServerBot(room.id, room.bots.size, 6, caster.level);
    echoBot.id = echoId;
    echoBot.name = `ECHO · ${caster.name}`;
    echoBot.spec = { ...echoBot.spec, primaryColor: "#f472b6", auraColor: "#c084fc" };
    echoBot.x = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, caster.x + 1.5));
    echoBot.z = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, caster.z + 1.5));
    echoBot.isEcho = true;
    echoBot.echoOwnerId = caster.id;
    echoBot.echoExpiresAt = now + recipe.durationSec * 1000;
    room.bots.set(echoId, echoBot);
    io.to(room.id).emit("player-joined", {
      id: echoBot.id,
      name: echoBot.name,
      spec: echoBot.spec,
      x: echoBot.x,
      y: echoBot.y,
      z: echoBot.z,
      facing: echoBot.facing,
      health: echoBot.health,
      maxHealth: echoBot.maxHealth,
      score: echoBot.score,
      alive: echoBot.alive,
      isBot: true,
      isDummy: false,
      isEcho: true,
      echoOwnerId: caster.id,
      botType: echoBot.botType,
      archetype: echoBot.archetype,
      difficulty: echoBot.difficulty,
    });
  }

  if (!caster.isBot && caster.playerId && savedProfile) {
    const progRes = grantServerXpAndProgress(caster.playerId, 12, "dome_or_brew", 1);
    socket?.emit("player-profile-sync", {
      profile: progRes.profile.level >= savedProfile.level ? progRes.profile : savedProfile,
    });
    if (progRes.stepUpdated || progRes.awakenedCompletedNow) {
      socket?.emit("awakening-progress", {
        awakening: progRes.profile.awakening,
        completedNow: progRes.awakenedCompletedNow,
      });
    }
  }

  io.to(room.id).emit("brew-used", {
    casterId: caster.id,
    casterName: caster.name,
    brewId: recipe.id,
    brewName: recipe.name,
    color: recipe.color,
    expiresAt: caster.activeBrew.expiresAt,
    cooldownUntil: now + BREW_COOLDOWN_MS,
  });
  return true;
}

function executeActivateDome(
  room: ServerRoom,
  caster: ServerPlayer,
  rawRule: Record<string, unknown>,
  now: number,
  io: Server,
  socket?: import("socket.io").Socket,
): boolean {
  if (!caster.alive) return false;
  if (now - caster.lastDomeAt < 10_000) return false;
  if (caster.isBot && caster.domeCharge < 100) return false;

  caster.lastDomeAt = now;
  caster.domeCharge = 0;

  const clampedRule = validateAndClampRule(rawRule || {}, `${caster.name} Dome`);
  const dome: ServerDome = {
    id: `dome-${caster.id.slice(0, 6)}-${now.toString(36)}`,
    ownerId: caster.id,
    ownerName: caster.name,
    x: Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, caster.x)),
    y: Math.max(0, Math.min(12, caster.y)),
    z: Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, caster.z)),
    radius: DOME_RADIUS,
    rule: clampedRule,
    expiresAt: now + DOME_DURATION_MS,
  };
  room.domes = room.domes.filter((d) => d.expiresAt > now && d.ownerId !== caster.id);
  room.domes.push(dome);
  room.domesDirty = true;

  if (!caster.isBot && caster.playerId) {
    const progRes = grantServerXpAndProgress(caster.playerId, 10, "dome_or_brew", 1);
    if (progRes.stepUpdated || progRes.awakenedCompletedNow) {
      socket?.emit("awakening-progress", {
        awakening: progRes.profile.awakening,
        completedNow: progRes.awakenedCompletedNow,
      });
      socket?.emit("player-profile-sync", { profile: progRes.profile });
    }
  }

  io.to(room.id).emit("dome-activated", dome);
  return true;
}

function serializeVoteState(v: ServerRuleVote) {
  return {
    voteId: v.id,
    rule: v.rule,
    proposerId: v.proposerId,
    proposerName: v.proposerName,
    proposerIsBot: v.proposerIsBot,
    approveWeight: v.approveWeight,
    rejectWeight: v.rejectWeight,
    realApproveCount: v.realApproveCount,
    realRejectCount: v.realRejectCount,
    botApproveCount: v.botApproveCount,
    botRejectCount: v.botRejectCount,
    expiresAt: v.expiresAt,
  };
}

function resolveRuleVote(room: ServerRoom, now: number, io: Server) {
  const vote = room.activeVote;
  if (!vote) return;
  room.activeVote = null;
  const passed = vote.approveWeight >= vote.rejectWeight;
  if (passed) {
    room.activeRule = vote.rule;
    room.ruleExpiresAt = now + 25_000;
    room.ruleDirty = true;
    // Bots must NOT inflate creator vote stats
    if (!vote.proposerIsBot) {
      storage.incrementRuleVotes(vote.rule.id);
    }
    io.to(room.id).emit("rule-activated", {
      rule: vote.rule,
      byName: vote.proposerName,
      durationSec: 25,
    });
  }
  io.to(room.id).emit("rule-vote-resolved", {
    voteId: vote.id,
    passed,
    ruleName: vote.rule.name,
    approveWeight: vote.approveWeight,
    rejectWeight: vote.rejectWeight,
  });
}

function castVoteOnRoom(
  room: ServerRoom,
  voterId: string,
  voterIsBot: boolean,
  approve: boolean,
  now: number,
  io: Server,
) {
  const vote = room.activeVote;
  if (!vote || vote.voters.has(voterId)) return;
  vote.voters.add(voterId);
  const weight = voterIsBot ? 1 : 3;
  if (approve) {
    vote.approveWeight += weight;
    if (voterIsBot) vote.botApproveCount += 1;
    else vote.realApproveCount += 1;
  } else {
    vote.rejectWeight += weight;
    if (voterIsBot) vote.botRejectCount += 1;
    else vote.realRejectCount += 1;
  }
  io.to(room.id).emit("rule-vote-update", serializeVoteState(vote));

  const allRealVoted = Array.from(room.players.keys()).every((pid) => vote.voters.has(pid));
  const pendingBotVotes = Array.from(vote.botVotesAt.keys()).some((bid) => !vote.voters.has(bid));
  if (allRealVoted && !pendingBotVotes) {
    resolveRuleVote(room, now, io);
  }
}

function startRuleVote(
  room: ServerRoom,
  proposer: ServerPlayer,
  rawRule: Record<string, unknown>,
  now: number,
  io: Server,
): boolean {
  if (room.activeVote) return false;
  const cost = getRuleProposeCost(proposer.awakenedClass);
  if (proposer.isBot && proposer.rulePoints < cost) return false;
  if (proposer.rulePoints >= cost) {
    proposer.rulePoints = Math.max(0, proposer.rulePoints - cost);
    proposer.dirty = true;
  }

  const clamped = validateAndClampRule(rawRule, `${proposer.name} Rule`);
  const botVotesAt = new Map<string, { at: number; approve: boolean }>();
  for (const b of room.bots.values()) {
    if (b.isDummy || b.isEcho || b.id === proposer.id) continue;
    const diffCfg = BOT_DIFFICULTY_PARAMS[b.difficulty || "medium"];
    const chaosAffinity = b.archetype === "caster" || b.archetype === "assassin" ? 0.8 : 0.68;
    const approve =
      clamped.chaos > 80 && b.archetype === "tank"
        ? Math.random() < 0.45
        : Math.random() < (Math.random() < diffCfg.mistakeChance ? 0.5 : chaosAffinity);
    botVotesAt.set(b.id, {
      at: now + 450 + Math.round(Math.random() * 1700),
      approve,
    });
  }

  const vote: ServerRuleVote = {
    id: `vote-${now.toString(36)}-${++room.botSeq}`,
    rule: clamped,
    proposerId: proposer.id,
    proposerName: proposer.name,
    proposerIsBot: Boolean(proposer.isBot),
    approveWeight: proposer.isBot ? 1 : 3,
    rejectWeight: 0,
    realApproveCount: proposer.isBot ? 0 : 1,
    realRejectCount: 0,
    botApproveCount: proposer.isBot ? 1 : 0,
    botRejectCount: 0,
    voters: new Set([proposer.id]),
    botVotesAt,
    expiresAt: now + 4000,
  };
  room.activeVote = vote;
  io.to(room.id).emit("rule-vote-started", serializeVoteState(vote));

  const allRealVoted = Array.from(room.players.keys()).every((pid) => vote.voters.has(pid));
  if (allRealVoted && vote.botVotesAt.size === 0) {
    resolveRuleVote(room, now, io);
  }
  return true;
}

function executeBasicWeaponAttack(
  room: ServerRoom,
  attacker: ServerPlayer,
  aimX: number,
  aimZ: number,
  now: number,
  io: Server,
) {
  if (!attacker.alive) return;
  const weapon = attacker.spec.weapon || "blade";
  const rule = getEffectiveRuleAt(room, attacker.x, attacker.z);
  const ruleCdMult = rule ? Math.max(0.25, 1 - rule.chaos * 0.006) : 1.0;
  const cdScale = Math.max(0.55, Math.min(1.5, ruleCdMult * attacker.cardCdMult));
  const traitRangeMult = attacker.weaponTrait?.bonusStat === "range" ? 1.05 : 1.0;
  const traitSpeedMult = attacker.weaponTrait?.bonusStat === "speed" ? 1.05 : 1.0;
  const sizeScale = (rule?.size ?? 1.0) * traitRangeMult;

  const dx = aimX - attacker.x;
  const dz = aimZ - attacker.z;
  const dist = Math.max(0.01, Math.hypot(dx, dz));
  const fwdX = dx / dist;
  const fwdZ = dz / dist;
  attacker.facing = Math.atan2(fwdX, fwdZ);

  // Passive ON_ATTACK element burst (same cooldown formula as Engine.ts)
  if (attacker.spec.power.trigger === "ON_ATTACK" && now - attacker.lastAbilityAt >= Math.max(550, (2200 - attacker.spec.stats.power * 25) * cdScale)) {
    attacker.lastAbilityAt = now;
    const el = attacker.spec.power.element;
    const shockAtkId = `botshock-${attacker.id}-${++room.botSeq}`;
    io.to(room.id).emit("bot-shockwave", { id: attacker.id, x: attacker.x, z: attacker.z, el });
    const pSpd = 14 * (rule?.projectileSpeed ?? 1.0) * attacker.cardProjSpeedMult * traitSpeedMult;
    const pAtkId = `botproj-${attacker.id}-${++room.botSeq}`;
    const proj: ServerProjectile = {
      id: pAtkId,
      attackId: pAtkId,
      ownerId: attacker.id,
      x: attacker.x + fwdX * 0.7,
      y: 0.9,
      z: attacker.z + fwdZ * 0.7,
      vx: fwdX * pSpd,
      vz: fwdZ * pSpd,
      el,
      source: "projectile",
      expiresAt: now + 1350,
    };
    room.projectiles.push(proj);
    io.to(room.id).emit("bot-projectile", proj);

    for (const t of [...room.players.values(), ...room.bots.values()]) {
      if (t.id === attacker.id || !t.alive || t.isDummy) continue;
      if (attacker.isEcho && (t.id === attacker.echoOwnerId || t.isEcho)) continue;
      if (Math.hypot(t.x - attacker.x, t.z - attacker.z) <= 5.2 * sizeScale && hasLineOfSight(attacker.x, attacker.z, t.x, t.z)) {
        resolveServerDamage(room, attacker, t, "shockwave", shockAtkId, now, io);
      }
    }
    return;
  }

  if (weapon === "bow" || weapon === "staff") {
    const cdMs = (weapon === "bow" ? 420 : 380) * cdScale;
    if (now - attacker.lastProjectileAt < cdMs) return;
    attacker.lastProjectileAt = now;
    const spdMult = weapon === "bow" ? 1.38 : 1.05;
    const pSpd = 14 * (rule?.projectileSpeed ?? 1.0) * attacker.cardProjSpeedMult * traitSpeedMult * spdMult;
    const atkId = `botproj-${attacker.id}-${++room.botSeq}`;
    const proj: ServerProjectile = {
      id: atkId,
      attackId: atkId,
      ownerId: attacker.id,
      x: attacker.x + fwdX * 0.7,
      y: 0.9,
      z: attacker.z + fwdZ * 0.7,
      vx: fwdX * pSpd,
      vz: fwdZ * pSpd,
      el: attacker.spec.power.element,
      source: "projectile",
      expiresAt: now + (weapon === "bow" ? 1350 : 1050),
    };
    room.projectiles.push(proj);
    io.to(room.id).emit("bot-projectile", proj);
    return;
  }

  // Melee ("blade" or "gauntlet") using exact Engine.ts cadence & reach
  const meleeCdMs = (weapon === "blade" ? 260 : 300) * cdScale;
  if (now - attacker.lastMeleeAt < meleeCdMs) return;
  attacker.lastMeleeAt = now;
  const atkId = `botmelee-${attacker.id}-${++room.botSeq}`;
  const reach = (weapon === "blade" ? 2.0 : 1.75) * sizeScale;
  const hitOriginX = attacker.x + fwdX * 1.6 * sizeScale;
  const hitOriginZ = attacker.z + fwdZ * 1.6 * sizeScale;
  io.to(room.id).emit("bot-melee", {
    id: attacker.id,
    x: attacker.x,
    z: attacker.z,
    facing: attacker.facing,
    color: attacker.spec.auraColor,
    scale: sizeScale,
  });

  for (const t of [...room.players.values(), ...room.bots.values()]) {
    if (t.id === attacker.id || !t.alive || t.isDummy) continue;
    if (attacker.isEcho && (t.id === attacker.echoOwnerId || t.isEcho)) continue;
    if (Math.hypot(t.x - hitOriginX, t.z - hitOriginZ) < reach && hasLineOfSight(attacker.x, attacker.z, t.x, t.z)) {
      resolveServerDamage(room, attacker, t, "melee", atkId, now, io);
    }
  }
}

function resolveServerDamage(
  room: ServerRoom,
  attacker: ServerPlayer,
  target: ServerPlayer,
  source: AttackSource,
  attackId: string,
  now: number,
  io: Server,
  skillPower = 5,
  skillElement?: string,
): boolean {
  if (!attacker.alive || !target.alive || attacker.id === target.id) return false;
  // Echo allies never damage their own creator or other echoes of same creator
  if (
    (attacker.isEcho && (target.id === attacker.echoOwnerId || target.echoOwnerId === attacker.echoOwnerId)) ||
    (target.isEcho && target.echoOwnerId === attacker.id)
  ) {
    return false;
  }

  // Prune old attack IDs (> 6s) and guarantee at most 1 hit per attack instance per target
  for (const [aid, ts] of target.hitAttackIds.entries()) {
    if (now - ts > 6000) target.hitAttackIds.delete(aid);
  }
  if (target.hitAttackIds.has(attackId)) return false;

  // Server-enforced 0.4s hit invincibility (i-frames)
  if (now < target.invulnUntil) return false;

  target.hitAttackIds.set(attackId, now);

  // Decay attacker combo after 4.5s
  if (attacker.lastKillAt > 0 && now - attacker.lastKillAt > 4500) {
    attacker.comboCount = 0;
  }

  const baseDamage = computeBaseDamage(source, attacker.spec.stats.power, skillPower);
  const dome = getDomeAtCoords(room, attacker.x, attacker.z);
  const ruleMult = dome ? 1.0 : (room.activeRule?.damageMult ?? 1.0);
  const domeMult = dome ? dome.rule.damageMult : 1.0;
  const cardMult = attacker.cardDmgMult || 1.0;
  const comboMult = computeComboMultiplier(attacker.comboCount);
  const { raw: rawCombined, clamped: clampedCombined } = computeCombinedMultiplier({
    rule: ruleMult,
    card: cardMult,
    combo: comboMult,
    dome: domeMult,
  });

  const baseShieldMit = target.shieldUntil > now ? 0.55 : 1.0;
  const wardenMit = target.awakenedClass === "warden" ? 0.92 : 1.0;
  const brewShieldMit =
    target.activeBrew && now < target.activeBrew.expiresAt && target.activeBrew.id === "shield" ? 0.88 : 1.0;
  const shieldMit = baseShieldMit * wardenMit * brewShieldMit;
  const scaledDamage = Math.max(1, Math.round(baseDamage * clampedCombined * shieldMit));
  const perHitCap = Math.max(1, Math.floor((target.maxHealth * 10) / 100));

  // Cap total damage taken per second (rolling 1000ms window, max 25% of target max HP)
  target.damageHistory = target.damageHistory.filter((entry) => now - entry.at < 1000);
  const dmgLastSecond = target.damageHistory.reduce((acc, entry) => acc + entry.amount, 0);
  const perSecCap = Math.max(1, Math.floor((target.maxHealth * 25) / 100));
  const secBudget = Math.max(0, perSecCap - dmgLastSecond);

  const finalDamage = Math.max(0, Math.min(scaledDamage, perHitCap, secBudget));
  if (finalDamage <= 0) return false;

  let cappedBy: CombatHitDebug["cappedBy"] = null;
  if (finalDamage < scaledDamage) {
    cappedBy = secBudget <= perHitCap && finalDamage === secBudget ? "per_sec_cap" : "10pct_cap";
  }

  const hpBefore = target.health;
  target.health = Math.max(0, target.health - finalDamage);
  const hpAfter = target.health;
  target.invulnUntil = now + IFRAME_MS;
  target.damageHistory.push({ at: now, amount: finalDamage });
  target.hitsTakenThisLife += 1;
  target.dirty = true;

  const isEliminated = target.health <= 0;
  const hitsToKill = isEliminated ? target.hitsTakenThisLife : undefined;
  const creditAttacker =
    attacker.isEcho && attacker.echoOwnerId ? room.players.get(attacker.echoOwnerId) || attacker : attacker;

  // Striker class passive: +10 energy refund on hit (shared by humans & bots)
  if (!creditAttacker.isEcho && creditAttacker.awakenedClass === "striker") {
    creditAttacker.energy = Math.min(100, creditAttacker.energy + 10);
    creditAttacker.dirty = true;
  }

  // Server Dome Charge & Rule Points progression (shared by humans & bots)
  if (!creditAttacker.isEcho && !target.isDummy) {
    creditAttacker.domeCharge = Math.min(100, creditAttacker.domeCharge + 6 * creditAttacker.cardDomeChargeMult);
  }

  if (isEliminated) {
    target.health = 0;
    target.alive = false;
    target.respawnAt = target.isEcho ? 0 : now + (target.isDummy ? 2200 : 4000);
    if (!target.isDummy && !target.isEcho) {
      creditAttacker.score += 50;
      creditAttacker.kills += 1;
      creditAttacker.comboCount = Math.min(4, creditAttacker.comboCount + 1);
      creditAttacker.lastKillAt = now;
      creditAttacker.rulePoints += 25;
      creditAttacker.domeCharge = Math.min(
        100,
        creditAttacker.domeCharge + (35 + (creditAttacker.comboCount >= 2 ? 20 : 0)) * creditAttacker.cardDomeChargeMult,
      );
      creditAttacker.waveKills += 1;
      if (creditAttacker.awakenedClass === "striker") {
        creditAttacker.sprintUntil = now + 3500;
      }

      // Bots level up in-match only (never persisted); unlock awakened class if reaching Lv 10 mid-match
      if (creditAttacker.isBot && !creditAttacker.isEcho) {
        const xpGain = target.isBot ? 10 : 24;
        creditAttacker.matchXp += xpGain;
        while (creditAttacker.matchXp >= xpForNextLevel(creditAttacker.level)) {
          creditAttacker.matchXp -= xpForNextLevel(creditAttacker.level);
          creditAttacker.level = Math.min(30, creditAttacker.level + 1);
          if (creditAttacker.level >= 10 && !creditAttacker.awakenedClass && creditAttacker.archetype) {
            const clsPool = BOT_ARCHETYPE_PROFILES[creditAttacker.archetype].classes;
            const pickedCls = clsPool[Math.floor(Math.random() * clsPool.length)];
            creditAttacker.awakenedClass = pickedCls;
            creditAttacker.spec = { ...creditAttacker.spec, awakenedClass: pickedCls };
            if (pickedCls === "warden") {
              creditAttacker.maxHealth = computeMaxHealth(creditAttacker.spec.stats.health, creditAttacker.cardHpMult * 1.1);
              creditAttacker.health = Math.min(creditAttacker.maxHealth, creditAttacker.health + 10);
            }
          }
        }
        // Bot wave completion -> draws & picks a bounded Rule Card through the same pipeline
        if (creditAttacker.waveKills >= 4 && creditAttacker.archetype) {
          creditAttacker.waveKills = 0;
          const cards = drawCardsForSession(creditAttacker.id, creditAttacker.awakenedClass === "architect" ? 4 : 3);
          const picked = pickBestCardForArchetype(cards, creditAttacker.archetype);
          applyRuleCardToFighter(room, creditAttacker, picked);
        }
      }

      creditAttacker.dirty = true;
    }
  }

  const hitDebug: CombatHitDebug = {
    attackId,
    attackerId: creditAttacker.id,
    attackerName: creditAttacker.name,
    attackerKind: creditAttacker.isBot ? "bot" : "player",
    targetId: target.id,
    targetName: target.name,
    targetKind: target.isBot ? "bot" : "player",
    source,
    element: skillElement || attacker.spec.power.element,
    isCrit: clampedCombined >= 1.4 || source === "skill",
    baseDamage,
    multipliers: {
      rule: Math.round(ruleMult * 100) / 100,
      card: Math.round(cardMult * 100) / 100,
      combo: Math.round(comboMult * 100) / 100,
      dome: Math.round(domeMult * 100) / 100,
      rawCombined,
      clampedCombined,
    },
    finalDamage,
    hpBefore,
    hpAfter,
    targetMaxHp: target.maxHealth,
    targetHitsThisLife: target.hitsTakenThisLife,
    hitsToKill,
    cappedBy,
    iFramesMs: IFRAME_MS,
    at: now,
  };
  io.to(room.id).emit("combat-hit-resolved", hitDebug);

  // Real players only: persistent XP (40% on bot kills vs 100% on human kills), Awakening steps & Server Kill Loot Roll
  if (!creditAttacker.isBot && !creditAttacker.isEcho && !target.isDummy && !target.isEcho && creditAttacker.playerId) {
    const stepArg = isEliminated && source === "skill" ? "glitches_or_skills" : "hits";
    const xpGrant = isEliminated ? (target.isBot ? Math.round(24 * 0.4) : 24) : 2;
    const progRes = grantServerXpAndProgress(creditAttacker.playerId, xpGrant, stepArg, 1);
    if (progRes.profile.level > creditAttacker.level) {
      creditAttacker.level = progRes.profile.level;
    }
    if (progRes.stepUpdated || progRes.awakenedCompletedNow) {
      io.to(creditAttacker.id).emit("awakening-progress", {
        awakening: progRes.profile.awakening,
        completedNow: progRes.awakenedCompletedNow,
      });
    }
    if (isEliminated) {
      const lootTier = target.isBot ? "bot_kill" : "kill";
      const lootRes = rollLootDrop(creditAttacker.playerId, `Defeated ${target.name}`, lootTier, {
        victimKey: target.isBot ? target.id : target.playerId || target.id,
        attackerSessionId: creditAttacker.sessionId,
        victimSessionId: target.sessionId,
      });
      if (lootRes) {
        io.to(creditAttacker.id).emit("loot-dropped", {
          drop: lootRes.drop,
          profile: lootRes.profile,
        });
      } else if (progRes.stepUpdated || progRes.awakenedCompletedNow) {
        io.to(creditAttacker.id).emit("player-profile-sync", { profile: progRes.profile });
      }
    }
  }

  if (isEliminated) {
    io.to(room.id).emit("player-eliminated", {
      targetId: target.id,
      attackerId: creditAttacker.id,
      attackerName: creditAttacker.name,
      attackerIsBot: Boolean(creditAttacker.isBot),
      targetName: target.name,
      targetIsBot: Boolean(target.isBot),
      source,
      damage: finalDamage,
      hitsToKill: target.hitsTakenThisLife,
      isDummy: Boolean(target.isDummy),
    });

    // Spawn a 20s Echo Ally (1 at a time per finisher) when a player finishes a non-dummy colony bot
    if (!creditAttacker.isBot && !creditAttacker.isEcho && target.isBot && !target.isDummy && !target.isEcho && !room.id.startsWith("test-")) {
      const echoId = `echo-${creditAttacker.id}`;
      const prevEcho = room.bots.get(echoId);
      if (prevEcho) {
        room.bots.delete(echoId);
        io.to(room.id).emit("player-left", { id: echoId });
      }
      const echoBot: ServerPlayer = {
        ...target,
        id: echoId,
        name: `ECHO · ${target.name}`,
        spec: { ...target.spec, primaryColor: "#38bdf8", auraColor: "#c084fc" },
        health: Math.max(60, Math.round(target.maxHealth * 0.75)),
        maxHealth: Math.max(60, Math.round(target.maxHealth * 0.75)),
        energy: 100,
        alive: true,
        respawnAt: 0,
        hitsTakenThisLife: 0,
        damageHistory: [],
        invulnUntil: now + 500,
        hitAttackIds: new Map(),
        skillCooldowns: new Map(),
        summonOrbs: [],
        lastSeenByTarget: new Map(),
        isBot: true,
        isDummy: false,
        isEcho: true,
        echoOwnerId: creditAttacker.id,
        echoExpiresAt: now + 20_000,
        dirty: true,
      };
      room.bots.set(echoId, echoBot);
      io.to(room.id).emit("player-joined", {
        id: echoBot.id,
        name: echoBot.name,
        spec: echoBot.spec,
        x: echoBot.x,
        y: echoBot.y,
        z: echoBot.z,
        facing: echoBot.facing,
        health: echoBot.health,
        maxHealth: echoBot.maxHealth,
        score: echoBot.score,
        alive: echoBot.alive,
        isBot: true,
        isDummy: false,
        isEcho: true,
        echoOwnerId: creditAttacker.id,
        botType: echoBot.botType,
      });
    }
  }
  return true;
}

// Pre-initialize core sectors so room browser is always populated
getOrCreateRoom("colony-01");
getOrCreateRoom("colony-02");
getOrCreateRoom("colony-03");

function findQuickJoinRoomId(): string {
  for (const r of rooms.values()) {
    if (r.id.startsWith("colony-") && r.players.size < MAX_ROOM_PLAYERS) {
      return r.id;
    }
  }
  let idx = rooms.size + 1;
  while (rooms.has(`colony-${String(idx).padStart(2, "0")}`)) {
    idx++;
  }
  const nextId = `colony-${String(idx).padStart(2, "0")}`;
  getOrCreateRoom(nextId);
  return nextId;
}

function getDailyRuleData() {
  const dayKey = new Date().toISOString().slice(0, 10);
  const rules = storage.listRules();
  const hash = dayKey.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const featured = rules.length > 0 ? rules[hash % rules.length] : null;
  const now = new Date();
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  const countdownMs = Math.max(0, nextMidnight - now.getTime());
  const leaderboard = featured ? storage.getDailyLeaderboard(dayKey, featured.id) : [];
  return { dayKey, countdownMs, rule: featured, leaderboard };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "256kb" }));

  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: "*" },
    pingInterval: 10000,
    pingTimeout: 8000,
  });

  // Global /api rate limit
  app.use("/api", (req, res, next) => {
    const key = getClientKey(req);
    if (!checkRateLimit(apiRateBuckets, key, 120, 60_000)) {
      return res.status(429).json({ error: "Too many requests. Please slow down." });
    }
    next();
  });

  // --- Health Check ---
  app.get("/health", (_, res) => {
    let totalPlayers = 0;
    for (const r of rooms.values()) totalPlayers += r.players.size;
    res.json({
      ok: true,
      status: "healthy",
      uptime: Math.round(process.uptime()),
      rooms: rooms.size,
      players: totalPlayers,
    });
  });

  // --- Rooms API (Always-Alive + Quick-Join) ---
  app.get("/api/rooms", (_, res) => {
    const list = Array.from(rooms.values())
      .filter((r) => r.id.startsWith("colony-"))
      .map((r) => {
        const botCount = getColonyBotCount(r);
        return {
          id: r.id,
          name: r.label,
          humans: r.players.size,
          realPlayers: r.players.size,
          bots: botCount,
          botCount,
          maxPlayers: MAX_ROOM_PLAYERS,
          activeRule: r.activeRule?.name || null,
        };
      });
    res.json(list);
  });

  app.post("/api/rooms/quick-join", (_, res) => {
    const id = findQuickJoinRoomId();
    const room = getOrCreateRoom(id);
    const botCount = getColonyBotCount(room);
    res.json({
      id: room.id,
      name: room.label,
      humans: room.players.size,
      realPlayers: room.players.size,
      bots: botCount,
      botCount,
    });
  });

  // --- Character Build Stats & CRUD ---
  app.get("/api/builds/stats", (_, res) => {
    res.json(storage.getStats());
  });

  app.get("/api/builds/:id", (req, res) => {
    const build = storage.getBuild(req.params.id);
    if (!build) return res.status(404).json({ error: "Build not found" });
    res.json(build);
  });

  app.post("/api/builds/publish", (req, res) => {
    try {
      const body = req.body || {};
      if (body.spec) {
        if (containsProfanity(body.spec.name || "")) {
          return res.status(400).json({ error: "Build name contains restricted words." });
        }
        const saved = storage.saveBuild(validateAndClampBuild(body.spec));
        const st = storage.getStats()[saved.id] || { plays: 0, remixes: 0, votes: 0, createdAt: Date.now() };
        return res.json({ ...st, build: saved });
      }
      const { buildId } = body;
      if (!buildId) return res.status(400).json({ error: "Missing buildId" });
      const stats = storage.getStats();
      res.json(stats[buildId] || { plays: 0, remixes: 0, votes: 0, createdAt: Date.now() });
    } catch {
      res.status(500).json({ error: "Failed to publish build" });
    }
  });

  app.post("/api/builds/play", (req, res) => {
    const { buildId } = req.body || {};
    if (!buildId) return res.status(400).json({ error: "Missing buildId" });
    res.json(storage.incrementPlays(buildId));
  });

  app.post("/api/builds/remix", (req, res) => {
    const { buildId } = req.body || {};
    if (!buildId) return res.status(400).json({ error: "Missing buildId" });
    res.json(storage.incrementRemixes(buildId));
  });

  app.post("/api/builds/vote", (req, res) => {
    const { buildId } = req.body || {};
    if (!buildId) return res.status(400).json({ error: "Missing buildId" });
    res.json(storage.incrementVotes(buildId));
  });

  // --- Rule Mods API ---
  app.get("/api/rules", (_, res) => {
    const stats = storage.getStats();
    const rules = storage.listRules().map((r) => ({
      ...r,
      stats: stats[r.id] || { plays: 0, remixes: 0, votes: 0, createdAt: r.createdAt },
    }));
    res.json(rules);
  });

  app.get("/api/rules/:id", (req, res) => {
    const rule = storage.getRule(req.params.id);
    if (!rule) return res.status(404).json({ error: "Rule mod not found" });
    const stats = storage.getStats()[rule.id] || { plays: 0, remixes: 0, votes: 0, createdAt: rule.createdAt };
    res.json({ ...rule, stats });
  });

  app.post("/api/rules/publish", (req, res) => {
    try {
      const body = req.body || {};
      if (containsProfanity(body.name || "")) {
        return res.status(400).json({ error: "Rule name contains restricted words." });
      }
      const clamped = validateAndClampRule({
        ...body,
        id: typeof body.id === "string" && body.id !== "self-rule" ? body.id : `rule-${Date.now().toString(36)}`,
      });
      const saved = storage.saveRule(clamped);
      const stats = storage.getStats()[saved.id];
      res.json({ rule: saved, stats });
    } catch {
      res.status(500).json({ error: "Failed to publish rule" });
    }
  });

  app.post("/api/rules/:id/play", (req, res) => {
    res.json(storage.incrementRulePlays(req.params.id));
  });

  app.post("/api/rules/:id/remix", (req, res) => {
    res.json(storage.incrementRuleRemixes(req.params.id));
  });

  app.post("/api/rules/:id/vote", (req, res) => {
    res.json(storage.incrementRuleVotes(req.params.id));
  });

  // --- Custom Skills API (Skill Forge) ---
  app.get("/api/skills", (_, res) => {
    const stats = storage.getStats();
    const skills = storage.listSkills().map((s) => ({
      ...s,
      stats: stats[s.id] || { plays: 0, remixes: 0, votes: 0, createdAt: s.createdAt },
    }));
    res.json(skills);
  });

  app.get("/api/skills/:id", (req, res) => {
    const skill = storage.getSkill(req.params.id);
    if (!skill) return res.status(404).json({ error: "Skill not found" });
    const stats = storage.getStats()[skill.id] || { plays: 0, remixes: 0, votes: 0, createdAt: skill.createdAt };
    res.json({ ...skill, stats });
  });

  app.post("/api/skills/publish", (req, res) => {
    try {
      const body = req.body || {};
      if (containsProfanity(body.name || "") || containsProfanity(body.description || "")) {
        return res.status(400).json({ error: "Skill name contains restricted words." });
      }
      const playerId = extractPlayerId(req);
      const profile = playerId ? storage.getPlayerProfile(playerId) : null;
      const skillId =
        typeof body.id === "string" && body.id.trim() && !body.id.startsWith("draft-")
          ? body.id.trim().slice(0, 48)
          : `skill-${Date.now().toString(36)}`;
      const unlockedBoost = Math.min(SKILL_BUDGET_BOOST_MAX, Math.max(0, profile?.skillBudgetBoosts?.[skillId] || 0));
      const allowedMaxBudget = SKILL_BUDGET_MAX + unlockedBoost;

      const budget = computeSkillBudget(
        {
          power: Number(body.power) || 5,
          range: Number(body.range) || 5,
          speed: Number(body.speed) || 5,
          cooldown: Number(body.cooldown) || 8,
          budgetBonus: unlockedBoost,
        },
        allowedMaxBudget,
      );
      if (budget.overBudget || budget.used > allowedMaxBudget) {
        return res.status(400).json({
          error: `Skill exceeds your ${allowedMaxBudget}-point budget (${budget.used}/${allowedMaxBudget}).`,
          budget,
        });
      }

      const rawVariant = typeof body.elementVariant === "string" ? body.elementVariant : "standard";
      const safeVariant =
        rawVariant !== "standard" && profile?.unlockedVariants?.includes(rawVariant as ElementVariantId)
          ? (rawVariant as ElementVariantId)
          : "standard";
      const rawIcon = typeof body.icon === "string" ? body.icon : "Flame";
      const isBonusIcon = (EXTRA_FORGE_ICONS as readonly string[]).includes(rawIcon);
      const safeIcon =
        isBonusIcon && !profile?.unlockedIcons?.includes(rawIcon) ? "Flame" : rawIcon;

      const clamped = clampCustomSkill(
        {
          ...body,
          id: skillId,
          icon: safeIcon as CustomSkill["icon"],
          elementVariant: safeVariant,
          budgetBonus: unlockedBoost,
        },
        sanitizeText(body.creator, 24, "Runner"),
        allowedMaxBudget,
      );
      const toStore: StoredCustomSkill = {
        ...clamped,
        description: describeCustomSkill(clamped),
        createdAt: clamped.createdAt ?? Date.now(),
      };
      const saved = storage.saveSkill(toStore);
      const stats = storage.getStats()[saved.id];
      res.json({ skill: saved, stats });
    } catch {
      res.status(500).json({ error: "Failed to publish skill" });
    }
  });

  app.post("/api/skills/:id/play", (req, res) => {
    res.json(storage.incrementSkillPlays(req.params.id));
  });

  app.post("/api/skills/:id/remix", (req, res) => {
    res.json(storage.incrementSkillRemixes(req.params.id));
  });

  app.post("/api/skills/:id/vote", (req, res) => {
    res.json(storage.incrementSkillVotes(req.params.id));
  });

  // --- Mod Packs API ---
  app.get("/api/packs/:id", (req, res) => {
    const pack = storage.getPack(req.params.id);
    if (!pack) return res.status(404).json({ error: "Mod pack not found" });
    const stats = storage.getStats()[pack.id] || { plays: 0, remixes: 0, votes: 0, createdAt: pack.createdAt };
    res.json({ ...pack, stats });
  });

  app.post("/api/packs/publish", (req, res) => {
    try {
      const body = req.body || {};
      if (containsProfanity(body.name || "")) {
        return res.status(400).json({ error: "Pack name contains restricted words." });
      }
      if (!body.character || !body.rule) {
        return res.status(400).json({ error: "Pack requires both character and rule" });
      }
      const charSaved = storage.saveBuild(validateAndClampBuild(body.character));
      const ruleSaved = storage.saveRule(validateAndClampRule(body.rule));
      const pack: StoredModPack = {
        id: `pack-${Date.now().toString(36)}`,
        name: sanitizeText(body.name, 36, `${charSaved.name} × ${ruleSaved.name}`),
        creator: sanitizeText(body.creator, 24, charSaved.creator),
        creatorId: typeof body.creatorId === "string" ? body.creatorId.slice(0, 48) : undefined,
        character: charSaved,
        rule: ruleSaved,
        createdAt: Date.now(),
      };
      const saved = storage.savePack(pack);
      res.json({ pack: saved, stats: storage.getStats()[saved.id] });
    } catch {
      res.status(500).json({ error: "Failed to publish mod pack" });
    }
  });

  app.post("/api/packs/:id/play", (req, res) => {
    res.json(storage.incrementPackPlays(req.params.id));
  });

  app.post("/api/packs/:id/remix", (req, res) => {
    res.json(storage.incrementPackRemixes(req.params.id));
  });

  // --- Shop Trending, Mod of the Day & Top 10 Chaos Rules ---
  app.get("/api/shop/trending", (_, res) => {
    const stats = storage.getStats();
    const builds = storage
      .listBuilds()
      .map((b) => ({ ...b, stats: stats[b.id] || { plays: 0, remixes: 0, votes: 0, createdAt: b.createdAt || 0 } }))
      .sort((a, b) => b.stats.plays - a.stats.plays);

    const rules = storage
      .listRules()
      .map((r) => ({ ...r, stats: stats[r.id] || { plays: 0, remixes: 0, votes: 0, createdAt: r.createdAt || 0 } }))
      .sort((a, b) => b.stats.plays - a.stats.plays);

    const skills = storage
      .listSkills()
      .map((s) => ({ ...s, stats: stats[s.id] || { plays: 0, remixes: 0, votes: 0, createdAt: s.createdAt || 0 } }))
      .sort((a, b) => b.stats.plays - a.stats.plays);

    const packs = storage
      .listPacks()
      .map((p) => ({ ...p, stats: stats[p.id] || { plays: 0, remixes: 0, votes: 0, createdAt: p.createdAt || 0 } }))
      .sort((a, b) => b.stats.plays - a.stats.plays);

    const modOfTheDay = rules[0]
      ? { type: "rule" as const, item: rules[0] }
      : builds[0]
        ? { type: "build" as const, item: builds[0] }
        : null;

    res.json({
      modOfTheDay,
      trendingBuilds: builds,
      trendingRules: rules,
      trendingSkills: skills,
      trendingPacks: packs,
      top10Rules: rules.slice(0, 10),
    });
  });

  // --- Daily Quests & Rule Leaderboard ---
  app.get("/api/quests", (_, res) => {
    const dayKey = new Date().toISOString().slice(0, 10);
    res.json({ dayKey, quests: generateDailyQuests(dayKey) });
  });

  app.get("/api/daily-rule", (_, res) => {
    res.json(getDailyRuleData());
  });

  app.post("/api/daily-rule/score", (req, res) => {
    const { ruleId, playerId, name, kills } = req.body || {};
    if (!ruleId || !playerId) return res.status(400).json({ error: "Missing ruleId or playerId" });
    const pid = String(playerId).slice(0, 48);
    if (pid.startsWith("bot-") || pid.startsWith("colony-") || pid.startsWith("echo-")) {
      return res.status(403).json({ error: "Bots are excluded from leaderboards." });
    }
    const dayKey = new Date().toISOString().slice(0, 10);
    const delta = Math.max(1, Math.min(20, Math.round(Number(kills) || 1)));
    storage.recordDailyKill(dayKey, String(ruleId), pid, sanitizeText(name, 20, "Runner"), delta);
    res.json({ leaderboard: storage.getDailyLeaderboard(dayKey, String(ruleId)) });
  });

  // --- Player State, Loot ("Mod Parts"), Brews, Weapons & Lv 10 Class Awakening APIs ---
  app.get("/api/player/state", (req, res) => {
    const playerId = extractPlayerId(req);
    if (!playerId) return res.status(400).json({ error: "Missing x-player-id" });
    const name = typeof req.headers["x-player-name"] === "string" ? req.headers["x-player-name"] : "Runner";
    const lv = req.query.level !== undefined ? Number(req.query.level) : undefined;
    const xp = req.query.xp !== undefined ? Number(req.query.xp) : undefined;
    const profile = getOrInitPlayerProfile(playerId, name, lv, xp);
    res.json({ profile });
  });

  app.post("/api/quests/claim", (req, res) => {
    const playerId = extractPlayerId(req);
    if (!playerId) return res.status(400).json({ error: "Missing x-player-id" });
    const questId = typeof req.body?.questId === "string" ? req.body.questId.trim().slice(0, 64) : "";
    const dayKey = new Date().toISOString().slice(0, 10);
    const todaysQuests = generateDailyQuests(dayKey);
    const quest = todaysQuests.find((q) => q.id === questId);
    if (!quest) return res.status(400).json({ error: "Invalid or expired daily quest" });

    const profile = getOrInitPlayerProfile(playerId);
    if (profile.claimedQuestsToday.dayKey !== dayKey) {
      profile.claimedQuestsToday = { dayKey, questIds: [] };
    }
    if (profile.claimedQuestsToday.questIds.includes(questId)) {
      return res.json({ alreadyClaimed: true, profile, drop: null });
    }
    profile.claimedQuestsToday.questIds.push(questId);
    storage.savePlayerProfile(profile);

    grantServerXpAndProgress(playerId, quest.rewardXp);
    const lootRes = rollLootDrop(playerId, `Quest: ${quest.title}`, "quest");
    const finalProfile = lootRes?.profile || getOrInitPlayerProfile(playerId);
    res.json({
      profile: finalProfile,
      drop: lootRes?.drop || null,
    });
  });

  app.post("/api/forge/unlock", (req, res) => {
    const playerId = extractPlayerId(req);
    if (!playerId) return res.status(400).json({ error: "Missing x-player-id" });
    const { type, targetId } = (req.body || {}) as { type?: string; targetId?: string };
    const cleanTarget = typeof targetId === "string" ? targetId.trim().slice(0, 48) : "";
    if (!cleanTarget) return res.status(400).json({ error: "Missing targetId" });

    const profile = getOrInitPlayerProfile(playerId);

    if (type === "icon") {
      if (!(EXTRA_FORGE_ICONS as readonly string[]).includes(cleanTarget)) {
        return res.status(400).json({ error: "Unknown unlockable icon" });
      }
      if (profile.unlockedIcons.includes(cleanTarget)) {
        return res.json({ profile, alreadyUnlocked: true });
      }
      if (!hasEnoughParts(profile.parts, EXTRA_ICON_COST)) {
        return res.status(400).json({ error: "Not enough Mod Parts for this icon." });
      }
      profile.parts = spendParts(profile.parts, EXTRA_ICON_COST);
      profile.unlockedIcons = [...profile.unlockedIcons, cleanTarget];
      return res.json({ profile: storage.savePlayerProfile(profile) });
    }

    if (type === "variant") {
      const def = ELEMENT_VARIANTS[cleanTarget as ElementVariantId];
      if (!def || def.id === "standard") {
        return res.status(400).json({ error: "Invalid element variant" });
      }
      if (profile.unlockedVariants.includes(def.id)) {
        return res.json({ profile, alreadyUnlocked: true });
      }
      if (!hasEnoughParts(profile.parts, def.cost)) {
        return res.status(400).json({ error: "Not enough Mod Parts for this element variant." });
      }
      profile.parts = spendParts(profile.parts, def.cost);
      profile.unlockedVariants = [...profile.unlockedVariants, def.id];
      return res.json({ profile: storage.savePlayerProfile(profile) });
    }

    if (type === "budget") {
      const currentBoost = profile.skillBudgetBoosts[cleanTarget] || 0;
      if (currentBoost >= SKILL_BUDGET_BOOST_MAX) {
        return res.status(400).json({ error: "Skill already at maximum +3 budget expansion." });
      }
      const nextBoost = (currentBoost + 1) as 1 | 2 | 3;
      const cost = getSkillBudgetBoostCost(nextBoost);
      if (!hasEnoughParts(profile.parts, cost)) {
        return res.status(400).json({ error: "Not enough Mod Parts to expand skill budget." });
      }
      profile.parts = spendParts(profile.parts, cost);
      profile.skillBudgetBoosts[cleanTarget] = nextBoost;
      return res.json({ profile: storage.savePlayerProfile(profile), newBonus: nextBoost });
    }

    return res.status(400).json({ error: "Invalid forge unlock type" });
  });

  app.post("/api/brews/craft", (req, res) => {
    const playerId = extractPlayerId(req);
    if (!playerId) return res.status(400).json({ error: "Missing x-player-id" });
    const brewId = typeof req.body?.brewId === "string" ? (req.body.brewId.trim() as BrewId) : "";
    const recipe = BREW_RECIPES[brewId as BrewId];
    if (!recipe) return res.status(400).json({ error: "Invalid brew recipe" });

    const profile = getOrInitPlayerProfile(playerId);
    if (!hasEnoughParts(profile.parts, recipe.cost)) {
      return res.status(400).json({ error: `Insufficient parts to craft ${recipe.name}.` });
    }
    profile.parts = spendParts(profile.parts, recipe.cost);
    profile.brews[recipe.id] = (profile.brews[recipe.id] || 0) + 1;
    const saved = storage.savePlayerProfile(profile);
    res.json({ profile: saved, crafted: recipe.id });
  });

  app.post("/api/weapons/equip", (req, res) => {
    const playerId = extractPlayerId(req);
    if (!playerId) return res.status(400).json({ error: "Missing x-player-id" });
    const weaponId = typeof req.body?.weaponId === "string" ? req.body.weaponId.trim().slice(0, 64) : null;
    const profile = getOrInitPlayerProfile(playerId);

    if (weaponId) {
      const owned = profile.weapons.find((w) => w.id === weaponId);
      if (!owned) return res.status(404).json({ error: "Weapon not found in your inventory" });
      profile.equippedWeaponId = owned.id;
    } else {
      profile.equippedWeaponId = null;
    }
    const saved = storage.savePlayerProfile(profile);
    const activeTrait = getEquippedWeaponTrait(saved);

    // Sync live in any active room
    for (const room of rooms.values()) {
      for (const pl of room.players.values()) {
        if (pl.playerId === playerId) {
          pl.weaponTrait = activeTrait;
          pl.spec.weaponTrait = activeTrait;
          pl.dirty = true;
        }
      }
    }
    res.json({ profile: saved, equippedTrait: activeTrait });
  });

  app.post("/api/awakening/choose", (req, res) => {
    const playerId = extractPlayerId(req);
    if (!playerId) return res.status(400).json({ error: "Missing x-player-id" });
    const classId = typeof req.body?.classId === "string" ? (req.body.classId.trim() as AwakenedClassId) : "";
    if (!AWAKENED_CLASSES[classId as AwakenedClassId]) {
      return res.status(400).json({ error: "Invalid Awakening class" });
    }

    const profile = getOrInitPlayerProfile(playerId);
    if (profile.level < 10 || !profile.awakening.completed) {
      return res.status(403).json({ error: "Complete Lv 10 Awakening quest chain first." });
    }

    const todayKey = new Date().toISOString().slice(0, 10);
    if (profile.awakenedClass) {
      if (profile.awakenedClass === classId) {
        return res.json({ profile });
      }
      if (profile.lastRespecDayKey === todayKey) {
        return res.status(429).json({ error: "Class respec is limited to once per day." });
      }
      profile.lastRespecDayKey = todayKey;
    }
    profile.awakenedClass = classId as AwakenedClassId;
    const saved = storage.savePlayerProfile(profile);

    // Live-update any active player in rooms
    for (const room of rooms.values()) {
      for (const pl of room.players.values()) {
        if (pl.playerId === playerId) {
          pl.awakenedClass = saved.awakenedClass;
          pl.spec.awakenedClass = saved.awakenedClass;
          const classHpMult = saved.awakenedClass === "warden" ? 1.1 : 1.0;
          pl.maxHealth = computeMaxHealth(pl.spec.stats.health, pl.cardHpMult * classHpMult);
          pl.health = Math.min(pl.maxHealth, pl.health);
          pl.dirty = true;
        }
      }
    }

    res.json({ profile: saved });
  });

  // --- Rule Cards Draw & Pick (Server-Generated, Budget-Validated, 4 Cards for Architect) ---
  app.post("/api/cards/draw", (req, res) => {
    const key = getClientKey(req);
    const playerId = extractPlayerId(req);
    const profile = playerId ? getOrInitPlayerProfile(playerId) : null;
    const cardCount: 3 | 4 = profile?.awakenedClass === "architect" ? 4 : 3;
    const cards = drawCardsForSession(key, cardCount);

    let lootDrop: StoredPlayerProfile["recentDrops"][number] | null = null;
    let updatedProfile = profile;
    if (playerId && req.body?.reason === "wave") {
      const now = Date.now();
      const lastWave = waveDropCooldowns.get(playerId) || 0;
      if (now - lastWave >= 25_000) {
        waveDropCooldowns.set(playerId, now);
        const resDrop = rollLootDrop(playerId, "Wave Cleared", "wave");
        if (resDrop) {
          lootDrop = resDrop.drop;
          updatedProfile = resDrop.profile;
        }
      }
    }

    res.json({ cards, lootDrop, profile: updatedProfile });
  });

  app.post("/api/cards/pick", (req, res) => {
    const key = getClientKey(req);
    const offer = pendingCardOffers.get(key) || [];
    const cardId = typeof req.body?.cardId === "string" ? req.body.cardId : "";
    const picked = offer.find((c) => c.id === cardId) || offer[0];
    if (!picked) {
      const fallback = drawCardsForSession(key, 3)[0];
      return res.json({ card: fallback, validated: true });
    }
    pendingCardOffers.delete(key);
    res.json({ card: picked, validated: true });
  });

  // --- Moderation Report / Takedown ---
  app.post("/api/report", (req, res) => {
    const { targetType, targetId, targetName, reason, contactEmail } = req.body || {};
    if (!targetId) return res.status(400).json({ error: "Missing targetId" });
    const result = storage.addReport({
      id: `rep-${Date.now().toString(36)}`,
      targetType: targetType === "rule" || targetType === "pack" || targetType === "creator" || targetType === "skill" ? targetType : "build",
      targetId: String(targetId).slice(0, 48),
      targetName: sanitizeText(targetName, 36, "Unknown"),
      reason: sanitizeText(reason, 160, "Inappropriate content"),
      contactEmail: typeof contactEmail === "string" && contactEmail.includes("@") ? contactEmail.trim().slice(0, 64) : undefined,
      sessionId: getClientKey(req),
      createdAt: Date.now(),
    });
    res.json({ ok: true, ...result });
  });

  // --- Anonymous Analytics ---
  app.post("/api/analytics", (req, res) => {
    const body = req.body || {};
    const validEvents = new Set([
      "first_load",
      "first_play",
      "publish",
      "share",
      "remix",
      "session_length",
      "day1_return",
      "dome_used",
      "card_picked",
      "grid_shared",
      "clip_shared",
      "skill_used",
      "skill_published",
      "brew_used",
      "class_awakened",
    ]);
    if (!validEvents.has(body.event)) return res.status(400).json({ error: "Invalid event" });
    storage.recordAnalyticsEvent({
      event: body.event,
      sessionId: sanitizeText(body.sessionId || getClientKey(req), 48, "anon"),
      ts: Date.now(),
      elapsedMs: typeof body.elapsedMs === "number" ? body.elapsedMs : undefined,
      timeToPlayMs: typeof body.timeToPlayMs === "number" ? body.timeToPlayMs : undefined,
      timeToPublishMs: typeof body.timeToPublishMs === "number" ? body.timeToPublishMs : undefined,
      sessionLengthMs: typeof body.sessionLengthMs === "number" ? body.sessionLengthMs : undefined,
      targetId: typeof body.targetId === "string" ? body.targetId.slice(0, 48) : undefined,
    });
    res.json({ ok: true });
  });

  // --- Protected Admin Stats & Moderation Queue Endpoints ---
  const verifyAdminSecret = (req: express.Request, res: express.Response): boolean => {
    const configured = process.env.ADMIN_SECRET;
    if (!configured) {
      res.status(503).json({ error: "ADMIN_SECRET is not configured on the server" });
      return false;
    }
    const authHeader = req.headers.authorization || "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    const provided = bearer || (typeof req.headers["x-admin-secret"] === "string" ? req.headers["x-admin-secret"] : "");

    const a = Buffer.from(provided);
    const b = Buffer.from(configured);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: "Unauthorized" });
      return false;
    }
    return true;
  };

  app.get("/admin/stats", (req, res) => {
    if (!verifyAdminSecret(req, res)) return;
    let realPlayers = 0;
    let bots = 0;
    const roomSummary = Array.from(rooms.values())
      .filter((r) => r.id.startsWith("colony-"))
      .map((r) => {
        const bCount = getColonyBotCount(r);
        realPlayers += r.players.size;
        bots += bCount;
        return {
          id: r.id,
          label: r.label,
          realPlayers: r.players.size,
          bots: bCount,
          display: `Real players: ${r.players.size} | Bots: ${bCount}`,
        };
      });
    res.json({
      analytics: storage.getAnalyticsSummary(),
      moderationQueue: storage.getModerationQueue(),
      livePlayers: {
        realPlayers,
        bots,
        display: `Real players: ${realPlayers} | Bots: ${bots}`,
        rooms: roomSummary,
      },
      totals: {
        builds: storage.listBuilds().length,
        rules: storage.listRules().length,
        packs: storage.listPacks().length,
        activeRooms: rooms.size,
      },
    });
  });

  app.post("/admin/moderation", (req, res) => {
    if (!verifyAdminSecret(req, res)) return;
    const { targetType, targetId, hidden } = req.body || {};
    if (!targetType || !targetId || typeof hidden !== "boolean") {
      return res.status(400).json({ error: "Missing targetType, targetId, or hidden boolean" });
    }
    storage.setModHidden(String(targetType), String(targetId), hidden);
    res.json({ ok: true, moderationQueue: storage.getModerationQueue() });
  });

  // --- AI Rule Generator (Cached, 5/min Rate Limited, Strict Bounds & Schema) ---
  app.post("/api/generate-rule", async (req, res) => {
    const rawPrompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!rawPrompt) return res.status(400).json({ error: "Missing prompt" });
    if (containsProfanity(rawPrompt)) {
      return res.status(400).json({ error: "Please avoid profanity in your rule prompt." });
    }

    const cacheKey = rawPrompt.toLowerCase().replace(/\s+/g, " ").slice(0, 160);
    const cached = aiRuleCache.get(cacheKey);
    if (cached) {
      return res.json({ rule: { ...cached, id: `rule-${Date.now().toString(36)}` }, cached: true });
    }

    const sessionKey = getClientKey(req);
    if (!checkRateLimit(aiRateBuckets, sessionKey, 5, 60_000)) {
      const fb = keywordRuleFallback(rawPrompt);
      return res.status(429).json({
        error: "Quota guard: max 5 AI generations per minute. Applied preset match instead.",
        fallback: fb,
      });
    }

    try {
      const ai = getGroqClient();
      if (!ai) {
        const fb = keywordRuleFallback(rawPrompt);
        aiRuleCache.set(cacheKey, fb);
        return res.json({ rule: fb, fallbackUsed: true });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const completion = await ai.chat.completions.create(
          {
            model: GROQ_MODEL,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content:
                  "You accept prompts in any language and output strictly bounded arena rule JSON (never output code). Return a single JSON object with keys: name (string), gravity (number 0.1..2.0), speedMult (number 0.5..3.0), damageMult (number 0.5..3.0), jumpMult (number 0.5..3.0), size (number 0.5..2.0), projectileSpeed (number 0.3..2.0), lighting ('neon'|'dusk'|'void'|'glitch'), chaos (integer 0..100).",
              },
              {
                role: "user",
                content: `Convert this game world rule idea (may be in any language including English, Spanish, French, Portuguese, Arabic, Nigerian Pidgin, etc.) into bounded JSON arena physics parameters. Keep a concise creative name in the prompt's language or clean ASCII/Unicode. Prompt: "${rawPrompt.slice(0, 160)}"`,
              },
            ],
          },
          { signal: controller.signal },
        );

        const parsed = parseJsonResponse(completion.choices[0]?.message?.content);

        const validated = validateAndClampRule({
          ...parsed,
          id: `rule-${Date.now().toString(36)}`,
          creator: "AI Workshop",
        });

        if (aiRuleCache.size > 500) {
          const first = aiRuleCache.keys().next().value;
          if (first) aiRuleCache.delete(first);
        }
        aiRuleCache.set(cacheKey, validated);
        res.json({ rule: validated });
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      const fb = keywordRuleFallback(rawPrompt);
      res.json({ rule: fb, fallbackUsed: true });
    }
  });

  // --- AI Skill Generator (Cached, 5/min Rate Limited, Strict 20-pt Budget Clamp, Never Executes Code) ---
  app.post("/api/generate-skill", async (req, res) => {
    const rawPrompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!rawPrompt) return res.status(400).json({ error: "Missing prompt" });
    if (containsProfanity(rawPrompt)) {
      return res.status(400).json({ error: "Please avoid profanity in your skill prompt." });
    }

    const cacheKey = rawPrompt.toLowerCase().replace(/\s+/g, " ").slice(0, 160);
    const cached = aiSkillCache.get(cacheKey);
    if (cached) {
      return res.json({ skill: { ...cached, id: `skill-${Date.now().toString(36)}` }, cached: true });
    }

    const sessionKey = getClientKey(req);
    if (!checkRateLimit(aiRateBuckets, sessionKey, 5, 60_000)) {
      const fb = keywordSkillFallback(rawPrompt);
      return res.status(429).json({
        error: "Quota guard: max 5 AI generations per minute. Applied preset match instead.",
        fallback: fb,
      });
    }

    try {
      const ai = getGroqClient();
      if (!ai) {
        const fb = keywordSkillFallback(rawPrompt);
        aiSkillCache.set(cacheKey, fb);
        return res.json({ skill: fb, fallbackUsed: true });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const completion = await ai.chat.completions.create(
          {
            model: GROQ_MODEL,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content:
                  `You map natural language skill ideas into strictly bounded JSON (never output code). Keys: name (string), icon (one of ${SKILL_ICON_NAMES.slice(0, 18).join("|")}), shape (${SKILL_SHAPES.join("|")}), element (${SKILL_ELEMENTS.join("|")}), color (6-digit hex), power (int 1..10), range (int 1..10), speed (int 1..10), cooldown (int 2..20), cost (int 12..40). Important: keep power + range + speed + Math.round((20 - cooldown)/3) <= ${SKILL_BUDGET_MAX}.`,
              },
              {
                role: "user",
                content: `Design an arena combat skill for: "${rawPrompt.slice(0, 160)}". Return JSON only.`,
              },
            ],
          },
          { signal: controller.signal },
        );

        const parsed = parseJsonResponse(completion.choices[0]?.message?.content);
        const clamped = clampCustomSkill(
          {
            id: `skill-${Date.now().toString(36)}`,
            name: sanitizeText(parsed.name, 28, "AI Skill"),
            creator: "AI Skill Forge",
            icon: parsed.icon as CustomSkill["icon"],
            color: typeof parsed.color === "string" ? parsed.color : undefined,
            shape: parsed.shape as CustomSkill["shape"],
            element: parsed.element as CustomSkill["element"],
            power: Number(parsed.power),
            range: Number(parsed.range),
            speed: Number(parsed.speed),
            cooldown: Number(parsed.cooldown),
            cost: Number(parsed.cost),
          },
          "AI Skill Forge",
        );
        const stored: StoredCustomSkill = {
          ...clamped,
          description: describeCustomSkill(clamped),
          createdAt: Date.now(),
        };
        if (aiSkillCache.size > 500) {
          const first = aiSkillCache.keys().next().value;
          if (first) aiSkillCache.delete(first);
        }
        aiSkillCache.set(cacheKey, stored);
        res.json({ skill: stored });
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      const fb = keywordSkillFallback(rawPrompt);
      res.json({ skill: fb, fallbackUsed: true });
    }
  });

  // --- AI Character Generator (Cached, 5/min Rate Limited, Strict Validation) ---
  app.post("/api/generate-character", async (req, res) => {
    const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
    if (!prompt) return res.status(400).json({ error: "Missing prompt" });
    if (containsProfanity(prompt)) {
      return res.status(400).json({ error: "Please avoid profanity in your character prompt." });
    }

    const cacheKey = prompt.toLowerCase().replace(/\s+/g, " ").slice(0, 160);
    const cached = aiCharCache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const localFallback = (text: string) => {
      const lower = text.toLowerCase();
      let headGear: "standard" | "visor" | "crown" | "hood" = "visor";
      let bodyArmor: "slim" | "mech" | "rogue" = "slim";
      let element: "fire" | "ice" | "gravity" = "fire";
      const trigger: "ON_DASH" | "ON_JUMP" | "ON_ATTACK" = "ON_DASH";
      let primaryColor = "#22d3ee";
      let aura = "#22d3ee";

      if (lower.includes("ninja") || lower.includes("hood") || lower.includes("shadow")) {
        headGear = "hood";
        bodyArmor = "rogue";
        primaryColor = "#b86bff";
        aura = "#d4a8ff";
      } else if (lower.includes("mech") || lower.includes("heavy") || lower.includes("tank") || lower.includes("armor")) {
        bodyArmor = "mech";
        headGear = "crown";
        primaryColor = "#ff5a2c";
        aura = "#ff7a33";
      } else if (lower.includes("ice") || lower.includes("frost") || lower.includes("cold")) {
        element = "ice";
        primaryColor = "#4cd2ff";
        aura = "#7defff";
      } else if (lower.includes("gravity") || lower.includes("void") || lower.includes("black hole")) {
        element = "gravity";
        primaryColor = "#b86bff";
        aura = "#d4a8ff";
      } else if (lower.includes("fire") || lower.includes("burn") || lower.includes("ember")) {
        element = "fire";
        primaryColor = "#ff5a2c";
        aura = "#ff7a33";
      }

      return {
        name: sanitizeText(text, 24, "Generated Fighter"),
        headGear,
        bodyArmor,
        primaryColor,
        aura,
        stats: { speed: 35, health: 35, power: 30 },
        power: { trigger, element },
      };
    };

    const sessionKey = getClientKey(req);
    if (!checkRateLimit(aiRateBuckets, sessionKey, 5, 60_000)) {
      return res.status(429).json({
        error: "Quota guard: max 5 AI generations per minute. Applied preset match instead.",
        fallback: localFallback(prompt),
      });
    }

    try {
      const ai = getGroqClient();
      if (!ai) {
        return res.json(localFallback(prompt));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const completion = await ai.chat.completions.create(
          {
            model: GROQ_MODEL,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content:
                  "Return a strict JSON object representing a fighter spec with keys: name (string), headGear ('standard'|'visor'|'crown'|'hood'), bodyArmor ('slim'|'mech'|'rogue'), primaryColor (6-digit hex e.g. '#22d3ee'), aura (6-digit hex e.g. '#22d3ee'), stats ({ speed: int, health: int, power: int } summing to 100), power ({ trigger: 'ON_DASH'|'ON_JUMP'|'ON_ATTACK', element: 'fire'|'ice'|'gravity' }).",
              },
              {
                role: "user",
                content: `Create a game character spec based on this description (accepts any language: English, Spanish, French, Portuguese, Arabic, Nigerian Pidgin, etc.): "${prompt.slice(0, 160)}". Return strict JSON matching the schema.`,
              },
            ],
          },
          { signal: controller.signal },
        );

        const parsed = parseJsonResponse(completion.choices[0]?.message?.content) as Record<string, unknown>;
        const powerObj = (parsed.power && typeof parsed.power === "object" ? parsed.power : {}) as Record<string, unknown>;
        const statsObj = (parsed.stats && typeof parsed.stats === "object" ? parsed.stats : {}) as Record<string, unknown>;
        const validHeads = ["standard", "visor", "crown", "hood"];
        const headGear = validHeads.includes(String(parsed.headGear)) ? String(parsed.headGear) : "visor";
        const validArmors = ["slim", "mech", "rogue"];
        const bodyArmor = validArmors.includes(String(parsed.bodyArmor)) ? String(parsed.bodyArmor) : "slim";
        const validTriggers = ["ON_DASH", "ON_JUMP", "ON_ATTACK"];
        const trigger = validTriggers.includes(String(powerObj.trigger)) ? String(powerObj.trigger) : "ON_DASH";
        const validElements = ["fire", "ice", "gravity"];
        const element = validElements.includes(String(powerObj.element)) ? String(powerObj.element) : "fire";

        let speed = Number(statsObj.speed) || 35;
        let health = Number(statsObj.health) || 35;
        let power = Number(statsObj.power) || 30;
        const sum = speed + health + power;
        if (sum !== 100 && sum > 0) {
          speed = Math.round((speed / sum) * 100);
          health = Math.round((health / sum) * 100);
          power = 100 - (speed + health);
        } else if (sum <= 0) {
          speed = 35;
          health = 35;
          power = 30;
        }

        const hexRe = /^#[0-9a-fA-F]{6}$/;
        const result = {
          name: sanitizeText(parsed.name, 24, "AI Fighter"),
          headGear,
          bodyArmor,
          primaryColor: typeof parsed.primaryColor === "string" && hexRe.test(parsed.primaryColor) ? parsed.primaryColor : "#22d3ee",
          aura: typeof parsed.aura === "string" && hexRe.test(parsed.aura) ? parsed.aura : "#22d3ee",
          stats: { speed, health, power },
          power: { trigger, element },
        };
        aiCharCache.set(cacheKey, result);
        res.json(result);
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      res.json(localFallback(prompt));
    }
  });

  // --- Authoritative Socket.io Multiplayer ---
  const socketEventBuckets = new Map<string, number[]>();

  io.on("connection", (socket) => {
    let joinedRoomId: string | null = null;

    socket.on("join-room", (payload: { room?: string; spec?: Record<string, unknown>; name?: string; sessionId?: string; playerId?: string }) => {
      let targetRoomId = typeof payload?.room === "string" && payload.room.trim() ? payload.room.trim().slice(0, 32) : findQuickJoinRoomId();
      if (targetRoomId === "test") {
        targetRoomId = `test-${socket.id}`;
      }
      let room = getOrCreateRoom(targetRoomId);

      // Enforce max 12 players per room; auto-rollover to next open colony room
      if (targetRoomId.startsWith("colony-") && room.players.size >= MAX_ROOM_PLAYERS) {
        targetRoomId = findQuickJoinRoomId();
        room = getOrCreateRoom(targetRoomId);
      }

      if (joinedRoomId && joinedRoomId !== targetRoomId) {
        const old = rooms.get(joinedRoomId);
        old?.players.delete(socket.id);
        socket.leave(joinedRoomId);
        socket.to(joinedRoomId).emit("player-left", { id: socket.id });
        if (joinedRoomId.startsWith("test-")) {
          rooms.delete(joinedRoomId);
        } else if (old) {
          reconcileRoomBots(old, io);
        }
      }

      joinedRoomId = targetRoomId;
      socket.join(targetRoomId);

      const cleanPlayerId =
        typeof payload?.playerId === "string"
          ? payload.playerId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48)
          : "";
      const profile = cleanPlayerId.length >= 3 ? getOrInitPlayerProfile(cleanPlayerId, sanitizeText(payload?.name, 22, "Runner")) : null;
      const serverAwakenedClass = profile?.awakenedClass || null;
      const serverWeaponTrait = getEquippedWeaponTrait(profile);

      const cleanSpec = validateAndClampBuild(payload?.spec || {});
      const enrichedSpec: ServerPlayer["spec"] = {
        ...cleanSpec,
        awakenedClass: serverAwakenedClass,
        weaponTrait: serverWeaponTrait,
      };
      const playerName = sanitizeText(payload?.name || cleanSpec.name, 22, "Runner");
      const classHpMult = serverAwakenedClass === "warden" ? 1.1 : 1.0;
      const maxHp = computeMaxHealth(cleanSpec.stats.health, classHpMult);
      const spawnPos = resolveCoverCollision((Math.random() - 0.5) * 6, 5);
      const p: ServerPlayer = {
        id: socket.id,
        playerId: profile?.playerId,
        name: playerName,
        spec: enrichedSpec,
        x: spawnPos.x,
        y: 0,
        z: spawnPos.z,
        facing: 0,
        health: maxHp,
        maxHealth: maxHp,
        energy: 100,
        score: 0,
        kills: 0,
        level: profile?.level || 1,
        matchXp: 0,
        alive: true,
        respawnAt: 0,
        lastPosAt: Date.now(),
        lastMeleeAt: 0,
        lastAbilityAt: 0,
        lastProjectileAt: 0,
        lastDomeAt: 0,
        lastHealAt: 0,
        lastDashAt: 0,
        shieldUntil: 0,
        skillCooldowns: new Map(),
        summonOrbs: [],
        invulnUntil: 0,
        hitAttackIds: new Map(),
        damageHistory: [],
        hitsTakenThisLife: 0,
        comboCount: 0,
        lastKillAt: 0,
        cardDmgMult: 1,
        cardSpeedMult: 1,
        cardHpMult: 1,
        cardCdMult: 1,
        cardProjSpeedMult: 1,
        cardDomeChargeMult: 1,
        cardJumpMult: 1,
        awakenedClass: serverAwakenedClass,
        weaponTrait: serverWeaponTrait,
        activeBrew: null,
        lastBrewAt: 0,
        sprintUntil: 0,
        domeCharge: 0,
        rulePoints: 0,
        waveKills: 0,
        waveTimer: 0,
        skills: [],
        botBrewCharges: 0,
        lastSeenByTarget: new Map(),
        nextReactAt: 0,
        mistakeUntil: 0,
        strafeDir: 1,
        aimOffset: 0,
        sessionId: typeof payload?.sessionId === "string" ? payload.sessionId.slice(0, 64) : undefined,
        dirty: true,
      };
      room.players.set(socket.id, p);
      reconcileRoomBots(room, io);

      const allEntities = [...room.players.values(), ...room.bots.values()];
      // Initial snapshot to joining player
      socket.emit("room-snapshot", {
        room: targetRoomId,
        selfId: socket.id,
        players: allEntities.map((pl) => ({
          id: pl.id,
          name: pl.name,
          spec: pl.spec,
          x: Math.round(pl.x * 100) / 100,
          y: Math.round(pl.y * 100) / 100,
          z: Math.round(pl.z * 100) / 100,
          facing: Math.round(pl.facing * 100) / 100,
          health: pl.health,
          maxHealth: pl.maxHealth,
          energy: Math.round(pl.energy),
          score: pl.score,
          level: pl.level,
          alive: pl.alive,
          isBot: Boolean(pl.isBot),
          isDummy: Boolean(pl.isDummy),
          isEcho: Boolean(pl.isEcho),
          echoOwnerId: pl.echoOwnerId,
          botType: pl.botType,
          archetype: pl.archetype,
          difficulty: pl.difficulty,
        })),
        activeRule: room.activeRule,
        ruleTimer: room.activeRule ? Math.max(0, Math.ceil((room.ruleExpiresAt - Date.now()) / 1000)) : 0,
        domes: room.domes.filter((d) => Date.now() < d.expiresAt),
        glitchShard: room.glitchShard,
        activeVote: room.activeVote ? serializeVoteState(room.activeVote) : null,
      });

      if (profile) {
        socket.emit("player-profile-sync", { profile });
      }

      socket.to(targetRoomId).emit("player-joined", {
        id: p.id,
        name: p.name,
        spec: p.spec,
        x: p.x,
        y: p.y,
        z: p.z,
        facing: p.facing,
        health: p.health,
        maxHealth: p.maxHealth,
        score: p.score,
        level: p.level,
        alive: p.alive,
        isBot: false,
        isDummy: false,
      });
    });

    socket.on("update-spec", (payload: { spec?: Record<string, unknown> }) => {
      if (!joinedRoomId) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !payload?.spec) return;
      const cleanSpec = validateAndClampBuild(payload.spec);
      const profile = p.playerId ? storage.getPlayerProfile(p.playerId) : null;
      p.awakenedClass = profile?.awakenedClass || p.awakenedClass;
      p.weaponTrait = profile ? getEquippedWeaponTrait(profile) : p.weaponTrait;
      p.spec = {
        ...cleanSpec,
        awakenedClass: p.awakenedClass,
        weaponTrait: p.weaponTrait,
      };
      p.name = sanitizeText(cleanSpec.name, 22, p.name);
      const classHpMult = p.awakenedClass === "warden" ? 1.1 : 1.0;
      p.maxHealth = computeMaxHealth(cleanSpec.stats.health, p.cardHpMult * classHpMult);
      p.health = Math.min(p.maxHealth, p.health);
      p.dirty = true;
    });

    socket.on("ping-check", (ts: number, ack?: (t: number) => void) => {
      if (typeof ack === "function") ack(ts);
    });

    socket.on("player-state", (data: { room?: string; x?: number; y?: number; z?: number; facing?: number }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:pos`, 35, 1000)) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !p.alive) return;

      const now = Date.now();
      const dtSec = Math.max(0.016, Math.min(0.5, (now - p.lastPosAt) / 1000));
      p.lastPosAt = now;

      const nx = Number(data?.x);
      const ny = Number(data?.y);
      const nz = Number(data?.z);
      const nf = Number(data?.facing);
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;

      // Server-side speed & bounds validation (position-aware for Rule Domes)
      const clampedX = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, nx));
      const clampedZ = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, nz));
      const clampedY = Math.max(0, Math.min(35, ny));

      const posRule = getEffectiveRuleAt(room, p.x, p.z);
      const activeBrewId = p.activeBrew && now < p.activeBrew.expiresAt ? p.activeBrew.id : null;
      const brewSpd = activeBrewId === "haste" ? 1.14 : activeBrewId === "glitch-step" ? 1.12 : 1.0;
      const sprintMult = now < p.sprintUntil ? 1.08 : 1.0;
      const traitSpd = p.weaponTrait?.bonusStat === "speed" ? 1.05 : 1.0;
      const speedMult = (posRule?.speedMult || 1.0) * p.cardSpeedMult * brewSpd * sprintMult * traitSpd;
      const maxSpeed = (8 + p.spec.stats.speed * 0.2) * speedMult + 14; // allow dash impulse
      const dx = clampedX - p.x;
      const dz = clampedZ - p.z;
      const dist = Math.hypot(dx, dz);
      const maxDist = maxSpeed * dtSec;

      if (dist > maxDist && dist > 3.5) {
        const ratio = maxDist / dist;
        p.x += dx * ratio;
        p.z += dz * ratio;
      } else {
        p.x = clampedX;
        p.z = clampedZ;
      }
      const coverAdjusted = resolveCoverCollision(p.x, p.z);
      p.x = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, coverAdjusted.x));
      p.z = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, coverAdjusted.z));
      p.y = clampedY;
      if (Number.isFinite(nf)) p.facing = nf;
      p.dirty = true;
    });

    socket.on("combat-hit", (data: { targetId?: string; kind?: string; attackId?: string }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:hit`, 12, 1000)) return;
      const room = rooms.get(joinedRoomId);
      const attacker = room?.players.get(socket.id);
      const targetId = typeof data?.targetId === "string" ? data.targetId : "";
      const target = targetId ? room?.players.get(targetId) || room?.bots.get(targetId) : undefined;
      if (!room || !attacker || !target || !attacker.alive || !target.alive || attacker.id === target.id) return;

      const rawKind = data?.kind;
      const source: AttackSource =
        rawKind === "projectile" ? "projectile" : rawKind === "shockwave" || rawKind === "ability" ? "shockwave" : "melee";
      const attackId =
        typeof data?.attackId === "string" && data.attackId.trim()
          ? data.attackId.trim().slice(0, 64)
          : `${source}-${attacker.id}-${Date.now()}`;

      const now = Date.now();
      if (source === "shockwave") {
        if (attackId !== attacker.lastShockAttackId) {
          if (now - attacker.lastAbilityAt < 500) return;
          attacker.lastAbilityAt = now;
          attacker.lastShockAttackId = attackId;
        }
      } else if (source === "projectile") {
        if (attackId !== attacker.lastProjAttackId) {
          if (now - attacker.lastProjectileAt < 250) return;
          attacker.lastProjectileAt = now;
          attacker.lastProjAttackId = attackId;
        }
      } else {
        if (attackId !== attacker.lastMeleeAttackId) {
          if (now - attacker.lastMeleeAt < 180) return;
          attacker.lastMeleeAt = now;
          attacker.lastMeleeAttackId = attackId;
        }
      }

      // Position-aware & weapon-aware range check on server (+5% range if dropped weapon carries range trait)
      const atkRule = getEffectiveRuleAt(room, attacker.x, attacker.z);
      const dist = Math.hypot(target.x - attacker.x, target.z - attacker.z);
      const weapon = attacker.spec.weapon || "blade";
      const traitRangeMult = attacker.weaponTrait?.bonusStat === "range" ? 1.05 : 1.0;
      const meleeMax = (weapon === "blade" ? 4.4 : 3.8) * traitRangeMult;
      const maxRange =
        (source === "projectile" ? 28 * traitRangeMult : source === "shockwave" ? 6.5 * traitRangeMult : meleeMax) *
        (atkRule?.size || 1.0);
      if (dist > maxRange) return;

      resolveServerDamage(room, attacker, target, source, attackId, now, io);
    });

    // Server-authoritative Custom Skill casting (shared by real players and bots)
    socket.on("use-skill", (data: { slot?: number; skill?: Partial<CustomSkill> }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:skill`, 10, 2000)) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !p.alive || !data?.skill) return;
      const profile = p.playerId ? storage.getPlayerProfile(p.playerId) : null;
      executeUseSkill(room, p, Number(data.slot) || 0, data.skill, profile, Date.now(), io, socket);
    });

    socket.on("use-brew", (data: { brewId?: string }) => {
      if (!joinedRoomId) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !p.alive) return;
      const brewId = typeof data?.brewId === "string" ? (data.brewId.trim() as BrewId) : ("" as BrewId);
      executeUseBrew(room, p, brewId, Date.now(), io, socket);
    });

    socket.on("use-utility", (data: { kind?: "heal" | "emote" }) => {
      if (!joinedRoomId) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !p.alive) return;
      const kind = data?.kind === "emote" ? "emote" : "heal";
      executeUseUtility(room, p, kind, Date.now(), io);
    });

    socket.on("activate-dome", (data: { rule?: Record<string, unknown> }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:dome`, 1, 10_000)) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !p.alive) return;
      executeActivateDome(room, p, data?.rule || {}, Date.now(), io, socket);
    });

    socket.on("request-cards", () => {
      const room = joinedRoomId ? rooms.get(joinedRoomId) : undefined;
      const p = room?.players.get(socket.id);
      const count: 3 | 4 = p?.awakenedClass === "architect" ? 4 : 3;
      const cards = drawCardsForSession(socket.id, count);
      socket.emit("cards-offered", { cards });
    });

    socket.on("pick-card", (data: { cardId?: string }) => {
      if (!joinedRoomId) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p) return;
      const offer = pendingCardOffers.get(socket.id) || (p.sessionId ? pendingCardOffers.get(p.sessionId) : undefined) || [];
      const byId = typeof data?.cardId === "string" ? issuedCardsById.get(data.cardId) : undefined;
      const card = offer.find((c) => c.id === data?.cardId) || byId || offer[0];
      if (!card) return;
      pendingCardOffers.delete(socket.id);
      if (p.sessionId) pendingCardOffers.delete(p.sessionId);
      applyRuleCardToFighter(room, p, card, socket);
    });

    socket.on("propose-rule", (data: { rule?: Record<string, unknown> }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:rule`, 2, 5000)) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !data?.rule) return;
      startRuleVote(room, p, data.rule, Date.now(), io);
    });

    socket.on("cast-rule-vote", (data: { approve?: boolean }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:vote`, 4, 2000)) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || p.isBot || !room.activeVote) return;
      castVoteOnRoom(room, socket.id, false, Boolean(data?.approve), Date.now(), io);
    });

    socket.on("disconnect", () => {
      socketEventBuckets.delete(`${socket.id}:pos`);
      socketEventBuckets.delete(`${socket.id}:hit`);
      socketEventBuckets.delete(`${socket.id}:rule`);
      socketEventBuckets.delete(`${socket.id}:vote`);
      socketEventBuckets.delete(`${socket.id}:dome`);
      socketEventBuckets.delete(`${socket.id}:skill`);
      pendingCardOffers.delete(socket.id);
      if (joinedRoomId) {
        const room = rooms.get(joinedRoomId);
        room?.players.delete(socket.id);
        socket.to(joinedRoomId).emit("player-left", { id: socket.id });
        if (joinedRoomId.startsWith("test-")) {
          rooms.delete(joinedRoomId);
        } else if (room) {
          reconcileRoomBots(room, io);
        }
      }
    });
  });

  // --- 20 Hz Per-Room Parity Simulation (Shared Pipelines, LoS Perception, Skills, Brews, Domes, Votes & Delta Sync) ---
  setInterval(() => {
    const now = Date.now();
    const dt = 0.05;
    for (const room of rooms.values()) {
      if (room.players.size === 0) continue;

      if (room.activeRule && now >= room.ruleExpiresAt) {
        room.activeRule = null;
        room.ruleDirty = true;
      }

      const prevDomeCount = room.domes.length;
      if (prevDomeCount > 0) {
        room.domes = room.domes.filter((d) => now < d.expiresAt);
        if (room.domes.length !== prevDomeCount) {
          room.domesDirty = true;
        }
      }

      // Advance active weighted World Rule Vote (real players 3x, bots 1x)
      if (room.activeVote) {
        const vote = room.activeVote;
        for (const [botId, entry] of vote.botVotesAt.entries()) {
          if (now >= entry.at && !vote.voters.has(botId)) {
            castVoteOnRoom(room, botId, true, entry.approve, now, io);
          }
        }
        if (room.activeVote && now >= room.activeVote.expiresAt) {
          resolveRuleVote(room, now, io);
        }
      }

      // Regenerate energy (+14/s, +40% Focus Brew), expire Brews & advance Summon Orbs for ALL alive fighters
      const allFighters = [...room.players.values(), ...room.bots.values()];
      for (const f of allFighters) {
        if (f.activeBrew && now >= f.activeBrew.expiresAt) {
          f.activeBrew = null;
        }
        const regenRate = f.activeBrew && f.activeBrew.id === "focus" ? 19.6 : 14;
        if (f.alive && f.energy < 100) {
          f.energy = Math.min(100, f.energy + regenRate * dt);
          f.dirty = true;
        }

        // Check Glitch Shard collection (real players only)
        if (!f.isBot && room.glitchShard.active && f.alive && !room.id.startsWith("test-")) {
          if (Math.hypot(f.x - room.glitchShard.x, f.z - room.glitchShard.z) < 1.65) {
            room.glitchShard.active = false;
            room.glitchShard.nextSpawnAt = now + 18_000;
            f.score += 150;
            f.dirty = true;
            if (f.playerId) {
              const progRes = grantServerXpAndProgress(f.playerId, 20, "glitches_or_skills", 1);
              if (progRes.stepUpdated || progRes.awakenedCompletedNow) {
                io.to(f.id).emit("awakening-progress", {
                  awakening: progRes.profile.awakening,
                  completedNow: progRes.awakenedCompletedNow,
                });
              }
              const shardLoot = rollLootDrop(f.playerId, "Glitch Shard Claim", "wave");
              if (shardLoot) {
                io.to(f.id).emit("loot-dropped", { drop: shardLoot.drop, profile: shardLoot.profile });
              } else if (progRes.stepUpdated || progRes.awakenedCompletedNow) {
                io.to(f.id).emit("player-profile-sync", { profile: progRes.profile });
              }
            }
            const randomTempSkill = clampCustomSkill(
              {
                ...STARTER_SKILLS[Math.floor(Math.random() * STARTER_SKILLS.length)],
                id: `glitch-${now.toString(36)}`,
                name: "Glitch Overdrive",
                element: SKILL_ELEMENTS[Math.floor(Math.random() * SKILL_ELEMENTS.length)],
                shape: SKILL_SHAPES[Math.floor(Math.random() * SKILL_SHAPES.length)],
                cooldown: 4,
                cost: 12,
                power: 7,
                range: 7,
                speed: 7,
              },
              "SYSTEM GLITCH",
            );
            io.to(room.id).emit("glitch-shard-claimed", {
              claimerId: f.id,
              claimerName: f.name,
              tempSkill: randomTempSkill,
              durationMs: 15_000,
              x: room.glitchShard.x,
              z: room.glitchShard.z,
            });
          }
        }

        // Advance Summon Orbs (requires Line of Sight)
        for (let i = f.summonOrbs.length - 1; i >= 0; i--) {
          const orb = f.summonOrbs[i];
          if (now >= orb.expiresAt || !f.alive) {
            f.summonOrbs.splice(i, 1);
            continue;
          }
          if (now - orb.lastFireAt >= 900) {
            const targets = allFighters.filter(
              (t) =>
                t.id !== f.id &&
                t.alive &&
                !t.isDummy &&
                !(t.isEcho && t.echoOwnerId === f.id) &&
                !(f.isEcho && (t.id === f.echoOwnerId || t.isEcho)),
            );
            let nearestT: ServerPlayer | null = null;
            let bestD = 2.5 + orb.skill.range * 1.1;
            for (const t of targets) {
              const d = Math.hypot(t.x - orb.x, t.z - orb.z);
              if (d <= bestD && hasLineOfSight(orb.x, orb.z, t.x, t.z)) {
                bestD = d;
                nearestT = t;
              }
            }
            if (nearestT) {
              orb.lastFireAt = now;
              const dist = Math.max(0.01, Math.hypot(nearestT.x - orb.x, nearestT.z - orb.z));
              const vx = ((nearestT.x - orb.x) / dist) * 16;
              const vz = ((nearestT.z - orb.z) / dist) * 16;
              const atkId = `orbproj-${orb.id}-${++room.botSeq}`;
              const proj: ServerProjectile = {
                id: atkId,
                attackId: atkId,
                ownerId: f.id,
                x: orb.x,
                y: 1.1,
                z: orb.z,
                vx,
                vz,
                el: orb.skill.element,
                source: "skill",
                skillPower: orb.skill.power,
                expiresAt: now + 900,
              };
              room.projectiles.push(proj);
              io.to(room.id).emit("bot-projectile", proj);
            }
          }
        }
      }

      if (!room.glitchShard.active && !room.id.startsWith("test-") && room.glitchShard.nextSpawnAt > 0 && now >= room.glitchShard.nextSpawnAt) {
        room.glitchShard.active = true;
        const pos = resolveCoverCollision((Math.random() - 0.5) * 20, (Math.random() - 0.5) * 20);
        room.glitchShard.x = Math.round(pos.x * 100) / 100;
        room.glitchShard.z = Math.round(pos.z * 100) / 100;
        io.to(room.id).emit("glitch-shard-spawn", {
          x: room.glitchShard.x,
          z: room.glitchShard.z,
        });
      }

      // Server-side Bot AI using identical player action pipeline, LoS perception, reaction times, panic/retreat & cover physics
      if (!room.id.startsWith("test-")) {
        const PERCEPTION_RADIUS = 22;
        for (const [botId, bot] of room.bots.entries()) {
          if (bot.isEcho && ((bot.echoExpiresAt && now >= bot.echoExpiresAt) || !bot.alive)) {
            room.bots.delete(botId);
            io.to(room.id).emit("player-left", { id: botId });
            continue;
          }
          if (!bot.alive) {
            if (bot.respawnAt > 0 && now >= bot.respawnAt) {
              bot.alive = true;
              bot.health = bot.maxHealth;
              bot.energy = 100;
              bot.hitsTakenThisLife = 0;
              bot.damageHistory = [];
              bot.telegraphPending = undefined;
              bot.lastSeenByTarget.clear();
              const rp = resolveCoverCollision((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 16);
              bot.x = rp.x;
              bot.z = rp.z;
              bot.y = 0;
              bot.invulnUntil = now + 1000;
              bot.dirty = true;
            }
            continue;
          }

          // Wave timer auto-draw Rule Card every ~45s in combat so bots also scale within bounded rules
          if (!bot.isEcho && !bot.isDummy && bot.archetype) {
            bot.waveTimer += dt;
            if (bot.waveTimer >= 45) {
              bot.waveTimer = 0;
              const cards = drawCardsForSession(bot.id, bot.awakenedClass === "architect" ? 4 : 3);
              const picked = pickBestCardForArchetype(cards, bot.archetype);
              applyRuleCardToFighter(room, bot, picked);
            }
          }

          const arch = bot.archetype || "chaser";
          const archCfg = BOT_ARCHETYPE_PROFILES[arch];
          const diffCfg = BOT_DIFFICULTY_PARAMS[bot.difficulty || "medium"];

          // Perception scan: strictly Line-of-Sight + distance bounded (no omniscient wallhack or cooldown reading)
          const potentialEnemies = allFighters.filter((t) => {
            if (!t.alive || t.id === bot.id || t.isDummy) return false;
            if (bot.isEcho) return t.id !== bot.echoOwnerId && !t.isEcho;
            if (t.isEcho && t.echoOwnerId === bot.id) return false;
            return true;
          });

          let target: ServerPlayer | null = null;
          let targetX = bot.x;
          let targetZ = bot.z;
          let hasDirectLos = false;
          let bestScore = Number.POSITIVE_INFINITY;

          for (const cand of potentialEnemies) {
            const d = Math.hypot(cand.x - bot.x, cand.z - bot.z);
            const los = d <= PERCEPTION_RADIUS && hasLineOfSight(bot.x, bot.z, cand.x, cand.z);
            if (los) {
              const prev = bot.lastSeenByTarget.get(cand.id);
              if (!prev) {
                const reactionMs =
                  diffCfg.reactionMinMs + Math.random() * (diffCfg.reactionMaxMs - diffCfg.reactionMinMs);
                bot.nextReactAt = Math.max(bot.nextReactAt, now + reactionMs);
              }
              bot.lastSeenByTarget.set(cand.id, { x: cand.x, z: cand.z, at: now });
            }
            const seen = bot.lastSeenByTarget.get(cand.id);
            if (!seen || now - seen.at > 4000) {
              if (seen) bot.lastSeenByTarget.delete(cand.id);
              continue;
            }
            const scoreDist = d + (los ? 0 : 8);
            if (scoreDist < bestScore) {
              bestScore = scoreDist;
              target = cand;
              targetX = los ? cand.x : seen.x;
              targetZ = los ? cand.z : seen.z;
              hasDirectLos = los;
            }
          }

          // Prune stale memories
          for (const [tid, mem] of bot.lastSeenByTarget.entries()) {
            if (now - mem.at > 4000) bot.lastSeenByTarget.delete(tid);
          }

          const bRule = getEffectiveRuleAt(room, bot.x, bot.z);
          const activeBrewId = bot.activeBrew && now < bot.activeBrew.expiresAt ? bot.activeBrew.id : null;
          const brewSpd = activeBrewId === "haste" ? 1.14 : activeBrewId === "glitch-step" ? 1.12 : 1.0;
          const sprintMult = now < bot.sprintUntil ? 1.08 : 1.0;
          const traitSpd = bot.weaponTrait?.bonusStat === "speed" ? 1.05 : 1.0;
          const speedMult = (bRule?.speedMult ?? 1.0) * bot.cardSpeedMult * brewSpd * sprintMult * traitSpd;
          // Exact same movement formula as Engine.ts & server validation
          const moveSpeed = (4.2 + bot.spec.stats.speed * 0.12) * speedMult;

          // Execute pending 0.3s telegraphed heavy attack
          if (bot.telegraphPending && now >= bot.telegraphPending.fireAt) {
            const pend = bot.telegraphPending;
            bot.telegraphPending = undefined;
            if (pend.kind === "projectile") {
              executeBasicWeaponAttack(room, bot, pend.targetX, pend.targetZ, now, io);
            } else {
              const atkId = `botshock-${bot.id}-${++room.botSeq}`;
              io.to(room.id).emit("bot-shockwave", { id: bot.id, x: bot.x, z: bot.z, el: bot.spec.power.element });
              for (const h of potentialEnemies) {
                if (
                  Math.hypot(h.x - bot.x, h.z - bot.z) <= 4.4 * (bRule?.size ?? 1.0) &&
                  hasLineOfSight(bot.x, bot.z, h.x, h.z)
                ) {
                  resolveServerDamage(room, bot, h, "shockwave", atkId, now, io);
                }
              }
            }
          }

          if (!target) {
            // Patrol smoothly toward arena center / cover perimeter
            const patrolAng = now * 0.00055 + bot.id.length;
            const px = Math.cos(patrolAng) * 7 - bot.x;
            const pz = Math.sin(patrolAng) * 7 - bot.z;
            const pd = Math.hypot(px, pz);
            if (pd > 0.6) {
              bot.x += (px / pd) * moveSpeed * 0.65 * dt;
              bot.z += (pz / pd) * moveSpeed * 0.65 * dt;
              bot.facing = Math.atan2(px, pz);
            }
            const resolved = resolveCoverCollision(
              Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, bot.x)),
              Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, bot.z)),
            );
            bot.x = resolved.x;
            bot.z = resolved.z;
            bot.dirty = true;
            continue;
          }

          // Periodic human-like imperfections (hesitation / strafe flip / aim drift)
          if (Math.random() < 0.03) {
            bot.strafeDir = Math.random() < 0.5 ? 1 : -1;
            bot.aimOffset = (Math.random() * 2 - 1) * diffCfg.aimErrorRad;
            if (now > bot.mistakeUntil && Math.random() < diffCfg.mistakeChance) {
              bot.mistakeUntil = now + 260 + Math.round(Math.random() * 320);
            }
          }

          const dx = targetX - bot.x;
          const dz = targetZ - bot.z;
          const dist = Math.max(0.001, Math.hypot(dx, dz));
          const nx = dx / dist;
          const nz = dz / dist;
          const hpFrac = bot.health / Math.max(1, bot.maxHealth);
          const isPanicking = !bot.isEcho && hpFrac <= archCfg.retreatHpFrac;

          // Update facing with subtle human aim offset
          const rawYaw = Math.atan2(dx, dz) + bot.aimOffset;
          bot.facing = rawYaw;

          // Movement & tactical spacing (or retreat when low HP)
          let moveX = 0;
          let moveZ = 0;
          if (now < bot.mistakeUntil) {
            // Brief human hesitation / slight sidestep
            moveX = -nz * bot.strafeDir * 0.4;
            moveZ = nx * bot.strafeDir * 0.4;
          } else if (isPanicking) {
            // Retreat away from threat while weaving toward cover
            moveX = -nx * 0.92 + -nz * bot.strafeDir * 0.38;
            moveZ = -nz * 0.92 + nx * bot.strafeDir * 0.38;
          } else if (dist > archCfg.preferredRange + 1.4) {
            moveX = nx * 0.9 + -nz * bot.strafeDir * 0.25;
            moveZ = nz * 0.9 + nx * bot.strafeDir * 0.25;
          } else if (dist < archCfg.preferredRange - 1.3 && archCfg.preferredRange > 3.5) {
            moveX = -nx * 0.78 + -nz * bot.strafeDir * 0.5;
            moveZ = -nz * 0.78 + nx * bot.strafeDir * 0.5;
          } else {
            // Strafe around target at preferred engagement range
            moveX = -nz * bot.strafeDir * 0.85;
            moveZ = nx * bot.strafeDir * 0.85;
          }

          const mLen = Math.hypot(moveX, moveZ);
          if (mLen > 0.01) {
            bot.x += (moveX / mLen) * moveSpeed * dt;
            bot.z += (moveZ / mLen) * moveSpeed * dt;
          }
          const resolved = resolveCoverCollision(
            Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, bot.x)),
            Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, bot.z)),
          );
          bot.x = resolved.x;
          bot.z = resolved.z;

          // Respect human reaction time before executing tactical decisions
          if (now >= bot.nextReactAt && now >= bot.mistakeUntil) {
            // 1. Propose World Rule if bot earned enough Rule Points and no vote active
            const ruleCost = getRuleProposeCost(bot.awakenedClass);
            if (!bot.isEcho && bot.rulePoints >= ruleCost && !room.activeVote && Math.random() < 0.04) {
              startRuleVote(room, bot, bot.domeRule as unknown as Record<string, unknown>, now, io);
            }

            // 2. Survival reactions at low HP: Heal utility, defensive Shield skill, or Brew
            if (isPanicking) {
              executeUseUtility(room, bot, "heal", now, io);
              const shieldSkill = bot.skills.find((s) => s.shape === "shield");
              if (shieldSkill) {
                executeUseSkill(room, bot, bot.skills.indexOf(shieldSkill), shieldSkill, null, now, io);
              }
              if (bot.botBrewId && bot.botBrewCharges > 0) {
                executeUseBrew(room, bot, bot.botBrewId, now, io);
              }
            }

            // 3. Support heal utility at mid HP
            if (arch === "support" && hpFrac < 0.75) {
              executeUseUtility(room, bot, "heal", now, io);
            }

            // 4. Deploy Rule Dome when charged to 100%
            if (!bot.isEcho && bot.domeCharge >= 100 && dist < 9.5 && bot.domeRule) {
              executeActivateDome(room, bot, bot.domeRule as unknown as Record<string, unknown>, now, io);
            }

            // 5. Pop offensive Brew when engaging close
            if (bot.botBrewId && bot.botBrewCharges > 0 && hasDirectLos && dist < 11 && !bot.activeBrew) {
              executeUseBrew(room, bot, bot.botBrewId, now, io);
            }

            // 6. Cast bounded Skill Forge custom skills (exact energy & cooldown check via executeUseSkill)
            if (hasDirectLos && Math.random() < diffCfg.skillUseProb) {
              for (let sIdx = 0; sIdx < bot.skills.length; sIdx++) {
                const sk = bot.skills[sIdx];
                const skRange = (2.5 + sk.range * 1.1) * (bRule?.size ?? 1.0);
                const shouldCast =
                  sk.shape === "shield"
                    ? hpFrac < 0.7
                    : sk.shape === "summon-orb"
                      ? dist <= 13
                      : sk.shape === "dash"
                        ? dist > 4 && dist <= 11
                        : dist <= skRange;
                if (shouldCast && executeUseSkill(room, bot, sIdx, sk, null, now, io)) {
                  break;
                }
              }
            }

            // 7. Weapon basic attack or 0.3s telegraphed shockwave
            if (hasDirectLos) {
              const weapon = bot.spec.weapon || "blade";
              const isRangedWeapon = weapon === "bow" || weapon === "staff";
              if (arch === "tank" && !bot.telegraphPending && dist < 3.9 * (bRule?.size ?? 1.0) && now - bot.lastAbilityAt >= 1500) {
                bot.lastAbilityAt = now;
                bot.telegraphPending = { kind: "shockwave", targetX: bot.x, targetZ: bot.z, fireAt: now + 300 };
                io.to(room.id).emit("bot-telegraph", {
                  botId: bot.id,
                  kind: "shockwave",
                  x: bot.x,
                  z: bot.z,
                  el: bot.spec.power.element,
                  radius: 4.4 * (bRule?.size ?? 1.0),
                  durationMs: 300,
                });
              } else if (isRangedWeapon) {
                const maxFireRange = weapon === "bow" ? 17 : 13.5;
                if (dist <= maxFireRange) {
                  const errX = target.x + Math.sin(rawYaw) * 0.45 - Math.sin(Math.atan2(dx, dz)) * 0.45;
                  const errZ = target.z + Math.cos(rawYaw) * 0.45 - Math.cos(Math.atan2(dx, dz)) * 0.45;
                  if (arch === "shooter" && !bot.telegraphPending && now - bot.lastProjectileAt >= 1200) {
                    bot.telegraphPending = { kind: "projectile", targetX: errX, targetZ: errZ, fireAt: now + 300 };
                    io.to(room.id).emit("bot-telegraph", {
                      botId: bot.id,
                      kind: "projectile",
                      x: bot.x,
                      z: bot.z,
                      targetX: errX,
                      targetZ: errZ,
                      el: bot.spec.power.element,
                      durationMs: 300,
                    });
                  } else if (!bot.telegraphPending) {
                    executeBasicWeaponAttack(room, bot, errX, errZ, now, io);
                  }
                }
              } else if (dist <= 3.0 * (bRule?.size ?? 1.0)) {
                executeBasicWeaponAttack(room, bot, target.x, target.z, now, io);
              }
            }
          }

          bot.dirty = true;
        }

        // Advance server projectiles & resolve hits (cover pillars block projectiles; bots fight all valid opponents)
        for (let i = room.projectiles.length - 1; i >= 0; i--) {
          const pr = room.projectiles[i];
          const prevX = pr.x;
          const prevZ = pr.z;
          pr.x += pr.vx * dt;
          pr.z += pr.vz * dt;
          if (
            now >= pr.expiresAt ||
            Math.abs(pr.x) > ARENA_BOUND + 1 ||
            Math.abs(pr.z) > ARENA_BOUND + 1 ||
            !hasLineOfSight(prevX, prevZ, pr.x, pr.z)
          ) {
            room.projectiles.splice(i, 1);
            continue;
          }
          const owner = room.bots.get(pr.ownerId) || room.players.get(pr.ownerId);
          if (!owner) {
            room.projectiles.splice(i, 1);
            continue;
          }
          const projTargets = allFighters.filter(
            (t) =>
              t.alive &&
              !t.isDummy &&
              t.id !== owner.id &&
              !(t.isEcho && t.echoOwnerId === owner.id) &&
              !(owner.isEcho && (t.id === owner.echoOwnerId || t.isEcho)),
          );
          let hit = false;
          for (const h of projTargets) {
            if (Math.hypot(h.x - pr.x, h.z - pr.z) < 1.15) {
              resolveServerDamage(room, owner, h, pr.source || "projectile", pr.attackId, now, io, pr.skillPower, pr.el);
              hit = true;
              break;
            }
          }
          if (hit) room.projectiles.splice(i, 1);
        }
      }

      const deltas: Array<Record<string, unknown>> = [];
      for (const p of [...room.players.values(), ...room.bots.values()]) {
        if (!p.alive && p.respawnAt > 0 && now >= p.respawnAt) {
          p.alive = true;
          p.health = p.maxHealth;
          p.energy = 100;
          p.hitsTakenThisLife = 0;
          p.damageHistory = [];
          p.invulnUntil = now + 800;
          if (!p.isDummy) {
            const rp = resolveCoverCollision((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
            p.x = rp.x;
            p.z = rp.z;
          }
          p.y = 0;
          p.dirty = true;
        }
        if (p.dirty) {
          deltas.push({
            id: p.id,
            x: Math.round(p.x * 100) / 100,
            y: Math.round(p.y * 100) / 100,
            z: Math.round(p.z * 100) / 100,
            facing: Math.round(p.facing * 100) / 100,
            health: p.health,
            maxHealth: p.maxHealth,
            energy: Math.round(p.energy),
            score: p.score,
            level: p.level,
            alive: p.alive,
            spec: p.isBot ? undefined : p.spec,
            isBot: Boolean(p.isBot),
            isDummy: Boolean(p.isDummy),
            isEcho: Boolean(p.isEcho),
            archetype: p.archetype,
            difficulty: p.difficulty,
          });
          p.dirty = false;
        }
      }

      if (deltas.length > 0 || room.ruleDirty || room.domesDirty) {
        io.to(room.id).emit("room-delta", {
          deltas,
          activeRule: room.ruleDirty ? room.activeRule : undefined,
          ruleTimer: room.activeRule ? Math.max(0, Math.ceil((room.ruleExpiresAt - now) / 1000)) : 0,
          domes: room.domesDirty ? room.domes : undefined,
        });
        room.ruleDirty = false;
        room.domesDirty = false;
      }
    }
  }, 50);

  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    // Serve a clean HMR-disabled /@vite/client shim so Cloud Run preview never attempts an unused Vite HMR WebSocket
    app.get("/@vite/client", (_, res) => {
      res.type("application/javascript").send(`
const sheets = new Map();
export function updateStyle(id, content) {
  let el = sheets.get(id);
  if (!el) {
    el = document.createElement("style");
    el.setAttribute("type", "text/css");
    el.setAttribute("data-vite-dev-id", id);
    el.textContent = content;
    document.head.appendChild(el);
    sheets.set(id, el);
  } else {
    el.textContent = content;
  }
}
export function removeStyle(id) {
  const el = sheets.get(id);
  if (el) { el.remove(); sheets.delete(id); }
}
export function createHotContext() {
  return { data: {}, accept() {}, prune() {}, dispose() {}, decline() {}, invalidate() {}, on() {}, off() {}, send() {} };
}
export function injectQuery(url, q) {
  if (!url || (url[0] !== "." && url[0] !== "/")) return url;
  const pathname = url.replace(/[?#].*$/, "");
  const u = new URL(url, "http://vite.dev");
  return pathname + "?" + q + (u.search ? "&" + u.search.slice(1) : "") + (u.hash || "");
}
export class ErrorOverlay extends HTMLElement {}
`);
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(join(__dirname, "dist")));
    app.get("/{*splat}", (_, res) => {
      res.sendFile(join(__dirname, "dist", "index.html"));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`[CHARAVERSE] Server running on http://0.0.0.0:${port}`);
  });
}

startServer();
