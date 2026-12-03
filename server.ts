import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import crypto from "crypto";
import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from "@google/genai";
import {
  JsonFileStorage,
  type StorageAdapter,
  type StoredCharacterBuild,
  type StoredModPack,
  type StoredRuleMod,
} from "./server/storage.ts";
import {
  IFRAME_MS,
  MAX_DPS_HP_FRAC,
  MAX_HIT_HP_FRAC,
  computeBaseDamage,
  computeCombinedMultiplier,
  computeComboMultiplier,
  computeMaxHealth,
  type AttackSource,
  type CombatHitDebug,
} from "./src/types/combat.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";

const storage: StorageAdapter = new JsonFileStorage(join(__dirname, "data"));

let sharedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!sharedGeminiClient) {
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return sharedGeminiClient;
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

// --- Sliding-Window Rate Limiter ---
const apiRateBuckets = new Map<string, number[]>();
const aiRateBuckets = new Map<string, number[]>();
const aiCharCache = new Map<string, Record<string, unknown>>();
const aiRuleCache = new Map<string, StoredRuleMod>();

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

function drawThreeCardsForSession(sessionKey: string): ServerRuleCard[] {
  const pool = [...CARD_TEMPLATES].sort(() => Math.random() - 0.5).slice(0, 3);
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

interface ServerPlayer {
  id: string;
  name: string;
  spec: StoredCharacterBuild;
  x: number;
  y: number;
  z: number;
  facing: number;
  health: number;
  maxHealth: number;
  score: number;
  kills: number;
  alive: boolean;
  respawnAt: number;
  lastPosAt: number;
  lastMeleeAt: number;
  lastAbilityAt: number;
  lastProjectileAt: number;
  lastDomeAt: number;
  lastMeleeAttackId?: string;
  lastShockAttackId?: string;
  lastProjAttackId?: string;
  invulnUntil: number;
  hitAttackIds: Map<string, number>;
  damageHistory: Array<{ at: number; amount: number }>;
  comboCount: number;
  lastKillAt: number;
  cardDmgMult: number;
  cardSpeedMult: number;
  cardHpMult: number;
  sessionId?: string;
  isBot?: boolean;
  isDummy?: boolean;
  botType?: "chaser" | "shooter" | "tank";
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
  el: "fire" | "ice" | "gravity";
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

function createServerBot(roomId: string, idx: number, total: number): ServerPlayer {
  const botTypes: Array<"chaser" | "shooter" | "tank"> = ["chaser", "shooter", "tank"];
  const bType = botTypes[idx % botTypes.length];
  const spec: StoredCharacterBuild = {
    id: `${roomId}-bot-${idx}`,
    name: `${bType.toUpperCase()} #${idx + 1}`,
    creator: "Colony AI",
    headGear: idx % 2 === 0 ? "visor" : "crown",
    bodyArmor: bType === "tank" ? "mech" : "slim",
    primaryColor: bType === "tank" ? "#b86bff" : bType === "shooter" ? "#4cd2ff" : "#ff5a2c",
    auraColor: bType === "tank" ? "#d4a8ff" : bType === "shooter" ? "#7defff" : "#ff7a33",
    stats: {
      speed: bType === "tank" ? 25 : bType === "shooter" ? 38 : 42,
      health: bType === "tank" ? 50 : 35,
      power: 28,
    },
    power: {
      trigger: bType === "tank" ? "ON_JUMP" : "ON_ATTACK",
      element: bType === "tank" ? "gravity" : bType === "shooter" ? "fire" : "ice",
    },
  };
  const maxHp = computeMaxHealth(spec.stats.health, 1);
  const angle = (idx / Math.max(1, total)) * Math.PI * 2;
  return {
    id: spec.id,
    name: spec.name,
    spec,
    x: Math.round(Math.cos(angle) * 9 * 100) / 100,
    y: 0,
    z: Math.round(Math.sin(angle) * 9 * 100) / 100,
    facing: 0,
    health: maxHp,
    maxHealth: maxHp,
    score: 0,
    kills: 0,
    alive: true,
    respawnAt: 0,
    lastPosAt: Date.now(),
    lastMeleeAt: 0,
    lastAbilityAt: 0,
    lastProjectileAt: 0,
    lastDomeAt: 0,
    invulnUntil: 0,
    hitAttackIds: new Map(),
    damageHistory: [],
    comboCount: 0,
    lastKillAt: 0,
    cardDmgMult: 1,
    cardSpeedMult: 1,
    cardHpMult: 1,
    isBot: true,
    isDummy: false,
    botType: bType,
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
      primaryColor: "#6b7280",
      auraColor: "#9ca3af",
      stats: { speed: 15, health: 45, power: 30 },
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
      health: 180,
      maxHealth: 180,
      score: 0,
      kills: 0,
      alive: true,
      respawnAt: 0,
      lastPosAt: Date.now(),
      lastMeleeAt: 0,
      lastAbilityAt: 0,
      lastProjectileAt: 0,
      lastDomeAt: 0,
      invulnUntil: 0,
      hitAttackIds: new Map(),
      damageHistory: [],
      comboCount: 0,
      lastKillAt: 0,
      cardDmgMult: 1,
      cardSpeedMult: 1,
      cardHpMult: 1,
      isBot: true,
      isDummy: true,
      botType: "tank",
      dirty: false,
    });
  }
  return map;
}

function reconcileRoomBots(room: ServerRoom, io?: Server) {
  if (room.id.startsWith("test-")) {
    if (room.bots.size === 0) {
      room.bots = createTestDummies(room.id);
    }
    return;
  }
  if (!room.id.startsWith("colony-")) return;
  const desiredBots = Math.max(3, Math.min(8, MAX_ROOM_PLAYERS - room.players.size));
  const currentIds = Array.from(room.bots.keys());
  if (currentIds.length < desiredBots) {
    for (let i = 0; i < desiredBots && room.bots.size < desiredBots; i++) {
      const id = `${room.id}-bot-${i}`;
      if (!room.bots.has(id)) {
        const bot = createServerBot(room.id, i, desiredBots);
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
        });
      }
    }
  } else if (currentIds.length > desiredBots) {
    for (let i = currentIds.length - 1; i >= 0 && room.bots.size > desiredBots; i--) {
      const remId = currentIds[i];
      room.bots.delete(remId);
      io?.to(room.id).emit("player-left", { id: remId });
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
    };
    reconcileRoomBots(r);
    rooms.set(roomId, r);
  }
  return r;
}

