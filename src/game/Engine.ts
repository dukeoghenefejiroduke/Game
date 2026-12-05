import * as THREE from "three";
import { io, type Socket } from "socket.io-client";
import type { CharacterSpec, ElementType, WeaponType } from "@/types/character";
import { ELEMENT_COLORS } from "@/types/character";
import {
  LIGHTING_PRESETS,
  getLightingAccent,
  newDefaultRule,
  type DomeState,
  type RuleCard,
  type RuleLighting,
  type RuleMod,
} from "@/types/mods";
import {
  SKILL_ELEMENT_COLORS,
  STARTER_SKILLS,
  clampCustomSkill,
  type CustomSkill,
  type EquippedSkillSlots,
  type SkillElement,
} from "@/types/skills";
import {
  AWAKENED_CLASSES,
  BREW_COOLDOWN_MS,
  BREW_RECIPES,
  ELEMENT_VARIANTS,
  getRuleProposeCost,
  type AwakenedClassId,
  type AwakeningState,
  type BrewId,
  type LootDropLogEntry,
  type ServerPlayerProfile,
} from "@/types/loot";
import type { UtilityKind } from "@/types/controls";
import { buildCharacter, type BuiltCharacter } from "./characterBuilder";
import { sfx } from "./audio";
import { isLowDataMode, prefersReducedMotion, vibrate } from "@/utils/lowData";
import { getAccessibilitySettings } from "@/utils/accessibility";
import { getGuestProfile, getSessionId, trackAnalyticsEvent } from "@/utils/guest";
import {
  IFRAME_MS,
  computeBaseDamage,
  computeCombinedMultiplier,
  computeComboMultiplier,
  computeMaxHealth,
  type AttackSource,
  type CombatHitDebug,
} from "@/types/combat";
import {
  ARENA_COVER_PILLARS,
  BOT_ARCHETYPES,
  generateBotLoadout,
  hasLineOfSight,
  resolveCoverCollision,
  type BotArchetype,
  type BotDifficulty,
} from "@/types/bots";

export type WorldRule = "none" | "lowgravity" | "hyperspeed" | "overdrive" | "chaos" | "custom";
export type ConnectionStatus = "connected" | "reconnecting" | "offline";

export interface SkillSlotHud {
  skill: CustomSkill;
  cooldownRemaining: number;
  cooldownTotal: number;
  readyFrac: number;
  canAfford: boolean;
}

export interface KillFeedItem {
  id: string;
  text: string;
  attackerIsBot: boolean;
  targetIsBot: boolean;
}

export interface ActiveRuleVoteHud {
  voteId: string;
  rule: RuleMod;
  proposerName: string;
  proposerIsBot: boolean;
  approveWeight: number;
  rejectWeight: number;
  realApproveCount: number;
  realRejectCount: number;
  botApproveCount: number;
  botRejectCount: number;
  expiresAt: number;
  myVote?: boolean;
}

export interface EngineHud {
  health: number;
  maxHealth: number;
  energy: number;
  maxEnergy: number;
  cooldown: number; // 0..1 ready fraction for power passive
  skillSlots: SkillSlotHud[];
  utilityCooldown: number;
  utilityTotal: number;
  utilityKind: UtilityKind;
  activeTempSkill: { name: string; element: SkillElement; remainingSec: number } | null;
  activeBrew: { id: BrewId; name: string; color: string; remainingSec: number } | null;
  brewCooldownSec: number;
  awakenedClass: AwakenedClassId | null;
  ruleProposeCost: number;
  hasEchoAlly: boolean;
  glitchFlicker: boolean;
  rulePoints: number;
  domeCharge: number; // 0..100
  insideDome: { name: string; color: string; remainingSec: number } | null;
  waveNumber: number;
  activeCards: RuleCard[];
  rule: WorldRule;
  activeRuleName: string;
  activeRuleLighting: RuleLighting;
  ruleTimer: number;
  chaosMode: boolean;
  chaosCountdown: number;
  clockTime: string;
  activeFighters: number;
  humanCount: number;
  botCount: number;
  fps: number;
  pingMs: number;
  quality: "high" | "low";
  connection: ConnectionStatus;
  leaderboard: {
    name: string;
    score: number;
    isPlayer: boolean;
    isBot: boolean;
    archetype?: BotArchetype;
    awakenedClass?: AwakenedClassId | null;
  }[];
  killFeed: string[];
  killFeedItems: KillFeedItem[];
  activeVote: ActiveRuleVoteHud | null;
  comboText?: string;
  lastHitDebug: CombatHitDebug | null;
  hitsTakenThisLife: number;
  lastDeathHitsToKill: { targetName: string; hits: number } | null;
}

export interface EngineCallbacks {
  onHud?: (hud: EngineHud) => void;
  onDefeat?: (name: string) => void;
  onVictory?: (score: number) => void;
  onKill?: (
    targetName: string,
    ruleId: string,
    meta?: { combo: number; inDome: boolean; source?: AttackSource; targetIsBot?: boolean },
  ) => void;
  onRuleBanner?: (ruleName: string, byName: string, ruleMod?: RuleMod) => void;
  onRuleReady?: (ready: boolean) => void;
  onConnectionChange?: (status: ConnectionStatus) => void;
  onWaveComplete?: (wave: number) => void;
  onHighlightClip?: (blob: Blob, reason: string) => void;
  onGlitchClaimed?: (skill: CustomSkill) => void;
  onDomeActivated?: () => void;
  onLootDrop?: (drop: LootDropLogEntry, profile: ServerPlayerProfile) => void;
  onAwakeningUpdate?: (awakening: AwakeningState, completedNow: boolean) => void;
  onPlayerProfileSync?: (profile: ServerPlayerProfile) => void;
  onBrewUsed?: (brewId: BrewId, name: string, durationSec: number) => void;
}

type BotType = "chaser" | "shooter" | "tank";

interface Fighter {
  id: string;
  name: string;
  spec: CharacterSpec;
  built: BuiltCharacter;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetPos?: THREE.Vector3;
  facing: number;
  health: number;
  maxHealth: number;
  cooldown: number;
  meleeCooldown: number;
  attackAnimTimer: number;
  castAnimTimer: number;
  isPlayer: boolean;
  isBot: boolean;
  isRemote: boolean;
  isDummy?: boolean;
  isEcho?: boolean;
  echoOwnerId?: string;
  echoExpiresAt?: number;
  score: number;
  level?: number;
  alive: boolean;
  respawnAt: number;
  onGround: boolean;
  botType: BotType;
  archetype?: BotArchetype;
  difficulty?: BotDifficulty;
  spriteName?: THREE.Sprite;
  healthCanvas?: HTMLCanvasElement;
  healthCtx?: CanvasRenderingContext2D;
  healthTex?: THREE.CanvasTexture;
  lastRenderedHp?: number;
  invulnUntil?: number;
  hitAttackIds?: Map<string, number>;
  damageHistory?: Array<{ at: number; amount: number }>;
  hitsTakenThisLife?: number;
  lastMeleeAt?: number;
  telegraphUntil?: number;
  telegraphAction?: "shockwave" | "projectile";
}

interface PooledProjectile {
  active: boolean;
  attackId: string;
  visualOnly?: boolean;
  hitTargets: Set<string>;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  ownerId: string;
  life: number;
  el: SkillElement;
  source: AttackSource;
  skillPower: number;
}

interface PooledFloatText {
  active: boolean;
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  life: number;
  vy: number;
  baseScale: number;
}

interface PooledParticle {
  active: boolean;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface PooledRing {
  active: boolean;
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  targetScale: number;
}

interface PooledTrail {
  active: boolean;
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

interface PooledTelegraph {
  active: boolean;
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  baseScale: number;
}

interface VisualOrb {
  mesh: THREE.Mesh;
  expiresAt: number;
  angle: number;
  ownerPos: THREE.Vector3;
}

interface EnvPalette {
  fogColor: THREE.Color;
  fogDensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiInt: number;
  dirColor: THREE.Color;
  rimColor: THREE.Color;
  floorColor: THREE.Color;
  pillarEmissive: THREE.Color;
  skyTop: THREE.Color;
  skyBottom: THREE.Color;
}

const ARENA = 18;
const MAX_COLONY_FIGHTERS = 12;
const RULE_REWARD = 25;

function createFighterSprite(
  name: string,
  hp: number,
  maxHp: number,
  awakenedClass?: AwakenedClassId | null,
  isBotTag = false,
) {
  const cleanName = name.replace(/[^a-zA-Z0-9 #_\-·]/g, "").trim() || "FIGHTER";
  const canvas = document.createElement("canvas");
  canvas.width = 288;
  canvas.height = 104;
  const ctx = canvas.getContext("2d")!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.anisotropy = 1;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.0, 0.74, 1);

  redrawFighterSprite(ctx, tex, cleanName, hp, maxHp, awakenedClass, isBotTag);
  return { sprite, canvas, ctx, tex };
}

function redrawFighterSprite(
  ctx: CanvasRenderingContext2D,
  tex: THREE.CanvasTexture,
  name: string,
  hp: number,
  maxHp: number,
  awakenedClass?: AwakenedClassId | null,
  isBotTag = false,
) {
  ctx.clearRect(0, 0, 288, 104);
  const showBotBadge = isBotTag && !getAccessibilitySettings().hideBotTags;
  const clsDef = awakenedClass ? AWAKENED_CLASSES[awakenedClass] : null;
  const displayTitle = clsDef ? `[${clsDef.shortTag}] ${name}` : name;

  if (showBotBadge) {
    // Amber pill with robot head icon + BOT label centered above name
    const bx = 104;
    const by = 2;
    const bw = 80;
    const bh = 22;
    ctx.fillStyle = "rgba(12, 17, 29, 0.92)";
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 6);
    ctx.fill();
    ctx.stroke();

    // Mini robot head icon
    ctx.fillStyle = "#f59e0b";
    ctx.fillRect(bx + 12, by + 4, 2, 3); // antenna stem
    ctx.fillRect(bx + 8, by + 7, 10, 9); // robot head
    ctx.fillStyle = "#090d16";
    ctx.fillRect(bx + 10, by + 10, 2, 2); // left eye
    ctx.fillRect(bx + 14, by + 10, 2, 2); // right eye

    ctx.font = "bold 14px 'Orbitron', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fbbf24";
    ctx.fillText("BOT", bx + 24, by + 12);
  }

  ctx.font = "bold 24px 'Rajdhani', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = name.startsWith("ECHO")
    ? "#7dd3fc"
    : clsDef
      ? clsDef.color
      : showBotBadge
        ? "#fde68a"
        : "#ffffff";
  ctx.strokeStyle = "rgba(0,0,0,0.92)";
  ctx.lineWidth = 4;
  const nameY = showBotBadge ? 28 : 14;
  ctx.strokeText(displayTitle, 144, nameY);
  ctx.fillText(displayTitle, 144, nameY);

  ctx.fillStyle = "rgba(0,0,0,0.72)";
  ctx.fillRect(54, 60, 180, 18);
  ctx.strokeStyle = showBotBadge ? "rgba(245,158,11,0.75)" : "rgba(255,255,255,0.4)";
  ctx.lineWidth = 2;
  ctx.strokeRect(54, 60, 180, 18);

  const pct = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
  ctx.fillStyle = name.startsWith("ECHO")
    ? "#38bdf8"
    : pct > 0.5
      ? showBotBadge
        ? "#f59e0b"
        : "#22c55e"
      : pct > 0.25
        ? "#f59e0b"
        : "#ef4444";
  ctx.fillRect(56, 62, 176 * pct, 14);
  tex.needsUpdate = true;
}

function createArenaGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#0a1020";
  ctx.fillRect(0, 0, 512, 512);

  // Subtle tile checker
  ctx.fillStyle = "rgba(255,255,255,0.022)";
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillRect(256, 256, 256, 256);