function resolveServerDamage(
  room: ServerRoom,
  attacker: ServerPlayer,
  target: ServerPlayer,
  source: AttackSource,
  attackId: string,
  now: number,
  io: Server,
): boolean {
  if (!attacker.alive || !target.alive || attacker.id === target.id) return false;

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

  const baseDamage = computeBaseDamage(source, attacker.spec.stats.power);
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

  const scaledDamage = Math.max(1, Math.round(baseDamage * clampedCombined));
  const perHitCap = Math.max(1, Math.floor(target.maxHealth * MAX_HIT_HP_FRAC));

  // Cap total damage taken per second (rolling 1000ms window)
  target.damageHistory = target.damageHistory.filter((entry) => now - entry.at < 1000);
  const dmgLastSecond = target.damageHistory.reduce((acc, entry) => acc + entry.amount, 0);
  const perSecCap = Math.max(1, Math.floor(target.maxHealth * MAX_DPS_HP_FRAC));
  const secBudget = Math.max(0, perSecCap - dmgLastSecond);

  const finalDamage = Math.max(0, Math.min(scaledDamage, perHitCap, secBudget));
  if (finalDamage <= 0) return false;

  let cappedBy: CombatHitDebug["cappedBy"] = null;
  if (finalDamage < scaledDamage) {
    cappedBy = secBudget <= perHitCap && finalDamage === secBudget ? "per_sec_cap" : "35pct_cap";
  }

  const hpBefore = target.health;
  target.health = Math.max(0, target.health - finalDamage);
  const hpAfter = target.health;
  target.invulnUntil = now + IFRAME_MS;
  target.damageHistory.push({ at: now, amount: finalDamage });
  target.dirty = true;

  const hitDebug: CombatHitDebug = {
    attackId,
    attackerId: attacker.id,
    attackerName: attacker.name,
    targetId: target.id,
    targetName: target.name,
    source,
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
    cappedBy,
    iFramesMs: IFRAME_MS,
    at: now,
  };
  io.to(room.id).emit("combat-hit-resolved", hitDebug);

  if (target.health <= 0) {
    target.health = 0;
    target.alive = false;
    target.respawnAt = now + 4000;
    if (!target.isDummy) {
      attacker.score += 50;
      attacker.kills += 1;
      attacker.comboCount = Math.min(4, attacker.comboCount + 1);
      attacker.lastKillAt = now;
      attacker.dirty = true;
    }

    io.to(room.id).emit("player-eliminated", {
      targetId: target.id,
      attackerId: attacker.id,
      attackerName: attacker.name,
      targetName: target.name,
      damage: finalDamage,
      isDummy: Boolean(target.isDummy),
    });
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
      .map((r) => ({
        id: r.id,
        name: r.label,
        humans: r.players.size,
        bots: Math.max(0, MAX_ROOM_PLAYERS - r.players.size),
        maxPlayers: MAX_ROOM_PLAYERS,
        activeRule: r.activeRule?.name || null,
      }));
    res.json(list);
  });

  app.post("/api/rooms/quick-join", (_, res) => {
    const id = findQuickJoinRoomId();
    const room = getOrCreateRoom(id);
    res.json({
      id: room.id,
      name: room.label,
      humans: room.players.size,
      bots: Math.max(0, MAX_ROOM_PLAYERS - room.players.size),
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
      trendingPacks: packs,
      top10Rules: rules.slice(0, 10),
    });
  });

  // --- Daily Rule & Leaderboard ---
  app.get("/api/daily-rule", (_, res) => {
    res.json(getDailyRuleData());
  });

  app.post("/api/daily-rule/score", (req, res) => {
    const { ruleId, playerId, name, kills } = req.body || {};
    if (!ruleId || !playerId) return res.status(400).json({ error: "Missing ruleId or playerId" });
    const dayKey = new Date().toISOString().slice(0, 10);
    const delta = Math.max(1, Math.min(20, Math.round(Number(kills) || 1)));
    storage.recordDailyKill(dayKey, String(ruleId), String(playerId).slice(0, 48), sanitizeText(name, 20, "Runner"), delta);
    res.json({ leaderboard: storage.getDailyLeaderboard(dayKey, String(ruleId)) });
  });

  // --- Rule Cards Draw & Pick (Server-Generated, Budget-Validated) ---
  app.post("/api/cards/draw", (req, res) => {
    const key = getClientKey(req);
    const cards = drawThreeCardsForSession(key);
    res.json({ cards });
  });

  app.post("/api/cards/pick", (req, res) => {
    const key = getClientKey(req);
    const offer = pendingCardOffers.get(key) || [];
    const cardId = typeof req.body?.cardId === "string" ? req.body.cardId : "";
    const picked = offer.find((c) => c.id === cardId) || offer[0];
    if (!picked) {
      const fallback = drawThreeCardsForSession(key)[0];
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
      targetType: targetType === "rule" || targetType === "pack" || targetType === "creator" ? targetType : "build",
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
    res.json({
      analytics: storage.getAnalyticsSummary(),
      moderationQueue: storage.getModerationQueue(),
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
      const ai = getGeminiClient();
      if (!ai) {
        const fb = keywordRuleFallback(rawPrompt);
        aiRuleCache.set(cacheKey, fb);
        return res.json({ rule: fb, fallbackUsed: true });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `Convert this game world rule idea (may be in any language including English, Spanish, French, Portuguese, Arabic, Nigerian Pidgin, etc.) into bounded JSON arena physics parameters (never output code). Keep a concise creative name in the prompt's language or clean ASCII/Unicode. Prompt: "${rawPrompt.slice(0, 160)}"`,
          config: {
            abortSignal: controller.signal,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            systemInstruction:
              "You accept prompts in any language and output strictly bounded arena rule JSON. Numeric bounds: gravity (0.1 to 2.0), speedMult (0.5 to 3.0), damageMult (0.5 to 3.0), jumpMult (0.5 to 3.0), size (0.5 to 2.0), projectileSpeed (0.3 to 2.0), chaos (0 to 100), lighting ('neon'|'dusk'|'void'|'glitch').",
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                gravity: { type: Type.NUMBER },
                speedMult: { type: Type.NUMBER },
                damageMult: { type: Type.NUMBER },
                jumpMult: { type: Type.NUMBER },
                size: { type: Type.NUMBER },
                projectileSpeed: { type: Type.NUMBER },
                lighting: { type: Type.STRING },
                chaos: { type: Type.INTEGER },
              },
            },
          },
        });

        const text = response.text;
        if (!text) throw new Error("Empty model response");

        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Invalid schema");
        }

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
      const ai = getGeminiClient();
      if (!ai) {
        return res.json(localFallback(prompt));
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const response: GenerateContentResponse = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `Create a game character spec based on this description (accepts any language: English, Spanish, French, Portuguese, Arabic, Nigerian Pidgin, etc.): "${prompt.slice(0, 160)}". Return strict JSON matching the required schema.`,
          config: {
            abortSignal: controller.signal,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                headGear: { type: Type.STRING, description: "Must be exactly one of: standard, visor, crown, hood" },
                bodyArmor: { type: Type.STRING, description: "Must be exactly one of: slim, mech, rogue" },
                primaryColor: { type: Type.STRING, description: "Hex color code e.g. #22d3ee" },
                aura: { type: Type.STRING, description: "Hex color code e.g. #22d3ee" },
                stats: {
                  type: Type.OBJECT,
                  properties: {
                    speed: { type: Type.INTEGER },
                    health: { type: Type.INTEGER },
                    power: { type: Type.INTEGER },
                  },
                },
                power: {
                  type: Type.OBJECT,
                  properties: {
                    trigger: { type: Type.STRING, description: "Must be exactly one of: ON_DASH, ON_JUMP, ON_ATTACK" },
                    element: { type: Type.STRING, description: "Must be exactly one of: fire, ice, gravity" },
                  },
                },
              },
            },
          },
        });

        const text = response.text;
        if (!text) throw new Error("Empty model response");

        const parsed = JSON.parse(text);
        const validHeads = ["standard", "visor", "crown", "hood"];
        const headGear = validHeads.includes(parsed.headGear) ? parsed.headGear : "visor";
        const validArmors = ["slim", "mech", "rogue"];
        const bodyArmor = validArmors.includes(parsed.bodyArmor) ? parsed.bodyArmor : "slim";
        const validTriggers = ["ON_DASH", "ON_JUMP", "ON_ATTACK"];
        const trigger = validTriggers.includes(parsed.power?.trigger) ? parsed.power.trigger : "ON_DASH";
        const validElements = ["fire", "ice", "gravity"];
        const element = validElements.includes(parsed.power?.element) ? parsed.power.element : "fire";

        let speed = Number(parsed.stats?.speed) || 35;
        let health = Number(parsed.stats?.health) || 35;
        let power = Number(parsed.stats?.power) || 30;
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

    socket.on("join-room", (payload: { room?: string; spec?: Record<string, unknown>; name?: string; sessionId?: string }) => {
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

      const cleanSpec = validateAndClampBuild(payload?.spec || {});
      const playerName = sanitizeText(payload?.name || cleanSpec.name, 22, "Runner");
      const maxHp = computeMaxHealth(cleanSpec.stats.health, 1);
      const p: ServerPlayer = {
        id: socket.id,
        name: playerName,
        spec: cleanSpec,
        x: (Math.random() - 0.5) * 6,
        y: 0,
        z: 5,
        facing: 0,
        health: maxHp,
        maxHealth: maxHp,
        score: 0,
        kills: 0,
        alive: true,
        respawnAt: 0,
        lastPosAt: Date.now(),
        lastMeleeAt: 0,
        lastAbilityAt: 0,
        lastProjectileAt: 0,
        lastDomeAt: 0,
        invulnUntil: 0,
        hitAttackIds: new Map(),
        damageHistory: [],
        comboCount: 0,
        lastKillAt: 0,
        cardDmgMult: 1,
        cardSpeedMult: 1,
        cardHpMult: 1,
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
          score: pl.score,
          alive: pl.alive,
          isBot: Boolean(pl.isBot),
          isDummy: Boolean(pl.isDummy),
          botType: pl.botType,
        })),
        activeRule: room.activeRule,
        ruleTimer: room.activeRule ? Math.max(0, Math.ceil((room.ruleExpiresAt - Date.now()) / 1000)) : 0,
        domes: room.domes.filter((d) => Date.now() < d.expiresAt),
      });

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
      p.spec = cleanSpec;
      p.name = sanitizeText(cleanSpec.name, 22, p.name);
      p.maxHealth = computeMaxHealth(cleanSpec.stats.health, p.cardHpMult);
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
      const speedMult = (posRule?.speedMult || 1.0) * p.cardSpeedMult;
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

      // Position-aware range check on server
      const atkRule = getEffectiveRuleAt(room, attacker.x, attacker.z);
      const dist = Math.hypot(target.x - attacker.x, target.z - attacker.z);
      const maxRange = (source === "projectile" ? 28 : source === "shockwave" ? 6.5 : 4.2) * (atkRule?.size || 1.0);
      if (dist > maxRange) return;

      resolveServerDamage(room, attacker, target, source, attackId, now, io);
    });

    socket.on("activate-dome", (data: { rule?: Record<string, unknown> }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:dome`, 1, 10_000)) return;
      const room = rooms.get(joinedRoomId);
      const p = room?.players.get(socket.id);
      if (!room || !p || !p.alive) return;

      const now = Date.now();
      if (now - p.lastDomeAt < 10_000) return;
      p.lastDomeAt = now;

      const clampedRule = validateAndClampRule(data?.rule || {}, `${p.name} Dome`);
      const dome: ServerDome = {
        id: `dome-${socket.id.slice(0, 5)}-${now.toString(36)}`,
        ownerId: p.id,
        ownerName: p.name,
        x: Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, p.x)),
        y: Math.max(0, Math.min(12, p.y)),
        z: Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, p.z)),
        radius: DOME_RADIUS,
        rule: clampedRule,
        expiresAt: now + DOME_DURATION_MS,
      };
      // Replace any expired domes or previous dome by same owner
      room.domes = room.domes.filter((d) => d.expiresAt > now && d.ownerId !== p.id);
      room.domes.push(dome);
      room.domesDirty = true;

      io.to(joinedRoomId).emit("dome-activated", dome);
    });

    socket.on("request-cards", () => {
      const cards = drawThreeCardsForSession(socket.id);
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

      const applyStat = (stat: CardStat, multDelta: number) => {
        if (stat === "damage") p.cardDmgMult = Math.max(0.5, Math.min(2.2, p.cardDmgMult * multDelta));
        if (stat === "speed") p.cardSpeedMult = Math.max(0.5, Math.min(2.0, p.cardSpeedMult * multDelta));
        if (stat === "health") {
          p.cardHpMult = Math.max(0.5, Math.min(2.2, p.cardHpMult * multDelta));
          p.maxHealth = computeMaxHealth(p.spec.stats.health, p.cardHpMult);
          p.health = Math.min(p.maxHealth, Math.max(15, Math.round(p.health * multDelta)));
          p.dirty = true;
        }
      };
      applyStat(card.buff.stat, 1 + card.buff.pct / 100);
      applyStat(card.drawback.stat, 1 - card.drawback.pct / 100);
      socket.emit("card-confirmed", { card, maxHealth: p.maxHealth, health: p.health });
    });

    socket.on("propose-rule", (data: { rule?: Record<string, unknown> }) => {
      if (!joinedRoomId) return;
      if (!checkRateLimit(socketEventBuckets, `${socket.id}:rule`, 2, 5000)) return;
      const room = rooms.get(joinedRoomId);
      if (!room || !data?.rule) return;

      const clamped = validateAndClampRule(data.rule);
      room.activeRule = clamped;
      room.ruleExpiresAt = Date.now() + 25_000;
      room.ruleDirty = true;
      storage.incrementRuleVotes(clamped.id);

      io.to(joinedRoomId).emit("rule-activated", {
        rule: clamped,
        byName: room.players.get(socket.id)?.name || "Player",
        durationSec: 25,
      });
    });

    socket.on("disconnect", () => {
      socketEventBuckets.delete(`${socket.id}:pos`);
      socketEventBuckets.delete(`${socket.id}:hit`);
      socketEventBuckets.delete(`${socket.id}:rule`);
      socketEventBuckets.delete(`${socket.id}:dome`);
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

  // --- 20 Hz Per-Room Bot Simulation & Delta Sync Loop ---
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

      // Server-side Bot AI & Projectile Simulation (Colony rooms)
      const aliveHumans = Array.from(room.players.values()).filter((pl) => pl.alive);
      if (!room.id.startsWith("test-")) {
        for (const bot of room.bots.values()) {
          if (!bot.alive) {
            if (bot.respawnAt > 0 && now >= bot.respawnAt) {
              bot.alive = true;
              bot.health = bot.maxHealth;
              bot.x = (Math.random() - 0.5) * 14;
              bot.z = (Math.random() - 0.5) * 14;
              bot.y = 0;
              bot.invulnUntil = now + 1000;
              bot.dirty = true;
            }
            continue;
          }
          if (aliveHumans.length === 0) continue;
          let nearest = aliveHumans[0];
          let minD = Math.hypot(nearest.x - bot.x, nearest.z - bot.z);
          for (let i = 1; i < aliveHumans.length; i++) {
            const d = Math.hypot(aliveHumans[i].x - bot.x, aliveHumans[i].z - bot.z);
            if (d < minD) {
              minD = d;
              nearest = aliveHumans[i];
            }
          }
          const dx = nearest.x - bot.x;
          const dz = nearest.z - bot.z;
          const dist = Math.max(0.001, minD);
          const nx = dx / dist;
          const nz = dz / dist;
          const bRule = getEffectiveRuleAt(room, bot.x, bot.z);
          const spd = (bot.botType === "tank" ? 2.5 : bot.botType === "shooter" ? 3.2 : 3.9) * (bRule?.speedMult ?? 1.0);

          if (bot.botType === "shooter") {
            if (dist > 7.5) {
              bot.x += nx * spd * dt;
              bot.z += nz * spd * dt;
            } else if (dist < 4.5) {
              bot.x -= nx * spd * 0.8 * dt;
              bot.z -= nz * spd * 0.8 * dt;
            }
            if (dist < 14 && now - bot.lastProjectileAt >= 2400) {
              bot.lastProjectileAt = now;
              const pSpeed = 13 * (bRule?.projectileSpeed ?? 1.0);
              const atkId = `botproj-${bot.id}-${++room.botSeq}`;
              const proj: ServerProjectile = {
                id: atkId,
                attackId: atkId,
                ownerId: bot.id,
                x: bot.x + nx * 0.8,
                y: 0.9,
                z: bot.z + nz * 0.8,
                vx: nx * pSpeed,
                vz: nz * pSpeed,
                el: bot.spec.power.element,
                expiresAt: now + 1400,
              };
              room.projectiles.push(proj);
              io.to(room.id).emit("bot-projectile", proj);
            }
          } else if (bot.botType === "tank") {
            bot.x += nx * spd * dt;
            bot.z += nz * spd * dt;
            if (dist < 3.8 * (bRule?.size ?? 1.0) && now - bot.lastAbilityAt >= 2600) {
              bot.lastAbilityAt = now;
              const atkId = `botshock-${bot.id}-${++room.botSeq}`;
              io.to(room.id).emit("bot-shockwave", { id: bot.id, x: bot.x, z: bot.z, el: bot.spec.power.element });
              for (const h of aliveHumans) {
                if (Math.hypot(h.x - bot.x, h.z - bot.z) <= 4.4 * (bRule?.size ?? 1.0)) {
                  resolveServerDamage(room, bot, h, "shockwave", atkId, now, io);
                }
              }
            }
          } else {
            bot.x += nx * spd * dt;
            bot.z += nz * spd * dt;
            if (dist < 2.2 * (bRule?.size ?? 1.0) && now - bot.lastMeleeAt >= 1200) {
              bot.lastMeleeAt = now;
              const atkId = `botmelee-${bot.id}-${++room.botSeq}`;
              resolveServerDamage(room, bot, nearest, "melee", atkId, now, io);
            }
          }

          bot.x = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, bot.x));
          bot.z = Math.max(-ARENA_BOUND, Math.min(ARENA_BOUND, bot.z));
          bot.facing = Math.atan2(dx, dz);
          bot.dirty = true;
        }

        // Advance server projectiles & resolve hits
        for (let i = room.projectiles.length - 1; i >= 0; i--) {
          const pr = room.projectiles[i];
          pr.x += pr.vx * dt;
          pr.z += pr.vz * dt;
          if (now >= pr.expiresAt || Math.abs(pr.x) > ARENA_BOUND + 1 || Math.abs(pr.z) > ARENA_BOUND + 1) {
            room.projectiles.splice(i, 1);
            continue;
          }
          const owner = room.bots.get(pr.ownerId) || room.players.get(pr.ownerId);
          if (!owner) {
            room.projectiles.splice(i, 1);
            continue;
          }
          let hit = false;
          for (const h of aliveHumans) {
            if (h.id === pr.ownerId) continue;
            if (Math.hypot(h.x - pr.x, h.z - pr.z) < 1.1) {
              resolveServerDamage(room, owner, h, "projectile", pr.attackId, now, io);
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
          p.invulnUntil = now + 800;
          if (!p.isDummy) {
            p.x = (Math.random() - 0.5) * 10;
            p.z = (Math.random() - 0.5) * 10;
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
            score: p.score,
            alive: p.alive,
            isBot: Boolean(p.isBot),
            isDummy: Boolean(p.isDummy),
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