  // Minor grid lines
  ctx.strokeStyle = "rgba(56, 189, 248, 0.14)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Major tile border + corner crosshairs
  ctx.strokeStyle = "rgba(34, 211, 238, 0.36)";
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(9, 9);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface ActiveDomeVisual {
  dome: DomeState;
  mesh: THREE.Mesh;
  ring: THREE.Mesh;
}

function createDomeMesh(radius: number, colorHex: string): { mesh: THREE.Mesh; ring: THREE.Mesh } {
  const col = new THREE.Color(colorHex);
  const shaderMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: col },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 2.1);
        float pulse = 0.85 + 0.15 * sin(uTime * 3.5);
        float alpha = clamp(0.06 + fresnel * 0.58 * pulse, 0.05, 0.72);
        gl_FragColor = vec4(uColor * (1.1 + fresnel * 0.6), alpha);
      }
    `,
  });

  const geo = new THREE.SphereGeometry(radius, 24, 18);
  const mesh = new THREE.Mesh(geo, shaderMat);

  const ringGeo = new THREE.RingGeometry(radius - 0.16, radius, 44);
  const ringMat = new THREE.MeshBasicMaterial({
    color: col,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.75,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.05;
  return { mesh, ring };
}

function createPaletteFromRule(presetKey: RuleLighting): EnvPalette {
  const p = LIGHTING_PRESETS[presetKey] || LIGHTING_PRESETS.neon;
  const skyMap: Record<RuleLighting, { top: number; bottom: number }> = {
    neon: { top: 0x05091a, bottom: 0x102145 },
    dusk: { top: 0x1a0918, bottom: 0x451b20 },
    void: { top: 0x060414, bottom: 0x1b0f3b },
    glitch: { top: 0x080f18, bottom: 0x2b0b38 },
  };
  const s = skyMap[presetKey] || skyMap.neon;
  return {
    fogColor: new THREE.Color(p.fogColor),
    fogDensity: p.fogDensity,
    hemiSky: new THREE.Color(p.hemiSky),
    hemiGround: new THREE.Color(p.hemiGround),
    hemiInt: p.hemiInt,
    dirColor: new THREE.Color(p.dirColor),
    rimColor: new THREE.Color(p.rimColor),
    floorColor: new THREE.Color(p.floorColor),
    pillarEmissive: new THREE.Color(p.pillarEmissive),
    skyTop: new THREE.Color(s.top),
    skyBottom: new THREE.Color(s.bottom),
  };
}

export class Engine {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private container: HTMLElement;
  private cb: EngineCallbacks;

  private fighters: Fighter[] = [];
  private player!: Fighter;

  // Object pools (pre-allocated for 60fps zero-GC runtime)
  private projPool: PooledProjectile[] = [];
  private floatPool: PooledFloatText[] = [];
  private partPool: PooledParticle[] = [];
  private ringPool: PooledRing[] = [];
  private trailPool: PooledTrail[] = [];
  private telegraphPool: PooledTelegraph[] = [];
  private visualOrbs: VisualOrb[] = [];

  // Lighting, skybox & smooth 1s color grading state
  private hemiLight!: THREE.HemisphereLight;
  private dirLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private floorMesh!: THREE.Mesh;
  private floorTex!: THREE.CanvasTexture;
  private edgeRingMesh!: THREE.Mesh;
  private skyboxMat!: THREE.ShaderMaterial;
  private pillarInstanced!: THREE.InstancedMesh;
  private landmarkInstanced!: THREE.InstancedMesh;
  private skylineInstanced!: THREE.InstancedMesh;
  private crowdInstanced!: THREE.InstancedMesh;
  private crowdPositions: { x: number; z: number; phase: number }[] = [];
  private gridHelper!: THREE.GridHelper;

  private envCurrent!: EnvPalette;
  private envTarget!: EnvPalette;
  private envLerpAlpha = 1;

  private keys: Record<string, boolean> = {};
  private camYaw = 0;

  // Custom Skills, Energy, Utility, Brews, Class Awakening & Glitch Temp Skill
  private equippedSkills: EquippedSkillSlots = [
    STARTER_SKILLS[0],
    STARTER_SKILLS[1],
    STARTER_SKILLS[2],
  ];
  private skillCooldowns: [number, number, number, number] = [0, 0, 0, 0];
  private awakenedClass: AwakenedClassId | null = null;
  private activeBrew: { id: BrewId; expiresAt: number } | null = null;
  private brewCooldownUntil = 0;
  private utilityKind: UtilityKind = "heal";
  private utilityCooldown = 0;
  private utilityTotalCd = 12;
  private playerEnergy = 100;
  private readonly maxEnergy = 100;
  private activeTempSkill: { skill: CustomSkill; expiresAt: number } | null = null;
  private playerShieldUntil = 0;
  private playerShieldMesh!: THREE.Mesh;
  private cosmeticAuraColor: string | null = null;
  private glitchFlickerUntil = 0;

  // Active Rule Mod state
  private rule: WorldRule = "none";
  private activeRuleMod: RuleMod | null = null;
  private equippedRuleMod: RuleMod;
  private ruleTimer = 0;
  private gravity = 22;
  private speedMult = 1;
  private dmgMult = 1;
  private jumpMult = 1;
  private sizeScale = 1;
  private projSpeed = 1;
  private cdMult = 1;
  private rulePoints = 0;

  // Rule Dome state (radius 8m, 10s duration)
  private domeCharge = 0;
  private domes: ActiveDomeVisual[] = [];

  // Rule Cards & Wave state
  private waveNumber = 1;
  private waveTimer = 0;
  private waveKills = 0;
  private waveModalOpen = false;
  private activeCards: RuleCard[] = [];
  private cardDmgMult = 1;
  private cardSpeedMult = 1;
  private cardJumpMult = 1;
  private cardCdMult = 1;
  private cardProjSpeedMult = 1;
  private cardDomeChargeMult = 1;
  private cardHpMult = 1;

  // Chaos Mode
  private chaosMode = false;
  private chaosCountdown = 60;
  private topRulesCache: RuleMod[] = [];

  // FPS Auto-Quality & Ping (keeps 60fps on mid-range phones)
  private quality: "high" | "low" = isLowDataMode() ? "low" : "high";
  private fpsFrames = 0;
  private fpsAccum = 0;
  private fpsValue = 60;
  private lowFpsDuration = 0;
  private pingMs = 0;
  private lastPingAt = 0;
  private reducedMotion = prefersReducedMotion();

  // Touch inputs
  private touchMove = new THREE.Vector2(0, 0);
  private touchDash = false;
  private touchAttack = false;
  private enabledKeys = true;

  // Highlight MediaRecorder
  private recorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordMime = "";
  private recorderStartedAt = 0;
  private pendingClipReason: string | null = null;
  private clipStopTimeout: number | null = null;

  // Networking (Socket.io with 20 Hz delta sync)
  private socket: Socket | null = null;
  private connStatus: ConnectionStatus = "offline";
  private serverAuthoritative = false;
  private myId = `p-${Math.random().toString(36).slice(2, 8)}`;
  private roomName: string;
  private isColony: boolean;
  private lastNetSyncAt = 0;
  private atkSeq = 0;
  private lastHitDebug: CombatHitDebug | null = null;
  private myHitsThisLife = 0;
  private lastDeathHitsToKill: { targetName: string; hits: number } | null = null;

  private killFeed: string[] = [];
  private killFeedItems: KillFeedItem[] = [];
  private killFeedSeq = 0;
  private activeVote: ActiveRuleVoteHud | null = null;
  private comboCount = 0;
  private comboTimer = 0;
  private comboText = "";
  private hitStopTimer = 0;
  private shakeTimer = 0;
  private shakeIntensity = 0.28;
  private slowMoTimer = 0;
  private disposed = false;

  // Reusable scratch vectors (zero per-frame allocations)
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpCamTarget = new THREE.Vector3();
  private readonly tmpCrowdDummy = new THREE.Object3D();

  // Stored listeners for exact cleanup
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseDownBound: (e: MouseEvent) => void;
  private onResizeBound: () => void;
  private onContextLostBound: (e: Event) => void;
  private onA11yChangeBound: () => void;

  constructor(
    container: HTMLElement,
    playerSpec: CharacterSpec,
    roomName: string,
    isColony: boolean,
    cb: EngineCallbacks,
    initialRule?: RuleMod | null,
    chaosMode = false,
    initialSkills?: EquippedSkillSlots,
    utilityKind: UtilityKind = "heal",
    cosmeticAuraColor: string | null = null,
  ) {
    this.container = container;
    this.cb = cb;
    this.roomName = roomName;
    this.isColony = isColony;
    this.chaosMode = chaosMode;
    this.equippedRuleMod = initialRule || newDefaultRule(playerSpec.name);
    this.awakenedClass = playerSpec.awakenedClass || null;
    if (initialSkills && initialSkills.length >= 3) {
      this.equippedSkills = initialSkills;
    }
    this.utilityKind = utilityKind;
    this.utilityTotalCd = utilityKind === "heal" ? 12 : 2.5;
    this.cosmeticAuraColor = cosmeticAuraColor;

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    this.renderer = new THREE.WebGLRenderer({
      antialias: this.quality === "high",
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.quality === "low" ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = this.quality === "high";
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
    };
    this.renderer.domElement.addEventListener("webglcontextlost", this.onContextLostBound);

    this.scene = new THREE.Scene();
    this.envCurrent = createPaletteFromRule("neon");
    this.envTarget = createPaletteFromRule("neon");
    this.scene.fog = new THREE.FogExp2(this.envCurrent.fogColor.getHex(), this.envCurrent.fogDensity);

    this.camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 160);
    this.camera.position.set(0, 8, 12);

    this.buildLighting();
    this.buildArena();
    this.initPools();
    this.initHighlightRecorder();

    // Player
    this.player = this.makeFighter(playerSpec, true, false, false);
    this.player.pos.set(0, 0, 6);
    this.fighters.push(this.player);

    // Shield bubble attached visually for shield skills
    this.playerShieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 16, 12),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.28,
        wireframe: true,
      }),
    );
    this.playerShieldMesh.position.y = 0.85;
    this.playerShieldMesh.visible = false;
    this.player.built.group.add(this.playerShieldMesh);

    if (isColony) {
      this.reconcileBotSlots();
    } else {
      for (let i = 0; i < 3; i++) {
        const dummy: CharacterSpec = {
          id: `dummy-${i}`,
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
        const f = this.makeFighter(dummy, false, false, false);
        const a = (i / 3) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 5, 0, Math.sin(a) * 5 - 2);
        f.isDummy = true;
        f.health = 110;
        f.maxHealth = 110;
        this.fighters.push(f);
      }
    }
    this.setupSocket(playerSpec);

    if (initialRule) {
      this.applyCustomRule(initialRule, initialRule.creator || "Workshop", 999);
    }
    if (this.chaosMode) {
      this.refreshTopRules();
    }

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (!this.enabledKeys) return;
      this.keys[e.code] = true;
      if (e.code === "Space") {
        this.performJump(this.player);
      } else if (e.code === "KeyE" || e.code === "KeyK") {
        this.triggerAbility(this.player);
      } else if (e.code === "KeyQ" || e.code === "KeyF") {
        this.activateDome();
      } else if (e.code === "Digit1") {
        this.useCustomSkill(0);
      } else if (e.code === "Digit2") {
        this.useCustomSkill(1);
      } else if (e.code === "Digit3") {
        this.useCustomSkill(2);
      } else if (e.code === "Digit4") {
        this.useUtility();
      } else if (e.code === "Digit5") {
        this.useCustomSkill(3);
      }
    };
    this.onKeyUpBound = (e: KeyboardEvent) => {
      this.keys[e.code] = false;
    };
    this.onMouseDownBound = (e: MouseEvent) => {
      if (!this.enabledKeys) return;
      if ((e.target as HTMLElement)?.closest("button")) return;
      if (e.button === 0) {
        if (this.player.spec.power.trigger === "ON_ATTACK" && this.player.cooldown <= 0) {
          this.triggerAbility(this.player);
        } else {
          this.performBasicAttack(this.player);
        }
      }
    };
    this.onResizeBound = () => {
      const nw = this.container.clientWidth || 800;
      const nh = this.container.clientHeight || 600;
      this.renderer.setSize(nw, nh);
      this.camera.aspect = nw / nh;
      this.camera.updateProjectionMatrix();
    };

    this.onA11yChangeBound = () => {
      for (const f of this.fighters) {
        if (f.healthCtx && f.healthTex) {
          redrawFighterSprite(
            f.healthCtx,
            f.healthTex,
            f.name,
            f.health,
            f.maxHealth,
            f.isPlayer ? this.awakenedClass : f.spec.awakenedClass,
            f.isBot && !f.isEcho && !f.isDummy,
          );
        }
      }
    };

    window.addEventListener("keydown", this.onKeyDownBound);
    window.addEventListener("keyup", this.onKeyUpBound);
    window.addEventListener("mousedown", this.onMouseDownBound);
    window.addEventListener("resize", this.onResizeBound);
    window.addEventListener("charaverse-a11y-changed", this.onA11yChangeBound);

    this.loop();
  }

  private buildLighting() {
    this.scene.add(new THREE.AmbientLight(0x445577, 1.35));
    this.hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x1e1b4b, 1.35);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffeedd, 1.5);
    this.dirLight.position.set(15, 25, 15);
    this.dirLight.castShadow = this.quality === "high";
    this.scene.add(this.dirLight);

    this.rimLight = new THREE.DirectionalLight(0x22d3ee, 1.25);
    this.rimLight.position.set(-15, 10, -15);
    this.scene.add(this.rimLight);
  }

  private buildArena() {
    // Gradient Skybox Dome
    this.skyboxMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: this.envCurrent.skyTop.clone() },
        uBottom: { value: this.envCurrent.skyBottom.clone() },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uBottom;
        varying vec3 vWorldPos;
        void main() {
          float h = clamp((normalize(vWorldPos).y + 0.1) * 1.15, 0.0, 1.0);
          gl_FragColor = vec4(mix(uBottom, uTop, pow(h, 0.8)), 1.0);
        }
      `,
    });
    const skyDome = new THREE.Mesh(new THREE.SphereGeometry(95, 20, 14), this.skyboxMat);
    this.scene.add(skyDome);

    // Readable grid floor texture + edge glow + center landmark ring
    this.floorTex = createArenaGridTexture();
    this.floorTex.anisotropy = this.quality === "high" ? Math.min(4, this.renderer.capabilities.getMaxAnisotropy()) : 1;
    this.floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA * 2, ARENA * 2, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: this.floorTex,
        roughness: 0.65,
        metalness: 0.35,
      }),
    );
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    this.gridHelper = new THREE.GridHelper(ARENA * 2, 18, 0x22d3ee, 0x172536);
    this.gridHelper.position.y = 0.015;
    this.scene.add(this.gridHelper);

    // Glowing arena boundary rim + center tactical circle
    this.edgeRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(ARENA - 1.15, ARENA - 0.85, 64),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.6,
      }),
    );
    this.edgeRingMesh.rotation.x = -Math.PI / 2;
    this.edgeRingMesh.position.y = 0.03;
    this.scene.add(this.edgeRingMesh);

    const centerRing = new THREE.Mesh(
      new THREE.RingGeometry(3.2, 3.45, 48),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.4,
      }),
    );
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.025;
    this.scene.add(centerRing);

    const dummy = new THREE.Object3D();

    // InstancedMesh 1: 8 glowing boundary pillars
    const pillarGeo = new THREE.CylinderGeometry(0.32, 0.42, 6, 8);
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1f293d,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.15,
      metalness: 0.8,
      roughness: 0.2,
    });
    this.pillarInstanced = new THREE.InstancedMesh(pillarGeo, pillarMat, 8);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * (ARENA - 1.5), 3, Math.sin(a) * (ARENA - 1.5));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.pillarInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.pillarInstanced.instanceMatrix.needsUpdate = true;
    this.scene.add(this.pillarInstanced);

    // InstancedMesh 2: 4 diagonal landmark obelisk beacons
    const landmarkGeo = new THREE.OctahedronGeometry(0.75, 0);
    const landmarkMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    this.landmarkInstanced = new THREE.InstancedMesh(landmarkGeo, landmarkMat, 4);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      dummy.position.set(Math.cos(a) * (ARENA - 3.2), 2.1, Math.sin(a) * (ARENA - 3.2));
      dummy.scale.set(0.9, 1.8, 0.9);
      dummy.updateMatrix();
      this.landmarkInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.landmarkInstanced.instanceMatrix.needsUpdate = true;
    this.scene.add(this.landmarkInstanced);

    // InstancedMesh 3: 24 distant cyber-skyline towers (single draw call)
    const skyGeo = new THREE.BoxGeometry(3.2, 1, 3.2);
    const skyMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: 0x1d4ed8,
      emissiveIntensity: 0.35,
      metalness: 0.7,
      roughness: 0.3,
    });
    this.skylineInstanced = new THREE.InstancedMesh(skyGeo, skyMat, 24);
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const dist = ARENA + 7 + (i % 3) * 4;
      const bh = 10 + ((i * 3.7) % 16);
      dummy.position.set(Math.cos(a) * dist, bh / 2 - 1, Math.sin(a) * dist);
      dummy.scale.set(1, bh, 1);
      dummy.updateMatrix();
      this.skylineInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.skylineInstanced.instanceMatrix.needsUpdate = true;
    this.scene.add(this.skylineInstanced);

    // InstancedMesh 4: 16 Spectator Crowd NPCs with distance culling
    const crowdGeo = new THREE.CylinderGeometry(0.25, 0.2, 1.4, 6);
    const crowdMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.45,
    });
    this.crowdInstanced = new THREE.InstancedMesh(crowdGeo, crowdMat, 16);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const x = Math.cos(a) * (ARENA + 1.4);
      const z = Math.sin(a) * (ARENA + 1.4);
      this.crowdPositions.push({ x, z, phase: i * 0.6 });
      dummy.position.set(x, 0.7, z);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.crowdInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.crowdInstanced.instanceMatrix.needsUpdate = true;
    this.scene.add(this.crowdInstanced);

    const shard = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.62, 0),
      new THREE.MeshBasicMaterial({ color: 0xff3c8a, wireframe: false }),
    );
    shard.position.set(0, 1.5, 0);
    shard.name = "GlitchShard";
    this.scene.add(shard);
    const sLight = new THREE.PointLight(0xff3c8a, 4, 12);
    sLight.name = "GlitchShardLight";
    sLight.position.copy(shard.position);
    this.scene.add(sLight);

    // 4 Line-of-Sight Tactical Cover Pillars (shared coords with server perception & collision)
    const coverGeo = new THREE.CylinderGeometry(0.95, 1.02, 3.2, 16);
    const coverMat = new THREE.MeshStandardMaterial({
      color: 0x162033,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.3,
      metalness: 0.72,
      roughness: 0.28,
    });
    const trimGeo = new THREE.RingGeometry(0.98, 1.18, 24);
    const trimMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
    });
    for (const cp of ARENA_COVER_PILLARS) {
      const m = new THREE.Mesh(coverGeo, coverMat);
      m.position.set(cp.x, 1.6, cp.z);
      m.castShadow = this.quality === "high";
      m.receiveShadow = true;
      this.scene.add(m);
      const tr = new THREE.Mesh(trimGeo, trimMat);
      tr.rotation.x = -Math.PI / 2;
      tr.position.set(cp.x, 0.04, cp.z);
      this.scene.add(tr);
    }
  }

  private initPools() {
    const projGeo = new THREE.SphereGeometry(0.24, 8, 8);
    for (let i = 0; i < 28; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
      const mesh = new THREE.Mesh(projGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.projPool.push({
        active: false,
        attackId: "",
        visualOnly: false,
        hitTargets: new Set(),
        mesh,
        vel: new THREE.Vector3(),
        ownerId: "",
        life: 0,
        el: "fire",
        source: "projectile",
        skillPower: 5,
      });
    }

    for (let i = 0; i < 18; i++) {
      const canvas = document.createElement("canvas");
      canvas.width = 224;
      canvas.height = 112;
      const ctx = canvas.getContext("2d")!;
      const tex = new THREE.CanvasTexture(canvas);
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.anisotropy = 1;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(1.65, 0.85, 1);
      sprite.visible = false;
      this.scene.add(sprite);
      this.floatPool.push({ active: false, sprite, canvas, ctx, tex, life: 0, vy: 2.1, baseScale: 1 });
    }

    const partGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    for (let i = 0; i < 56; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(partGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.partPool.push({ active: false, mesh, vel: new THREE.Vector3(), life: 0, maxLife: 0.45 });
    }

    const ringGeo = new THREE.RingGeometry(0.32, 0.52, 24);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.scene.add(mesh);
      this.ringPool.push({ active: false, mesh, life: 0, maxLife: 0.55, targetScale: 6.5 });
    }

    // Additive-blend slash ribbon trails
    const trailGeo = new THREE.RingGeometry(0.95, 1.75, 18, 1, -Math.PI * 0.42, Math.PI * 0.84);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(trailGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.scene.add(mesh);
      this.trailPool.push({ active: false, mesh, life: 0, maxLife: 0.24 });
    }

    // Ground telegraph danger markers (0.3s warning before enemy attacks)
    const teleGeo = new THREE.RingGeometry(0.15, 0.95, 28);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff3b6b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(teleGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.scene.add(mesh);
      this.telegraphPool.push({ active: false, mesh, life: 0, maxLife: 0.3, baseScale: 1.4 });
    }
  }

  private reconcileBotSlots() {
    if (!this.isColony) return;
    const humans = this.fighters.filter((f) => !f.isBot && !f.isDummy).length;
    const desiredBots = Math.max(0, Math.min(MAX_COLONY_FIGHTERS - humans, 6 - humans));
    const currentBots = this.fighters.filter((f) => f.isBot && !f.isEcho);

    if (currentBots.length < desiredBots) {
      for (let i = currentBots.length; i < desiredBots; i++) {
        const arch = BOT_ARCHETYPES[i % BOT_ARCHETYPES.length];
        const loadout = generateBotLoadout(`offline-bot-${i}`, i, arch, "medium");
        const f = this.makeFighter(loadout.spec, false, true, false, false, false);
        f.botType = arch === "tank" ? "tank" : arch === "shooter" || arch === "caster" || arch === "support" ? "shooter" : "chaser";
        f.archetype = arch;
        f.difficulty = "medium";
        const a = (i / Math.max(4, desiredBots)) * Math.PI * 2;
        const pos = resolveCoverCollision(Math.cos(a) * 9, Math.sin(a) * 9);
        f.pos.set(pos.x, 0, pos.z);
        this.fighters.push(f);
      }
    } else if (currentBots.length > desiredBots) {
      let toRemove = currentBots.length - desiredBots;
      for (let i = this.fighters.length - 1; i >= 0 && toRemove > 0; i--) {
        if (this.fighters[i].isBot && !this.fighters[i].isEcho) {
          this.removeFighter(this.fighters[i]);
          this.fighters.splice(i, 1);
          toRemove--;
        }
      }
    }
  }

  private removeFighter(f: Fighter) {
    this.scene.remove(f.built.group);
    f.built.dispose();
    f.healthTex?.dispose();
    if (f.spriteName) {
      f.spriteName.material.dispose();
    }
  }

  private makeFighter(
    spec: CharacterSpec,
    isPlayer: boolean,
    isBot: boolean,
    isRemote: boolean,
    isEcho = false,
    isDummy = false,
  ): Fighter {
    const showBotIdentity = Boolean(isBot && !isEcho && !isDummy);
    const built = buildCharacter(spec, {
      outlines: this.quality === "high" && !isLowDataMode(),
      echoMode: isEcho,
      isBot: showBotIdentity,
      cosmeticAuraColor: isPlayer ? this.cosmeticAuraColor : null,
    });
    built.group.scale.setScalar(this.sizeScale);
    this.scene.add(built.group);

    const cleanName = (spec.name || "FIGHTER").replace(/[^a-zA-Z0-9 #_\-·]/g, "").trim();
    const classHpMult = isPlayer && this.awakenedClass === "warden" ? 1.1 : spec.awakenedClass === "warden" ? 1.1 : 1;
    const maxHp = computeMaxHealth(spec.stats.health, classHpMult);
    const { sprite, canvas, ctx, tex } = createFighterSprite(cleanName, maxHp, maxHp, spec.awakenedClass, showBotIdentity);
    sprite.position.set(0, 2.2, 0);
    built.group.add(sprite);

    return {
      id: isPlayer ? this.myId : spec.id || `f-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      spec,
      built,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      facing: 0,
      health: maxHp,
      maxHealth: maxHp,
      cooldown: 0,
      meleeCooldown: 0,
      attackAnimTimer: 0,
      castAnimTimer: 0,
      isPlayer,
      isBot,
      isRemote,
      isDummy,
      isEcho,
      score: 0,
      level: 1,
      alive: true,
      respawnAt: 0,
      onGround: true,
      botType: "chaser",
      spriteName: sprite,
      healthCanvas: canvas,
      healthCtx: ctx,
      healthTex: tex,
      lastRenderedHp: maxHp,
      invulnUntil: 0,
      hitAttackIds: new Map(),
      damageHistory: [],
      hitsTakenThisLife: 0,
      lastMeleeAt: 0,
    };
  }

  private setupSocket(playerSpec: CharacterSpec) {
    try {
      const socket = io({
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 8000,
      });
      this.socket = socket;

      socket.on("connect", () => {
        this.myId = socket.id || this.myId;
        this.player.id = this.myId;
        this.connStatus = "connected";
        this.cb.onConnectionChange?.("connected");
        socket.emit("join-room", {
          room: this.isColony ? this.roomName : "test",
          name: playerSpec.name,
          spec: playerSpec,
          sessionId: getSessionId(),
          playerId: getGuestProfile().id,
        });
      });

      socket.io.on("reconnect_attempt", () => {
        this.connStatus = "reconnecting";
        this.cb.onConnectionChange?.("reconnecting");
      });

      socket.on("disconnect", () => {
        this.connStatus = navigator.onLine ? "reconnecting" : "offline";
        if (!navigator.onLine) {
          this.serverAuthoritative = false;
        }
        this.cb.onConnectionChange?.(this.connStatus);
      });

      socket.on("connect_error", () => {
        this.connStatus = navigator.onLine ? "reconnecting" : "offline";
        if (!navigator.onLine) {
          this.serverAuthoritative = false;
        }
        this.cb.onConnectionChange?.(this.connStatus);
      });

      socket.on(
        "room-snapshot",
        (snap: {
          room: string;
          selfId: string;
          players: Array<{
            id: string;
            name: string;
            spec: CharacterSpec;
            x: number;
            y: number;
            z: number;
            facing: number;
            health: number;
            maxHealth?: number;
            energy?: number;
            score: number;
            level?: number;
            alive: boolean;
            isBot?: boolean;
            isDummy?: boolean;
            isEcho?: boolean;
            echoOwnerId?: string;
            botType?: BotType;
            archetype?: BotArchetype;
            difficulty?: BotDifficulty;
          }>;
          activeRule: RuleMod | null;
          ruleTimer: number;
          domes?: DomeState[];
          glitchShard?: { active: boolean; x: number; z: number };
          activeVote?: ActiveRuleVoteHud | null;
        }) => {
          this.serverAuthoritative = true;
          if (snap.room && snap.room !== this.roomName) {
            this.roomName = snap.room;
          }
          const selfId = snap.selfId || socket.id || this.myId;
          this.myId = selfId;
          this.player.id = selfId;

          for (let i = this.fighters.length - 1; i >= 0; i--) {
            const f = this.fighters[i];
            if (!f.isPlayer && !f.isRemote) {
              this.removeFighter(f);
              this.fighters.splice(i, 1);
            }
          }

          const seenIds = new Set<string>();
          for (const rp of snap.players) {
            if (rp.id === selfId || rp.id === socket.id) {
              this.player.maxHealth = rp.maxHealth ?? this.player.maxHealth;
              this.player.health = rp.health;
              if (typeof rp.energy === "number") this.playerEnergy = rp.energy;
              this.player.score = rp.score;
              this.player.alive = rp.alive;
              continue;
            }
            seenIds.add(rp.id);
            let rem = this.fighters.find((f) => f.id === rp.id);
            if (!rem) {
              rem = this.makeFighter(
                rp.spec,
                false,
                Boolean(rp.isBot),
                true,
                Boolean(rp.isEcho),
                Boolean(rp.isDummy),
              );
              rem.id = rp.id;
              rem.isDummy = Boolean(rp.isDummy);
              rem.isEcho = Boolean(rp.isEcho);
              rem.echoOwnerId = rp.echoOwnerId;
              rem.targetPos = new THREE.Vector3(rp.x, rp.y, rp.z);
              this.fighters.push(rem);
            }
            rem.isBot = Boolean(rp.isBot);
            rem.isDummy = Boolean(rp.isDummy);
            rem.isEcho = Boolean(rp.isEcho);
            rem.echoOwnerId = rp.echoOwnerId;
            if (rp.botType) rem.botType = rp.botType;
            if (rp.archetype) rem.archetype = rp.archetype;
            if (rp.difficulty) rem.difficulty = rp.difficulty;
            if (typeof rp.level === "number") rem.level = rp.level;
            rem.pos.set(rp.x, rp.y, rp.z);
            rem.targetPos?.set(rp.x, rp.y, rp.z);
            rem.facing = rp.facing;
            rem.maxHealth = rp.maxHealth ?? computeMaxHealth(rp.spec.stats.health, 1);
            rem.health = rp.health;
            rem.score = rp.score;
            rem.alive = rp.alive;
            rem.built.group.visible = rp.alive;
          }
          for (let i = this.fighters.length - 1; i >= 0; i--) {
            const f = this.fighters[i];
            if (f.isRemote && !seenIds.has(f.id)) {
              this.removeFighter(f);
              this.fighters.splice(i, 1);
            }
          }
          if (snap.activeRule && snap.ruleTimer > 0) {
            this.applyCustomRule(snap.activeRule, snap.activeRule.creator || "Room", snap.ruleTimer);
          }
          if (Array.isArray(snap.domes)) {
            this.syncDomes(snap.domes);
          }
          if (snap.glitchShard) {
            this.syncGlitchShardMesh(snap.glitchShard.active, snap.glitchShard.x, snap.glitchShard.z);
          }
          this.activeVote = snap.activeVote || null;
        },
      );

      socket.on(
        "player-joined",
        (rp: {
          id: string;
          spec: CharacterSpec;
          x: number;
          y: number;
          z: number;
          health: number;
          maxHealth?: number;
          score: number;
          level?: number;
          alive: boolean;
          isBot?: boolean;
          isDummy?: boolean;
          isEcho?: boolean;
          echoOwnerId?: string;
          botType?: BotType;
          archetype?: BotArchetype;
          difficulty?: BotDifficulty;
        }) => {
          if (rp.id === socket.id || rp.id === this.myId) return;
          if (this.fighters.some((f) => f.id === rp.id)) return;
          const rem = this.makeFighter(
            rp.spec,
            false,
            Boolean(rp.isBot),
            true,
            Boolean(rp.isEcho),
            Boolean(rp.isDummy),
          );
          rem.id = rp.id;
          rem.isDummy = Boolean(rp.isDummy);
          rem.isEcho = Boolean(rp.isEcho);
          rem.echoOwnerId = rp.echoOwnerId;
          if (rp.botType) rem.botType = rp.botType;
          if (rp.archetype) rem.archetype = rp.archetype;
          if (rp.difficulty) rem.difficulty = rp.difficulty;
          if (typeof rp.level === "number") rem.level = rp.level;
          rem.pos.set(rp.x, rp.y, rp.z);
          rem.targetPos = new THREE.Vector3(rp.x, rp.y, rp.z);
          rem.maxHealth = rp.maxHealth ?? computeMaxHealth(rp.spec.stats.health, 1);
          rem.health = rp.health;
          rem.score = rp.score;
          rem.alive = rp.alive;
          rem.built.group.visible = rp.alive;
          this.fighters.push(rem);
          if (rp.isEcho && rp.echoOwnerId === this.myId) {
            this.addLog("ECHO Ally deployed (20s)!");
            this.spawnFloat(rem.pos, "ECHO LINK!", "#38bdf8", 1.35);
          }
        },
      );

      socket.on("player-left", (data: { id: string }) => {
        const idx = this.fighters.findIndex((f) => f.id === data.id && f.isRemote);
        if (idx >= 0) {
          this.removeFighter(this.fighters[idx]);
          this.fighters.splice(idx, 1);
        }
      });

      socket.on(
        "room-delta",
        (payload: {
          deltas: Array<{
            id: string;
            x: number;
            y: number;
            z: number;
            facing: number;
            health: number;
            maxHealth?: number;
            energy?: number;
            score: number;
            level?: number;
            alive: boolean;
            spec?: CharacterSpec;
            archetype?: BotArchetype;
            difficulty?: BotDifficulty;
          }>;
          activeRule?: RuleMod | null;
          ruleTimer?: number;
          domes?: DomeState[];
        }) => {
          for (const d of payload.deltas || []) {
            if (d.id === socket.id || d.id === this.myId) {
              const wasAlive = this.player.alive;
              if (typeof d.maxHealth === "number") this.player.maxHealth = d.maxHealth;
              this.player.health = d.health;
              if (typeof d.energy === "number") this.playerEnergy = d.energy;
              this.player.score = Math.max(this.player.score, d.score);
              this.player.alive = d.alive;
              this.player.built.group.visible = d.alive;
              if (!wasAlive && d.alive) {
                this.myHitsThisLife = 0;
              }
              continue;
            }
            const rem = this.fighters.find((f) => f.id === d.id);
            if (rem) {
              if (!rem.targetPos) rem.targetPos = new THREE.Vector3();
              rem.targetPos.set(d.x, d.y, d.z);
              rem.facing = d.facing;
              if (d.archetype) rem.archetype = d.archetype;
              if (d.difficulty) rem.difficulty = d.difficulty;
              if (typeof d.level === "number") rem.level = d.level;
              if (d.spec && d.spec.awakenedClass !== rem.spec.awakenedClass) {
                rem.spec = d.spec;
                if (rem.healthCtx && rem.healthTex) {
                  redrawFighterSprite(
                    rem.healthCtx,
                    rem.healthTex,
                    rem.name,
                    rem.health,
                    rem.maxHealth,
                    d.spec.awakenedClass,
                    rem.isBot && !rem.isEcho && !rem.isDummy,
                  );
                }
              }
              if (typeof d.maxHealth === "number") rem.maxHealth = d.maxHealth;
              rem.health = d.health;
              rem.score = d.score;
              rem.alive = d.alive;
              rem.built.group.visible = d.alive;
            }
          }
          if (payload.activeRule === null) {
            this.resetRule();
          }
          if (Array.isArray(payload.domes)) {
            this.syncDomes(payload.domes);
          }
        },
      );

      socket.on("combat-hit-resolved", (evt: CombatHitDebug) => {
        this.lastHitDebug = evt;
        if (evt.targetId === this.myId && typeof evt.targetHitsThisLife === "number") {
          this.myHitsThisLife = evt.targetHitsThisLife;
        }
        if (typeof evt.hitsToKill === "number") {
          this.lastDeathHitsToKill = { targetName: evt.targetName, hits: evt.hitsToKill };
        }
        const target = this.fighters.find((f) => f.id === evt.targetId);
        const attacker = this.fighters.find((f) => f.id === evt.attackerId);
        if (target) {
          this.showHitEffects(
            target,
            attacker || this.player,
            evt.finalDamage,
            evt.source,
            evt.element as SkillElement | undefined,
            evt.isCrit,
          );
        }
      });

      socket.on(
        "bot-projectile",
        (proj: {
          id: string;
          attackId: string;
          ownerId: string;
          x: number;
          y: number;
          z: number;
          vx: number;
          vz: number;
          el: SkillElement;
          source?: AttackSource;
        }) => {
          const slot = this.projPool.find((p) => !p.active);
          if (!slot) return;
          slot.active = true;
          slot.attackId = proj.attackId || proj.id;
          slot.visualOnly = true;
          slot.hitTargets.clear();
          slot.ownerId = proj.ownerId;
          slot.life = 1.4;
          slot.el = proj.el || "fire";
          slot.source = proj.source || "projectile";
          (slot.mesh.material as THREE.MeshBasicMaterial).color.set(
            SKILL_ELEMENT_COLORS[slot.el] || "#ff5a2c",
          );
          slot.mesh.position.set(proj.x, proj.y || 0.9, proj.z);
          slot.vel.set(proj.vx, 0, proj.vz);
          slot.mesh.visible = true;
        },
      );

      socket.on(
        "bot-melee",
        (evt: { id: string; x: number; z: number; facing: number; color?: string; scale?: number }) => {
          const caster = this.fighters.find((f) => f.id === evt.id);
          if (caster) {
            caster.attackAnimTimer = 0.22;
          }
          this.spawnTrail(new THREE.Vector3(evt.x, 0, evt.z), evt.facing, evt.color || "#f59e0b", 1.1 * (evt.scale || 1));
        },
      );

      socket.on("bot-shockwave", (evt: { x: number; z: number; el: ElementType }) => {
        this.spawnRing(new THREE.Vector3(evt.x, 0, evt.z), evt.el || "gravity", 6.5);
      });

      socket.on(
        "bot-telegraph",
        (evt: { x: number; z: number; radius?: number; durationMs?: number }) => {
          this.spawnTelegraph(evt.x, evt.z, evt.radius || 2.0, (evt.durationMs || 300) / 1000);
          sfx.telegraph();
        },
      );

      socket.on(
        "skill-cast",
        (evt: {
          casterId: string;
          casterName: string;
          skill: CustomSkill;
          x: number;
          y: number;
          z: number;
          facing: number;
          energy: number;
        }) => {
          if (evt.casterId === this.myId) {
            this.playerEnergy = evt.energy;
            return;
          }
          const caster = this.fighters.find((f) => f.id === evt.casterId);
          if (caster) {
            caster.castAnimTimer = 0.28;
            this.spawnSkillVisual(
              new THREE.Vector3(evt.x, evt.y || 0, evt.z),
              evt.facing,
              evt.skill,
            );
          }
        },
      );

      socket.on(
        "utility-cast",
        (evt: {
          casterId: string;
          casterName: string;
          kind: UtilityKind;
          amount?: number;
          health?: number;
          energy?: number;
          x: number;
          z: number;
        }) => {
          if (evt.casterId === this.myId) {
            if (typeof evt.health === "number") this.player.health = evt.health;
            if (typeof evt.energy === "number") this.playerEnergy = evt.energy;
          }
          const pos = new THREE.Vector3(evt.x, 0.2, evt.z);
          if (evt.kind === "heal") {
            this.spawnRing(pos, "ice", 3.6, "#22c55e");
            this.spawnFloat(pos, `+${evt.amount || 14} HP`, "#4ade80", 1.3);
            sfx.heal();
          } else {
            this.spawnFloat(pos, "GG! ★", "#facc15", 1.45);
            this.spawnParticles(pos, "#facc15", 8);
            sfx.emote();
          }
        },
      );

      socket.on("glitch-shard-spawn", (evt: { x: number; z: number }) => {
        this.syncGlitchShardMesh(true, evt.x, evt.z);
      });

      socket.on(
        "glitch-shard-claimed",
        (evt: { claimerId: string; claimerName: string; tempSkill: CustomSkill; durationMs: number }) => {
          this.syncGlitchShardMesh(false, 0, 0);
          if (evt.claimerId === this.myId) {
            this.activateGlitchReward(evt.tempSkill, evt.durationMs || 15_000);
          } else {
            this.addLog(`${evt.claimerName} hacked a Glitch Shard!`);
          }
        },
      );

      socket.on("card-confirmed", (evt: { card: RuleCard; maxHealth?: number; health?: number }) => {
        if (typeof evt?.maxHealth === "number") this.player.maxHealth = evt.maxHealth;
        if (typeof evt?.health === "number") this.player.health = evt.health;
      });

      socket.on(
        "player-eliminated",
        (evt: {
          targetId: string;
          attackerId: string;
          attackerName: string;
          attackerIsBot?: boolean;
          targetName: string;
          targetIsBot?: boolean;
          source?: AttackSource;
          hitsToKill?: number;
          isDummy?: boolean;
        }) => {
          this.addLog(
            `${evt.attackerName} eliminated ${evt.targetName}`,
            Boolean(evt.attackerIsBot),
            Boolean(evt.targetIsBot),
          );
          if (typeof evt.hitsToKill === "number") {
            this.lastDeathHitsToKill = { targetName: evt.targetName, hits: evt.hitsToKill };
          }
          sfx.defeat();
          if (!evt.isDummy && !this.reducedMotion) {
            this.slowMoTimer = 0.3;
          }
          if (evt.attackerId === this.myId) {
            this.rulePoints += RULE_REWARD;
            this.comboCount++;
            this.comboTimer = 4.5;
            sfx.combo(this.comboCount);
            const inDome = !!this.getDomeAt(this.player.pos.x, this.player.pos.z);
            const chargeGain = (35 + (this.comboCount >= 2 ? 20 : 0)) * this.cardDomeChargeMult;
            this.domeCharge = Math.min(100, this.domeCharge + chargeGain);
            this.waveKills++;

            if (this.comboCount >= 2) {
              this.comboText = `${this.comboCount >= 3 ? "MEGA" : "DOUBLE"} KILL x${this.comboCount}!`;
              this.triggerHighlightClip(this.comboText);
            } else if (inDome) {
              this.triggerHighlightClip("Rule Dome Elimination!");
            }
            vibrate([40, 25, 75]);
            this.cb.onKill?.(evt.targetName, this.activeRuleMod?.id || "standard", {
              combo: this.comboCount,
              inDome,
              source: evt.source,
              targetIsBot: Boolean(evt.targetIsBot),
            });

            if (this.waveKills >= 4 && !this.waveModalOpen) {
              this.waveKills = 0;
              this.waveTimer = 0;
              this.waveNumber++;
              this.setWaveModalOpen(true);
              this.cb.onWaveComplete?.(this.waveNumber);
            }
          }
          if (evt.targetId === this.myId) {
            this.cb.onDefeat?.(evt.attackerName);
          }
        },
      );

      socket.on("rule-vote-started", (vote: ActiveRuleVoteHud & { proposerId?: string }) => {
        if (!vote) return;
        this.activeVote = {
          ...vote,
          myVote: vote.proposerId === this.myId ? true : undefined,
        };
      });

      socket.on("rule-vote-update", (vote: ActiveRuleVoteHud) => {
        if (!vote) return;
        const prevChoice = this.activeVote?.voteId === vote.voteId ? this.activeVote.myVote : undefined;
        this.activeVote = { ...vote, myVote: prevChoice };
      });

      socket.on(
        "rule-vote-resolved",
        (evt: { voteId: string; passed: boolean; ruleName: string; approveWeight: number; rejectWeight: number }) => {
          this.activeVote = null;
          if (!evt.passed) {
            this.addLog(`Vote rejected: ${evt.ruleName} (${evt.approveWeight}-${evt.rejectWeight})`);
          }
        },
      );

      socket.on("rule-activated", (evt: { rule: RuleMod; byName: string; durationSec: number }) => {
        this.activeVote = null;
        this.applyCustomRule(evt.rule, evt.byName, evt.durationSec || 25);
      });

      socket.on("dome-activated", (dome: DomeState) => {
        this.upsertDome(dome);
      });

      socket.on("loot-dropped", (evt: { drop: LootDropLogEntry; profile: ServerPlayerProfile }) => {
        if (!evt?.drop || !evt?.profile) return;
        const rarity: "common" | "rare" | "epic" =
          evt.drop.weapon || evt.drop.parts.essence > 0
            ? "epic"
            : evt.drop.parts.core > 0
              ? "rare"
              : "common";
        sfx.lootDrop(rarity);
        const label = evt.drop.weapon
          ? `DROP: ${evt.drop.weapon.name}!`
          : evt.drop.parts.essence > 0
            ? `+${evt.drop.parts.essence} ESSENCE!`
            : evt.drop.parts.core > 0
              ? `+${evt.drop.parts.core} CORE!`
              : `+${evt.drop.parts.shard} SHARD`;
        this.spawnFloat(
          this.player.pos,
          label,
          rarity === "epic" ? "#f59e0b" : rarity === "rare" ? "#c084fc" : "#38bdf8",
          rarity === "epic" ? 1.5 : 1.25,
        );
        this.cb.onLootDrop?.(evt.drop, evt.profile);
      });

      socket.on(
        "awakening-progress",
        (evt: { awakening: AwakeningState; completedNow: boolean }) => {
          if (evt?.awakening) {
            this.cb.onAwakeningUpdate?.(evt.awakening, Boolean(evt.completedNow));
          }
        },
      );

      socket.on("player-profile-sync", (evt: { profile: ServerPlayerProfile }) => {
        if (!evt?.profile) return;
        if (evt.profile.awakenedClass !== this.awakenedClass) {
          this.setAwakenedClass(evt.profile.awakenedClass);
        }
        this.cb.onPlayerProfileSync?.(evt.profile);
      });

      socket.on(
        "brew-used",
        (evt: {
          casterId: string;
          casterName: string;
          brewId: BrewId;
          brewName: string;
          color: string;
          expiresAt: number;
          cooldownUntil: number;
        }) => {
          const caster = this.fighters.find((f) => f.id === evt.casterId);
          if (caster) {
            this.spawnRing(caster.pos, "void", 3.6, evt.color);
            this.spawnParticles(caster.pos, evt.color, 12);
            this.spawnFloat(caster.pos, evt.brewName.toUpperCase(), evt.color, 1.3);
          }
          if (evt.casterId === this.myId) {
            this.activeBrew = { id: evt.brewId, expiresAt: evt.expiresAt };
            this.brewCooldownUntil = evt.cooldownUntil;
            sfx.brewDrink();
            this.cb.onBrewUsed?.(evt.brewId, evt.brewName, Math.round((evt.expiresAt - Date.now()) / 1000));
          }
        },
      );

      socket.on("brew-rejected", (evt: { reason?: string }) => {
        if (evt?.reason) {
          this.spawnFloat(this.player.pos, evt.reason.slice(0, 24), "#f59e0b", 0.95);
        }
      });
    } catch {
      this.connStatus = "offline";
      this.serverAuthoritative = false;
      this.cb.onConnectionChange?.("offline");
    }
  }

  private syncGlitchShardMesh(active: boolean, x: number, z: number) {
    const shard = this.scene.getObjectByName("GlitchShard");
    const light = this.scene.getObjectByName("GlitchShardLight");
    if (shard) {
      shard.visible = active;
      shard.position.set(x, 1.4, z);
    }
    if (light) {
      light.visible = active;
      light.position.set(x, 1.5, z);
    }
  }

  private activateGlitchReward(tempSkill: CustomSkill, durationMs: number) {
    this.activeTempSkill = { skill: tempSkill, expiresAt: Date.now() + durationMs };
    this.glitchFlickerUntil = Date.now() + 550;
    this.skillCooldowns[0] = 0;
    sfx.glitch();
    vibrate([25, 25, 45]);
    this.addLog(`GLITCH OVERCLOCK: ${tempSkill.name} unlocked for 15s!`);
    this.spawnFloat(this.player.pos, "GLITCH HACK!", "#e879f9", 1.55);
    this.spawnParticles(this.player.pos, "#e879f9", 14);
    this.cb.onGlitchClaimed?.(tempSkill);
  }

  public setMoveInput(x: number, y: number) {
    this.touchMove.set(x, y);
  }
  public pressAttack() {
    this.touchAttack = true;
  }
  public pressDash() {
    this.touchDash = true;
  }
  public pressJump() {
    this.performJump(this.player);
  }
  public setKeyboardEnabled(enabled: boolean) {
    this.enabledKeys = enabled;
  }
  public setWaveModalOpen(open: boolean) {
    this.waveModalOpen = open;
    this.enabledKeys = !open;
  }

  public setEquippedRule(rule: RuleMod | null) {
    this.equippedRuleMod = rule || newDefaultRule(this.player.name);
  }

  public setEquippedSkills(skills: EquippedSkillSlots) {
    this.equippedSkills = skills.map((s) => (s ? clampCustomSkill(s) : undefined)).filter(Boolean) as EquippedSkillSlots;
  }

  public setAwakenedClass(cls: AwakenedClassId | null) {
    this.awakenedClass = cls;
    this.player.spec = { ...this.player.spec, awakenedClass: cls };
    const classHpMult = cls === "warden" ? 1.1 : 1.0;
    this.player.maxHealth = computeMaxHealth(this.player.spec.stats.health, this.cardHpMult * classHpMult);
    this.player.health = Math.min(this.player.maxHealth, this.player.health);
    if (this.player.healthCtx && this.player.healthTex) {
      redrawFighterSprite(
        this.player.healthCtx,
        this.player.healthTex,
        this.player.name,
        this.player.health,
        this.player.maxHealth,
        cls,
      );
    }
  }

  public useBrew(brewId: BrewId) {
    if (!this.player.alive) return;
    const now = Date.now();
    const recipe = BREW_RECIPES[brewId];
    if (!recipe) return;
    if (this.activeBrew && now < this.activeBrew.expiresAt) {
      this.spawnFloat(this.player.pos, "BREW ACTIVE", "#f59e0b", 0.95);
      return;
    }
    if (now < this.brewCooldownUntil) {
      const rem = Math.ceil((this.brewCooldownUntil - now) / 1000);
      this.spawnFloat(this.player.pos, `BREW ${rem}S CD`, "#f59e0b", 0.95);
      return;
    }
    trackAnalyticsEvent("brew_used", { targetId: brewId });
    if (this.serverAuthoritative && this.socket?.connected) {
      this.socket.emit("use-brew", { brewId });
    } else {
      this.activeBrew = { id: brewId, expiresAt: now + recipe.durationSec * 1000 };
      this.brewCooldownUntil = now + BREW_COOLDOWN_MS;
      sfx.brewDrink();
      this.spawnRing(this.player.pos, "void", 3.6, recipe.color);
      this.spawnFloat(this.player.pos, recipe.name.toUpperCase(), recipe.color, 1.3);
      this.cb.onBrewUsed?.(brewId, recipe.name, recipe.durationSec);
    }
  }

  public setUtilityKind(kind: UtilityKind) {
    this.utilityKind = kind;
    this.utilityTotalCd = kind === "heal" ? 12 : 2.5;
  }

  public setCosmeticAura(colorHex: string | null) {
    this.cosmeticAuraColor = colorHex;
    this.equip(this.player.spec);
  }

  public useUtility() {
    if (!this.player.alive || this.utilityCooldown > 0) return;
    if (this.utilityKind === "heal") {
      if (this.playerEnergy < 25) {
        this.spawnFloat(this.player.pos, "LOW EN", "#f59e0b", 0.9);
        return;
      }
      this.utilityCooldown = 12;
      this.utilityTotalCd = 12;
      this.playerEnergy = Math.max(0, this.playerEnergy - 25);
      if (this.serverAuthoritative && this.socket?.connected) {
        this.socket.emit("use-utility", { kind: "heal" });
      } else {
        const healAmt = Math.max(8, Math.round(this.player.maxHealth * 0.18));
        this.player.health = Math.min(this.player.maxHealth, this.player.health + healAmt);
        this.spawnRing(this.player.pos, "ice", 3.6, "#22c55e");
        this.spawnFloat(this.player.pos, `+${healAmt} HP`, "#4ade80", 1.3);
        sfx.heal();
      }
    } else {
      this.utilityCooldown = 2.5;
      this.utilityTotalCd = 2.5;
      if (this.serverAuthoritative && this.socket?.connected) {
        this.socket.emit("use-utility", { kind: "emote" });
      } else {
        this.spawnFloat(this.player.pos, "GG! ★", "#facc15", 1.45);
        this.spawnParticles(this.player.pos, "#facc15", 8);
        sfx.emote();
      }
    }
    vibrate(20);
  }

  public useCustomSkill(slotIndex: number) {
    if (!this.player.alive || slotIndex < 0 || slotIndex > 3) return;
    if (slotIndex === 3 && !this.awakenedClass) return;
    const now = Date.now();
    if (this.activeTempSkill && now >= this.activeTempSkill.expiresAt) {
      this.activeTempSkill = null;
    }

    const activeSkill =
      slotIndex === 0 && this.activeTempSkill ? this.activeTempSkill.skill : this.equippedSkills[slotIndex];
    if (!activeSkill) return;

    const isFocusBrew = this.activeBrew && now < this.activeBrew.expiresAt && this.activeBrew.id === "focus";
    const effCost = isFocusBrew ? Math.max(5, Math.round(activeSkill.cost * 0.85)) : activeSkill.cost;

    if (this.skillCooldowns[slotIndex] > 0) return;
    if (this.playerEnergy < effCost) {
      this.spawnFloat(this.player.pos, `NEED ${effCost} EN`, "#f59e0b", 0.95);
      return;
    }

    const phys = this.getPhysicsForPos(this.player.pos.x, this.player.pos.z, true);
    const tricksterCd = this.awakenedClass === "trickster" ? 0.85 : 1.0;
    this.skillCooldowns[slotIndex] = Math.max(1.5, activeSkill.cooldown * phys.cdMult * tricksterCd);
    this.playerEnergy = Math.max(0, this.playerEnergy - effCost);
    this.player.castAnimTimer = 0.28;
    vibrate(28);
    trackAnalyticsEvent("skill_used", { targetId: activeSkill.id });

    this.spawnSkillVisual(this.player.pos, this.player.facing, activeSkill, true);

    if (this.serverAuthoritative && this.socket?.connected) {
      this.socket.emit("use-skill", { slot: slotIndex, skill: activeSkill });
      if (activeSkill.shape === "shield") {
        this.playerShieldUntil = now + 1400 + activeSkill.power * 160;
      } else if (activeSkill.shape === "dash") {
        const traitRange = this.player.spec.weaponTrait?.bonusStat === "range" ? 1.05 : 1.0;
        const meters = (2.5 + activeSkill.range * 1.1) * phys.sizeScale * traitRange;
        const dashDist = Math.min(11, meters * 0.72);
        this.player.pos.x = Math.max(-ARENA + 1.2, Math.min(ARENA - 1.2, this.player.pos.x + Math.sin(this.player.facing) * dashDist));
        this.player.pos.z = Math.max(-ARENA + 1.2, Math.min(ARENA - 1.2, this.player.pos.z + Math.cos(this.player.facing) * dashDist));
      }
    } else {
      this.executeOfflineSkill(this.player, activeSkill);
    }
  }

  private spawnSkillVisual(pos: THREE.Vector3, facing: number, skill: CustomSkill, localCaster = false) {
    const variantAccent =
      skill.elementVariant && skill.elementVariant !== "standard"
        ? ELEMENT_VARIANTS[skill.elementVariant]?.accentHex
        : null;
    const col = variantAccent || skill.color || SKILL_ELEMENT_COLORS[skill.element] || "#22d3ee";
    const phys = this.getPhysicsForPos(pos.x, pos.z, localCaster);
    const meters = (2.5 + skill.range * 1.1) * phys.sizeScale;

    if (skill.element === "fire") sfx.fireBurst();
    else if (skill.element === "ice") sfx.iceBurst();
    else if (skill.element === "lightning") sfx.lightning();
    else if (skill.element === "void") sfx.voidBurst();
    else sfx.gravityBurst();

    if (skill.shape === "shield") {
      sfx.shield();
      this.spawnRing(pos, skill.element, 3.2, col);
      return;
    }

    if (skill.shape === "summon-orb") {
      const orbMesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.32, 0),
        new THREE.MeshBasicMaterial({ color: col }),
      );
      orbMesh.position.set(pos.x + Math.sin(facing) * 1.2, 1.15, pos.z + Math.cos(facing) * 1.2);
      this.scene.add(orbMesh);
      this.visualOrbs.push({
        mesh: orbMesh,
        expiresAt: Date.now() + 5500,
        angle: 0,
        ownerPos: pos,
      });
      this.spawnParticles(orbMesh.position, col, 8);
      return;
    }

    if (skill.shape === "cone" || skill.shape === "dash") {
      this.spawnTrail(pos, facing, col, meters * 0.45);
      this.spawnParticles(pos, col, 10);
      return;
    }

    if (skill.shape === "ring" || skill.shape === "pull") {
      this.spawnRing(pos, skill.element, meters * 0.9, col);
      this.spawnParticles(pos, col, 12);
    }
  }

  private executeOfflineSkill(caster: Fighter, skill: CustomSkill) {
    const phys = this.getPhysicsForPos(caster.pos.x, caster.pos.z, caster.isPlayer);
    const meters = (2.5 + skill.range * 1.1) * phys.sizeScale;
    const fwdX = Math.sin(caster.facing);
    const fwdZ = Math.cos(caster.facing);
    const atkId = `skill-${caster.id}-${++this.atkSeq}`;

    if (skill.shape === "shield") {
      this.playerShieldUntil = Date.now() + 1400 + skill.power * 160;
      return;
    }

    if (skill.shape === "projectile") {
      const slot = this.projPool.find((p) => !p.active);
      if (!slot) return;
      const spd = (12 + skill.speed * 1.2) * phys.projSpeed;
      slot.active = true;
      slot.attackId = atkId;
      slot.visualOnly = false;
      slot.hitTargets.clear();
      slot.ownerId = caster.id;
      slot.life = Math.min(2.0, meters / spd + 0.25);
      slot.el = skill.element;
      slot.source = "skill";
      slot.skillPower = skill.power;
      (slot.mesh.material as THREE.MeshBasicMaterial).color.set(skill.color || SKILL_ELEMENT_COLORS[skill.element]);
      slot.mesh.position.copy(caster.pos).add(new THREE.Vector3(fwdX * 0.8, 0.9, fwdZ * 0.8));
      slot.vel.set(fwdX * spd, 0, fwdZ * spd);
      slot.mesh.visible = true;
      return;
    }

    if (skill.shape === "dash") {
      const dashDist = Math.min(11, meters * 0.72);
      const midX = caster.pos.x + fwdX * dashDist * 0.5;
      const midZ = caster.pos.z + fwdZ * dashDist * 0.5;
      caster.pos.x = Math.max(-ARENA + 1.2, Math.min(ARENA - 1.2, caster.pos.x + fwdX * dashDist));
      caster.pos.z = Math.max(-ARENA + 1.2, Math.min(ARENA - 1.2, caster.pos.z + fwdZ * dashDist));
      for (const o of this.fighters) {
        if (o === caster || !o.alive || (o.isEcho && o.echoOwnerId === caster.id)) continue;
        const dEnd = o.pos.distanceTo(caster.pos);
        const dMid = Math.hypot(o.pos.x - midX, o.pos.z - midZ);
        if (Math.min(dEnd, dMid) <= 2.6) {
          this.applyOfflineDamage(o, "skill", atkId, caster, skill.power, skill.element);
        }
      }
      return;
    }

    for (const o of this.fighters) {
      if (o === caster || !o.alive || (o.isEcho && o.echoOwnerId === caster.id)) continue;
      const dx = o.pos.x - caster.pos.x;
      const dz = o.pos.z - caster.pos.z;
      const d = Math.hypot(dx, dz);
      if (d <= meters) {
        if (skill.shape === "cone") {
          const dot = d > 0.01 ? (dx / d) * fwdX + (dz / d) * fwdZ : 1;
          if (dot < 0.35) continue;
        }
        this.applyOfflineDamage(o, "skill", atkId, caster, skill.power, skill.element);
        if (skill.shape === "pull" && !o.isRemote && d > 0.6) {
          o.pos.x += ((caster.pos.x - o.pos.x) / d) * Math.min(3.5, d * 0.5);
          o.pos.z += ((caster.pos.z - o.pos.z) / d) * Math.min(3.5, d * 0.5);
        }
      }
    }
  }

  public activateDome() {
    if (this.domeCharge < 100 || !this.player.alive) return;
    this.domeCharge = 0;
    sfx.domeActivate();
    vibrate([30, 20, 60]);
    if (!this.reducedMotion) this.slowMoTimer = 0.3;
    trackAnalyticsEvent("dome_used", { ruleId: this.equippedRuleMod.id });
    this.cb.onDomeActivated?.();

    const localDome: DomeState = {
      id: `dome-${this.myId}-${Date.now().toString(36)}`,
      ownerId: this.myId,
      ownerName: this.player.name,
      x: this.player.pos.x,
      y: this.player.pos.y,
      z: this.player.pos.z,
      radius: 8,
      rule: this.equippedRuleMod,
      expiresAt: Date.now() + 10_000,
    };
    this.upsertDome(localDome);
    this.addLog(`${this.player.name} deployed Rule Dome: ${this.equippedRuleMod.name}`);

    if (this.socket && this.socket.connected) {
      this.socket.emit("activate-dome", { rule: this.equippedRuleMod });
    }
  }

  public applyRuleCard(card: RuleCard) {
    this.activeCards.push(card);
    sfx.cardPick();
    trackAnalyticsEvent("card_picked", { targetId: card.id });

    const applyDelta = (stat: RuleCard["buff"]["stat"], mult: number) => {
      if (stat === "damage") this.cardDmgMult = Math.max(0.5, Math.min(2.2, this.cardDmgMult * mult));
      if (stat === "speed") this.cardSpeedMult = Math.max(0.5, Math.min(2.0, this.cardSpeedMult * mult));
      if (stat === "jump") this.cardJumpMult = Math.max(0.5, Math.min(2.0, this.cardJumpMult * mult));
      if (stat === "cooldown") this.cardCdMult = Math.max(0.5, Math.min(1.8, this.cardCdMult / mult));
      if (stat === "projSpeed") this.cardProjSpeedMult = Math.max(0.5, Math.min(2.0, this.cardProjSpeedMult * mult));
      if (stat === "domeCharge") this.cardDomeChargeMult = Math.max(0.6, Math.min(2.0, this.cardDomeChargeMult * mult));
      if (stat === "health") {
        this.cardHpMult = Math.max(0.5, Math.min(2.2, this.cardHpMult * mult));
        this.player.maxHealth = computeMaxHealth(this.player.spec.stats.health, this.cardHpMult);
        this.player.health = Math.min(this.player.maxHealth, Math.max(15, Math.round(this.player.health * mult)));
      }
    };
    applyDelta(card.buff.stat, 1 + card.buff.pct / 100);
    applyDelta(card.drawback.stat, 1 - card.drawback.pct / 100);
    this.addLog(`Card: ${card.name} (+${card.buff.pct}% ${card.buff.stat})`);
    this.waveModalOpen = false;
    this.enabledKeys = true;

    if (this.socket && this.socket.connected) {
      this.socket.emit("pick-card", { cardId: card.id });
    }
  }

  private getDomeAt(x: number, z: number): DomeState | null {
    const now = Date.now();
    for (let i = this.domes.length - 1; i >= 0; i--) {
      const d = this.domes[i].dome;
      if (now >= d.expiresAt) continue;
      const dx = x - d.x;
      const dz = z - d.z;
      if (dx * dx + dz * dz <= d.radius * d.radius) {
        return d;
      }
    }
    return null;
  }

  private getPhysicsForPos(x: number, z: number, isPlayer: boolean) {
    const dome = this.getDomeAt(x, z);
    const r = dome ? dome.rule : this.activeRuleMod;
    const now = Date.now();
    const activeBrewId = isPlayer && this.activeBrew && now < this.activeBrew.expiresAt ? this.activeBrew.id : null;
    const brewSpd = activeBrewId === "haste" ? 1.14 : activeBrewId === "glitch-step" ? 1.12 : 1.0;
    const traitSpd = isPlayer && this.player.spec.weaponTrait?.bonusStat === "speed" ? 1.05 : 1.0;
    const traitRange = isPlayer && this.player.spec.weaponTrait?.bonusStat === "range" ? 1.05 : 1.0;
    return {
      gravity: 22 * (r ? r.gravity : 1.0),
      speedMult: (r ? r.speedMult : 1.0) * (isPlayer ? this.cardSpeedMult * brewSpd * traitSpd : 1.0),
      dmgMult: (r ? r.damageMult : 1.0) * (isPlayer ? this.cardDmgMult : 1.0),
      jumpMult: (r ? r.jumpMult : 1.0) * (isPlayer ? this.cardJumpMult : 1.0),
      sizeScale: (r ? r.size : 1.0) * traitRange,
      projSpeed: (r ? r.projectileSpeed : 1.0) * (isPlayer ? this.cardProjSpeedMult * traitSpd : 1.0),
      cdMult: (r ? Math.max(0.25, 1 - r.chaos * 0.006) : 1.0) * (isPlayer ? this.cardCdMult : 1.0),
      dome,
    };
  }

  private upsertDome(dome: DomeState) {
    for (let i = this.domes.length - 1; i >= 0; i--) {
      if (this.domes[i].dome.id === dome.id || this.domes[i].dome.ownerId === dome.ownerId) {
        this.disposeDomeVisual(this.domes[i]);
        this.domes.splice(i, 1);
      }
    }
    const cb = getAccessibilitySettings().colorblindSafe;
    const color = getLightingAccent(dome.rule.lighting, cb);
    const { mesh, ring } = createDomeMesh(dome.radius, color);
    mesh.position.set(dome.x, 0.2, dome.z);
    ring.position.set(dome.x, 0.05, dome.z);
    this.scene.add(mesh);
    this.scene.add(ring);
    this.domes.push({ dome, mesh, ring });
  }

  private syncDomes(serverDomes: DomeState[]) {
    const keepIds = new Set(serverDomes.map((d) => d.id));
    for (let i = this.domes.length - 1; i >= 0; i--) {
      if (!keepIds.has(this.domes[i].dome.id)) {
        this.disposeDomeVisual(this.domes[i]);
        this.domes.splice(i, 1);
      }
    }
    for (const sd of serverDomes) {
      if (!this.domes.some((v) => v.dome.id === sd.id)) {
        this.upsertDome(sd);
      }
    }
  }

  private disposeDomeVisual(v: ActiveDomeVisual) {
    this.scene.remove(v.mesh);
    this.scene.remove(v.ring);
    v.mesh.geometry.dispose();
    (v.mesh.material as THREE.Material).dispose();
    v.ring.geometry.dispose();
    (v.ring.material as THREE.Material).dispose();
  }

  private initHighlightRecorder() {
    try {
      const canvas = this.renderer.domElement as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };
      if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") return;
      const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
        ? "video/webm;codecs=vp8"
        : MediaRecorder.isTypeSupported("video/webm")
          ? "video/webm"
          : "";
      if (!mime) return;
      this.recordMime = mime;
      this.startRollingRecorder();
    } catch {
      // Fail silently
    }
  }

  private startRollingRecorder() {
    try {
      const canvas = this.renderer.domElement as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream };
      if (!canvas.captureStream || !this.recordMime || this.disposed) return;
      const stream = canvas.captureStream(15);
      const rec = new MediaRecorder(stream, {
        mimeType: this.recordMime,
        videoBitsPerSecond: 450_000,
      });
      this.recordedChunks = [];
      this.recorderStartedAt = Date.now();
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.recordedChunks.push(ev.data);
      };
      rec.onstop = () => {
        if (this.pendingClipReason && this.recordedChunks.length > 0 && !this.disposed) {
          const blob = new Blob(this.recordedChunks, { type: this.recordMime });
          const reason = this.pendingClipReason;
          this.pendingClipReason = null;
          if (blob.size > 1024) this.cb.onHighlightClip?.(blob, reason);
        }
        this.recordedChunks = [];
        if (!this.disposed) this.startRollingRecorder();
      };
      rec.start(1000);
      this.recorder = rec;
    } catch {
      this.recorder = null;
    }
  }

  private triggerHighlightClip(reason: string) {
    try {
      if (!this.recorder || this.recorder.state !== "recording" || this.pendingClipReason) return;
      this.pendingClipReason = reason;
      this.clipStopTimeout = window.setTimeout(() => {
        try {
          if (this.recorder && this.recorder.state === "recording") this.recorder.stop();
        } catch {
          this.pendingClipReason = null;
        }
      }, 1400);
    } catch {
      this.pendingClipReason = null;
    }
  }

  public setChaosMode(on: boolean) {
    this.chaosMode = on;
    if (on) {
      this.chaosCountdown = 5;
      this.refreshTopRules();
    }
  }

  private refreshTopRules() {
    fetch("/api/shop/trending")
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.top10Rules) && d.top10Rules.length > 0) {
          this.topRulesCache = d.top10Rules;
        }
      })
      .catch(() => {});
  }

  public equip(spec: CharacterSpec) {
    this.scene.remove(this.player.built.group);
    this.player.built.dispose();
    if (spec.awakenedClass !== undefined) {
      this.awakenedClass = spec.awakenedClass || null;
    }
    this.player.spec = { ...spec, awakenedClass: this.awakenedClass };
    this.player.name = (spec.name || "FIGHTER").replace(/[^a-zA-Z0-9 #_\-·]/g, "").trim();
    const built = buildCharacter(this.player.spec, {
      outlines: this.quality === "high" && !isLowDataMode(),
      cosmeticAuraColor: this.cosmeticAuraColor,
    });
    built.group.scale.setScalar(this.sizeScale);
    this.scene.add(built.group);
    this.player.built = built;
    if (this.player.spriteName) built.group.add(this.player.spriteName);
    built.group.add(this.playerShieldMesh);
    const classHpMult = this.awakenedClass === "warden" ? 1.1 : 1.0;
    this.player.maxHealth = computeMaxHealth(spec.stats.health, this.cardHpMult * classHpMult);
    this.player.health = this.player.maxHealth;
    if (this.player.healthCtx && this.player.healthTex) {
      redrawFighterSprite(
        this.player.healthCtx,
        this.player.healthTex,
        this.player.name,
        this.player.health,
        this.player.maxHealth,
        this.awakenedClass,
      );
    }
    this.socket?.emit("update-spec", { spec: this.player.spec });
  }

  public castRuleVote(approve: boolean) {
    if (!this.activeVote) return;
    this.activeVote = { ...this.activeVote, myVote: approve };
    if (this.serverAuthoritative && this.socket?.connected) {
      this.socket.emit("cast-rule-vote", { approve });
    }
  }

  public proposeRule(r: WorldRule, customRule?: RuleMod) {
    const cost = getRuleProposeCost(this.awakenedClass);
    if (this.rulePoints < cost && !customRule) return;
    if (!customRule) {
      this.rulePoints = Math.max(0, this.rulePoints - cost);
    } else if (this.rulePoints >= cost) {
      this.rulePoints = Math.max(0, this.rulePoints - cost);
    }

    const ruleToPropose = customRule || this.presetToRuleMod(r);
    if (this.serverAuthoritative && this.socket?.connected) {
      this.socket.emit("propose-rule", { rule: ruleToPropose });
      return;
    }
    this.applyCustomRule(ruleToPropose, this.player.name, 25);
  }

  private presetToRuleMod(r: WorldRule): RuleMod {
    const base = newDefaultRule(this.player.name);
    if (r === "lowgravity") return { ...base, id: "rule-lowgravity", name: "Low Gravity 0.35x", gravity: 0.35, jumpMult: 2.2, lighting: "void" };
    if (r === "hyperspeed") return { ...base, id: "rule-hyperspeed", name: "Hyper Speed 1.8x", speedMult: 1.8, projectileSpeed: 1.6, lighting: "neon" };
    if (r === "overdrive") return { ...base, id: "rule-overdrive", name: "Overdrive 2.2x DMG", damageMult: 2.2, size: 1.25, lighting: "dusk" };
    if (r === "chaos") return { ...base, id: "rule-chaos", name: "Chaos Arena", chaos: 90, speedMult: 1.6, projectileSpeed: 1.8, lighting: "glitch" };
    return base;
  }

  public applyCustomRule(mod: RuleMod, byName: string, durationSec = 25) {
    this.activeRuleMod = mod;
    this.rule = "custom";
    this.ruleTimer = durationSec;
    this.gravity = 22 * mod.gravity;
    this.speedMult = mod.speedMult;
    this.dmgMult = mod.damageMult;
    this.jumpMult = mod.jumpMult;
    this.sizeScale = mod.size;
    this.projSpeed = mod.projectileSpeed;
    this.cdMult = Math.max(0.25, 1 - mod.chaos * 0.006);

    for (const f of this.fighters) {
      f.built.group.scale.setScalar(this.sizeScale);
    }

    this.applyLightingPreset(mod.lighting);
    sfx.ruleActivate();
    this.cb.onRuleBanner?.(mod.name, byName, mod);
    this.addLog(`Rule active: ${mod.name} (${byName})`);
  }

  private resetRule() {
    this.rule = "none";
    this.activeRuleMod = null;
    this.gravity = 22;
    this.speedMult = 1;
    this.dmgMult = 1;
    this.jumpMult = 1;
    this.sizeScale = 1;
    this.projSpeed = 1;
    this.cdMult = 1;
    for (const f of this.fighters) {
      f.built.group.scale.setScalar(1);
    }
    this.applyLightingPreset("neon");
  }

  private applyLightingPreset(presetKey: RuleLighting) {
    const p = LIGHTING_PRESETS[presetKey] || LIGHTING_PRESETS.neon;
    this.envTarget = createPaletteFromRule(presetKey);
    this.envLerpAlpha = 0; // smoothly interpolates over 1.0s inside updateEnvironmentColors

    const pillarMat = this.pillarInstanced.material as THREE.MeshStandardMaterial;
    pillarMat.emissiveIntensity = presetKey === "glitch" ? 1.45 : 1.1;
    (this.edgeRingMesh.material as THREE.MeshBasicMaterial).color.setHex(p.gridPrimary);
    (this.landmarkInstanced.material as THREE.MeshBasicMaterial).color.setHex(p.gridPrimary);

    this.scene.remove(this.gridHelper);
    this.gridHelper.geometry.dispose();
    (this.gridHelper.material as THREE.Material).dispose();
    this.gridHelper = new THREE.GridHelper(ARENA * 2, 18, p.gridPrimary, 0x172536);
    this.gridHelper.position.y = 0.015;
    this.scene.add(this.gridHelper);
  }

  private updateEnvironmentColors(dt: number) {
    if (this.envLerpAlpha >= 1) return;
    this.envLerpAlpha = Math.min(1, this.envLerpAlpha + dt); // 1.0s smooth color grading
    const a = this.envLerpAlpha;
    this.envCurrent.fogColor.lerp(this.envTarget.fogColor, a * 0.16);
    this.envCurrent.hemiSky.lerp(this.envTarget.hemiSky, a * 0.16);
    this.envCurrent.hemiGround.lerp(this.envTarget.hemiGround, a * 0.16);
    this.envCurrent.dirColor.lerp(this.envTarget.dirColor, a * 0.16);
    this.envCurrent.rimColor.lerp(this.envTarget.rimColor, a * 0.16);
    this.envCurrent.pillarEmissive.lerp(this.envTarget.pillarEmissive, a * 0.16);
    this.envCurrent.skyTop.lerp(this.envTarget.skyTop, a * 0.16);
    this.envCurrent.skyBottom.lerp(this.envTarget.skyBottom, a * 0.16);

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.envCurrent.fogColor);
      this.scene.fog.density = THREE.MathUtils.lerp(this.scene.fog.density, this.envTarget.fogDensity, a * 0.16);
    }
    this.hemiLight.color.copy(this.envCurrent.hemiSky);
    this.hemiLight.groundColor.copy(this.envCurrent.hemiGround);
    this.hemiLight.intensity = THREE.MathUtils.lerp(this.hemiLight.intensity, this.envTarget.hemiInt, a * 0.16);
    this.dirLight.color.copy(this.envCurrent.dirColor);
    this.rimLight.color.copy(this.envCurrent.rimColor);
    (this.pillarInstanced.material as THREE.MeshStandardMaterial).emissive.copy(this.envCurrent.pillarEmissive);
    this.skyboxMat.uniforms.uTop.value.copy(this.envCurrent.skyTop);
    this.skyboxMat.uniforms.uBottom.value.copy(this.envCurrent.skyBottom);
  }

  private addLog(txt: string, attackerIsBot = false, targetIsBot = false) {
    this.killFeed.unshift(txt);
    if (this.killFeed.length > 5) this.killFeed.pop();
    this.killFeedItems.unshift({
      id: `kf-${++this.killFeedSeq}`,
      text: txt,
      attackerIsBot,
      targetIsBot,
    });
    if (this.killFeedItems.length > 5) this.killFeedItems.pop();
  }

  private spawnFloat(pos: THREE.Vector3, text: string, color = "#22d3ee", scaleMult = 1.0) {
    const slot = this.floatPool.find((f) => !f.active) || this.floatPool[0];
    if (!slot) return;
    slot.active = true;
    slot.life = 0.9;
    slot.vy = 2.05;
    slot.baseScale = scaleMult;
    slot.ctx.clearRect(0, 0, 224, 112);
    slot.ctx.font = scaleMult > 1.15 ? "bold 50px 'Orbitron', sans-serif" : "bold 42px 'Orbitron', sans-serif";
    slot.ctx.textAlign = "center";
    slot.ctx.textBaseline = "middle";
    slot.ctx.fillStyle = color;
    slot.ctx.strokeStyle = "rgba(0,0,0,0.92)";
    slot.ctx.lineWidth = 6;
    slot.ctx.strokeText(text, 112, 56);
    slot.ctx.fillText(text, 112, 56);
    slot.tex.needsUpdate = true;
    slot.sprite.scale.set(1.65 * scaleMult, 0.85 * scaleMult, 1);
    slot.sprite.position.set(
      pos.x + (Math.random() - 0.5) * 0.4,
      pos.y + 1.85 * this.sizeScale,
      pos.z + (Math.random() - 0.5) * 0.4,
    );
    slot.sprite.visible = true;
  }

  private spawnParticles(pos: THREE.Vector3, colorHex: string, count: number) {
    const limit = this.quality === "low" ? Math.min(3, count) : count;
    let spawned = 0;
    for (const p of this.partPool) {
      if (p.active) continue;
      p.active = true;
      p.life = p.maxLife;
      (p.mesh.material as THREE.MeshBasicMaterial).color.set(colorHex);
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = 1;
      p.mesh.position.set(pos.x, pos.y + 0.85, pos.z);
      p.vel.set((Math.random() - 0.5) * 7.5, 2 + Math.random() * 4.5, (Math.random() - 0.5) * 7.5);
      p.mesh.visible = true;
      spawned++;
      if (spawned >= limit) break;
    }
  }

  private spawnRing(pos: THREE.Vector3, el: SkillElement, targetScale = 6.5, customColor?: string) {
    const col = customColor || SKILL_ELEMENT_COLORS[el] || ELEMENT_COLORS[el as ElementType] || "#22d3ee";
    const slot = this.ringPool.find((r) => !r.active) || this.ringPool[0];
    if (slot) {
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.55;
      slot.targetScale = targetScale;
      slot.mesh.scale.set(1, 1, 1);
      (slot.mesh.material as THREE.MeshBasicMaterial).color.set(col);
      (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
      slot.mesh.position.set(pos.x, 0.12, pos.z);
      slot.mesh.visible = true;
    }
    this.spawnParticles(pos, col, 6);
    if (!customColor) {
      if (el === "fire") sfx.fireBurst();
      else if (el === "ice") sfx.iceBurst();
      else if (el === "lightning") sfx.lightning();
      else if (el === "void") sfx.voidBurst();
      else sfx.gravityBurst();
    }
  }

  private spawnTrail(pos: THREE.Vector3, facing: number, colorHex: string, scale = 1.15) {
    if (this.quality === "low" && isLowDataMode()) return;
    const slot = this.trailPool.find((tr) => !tr.active) || this.trailPool[0];
    if (!slot) return;
    slot.active = true;
    slot.life = slot.maxLife;
    slot.mesh.position.set(pos.x, pos.y + 0.95, pos.z);
    slot.mesh.rotation.set(-Math.PI / 2, 0, -facing + Math.PI / 2);
    slot.mesh.scale.setScalar(scale);
    (slot.mesh.material as THREE.MeshBasicMaterial).color.set(colorHex);
    (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
    slot.mesh.visible = true;
  }

  private spawnTelegraph(x: number, z: number, radius = 2.0, durationSec = 0.3) {
    const slot = this.telegraphPool.find((tg) => !tg.active) || this.telegraphPool[0];
    if (!slot) return;
    slot.active = true;
    slot.life = 0;
    slot.maxLife = durationSec;
    slot.baseScale = Math.max(1.0, radius);
    slot.mesh.position.set(x, 0.06, z);
    slot.mesh.scale.setScalar(0.35);
    (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.85;
    slot.mesh.visible = true;
  }

  private spawnProjectile(shooter: Fighter, el: SkillElement, speedMultOverride = 1, lifeSec = 1.35) {
    const slot = this.projPool.find((p) => !p.active);
    if (!slot) return;
    const phys = this.getPhysicsForPos(shooter.pos.x, shooter.pos.z, shooter.isPlayer);
    const fwdX = Math.sin(shooter.facing);
    const fwdZ = Math.cos(shooter.facing);
    slot.active = true;
    slot.attackId = `proj-${shooter.id}-${++this.atkSeq}`;
    slot.visualOnly = false;
    slot.hitTargets.clear();
    slot.ownerId = shooter.id;
    slot.life = lifeSec;
    slot.el = el;
    slot.source = "projectile";
    slot.skillPower = 5;
    (slot.mesh.material as THREE.MeshBasicMaterial).color.set(SKILL_ELEMENT_COLORS[el] || "#22d3ee");
    slot.mesh.position.set(shooter.pos.x + fwdX * 0.7, shooter.pos.y + 0.9 * phys.sizeScale, shooter.pos.z + fwdZ * 0.7);
    slot.vel.set(fwdX * 14 * phys.projSpeed * speedMultOverride, 0, fwdZ * 14 * phys.projSpeed * speedMultOverride);
    slot.mesh.visible = true;
  }

  private performJump(f: Fighter) {
    if (!f.onGround || !f.alive) return;
    const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, f.isPlayer);
    f.vel.y = 9.2 * phys.jumpMult;
    f.onGround = false;
    sfx.jump();
    if (f.spec.power.trigger === "ON_JUMP") this.triggerAbility(f);
  }

  private triggerAbility(f: Fighter) {
    if (f.cooldown > 0 || !f.alive) return;
    const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, f.isPlayer);
    f.cooldown = Math.max(0.55, (2.2 - f.spec.stats.power * 0.025) * phys.cdMult);
    f.castAnimTimer = 0.25;
    const el = f.spec.power.element;
    this.spawnRing(f.pos, el, 6.5);
    this.spawnProjectile(f, el);

    const shockId = `shock-${f.id}-${++this.atkSeq}`;
    for (const o of this.fighters) {
      if (o === f || !o.alive || (f.isEcho && (o.id === f.echoOwnerId || o.isEcho))) continue;
      const d = o.pos.distanceTo(f.pos);
      if (d <= 5.2 * phys.sizeScale) {
        if (this.serverAuthoritative) {
          if (f.isPlayer) {
            this.socket?.emit("combat-hit", { targetId: o.id, kind: "shockwave", attackId: shockId });
          }
        } else {
          this.applyOfflineDamage(o, "shockwave", shockId, f);
        }
        if (el === "gravity" && !o.isRemote) {
          this.tmpVecA.copy(o.pos).sub(f.pos).setY(0).normalize();
          o.vel.addScaledVector(this.tmpVecA, 12);
          o.vel.y += 8;
        }
      }
    }
  }

  private showHitEffects(
    target: Fighter,
    from: Fighter,
    amount: number,
    source: AttackSource,
    element?: SkillElement,
    isCrit = false,
  ) {
    const elCol = element
      ? SKILL_ELEMENT_COLORS[element]
      : target.isPlayer
        ? "#ef4444"
        : SKILL_ELEMENT_COLORS[from.spec.power.element] || "#ffdd55";
    const dmgLabel = isCrit ? `-${Math.round(amount)}!` : `-${Math.round(amount)}`;
    this.spawnFloat(target.pos, dmgLabel, target.isPlayer ? "#ef4444" : elCol, isCrit ? 1.4 : 1.12);
    this.spawnParticles(target.pos, elCol, isCrit ? 9 : 6);
    const intensity = source === "skill" || isCrit ? 1.35 : source === "shockwave" ? 1.2 : 1.0;
    sfx.hit(intensity, isCrit ? 1.12 : 1.0);

    if (from.isPlayer || target.isPlayer) {
      vibrate(isCrit ? 35 : 22);
      if (!this.reducedMotion) {
        this.hitStopTimer = source === "skill" || isCrit ? 0.06 : 0.042;
        this.shakeTimer = 0.11;
        this.shakeIntensity = Math.min(0.45, 0.14 + (amount / Math.max(1, target.maxHealth)) * 1.8);
      }
    }
    if (target.isPlayer && source !== "projectile" && from !== target) {
      this.tmpVecA.copy(target.pos).sub(from.pos).setY(0);
      if (this.tmpVecA.lengthSq() > 0.001) {
        this.tmpVecA.normalize();
        target.vel.addScaledVector(this.tmpVecA, source === "shockwave" ? 8 : 4.5);
      }
    }
  }

  private applyOfflineDamage(
    target: Fighter,
    source: AttackSource,
    attackId: string,
    from: Fighter,
    skillPower = 5,
    skillElement?: SkillElement,
  ) {
    if (!target.alive || target.id === from.id) return;
    if (from.isEcho && (target.id === from.echoOwnerId || target.isEcho)) return;

    const now = Date.now();
    if (!target.hitAttackIds) target.hitAttackIds = new Map();
    for (const [aid, ts] of target.hitAttackIds.entries()) {
      if (now - ts > 6000) target.hitAttackIds.delete(aid);
    }
    if (target.hitAttackIds.has(attackId)) return;
    if (target.invulnUntil && now < target.invulnUntil) return;
    target.hitAttackIds.set(attackId, now);

    const baseDamage = computeBaseDamage(source, from.spec.stats.power, skillPower);
    const dome = this.getDomeAt(from.pos.x, from.pos.z);
    const ruleMult = dome ? 1.0 : (this.activeRuleMod?.damageMult ?? 1.0);
    const domeMult = dome ? dome.rule.damageMult : 1.0;
    const cardMult = from.isPlayer ? this.cardDmgMult : 1.0;
    const comboMult = computeComboMultiplier(from.isPlayer ? this.comboCount : 0);
    const { raw: rawCombined, clamped: clampedCombined } = computeCombinedMultiplier({
      rule: ruleMult,
      card: cardMult,
      combo: comboMult,
      dome: domeMult,
    });

    const shieldMit = target.isPlayer && this.playerShieldUntil > now ? 0.55 : 1.0;
    const scaled = Math.max(1, Math.round(baseDamage * clampedCombined * shieldMit));
    const perHitCap = Math.max(1, Math.floor((target.maxHealth * 10) / 100));
    target.damageHistory = (target.damageHistory || []).filter((e) => now - e.at < 1000);
    const dmgLastSec = target.damageHistory.reduce((a, b) => a + b.amount, 0);
    const perSecCap = Math.max(1, Math.floor((target.maxHealth * 25) / 100));
    const secBudget = Math.max(0, perSecCap - dmgLastSec);
    const finalDamage = Math.max(0, Math.min(scaled, perHitCap, secBudget));
    if (finalDamage <= 0) return;

    const hpBefore = Math.round(target.health);
    target.health = Math.max(0, target.health - finalDamage);
    const hpAfter = Math.round(target.health);
    target.invulnUntil = now + IFRAME_MS;
    target.damageHistory.push({ at: now, amount: finalDamage });
    target.hitsTakenThisLife = (target.hitsTakenThisLife || 0) + 1;
    if (target.isPlayer) this.myHitsThisLife = target.hitsTakenThisLife;

    const isKilled = target.health <= 0;
    const hitsToKill = isKilled ? target.hitsTakenThisLife : undefined;
    if (isKilled) {
      this.lastDeathHitsToKill = { targetName: target.name, hits: target.hitsTakenThisLife };
    }

    const isCrit = clampedCombined >= 1.4 || source === "skill";
    this.lastHitDebug = {
      attackId,
      attackerId: from.id,
      attackerName: from.name,
      attackerKind: from.isBot ? "bot" : "player",
      targetId: target.id,
      targetName: target.name,
      targetKind: target.isBot ? "bot" : "player",
      source,
      element: skillElement || from.spec.power.element,
      isCrit,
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
      cappedBy: finalDamage < scaled ? (secBudget <= perHitCap && finalDamage === secBudget ? "per_sec_cap" : "10pct_cap") : null,
      iFramesMs: IFRAME_MS,
      at: now,
    };

    this.showHitEffects(target, from, finalDamage, source, skillElement, isCrit);

    if (target.health <= 0) {
      target.alive = false;
      target.built.group.visible = false;
      target.respawnAt = target.isEcho ? 999999 : this.clock.elapsedTime + (target.isDummy ? 2.2 : 4.0);
      const credit = from.isEcho && from.echoOwnerId === this.myId ? this.player : from;
      credit.score += 50;
      if (!target.isDummy && !this.reducedMotion) this.slowMoTimer = 0.3;

      if (credit.isPlayer) {
        this.rulePoints += RULE_REWARD;
        this.comboCount++;
        this.comboTimer = 4.5;
        sfx.combo(this.comboCount);
        const inDome = !!this.getDomeAt(credit.pos.x, credit.pos.z);
        const chargeGain = (35 + (this.comboCount >= 2 ? 20 : 0)) * this.cardDomeChargeMult;
        this.domeCharge = Math.min(100, this.domeCharge + chargeGain);
        this.waveKills++;

        if (this.comboCount >= 2) {
          this.comboText = `${this.comboCount >= 3 ? "MEGA" : "DOUBLE"} KILL x${this.comboCount}!`;
          this.triggerHighlightClip(this.comboText);
        } else if (inDome) {
          this.triggerHighlightClip("Rule Dome Elimination!");
        }
        vibrate([40, 25, 80]);
        this.cb.onKill?.(target.name, this.activeRuleMod?.id || "standard", {
          combo: this.comboCount,
          inDome,
          source,
          targetIsBot: Boolean(target.isBot),
        });

        // Offline Echo Ally spawn on bot defeat (1 at a time, 20s)
        if (target.isBot && !target.isDummy && !target.isEcho) {
          for (let i = this.fighters.length - 1; i >= 0; i--) {
            if (this.fighters[i].isEcho) {
              this.removeFighter(this.fighters[i]);
              this.fighters.splice(i, 1);
            }
          }
          const echoSpec: CharacterSpec = { ...target.spec, id: `echo-${Date.now()}`, name: `ECHO · ${target.name}` };
          const echoF = this.makeFighter(echoSpec, false, true, false, true, false);
          echoF.pos.copy(target.pos);
          echoF.botType = target.botType;
          echoF.archetype = target.archetype;
          echoF.echoOwnerId = this.myId;
          echoF.echoExpiresAt = Date.now() + 20_000;
          this.fighters.push(echoF);
          this.addLog("ECHO Ally deployed (20s)!");
          this.spawnFloat(echoF.pos, "ECHO LINK!", "#38bdf8", 1.35);
        }

        if (this.waveKills >= 4 && !this.waveModalOpen) {
          this.waveKills = 0;
          this.waveTimer = 0;
          this.waveNumber++;
          this.setWaveModalOpen(true);
          this.cb.onWaveComplete?.(this.waveNumber);
        }
      }
      this.addLog(
        `${credit.name} eliminated ${target.name}`,
        Boolean(credit.isBot && !credit.isEcho),
        Boolean(target.isBot && !target.isEcho),
      );
      sfx.defeat();

      if (target.isPlayer) {
        this.cb.onDefeat?.(credit.name);
      }
    }
  }

  private performBasicAttack(p: Fighter) {
    if (!p.alive || p.meleeCooldown > 0) return;
    const weapon: WeaponType = p.spec.weapon || "blade";
    const phys = this.getPhysicsForPos(p.pos.x, p.pos.z, p.isPlayer);
    const cdScale = Math.max(0.55, Math.min(1.5, phys.cdMult));
    p.attackAnimTimer = 0.22;

    if (weapon === "bow") {
      p.meleeCooldown = 0.42 * cdScale;
      sfx.laser();
      this.spawnTrail(p.pos, p.facing, p.spec.auraColor, 0.85);
      this.spawnProjectile(p, p.spec.power.element, 1.38, 1.35);
      return;
    }

    if (weapon === "staff") {
      p.meleeCooldown = 0.38 * cdScale;
      sfx.whoosh();
      this.spawnTrail(p.pos, p.facing, p.spec.auraColor, 1.05);
      this.spawnProjectile(p, p.spec.power.element, 1.05, 1.05);
      return;
    }

    p.meleeCooldown = (weapon === "blade" ? 0.26 : 0.3) * cdScale;
    sfx.laser();
    this.meleeSwipe(p, weapon === "blade" ? 2.0 : 1.75, weapon === "gauntlet" ? 9.5 : 6.0);
  }

  private meleeSwipe(p: Fighter, radius = 1.85, knockback = 6.0) {
    const phys = this.getPhysicsForPos(p.pos.x, p.pos.z, p.isPlayer);
    const fwdX = Math.sin(p.facing);
    const fwdZ = Math.cos(p.facing);
    this.tmpVecA.set(p.pos.x + fwdX * 1.6 * phys.sizeScale, p.pos.y, p.pos.z + fwdZ * 1.6 * phys.sizeScale);
    this.spawnTrail(p.pos, p.facing, p.spec.auraColor, 1.15 * phys.sizeScale);
    const attackId = `melee-${p.id}-${++this.atkSeq}`;

    for (const o of this.fighters) {
      if (o === p || !o.alive || (p.isEcho && (o.id === p.echoOwnerId || o.isEcho))) continue;
      if (o.pos.distanceTo(this.tmpVecA) < radius * phys.sizeScale) {
        if (this.serverAuthoritative) {
          if (p.isPlayer) {
            this.socket?.emit("combat-hit", { targetId: o.id, kind: "melee", attackId });
          }
        } else {
          this.applyOfflineDamage(o, "melee", attackId, p);
        }
        if (!o.isRemote) {
          this.tmpVecB.copy(o.pos).sub(p.pos).setY(0).normalize();
          o.vel.addScaledVector(this.tmpVecB, knockback);
        }
      }
    }
  }

  private checkAutoQuality(dt: number, elapsed: number) {
    this.fpsFrames++;
    this.fpsAccum += dt;
    if (this.fpsAccum >= 0.5) {
      this.fpsValue = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;

      if (this.fpsValue < 48 && elapsed > 2.5) {
        this.lowFpsDuration += 0.5;
        if (this.lowFpsDuration >= 1.5) {
          this.applyQualityDecision(true);
        }
      } else {
        this.lowFpsDuration = 0;
      }
      if (isLowDataMode()) {
        this.applyQualityDecision(true);
      }
    }
  }

  private applyQualityDecision(forceLow: boolean) {
    if (forceLow && this.quality !== "low") {
      this.quality = "low";
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.floorTex.anisotropy = 1;
      for (const f of this.fighters) {
        f.built.setOutlineEnabled(false);
      }
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = this.clock.getDelta();
    const clampedDt = Math.min(rawDt, 0.1);
    const t = this.clock.elapsedTime;

    this.checkAutoQuality(rawDt || 0.016, t);

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= clampedDt;
      return;
    }

    let timeScale = 1;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer -= clampedDt;
      timeScale = 0.38;
    }
    const dt = clampedDt * timeScale;

    this.updateEnvironmentColors(dt);

    // Cooldowns & Energy regeneration
    const nowReal = Date.now();
    for (let i = 0; i < 4; i++) {
      if (this.skillCooldowns[i] > 0) {
        this.skillCooldowns[i] = Math.max(0, this.skillCooldowns[i] - clampedDt);
      }
    }
    if (this.activeBrew && nowReal >= this.activeBrew.expiresAt) {
      this.activeBrew = null;
    }
    if (this.utilityCooldown > 0) {
      this.utilityCooldown = Math.max(0, this.utilityCooldown - clampedDt);
    }
    if (!this.serverAuthoritative && this.player.alive && this.playerEnergy < this.maxEnergy) {
      const regen = this.activeBrew && this.activeBrew.id === "focus" ? 19.6 : 14;
      this.playerEnergy = Math.min(this.maxEnergy, this.playerEnergy + regen * dt);
    }
    if (this.activeTempSkill && nowReal >= this.activeTempSkill.expiresAt) {
      this.activeTempSkill = null;
    }
    this.playerShieldMesh.visible = this.player.alive && this.playerShieldUntil > nowReal;
    if (this.playerShieldMesh.visible) {
      this.playerShieldMesh.rotation.y += dt * 2.4;
    }

    // Visual Summon Orbs
    for (let i = this.visualOrbs.length - 1; i >= 0; i--) {
      const vo = this.visualOrbs[i];
      if (nowReal >= vo.expiresAt) {
        this.scene.remove(vo.mesh);
        vo.mesh.geometry.dispose();
        (vo.mesh.material as THREE.Material).dispose();
        this.visualOrbs.splice(i, 1);
      } else {
        vo.angle += dt * 2.5;
        vo.mesh.position.set(
          vo.ownerPos.x + Math.cos(vo.angle) * 1.4,
          1.25 + Math.sin(t * 5) * 0.15,
          vo.ownerPos.z + Math.sin(vo.angle) * 1.4,
        );
        vo.mesh.rotation.y += dt * 4;
      }
    }

    // Expire & animate Rule Domes
    for (let i = this.domes.length - 1; i >= 0; i--) {
      const dv = this.domes[i];
      if (nowReal >= dv.dome.expiresAt) {
        this.disposeDomeVisual(dv);
        this.domes.splice(i, 1);
      } else {
        const sm = dv.mesh.material as THREE.ShaderMaterial;
        if (sm.uniforms?.uTime) sm.uniforms.uTime.value = t;
      }
    }
    if (this.recorder && this.recorder.state === "recording" && !this.pendingClipReason && nowReal - this.recorderStartedAt > 10_000) {
      try {
        this.recorder.stop();
      } catch {
        /* ignore */
      }
    }

    // Wave timer fallback (45s wave clear opens Rule Card pick)
    if (!this.waveModalOpen && this.player.alive) {
      this.waveTimer += dt;
      if (this.waveTimer >= 45) {
        this.waveTimer = 0;
        this.waveKills = 0;
        this.waveNumber++;
        this.setWaveModalOpen(true);
        this.cb.onWaveComplete?.(this.waveNumber);
      }
    }

    // Real Ping measurement every 5s
    if (this.socket && this.socket.connected && nowReal - this.lastPingAt > 5000) {
      this.lastPingAt = nowReal;
      const sent = performance.now();
      this.socket.emit("ping-check", sent, (echoTs: number) => {
        if (typeof echoTs === "number") {
          this.pingMs = Math.max(1, Math.round(performance.now() - echoTs));
        }
      });
    }

    if (this.rule !== "none" && this.ruleTimer > 0 && this.ruleTimer < 900) {
      this.ruleTimer -= dt;
      if (this.ruleTimer <= 0) {
        this.resetRule();
      }
    }

    // Chaos Mode rotation every 60s
    if (this.chaosMode && this.isColony) {
      this.chaosCountdown -= dt;
      if (this.chaosCountdown <= 0) {
        this.chaosCountdown = 60;
        if (this.topRulesCache.length > 0) {
          const picked = this.topRulesCache[Math.floor(Math.random() * this.topRulesCache.length)];
          this.applyCustomRule(picked, "CHAOS ENGINE", 60);
        }
      }
    }

    this.updatePlayer(dt, t);
    this.updateRemoteFighters(dt, t);
    this.updateBots(dt, t);
    this.updatePhysics(dt);
    this.updateProjectiles(dt);
    this.updateCrowdCulling(t);
    this.updateJuice(clampedDt);

    // Offline Glitch Shard pickup
    if (this.isColony) {
      const shard = this.scene.getObjectByName("GlitchShard");
      if (shard && shard.visible) {
        shard.rotation.y += dt * 2.2;
        shard.position.y = 1.35 + Math.sin(t * 3.5) * 0.2;
        if (!this.serverAuthoritative && this.player.alive && this.player.pos.distanceTo(shard.position) < 1.65) {
          const tempSkill = clampCustomSkill(
            {
              ...STARTER_SKILLS[Math.floor(Math.random() * STARTER_SKILLS.length)],
              id: `glitch-${Date.now().toString(36)}`,
              name: "Glitch Overdrive",
              cooldown: 4,
              cost: 12,
              power: 7,
              range: 7,
              speed: 7,
            },
            "SYSTEM GLITCH",
          );
          this.activateGlitchReward(tempSkill, 15_000);
          shard.position.set((Math.random() - 0.5) * 18, 1.5, (Math.random() - 0.5) * 18);
          this.cb.onVictory?.(this.player.score + 150);
        }
      }
    }

    // Throttled 20Hz Socket.io Position Sync
    const nowMs = performance.now();
    if (this.socket && this.socket.connected && nowMs - this.lastNetSyncAt >= 50) {
      this.lastNetSyncAt = nowMs;
      this.socket.emit("player-state", {
        room: this.roomName,
        x: Math.round(this.player.pos.x * 100) / 100,
        y: Math.round(this.player.pos.y * 100) / 100,
        z: Math.round(this.player.pos.z * 100) / 100,
        facing: Math.round(this.player.facing * 100) / 100,
      });
    }

    // Update fighter health bars & dynamic dome scale
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, f.isPlayer);
      f.built.group.scale.setScalar(phys.sizeScale);
      if (f.spriteName) f.spriteName.quaternion.copy(this.camera.quaternion);
      if (f.healthCtx && f.healthTex && f.lastRenderedHp !== Math.round(f.health)) {
        f.lastRenderedHp = Math.round(f.health);
        redrawFighterSprite(
          f.healthCtx,
          f.healthTex,
          f.name,
          f.health,
          f.maxHealth,
          f.isPlayer ? this.awakenedClass : f.spec.awakenedClass,
          f.isBot && !f.isEcho && !f.isDummy,
        );
      }
    }

    if (this.activeVote && nowReal > this.activeVote.expiresAt + 1500) {
      this.activeVote = null;
    }

    const cdFrac = this.player.cooldown <= 0 ? 1 : 1 - this.player.cooldown / 2.2;
    const lb = [...this.fighters]
      .filter((f) => !f.isDummy && !f.isEcho)
      .map((f) => ({
        name: f.name,
        score: f.score,
        isPlayer: f.isPlayer,
        isBot: Boolean(f.isBot),
        archetype: f.archetype,
        awakenedClass: f.isPlayer ? this.awakenedClass : f.spec.awakenedClass,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    const humans = this.fighters.filter((f) => !f.isBot && !f.isDummy).length;
    const bots = this.fighters.filter((f) => f.isBot && !f.isEcho && !f.isDummy).length;
    const playerDome = this.getDomeAt(this.player.pos.x, this.player.pos.z);
    const cbSafe = getAccessibilitySettings().colorblindSafe;

    const slotCount = this.awakenedClass && this.equippedSkills[3] ? [0, 1, 2, 3] : [0, 1, 2];
    const isFocusBrew = Boolean(this.activeBrew && nowReal < this.activeBrew.expiresAt && this.activeBrew.id === "focus");
    const skillSlots: SkillSlotHud[] = slotCount.map((i) => {
      const sk = i === 0 && this.activeTempSkill ? this.activeTempSkill.skill : (this.equippedSkills[i] || STARTER_SKILLS[0]);
      const rem = this.skillCooldowns[i] || 0;
      const tot = Math.max(1, sk.cooldown * (this.awakenedClass === "trickster" ? 0.85 : 1.0));
      const effCost = isFocusBrew ? Math.max(5, Math.round(sk.cost * 0.85)) : sk.cost;
      return {
        skill: sk,
        cooldownRemaining: rem,
        cooldownTotal: tot,
        readyFrac: rem <= 0 ? 1 : Math.max(0, 1 - rem / tot),
        canAfford: this.playerEnergy >= effCost,
      };
    });

    const proposeCost = getRuleProposeCost(this.awakenedClass);
    const activeBrewObj =
      this.activeBrew && nowReal < this.activeBrew.expiresAt
        ? {
            id: this.activeBrew.id,
            name: BREW_RECIPES[this.activeBrew.id].name,
            color: BREW_RECIPES[this.activeBrew.id].color,
            remainingSec: Math.max(1, Math.ceil((this.activeBrew.expiresAt - nowReal) / 1000)),
          }
        : null;
    const brewCooldownSec = Math.max(0, Math.ceil((this.brewCooldownUntil - nowReal) / 1000));

    this.cb.onHud?.({
      health: Math.max(0, Math.round(this.player.health)),
      maxHealth: Math.round(this.player.maxHealth),
      energy: Math.round(this.playerEnergy),
      maxEnergy: this.maxEnergy,
      cooldown: Math.max(0, Math.min(1, cdFrac)),
      skillSlots,
      utilityCooldown: this.utilityCooldown,
      utilityTotal: this.utilityTotalCd,
      utilityKind: this.utilityKind,
      activeTempSkill: this.activeTempSkill
        ? {
            name: this.activeTempSkill.skill.name,
            element: this.activeTempSkill.skill.element,
            remainingSec: Math.max(0, Math.ceil((this.activeTempSkill.expiresAt - nowReal) / 1000)),
          }
        : null,
      activeBrew: activeBrewObj,
      brewCooldownSec,
      awakenedClass: this.awakenedClass,
      ruleProposeCost: proposeCost,
      hasEchoAlly: this.fighters.some((f) => f.isEcho && f.alive && f.echoOwnerId === this.myId),
      glitchFlicker: nowReal < this.glitchFlickerUntil,
      rulePoints: this.rulePoints,
      domeCharge: Math.round(this.domeCharge),
      insideDome: playerDome
        ? {
            name: playerDome.rule.name,
            color: getLightingAccent(playerDome.rule.lighting, cbSafe),
            remainingSec: Math.max(1, Math.ceil((playerDome.expiresAt - nowReal) / 1000)),
          }
        : null,
      waveNumber: this.waveNumber,
      activeCards: [...this.activeCards],
      rule: this.rule,
      activeRuleName: this.activeRuleMod?.name || "Standard Rules",
      activeRuleLighting: this.activeRuleMod?.lighting || "neon",
      ruleTimer: Math.max(0, Math.ceil(this.ruleTimer)),
      chaosMode: this.chaosMode,
      chaosCountdown: Math.max(0, Math.ceil(this.chaosCountdown)),
      clockTime: new Date().toTimeString().split(" ")[0],
      activeFighters: this.fighters.filter((f) => f.alive).length,
      humanCount: humans,
      botCount: bots,
      fps: this.fpsValue,
      pingMs: this.pingMs,
      quality: this.quality,
      connection: this.connStatus,
      leaderboard: lb,
      killFeed: this.killFeed,
      killFeedItems: [...this.killFeedItems],
      activeVote: this.activeVote ? { ...this.activeVote } : null,
      comboText: this.comboTimer > 0 ? this.comboText : undefined,
      lastHitDebug: this.lastHitDebug,
      hitsTakenThisLife: this.myHitsThisLife,
      lastDeathHitsToKill: this.lastDeathHitsToKill,
    });
    this.cb.onRuleReady?.(this.rulePoints >= proposeCost);

    this.renderer.render(this.scene, this.camera);
  };

  private updatePlayer(dt: number, t: number) {
    const p = this.player;
    if (!p.alive) {
      if (this.clock.elapsedTime >= p.respawnAt) {
        p.alive = true;
        p.health = p.maxHealth;
        this.playerEnergy = this.maxEnergy;
        p.hitsTakenThisLife = 0;
        p.damageHistory = [];
        this.myHitsThisLife = 0;
        p.built.group.visible = true;
        p.pos.set(0, 0, 6);
      }
      return;
    }

    if (p.cooldown > 0) p.cooldown -= dt;
    if (p.meleeCooldown > 0) p.meleeCooldown -= dt;
    if (p.attackAnimTimer > 0) p.attackAnimTimer -= dt;
    if (p.castAnimTimer > 0) p.castAnimTimer -= dt;

    const phys = this.getPhysicsForPos(p.pos.x, p.pos.z, true);
    const speed = (4.2 + p.spec.stats.speed * 0.12) * phys.speedMult;
    let mx = 0;
    let mz = 0;
    if (this.enabledKeys) {
      if (this.keys["KeyW"] || this.keys["ArrowUp"]) mz -= 1;
      if (this.keys["KeyS"] || this.keys["ArrowDown"]) mz += 1;
      if (this.keys["KeyA"] || this.keys["ArrowLeft"]) mx -= 1;
      if (this.keys["KeyD"] || this.keys["ArrowRight"]) mx += 1;
    }
    mx += this.touchMove.x;
    mz += this.touchMove.y;

    const mlen = Math.hypot(mx, mz);
    if (mlen > 0.01) {
      mx /= Math.max(1, mlen);
      mz /= Math.max(1, mlen);
      const cos = Math.cos(this.camYaw);
      const sin = Math.sin(this.camYaw);
      p.vel.x = (mx * cos - mz * sin) * speed;
      p.vel.z = (mx * sin + mz * cos) * speed;
      p.facing = Math.atan2(p.vel.x, p.vel.z);
    } else {
      p.vel.x *= 0.8;
      p.vel.z *= 0.8;
    }

    if (this.touchDash || this.keys["ShiftLeft"]) {
      const fwdX = Math.sin(p.facing);
      const fwdZ = Math.cos(p.facing);
      p.vel.x += fwdX * 10 * phys.speedMult;
      p.vel.z += fwdZ * 10 * phys.speedMult;
      if (p.spec.power.trigger === "ON_DASH") this.triggerAbility(p);
      sfx.whoosh();
      this.touchDash = false;
    }
    if (this.touchAttack) {
      if (p.spec.power.trigger === "ON_ATTACK" && p.cooldown <= 0) {
        this.triggerAbility(p);
      } else {
        this.performBasicAttack(p);
      }
      this.touchAttack = false;
    }

    p.built.update(dt, t, {
      speed: Math.hypot(p.vel.x, p.vel.z),
      isAir: !p.onGround,
      dashing: Boolean(this.keys["ShiftLeft"]),
      attacking: p.attackAnimTimer > 0,
      casting: p.castAnimTimer > 0,
    });
    p.built.group.position.copy(p.pos);
    p.built.group.rotation.y = p.facing;
  }

  private updateRemoteFighters(dt: number, t: number) {
    for (const f of this.fighters) {
      if (!f.isRemote || !f.alive) continue;
      if (f.castAnimTimer > 0) f.castAnimTimer -= dt;
      if (f.targetPos) {
        f.pos.lerp(f.targetPos, 0.25);
      }
      f.built.group.position.copy(f.pos);
      f.built.group.rotation.y = f.facing;
      f.built.update(dt, t, {
        speed: f.targetPos ? f.pos.distanceTo(f.targetPos) * 10 : 0,
        isAir: f.pos.y > 0.2,
        attacking: false,
        dashing: false,
        casting: f.castAnimTimer > 0,
      });
    }
  }

  private updateBots(dt: number, t: number) {
    if (this.serverAuthoritative) return;
    const nowMs = Date.now();
    for (let i = this.fighters.length - 1; i >= 0; i--) {
      const f = this.fighters[i];
      if (!f.isBot) continue;
      if (f.isEcho && ((f.echoExpiresAt && nowMs >= f.echoExpiresAt) || !f.alive)) {
        this.removeFighter(f);
        this.fighters.splice(i, 1);
        continue;
      }
      if (!f.alive) {
        if (this.clock.elapsedTime >= f.respawnAt && f.respawnAt > 0) {
          f.alive = true;
          f.health = f.maxHealth;
          f.hitsTakenThisLife = 0;
          f.damageHistory = [];
          f.telegraphUntil = undefined;
          f.built.group.visible = true;
          f.pos.set((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 12);
        }
        continue;
      }
      if (f.cooldown > 0) f.cooldown -= dt;
      if (f.meleeCooldown > 0) f.meleeCooldown -= dt;

      // Resolve completed 0.3s telegraph
      if (f.telegraphUntil && nowMs >= f.telegraphUntil) {
        const act = f.telegraphAction;
        f.telegraphUntil = undefined;
        f.telegraphAction = undefined;
        if (act === "projectile") {
          this.spawnProjectile(f, f.spec.power.element);
          f.cooldown = 1.25;
        } else if (act === "shockwave") {
          this.triggerAbility(f);
        }
      }

      const target = f.isEcho
        ? this.fighters.find((o) => o !== f && o.alive && !o.isDummy && !o.isEcho && o.id !== f.echoOwnerId)
        : this.player.alive
          ? this.player
          : this.fighters.find((o) => o !== f && o.alive && !o.isDummy && !o.isEcho);
      if (!target) continue;

      const dist = f.pos.distanceTo(target.pos);
      this.tmpVecA.copy(target.pos).sub(f.pos).setY(0).normalize();

      const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, false);
      if (f.botType === "tank") {
        f.vel.addScaledVector(this.tmpVecA, 3.1 * phys.speedMult * dt * 4);
        if (!f.telegraphUntil && dist < 3.6 && f.cooldown <= 0) {
          f.telegraphUntil = nowMs + 300;
          f.telegraphAction = "shockwave";
          this.spawnTelegraph(f.pos.x, f.pos.z, 4.4 * phys.sizeScale, 0.3);
          sfx.telegraph();
        }
      } else if (f.botType === "shooter") {
        const s = 3.9 * phys.speedMult;
        if (dist > 7) f.vel.addScaledVector(this.tmpVecA, s * dt * 5);
        else if (dist < 4) f.vel.addScaledVector(this.tmpVecA, -s * dt * 4);
        if (!f.telegraphUntil && dist < 14 && f.cooldown <= 0) {
          f.telegraphUntil = nowMs + 300;
          f.telegraphAction = "projectile";
          this.spawnTelegraph(f.pos.x, f.pos.z, 1.5, 0.3);
          sfx.telegraph();
        }
      } else {
        f.vel.addScaledVector(this.tmpVecA, 4.8 * phys.speedMult * dt * 5);
        if (dist < 2.2 && nowMs - (f.lastMeleeAt || 0) >= 620) {
          f.lastMeleeAt = nowMs;
          this.meleeSwipe(f);
        }
      }

      if (dist > 1.0) f.facing = Math.atan2(this.tmpVecA.x, this.tmpVecA.z);

      f.built.update(dt, t, {
        speed: Math.hypot(f.vel.x, f.vel.z),
        isAir: !f.onGround,
        attacking: false,
        dashing: false,
      });
      f.built.group.position.copy(f.pos);
      f.built.group.rotation.y = f.facing;
    }
  }

  private updatePhysics(dt: number) {
    for (const f of this.fighters) {
      if (!f.alive || f.isRemote) continue;
      if (!f.onGround) {
        const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, f.isPlayer);
        f.vel.y -= phys.gravity * dt;
      }
      f.pos.addScaledVector(f.vel, dt);
      f.vel.x *= 0.88;
      f.vel.z *= 0.88;

      if (f.pos.y <= 0) {
        f.pos.y = 0;
        f.vel.y = 0;
        f.onGround = true;
      } else {
        f.onGround = false;
      }

      const bound = ARENA - 1.2;
      if (Math.abs(f.pos.x) > bound) {
        f.pos.x = Math.sign(f.pos.x) * bound;
        f.vel.x *= -0.5;
      }
      if (Math.abs(f.pos.z) > bound) {
        f.pos.z = Math.sign(f.pos.z) * bound;
        f.vel.z *= -0.5;
      }
      const coverAdjusted = resolveCoverCollision(f.pos.x, f.pos.z);
      f.pos.x = coverAdjusted.x;
      f.pos.z = coverAdjusted.z;
    }
  }

  private updateProjectiles(dt: number) {
    for (const pr of this.projPool) {
      if (!pr.active) continue;
      pr.life -= dt;
      const prevX = pr.mesh.position.x;
      const prevZ = pr.mesh.position.z;
      pr.mesh.position.addScaledVector(pr.vel, dt);
      if (
        pr.life <= 0 ||
        Math.abs(pr.mesh.position.x) > ARENA ||
        Math.abs(pr.mesh.position.z) > ARENA ||
        !hasLineOfSight(prevX, prevZ, pr.mesh.position.x, pr.mesh.position.z)
      ) {
        if (pr.life > 0 && !hasLineOfSight(prevX, prevZ, pr.mesh.position.x, pr.mesh.position.z)) {
          this.spawnParticles(pr.mesh.position, "#38bdf8", 4);
        }
        pr.active = false;
        pr.mesh.visible = false;
        continue;
      }

      if (pr.visualOnly) {
        for (const t of this.fighters) {
          if (!t.alive || t.id === pr.ownerId) continue;
          const dist = Math.hypot(t.pos.x - pr.mesh.position.x, t.pos.z - pr.mesh.position.z);
          if (dist < 0.95 * this.sizeScale) {
            pr.active = false;
            pr.mesh.visible = false;
            break;
          }
        }
        continue;
      }

      const owner = this.fighters.find((f) => f.id === pr.ownerId);
      for (const t of this.fighters) {
        if (!t.alive || t.id === pr.ownerId || pr.hitTargets.has(t.id)) continue;
        if (owner?.isEcho && (t.id === owner.echoOwnerId || t.isEcho)) continue;
        const dist = Math.hypot(t.pos.x - pr.mesh.position.x, t.pos.z - pr.mesh.position.z);
        if (dist < 0.95 * this.sizeScale) {
          pr.hitTargets.add(t.id);
          if (this.serverAuthoritative) {
            if (pr.ownerId === this.myId) {
              this.socket?.emit("combat-hit", { targetId: t.id, kind: "projectile", attackId: pr.attackId });
            }
          } else if (owner) {
            this.applyOfflineDamage(t, pr.source, pr.attackId, owner, pr.skillPower, pr.el);
          }
          pr.active = false;
          pr.mesh.visible = false;
          break;
        }
      }
    }
  }

  private updateCrowdCulling(t: number) {
    for (let i = 0; i < this.crowdPositions.length; i++) {
      const cp = this.crowdPositions[i];
      const dist = Math.hypot(cp.x - this.player.pos.x, cp.z - this.player.pos.z);
      if (dist > 28 || (this.quality === "low" && i % 2 === 1)) {
        this.tmpCrowdDummy.scale.set(0, 0, 0);
      } else {
        const bounce = this.reducedMotion ? 0 : Math.abs(Math.sin(t * 4 + cp.phase)) * 0.18;
        this.tmpCrowdDummy.position.set(cp.x, 0.7 + bounce, cp.z);
        this.tmpCrowdDummy.scale.set(1, 1, 1);
      }
      this.tmpCrowdDummy.updateMatrix();
      this.crowdInstanced.setMatrixAt(i, this.tmpCrowdDummy.matrix);
    }
    this.crowdInstanced.instanceMatrix.needsUpdate = true;
  }

  private updateJuice(dt: number) {
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      this.camera.position.x += (Math.random() - 0.5) * this.shakeIntensity;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeIntensity;
    }

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.comboCount = 0;
    }

    for (const ft of this.floatPool) {
      if (!ft.active) continue;
      ft.life -= dt;
      ft.sprite.position.y += ft.vy * dt;
      if (ft.life <= 0) {
        ft.active = false;
        ft.sprite.visible = false;
      }
    }

    for (const pt of this.partPool) {
      if (!pt.active) continue;
      pt.life -= dt;
      pt.mesh.position.addScaledVector(pt.vel, dt);
      pt.vel.y -= 9.8 * dt;
      (pt.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, pt.life / pt.maxLife);
      if (pt.life <= 0) {
        pt.active = false;
        pt.mesh.visible = false;
      }
    }

    for (const rm of this.ringPool) {
      if (!rm.active) continue;
      rm.life += dt;
      const scale = 1 + (rm.life / rm.maxLife) * rm.targetScale * this.sizeScale;
      rm.mesh.scale.set(scale, scale, 1);
      (rm.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - rm.life / rm.maxLife);
      if (rm.life >= rm.maxLife) {
        rm.active = false;
        rm.mesh.visible = false;
      }
    }

    for (const tr of this.trailPool) {
      if (!tr.active) continue;
      tr.life -= dt;
      (tr.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (tr.life / tr.maxLife) * 0.9);
      if (tr.life <= 0) {
        tr.active = false;
        tr.mesh.visible = false;
      }
    }

    for (const tg of this.telegraphPool) {
      if (!tg.active) continue;
      tg.life += dt;
      const frac = Math.min(1, tg.life / tg.maxLife);
      tg.mesh.scale.setScalar((0.35 + frac * 0.65) * tg.baseScale);
      (tg.mesh.material as THREE.MeshBasicMaterial).opacity = 0.35 + frac * 0.55;
      if (tg.life >= tg.maxLife) {
        tg.active = false;
        tg.mesh.visible = false;
      }
    }

    this.tmpCamTarget.set(this.player.pos.x, this.player.pos.y + 6.2, this.player.pos.z + 9.2);
    this.camera.position.lerp(this.tmpCamTarget, 0.08);
    this.camera.lookAt(this.player.pos.x, this.player.pos.y + 1, this.player.pos.z);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.clipStopTimeout !== null) {
      clearTimeout(this.clipStopTimeout);
      this.clipStopTimeout = null;
    }
    try {
      if (this.recorder && this.recorder.state === "recording") {
        this.pendingClipReason = null;
        this.recorder.stop();
      }
    } catch {
      /* ignore */
    }
    this.recorder = null;

    window.removeEventListener("keydown", this.onKeyDownBound);
    window.removeEventListener("keyup", this.onKeyUpBound);
    window.removeEventListener("mousedown", this.onMouseDownBound);
    window.removeEventListener("resize", this.onResizeBound);
    window.removeEventListener("charaverse-a11y-changed", this.onA11yChangeBound);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.onContextLostBound);

    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }

    for (const d of this.domes) {
      this.disposeDomeVisual(d);
    }
    this.domes = [];

    for (const vo of this.visualOrbs) {
      this.scene.remove(vo.mesh);
      vo.mesh.geometry.dispose();
      (vo.mesh.material as THREE.Material).dispose();
    }
    this.visualOrbs = [];

    for (const f of this.fighters) {
      this.removeFighter(f);
    }
    this.fighters = [];

    for (const ft of this.floatPool) {
      ft.tex.dispose();
      ft.sprite.material.dispose();
    }

    this.floorTex.dispose();

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m && typeof m.dispose === "function") m.dispose();
        }
      }
    });

    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
