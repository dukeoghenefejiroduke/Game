import * as THREE from "three";
import { io, type Socket } from "socket.io-client";
import type { CharacterSpec, ElementType } from "@/types/character";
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
import { buildCharacter, type BuiltCharacter } from "./characterBuilder";
import { sfx } from "./audio";
import { isLowDataMode, prefersReducedMotion, vibrate } from "@/utils/lowData";
import { getAccessibilitySettings } from "@/utils/accessibility";
import { getSessionId, trackAnalyticsEvent } from "@/utils/guest";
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
} from "@/types/combat";

export type WorldRule = "none" | "lowgravity" | "hyperspeed" | "overdrive" | "chaos" | "custom";
export type ConnectionStatus = "connected" | "reconnecting" | "offline";

export interface EngineHud {
  health: number;
  maxHealth: number;
  cooldown: number; // 0..1 ready fraction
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
  leaderboard: { name: string; score: number; isPlayer: boolean }[];
  killFeed: string[];
  comboText?: string;
  lastHitDebug: CombatHitDebug | null;
}

export interface EngineCallbacks {
  onHud?: (hud: EngineHud) => void;
  onDefeat?: (name: string) => void;
  onVictory?: (score: number) => void;
  onKill?: (targetName: string, ruleId: string, meta?: { combo: number; inDome: boolean }) => void;
  onRuleBanner?: (ruleName: string, byName: string, ruleMod?: RuleMod) => void;
  onRuleReady?: (ready: boolean) => void;
  onConnectionChange?: (status: ConnectionStatus) => void;
  onWaveComplete?: (wave: number) => void;
  onHighlightClip?: (blob: Blob, reason: string) => void;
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
  isPlayer: boolean;
  isBot: boolean;
  isRemote: boolean;
  isDummy?: boolean;
  score: number;
  alive: boolean;
  respawnAt: number;
  onGround: boolean;
  botType: BotType;
  spriteName?: THREE.Sprite;
  healthCanvas?: HTMLCanvasElement;
  healthCtx?: CanvasRenderingContext2D;
  healthTex?: THREE.CanvasTexture;
  lastRenderedHp?: number;
  invulnUntil?: number;
  hitAttackIds?: Map<string, number>;
  damageHistory?: Array<{ at: number; amount: number }>;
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
  el: ElementType;
}

interface PooledFloatText {
  active: boolean;
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
  life: number;
  vy: number;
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
}

const ARENA = 18;
const MAX_COLONY_FIGHTERS = 12;
const RULE_COST = 100;
const RULE_REWARD = 25;

function createFighterSprite(name: string, hp: number, maxHp: number) {
  const cleanName = name.replace(/[^a-zA-Z0-9 #_-]/g, "").trim() || "FIGHTER";
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d")!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.anisotropy = 1;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.8, 0.7, 1);

  redrawFighterSprite(ctx, tex, cleanName, hp, maxHp);
  return { sprite, canvas, ctx, tex };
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

  const geo = new THREE.SphereGeometry(radius, 28, 20);
  const mesh = new THREE.Mesh(geo, shaderMat);

  const ringGeo = new THREE.RingGeometry(radius - 0.16, radius, 48);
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

function redrawFighterSprite(ctx: CanvasRenderingContext2D, tex: THREE.CanvasTexture, name: string, hp: number, maxHp: number) {
  ctx.clearRect(0, 0, 256, 96);
  ctx.font = "bold 28px 'Rajdhani', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgba(0,0,0,0.85)";
  ctx.lineWidth = 4;
  ctx.strokeText(name, 128, 4);
  ctx.fillText(name, 128, 4);

  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(38, 50, 180, 18);
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(38, 50, 180, 18);

  const pct = Math.max(0, Math.min(1, hp / Math.max(1, maxHp)));
  ctx.fillStyle = pct > 0.5 ? "#22c55e" : pct > 0.25 ? "#f59e0b" : "#ef4444";
  ctx.fillRect(40, 52, 176 * pct, 14);
  tex.needsUpdate = true;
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

  // Object pools
  private projPool: PooledProjectile[] = [];
  private floatPool: PooledFloatText[] = [];
  private partPool: PooledParticle[] = [];
  private ringPool: PooledRing[] = [];

  // Lighting & environment refs for instant Rule lighting preset switching
  private hemiLight!: THREE.HemisphereLight;
  private dirLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private floorMesh!: THREE.Mesh;
  private pillarInstanced!: THREE.InstancedMesh;
  private skylineInstanced!: THREE.InstancedMesh;
  private crowdInstanced!: THREE.InstancedMesh;
  private crowdPositions: { x: number; z: number; phase: number }[] = [];
  private gridHelper!: THREE.GridHelper;

  private keys: Record<string, boolean> = {};
  private camYaw = 0;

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

  // FPS Auto-Quality & Ping
  private quality: "high" | "low" = isLowDataMode() ? "low" : "high";
  private fpsFrames = 0;
  private fpsAccum = 0;
  private fpsValue = 60;
  private pingMs = 0;
  private lastPingAt = 0;
  private qualityWindowActive = true;
  private qualityNextCheckAt = 30;
  private reducedMotion = prefersReducedMotion();

  // Touch inputs
  private touchMove = new THREE.Vector2(0, 0);
  private touchJump = false;
  private touchDash = false;
  private touchAttack = false;
  private enabledKeys = true;

  // Highlight MediaRecorder (silent fail if unsupported)
  private recorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recordMime = "";
  private recorderStartedAt = 0;
  private pendingClipReason: string | null = null;
  private clipStopTimeout: number | null = null;

  // Networking (Socket.io with 20 Hz delta sync & graceful reconnect)
  private socket: Socket | null = null;
  private connStatus: ConnectionStatus = "offline";
  private serverAuthoritative = false;
  private myId = `p-${Math.random().toString(36).slice(2, 8)}`;
  private roomName: string;
  private isColony: boolean;
  private lastNetSyncAt = 0;
  private atkSeq = 0;
  private lastHitDebug: CombatHitDebug | null = null;

  private killFeed: string[] = [];
  private comboCount = 0;
  private comboTimer = 0;
  private comboText = "";
  private hitStopTimer = 0;
  private shakeTimer = 0;
  private disposed = false;

  // Stored listeners for exact cleanup
  private onKeyDownBound: (e: KeyboardEvent) => void;
  private onKeyUpBound: (e: KeyboardEvent) => void;
  private onMouseDownBound: (e: MouseEvent) => void;
  private onResizeBound: () => void;
  private onContextLostBound: (e: Event) => void;

  constructor(
    container: HTMLElement,
    playerSpec: CharacterSpec,
    roomName: string,
    isColony: boolean,
    cb: EngineCallbacks,
    initialRule?: RuleMod | null,
    chaosMode = false,
  ) {
    this.container = container;
    this.cb = cb;
    this.roomName = roomName;
    this.isColony = isColony;
    this.chaosMode = chaosMode;
    this.equippedRuleMod = initialRule || newDefaultRule(playerSpec.name);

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
    this.scene.fog = new THREE.FogExp2(0x050814, 0.02);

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

    if (isColony) {
      // Offline/connecting fallback bots (replaced by server bots upon room-snapshot)
      this.reconcileBotSlots();
    } else {
      // Offline/connecting fallback dummies (replaced by server dummies upon room-snapshot)
      for (let i = 0; i < 3; i++) {
        const dummy: CharacterSpec = {
          id: `dummy-${i}`,
          name: `Dummy #${i + 1}`,
          creator: "Arena",
          headGear: "standard",
          bodyArmor: "mech",
          primaryColor: "#6b7280",
          auraColor: "#9ca3af",
          stats: { speed: 15, health: 45, power: 30 },
          power: { trigger: "ON_ATTACK", element: "fire" },
        };
        const f = this.makeFighter(dummy, false, false, false);
        const a = (i / 3) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 5, 0, Math.sin(a) * 5 - 2);
        f.isDummy = true;
        f.health = 180;
        f.maxHealth = 180;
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
      }
      if (e.code === "KeyE" || e.code === "KeyK") {
        this.triggerAbility(this.player);
      }
      if (e.code === "KeyQ" || e.code === "KeyF") {
        this.activateDome();
      }
    };
    this.onKeyUpBound = (e: KeyboardEvent) => {
      this.keys[e.code] = false;
    };
    this.onMouseDownBound = (e: MouseEvent) => {
      if (!this.enabledKeys) return;
      if ((e.target as HTMLElement)?.tagName === "BUTTON") return;
      if (e.button === 0) {
        if (this.player.spec.power.trigger === "ON_ATTACK" && this.player.cooldown <= 0) {
          this.triggerAbility(this.player);
        } else {
          this.meleeSwipe(this.player);
          sfx.laser();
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

    window.addEventListener("keydown", this.onKeyDownBound);
    window.addEventListener("keyup", this.onKeyUpBound);
    window.addEventListener("mousedown", this.onMouseDownBound);
    window.addEventListener("resize", this.onResizeBound);

    this.loop();
  }

  private buildLighting() {
    this.scene.add(new THREE.AmbientLight(0x445577, 1.3));
    this.hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x1e1b4b, 1.35);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xffeedd, 1.5);
    this.dirLight.position.set(15, 25, 15);
    this.dirLight.castShadow = this.quality === "high";
    this.scene.add(this.dirLight);

    this.rimLight = new THREE.DirectionalLight(0x22d3ee, 1.2);
    this.rimLight.position.set(-15, 10, -15);
    this.scene.add(this.rimLight);
  }

  private buildArena() {
    this.floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA * 2, ARENA * 2, 16, 16),
      new THREE.MeshStandardMaterial({
        color: 0x0b1120,
        roughness: 0.55,
        metalness: 0.45,
      }),
    );
    this.floorMesh.rotation.x = -Math.PI / 2;
    this.floorMesh.receiveShadow = true;
    this.scene.add(this.floorMesh);

    this.gridHelper = new THREE.GridHelper(ARENA * 2, 24, 0x22d3ee, 0x1a2636);
    this.gridHelper.position.y = 0.01;
    this.scene.add(this.gridHelper);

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

    // InstancedMesh 2: 24 distant cyber-skyline towers (single draw call)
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

    // InstancedMesh 3: 16 Spectator Crowd NPCs with distance culling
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
      new THREE.OctahedronGeometry(0.6, 0),
      new THREE.MeshBasicMaterial({ color: 0xff3c8a }),
    );
    shard.position.set(0, 1.5, 0);
    shard.name = "GlitchShard";
    this.scene.add(shard);
    const sLight = new THREE.PointLight(0xff3c8a, 4, 12);
    sLight.position.copy(shard.position);
    this.scene.add(sLight);
  }

  private initPools() {
    const projGeo = new THREE.SphereGeometry(0.24, 8, 8);
    for (let i = 0; i < 24; i++) {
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
      });
    }

    for (let i = 0; i < 16; i++) {
      const canvas = document.createElement("canvas");
      canvas.width = 192;
      canvas.height = 96;
      const ctx = canvas.getContext("2d")!;
      const tex = new THREE.CanvasTexture(canvas);
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.anisotropy = 1;
      const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(1.4, 0.7, 1);
      sprite.visible = false;
      this.scene.add(sprite);
      this.floatPool.push({ active: false, sprite, canvas, ctx, tex, life: 0, vy: 1.8 });
    }

    const partGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    for (let i = 0; i < 48; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 1 });
      const mesh = new THREE.Mesh(partGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.partPool.push({ active: false, mesh, vel: new THREE.Vector3(), life: 0, maxLife: 0.45 });
    }

    const ringGeo = new THREE.RingGeometry(0.25, 0.45, 20);
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide, transparent: true, opacity: 0.9 });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this.scene.add(mesh);
      this.ringPool.push({ active: false, mesh, life: 0, maxLife: 0.55 });
    }
  }

  private reconcileBotSlots() {
    if (!this.isColony) return;
    const humans = this.fighters.filter((f) => !f.isBot && !f.isDummy).length;
    const desiredBots = Math.max(3, Math.min(8, MAX_COLONY_FIGHTERS - humans));
    const currentBots = this.fighters.filter((f) => f.isBot);

    if (currentBots.length < desiredBots) {
      const botTypes: BotType[] = ["chaser", "shooter", "tank"];
      for (let i = currentBots.length; i < desiredBots; i++) {
        const bType = botTypes[i % botTypes.length];
        const spec: CharacterSpec = {
          id: `bot-${i}-${Math.random().toString(36).slice(2, 5)}`,
          name: `${bType.toUpperCase()} #${i + 1}`,
          creator: "Colony AI",
          headGear: i % 2 === 0 ? "visor" : "crown",
          bodyArmor: bType === "tank" ? "mech" : "slim",
          primaryColor: bType === "tank" ? "#b86bff" : bType === "shooter" ? "#4cd2ff" : "#ff5a2c",
          auraColor: bType === "tank" ? "#d4a8ff" : bType === "shooter" ? "#7defff" : "#ff7a33",
          stats: { speed: bType === "tank" ? 25 : bType === "shooter" ? 38 : 42, health: bType === "tank" ? 60 : 35, power: 35 },
          power: { trigger: bType === "tank" ? "ON_JUMP" : "ON_ATTACK", element: bType === "tank" ? "gravity" : bType === "shooter" ? "fire" : "ice" },
        };
        const f = this.makeFighter(spec, false, true, false);
        f.botType = bType;
        const a = (i / desiredBots) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 9, 0, Math.sin(a) * 9);
        this.fighters.push(f);
      }
    } else if (currentBots.length > desiredBots) {
      let toRemove = currentBots.length - desiredBots;
      for (let i = this.fighters.length - 1; i >= 0 && toRemove > 0; i--) {
        if (this.fighters[i].isBot) {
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

  private makeFighter(spec: CharacterSpec, isPlayer: boolean, isBot: boolean, isRemote: boolean): Fighter {
    const built = buildCharacter(spec);
    built.group.scale.setScalar(this.sizeScale);
    this.scene.add(built.group);

    const cleanName = (spec.name || "FIGHTER").replace(/[^a-zA-Z0-9 #_-]/g, "").trim();
    const maxHp = computeMaxHealth(spec.stats.health, 1);
    const { sprite, canvas, ctx, tex } = createFighterSprite(cleanName, maxHp, maxHp);
    sprite.position.set(0, 2.15, 0);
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
      isPlayer,
      isBot,
      isRemote,
      score: 0,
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

      socket.on("room-snapshot", (snap: {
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
          score: number;
          alive: boolean;
          isBot?: boolean;
          isDummy?: boolean;
        }>;
        activeRule: RuleMod | null;
        ruleTimer: number;
        domes?: DomeState[];
      }) => {
        this.serverAuthoritative = true;
        if (snap.room && snap.room !== this.roomName) {
          this.roomName = snap.room;
        }
        const selfId = snap.selfId || socket.id || this.myId;
        this.myId = selfId;
        this.player.id = selfId;

        // Clear any offline fallback bots/dummies now that server snapshot arrived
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
            this.player.score = rp.score;
            this.player.alive = rp.alive;
            continue;
          }
          seenIds.add(rp.id);
          let rem = this.fighters.find((f) => f.id === rp.id);
          if (!rem) {
            rem = this.makeFighter(rp.spec, false, Boolean(rp.isBot), true);
            rem.id = rp.id;
            rem.isDummy = Boolean(rp.isDummy);
            rem.targetPos = new THREE.Vector3(rp.x, rp.y, rp.z);
            this.fighters.push(rem);
          }
          rem.isBot = Boolean(rp.isBot);
          rem.isDummy = Boolean(rp.isDummy);
          rem.pos.set(rp.x, rp.y, rp.z);
          rem.targetPos?.set(rp.x, rp.y, rp.z);
          rem.facing = rp.facing;
          rem.maxHealth = rp.maxHealth ?? computeMaxHealth(rp.spec.stats.health, 1);
          rem.health = rp.health;
          rem.score = rp.score;
          rem.alive = rp.alive;
          rem.built.group.visible = rp.alive;
        }
        // Remove stale remote players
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
      });

      socket.on("player-joined", (rp: {
        id: string;
        spec: CharacterSpec;
        x: number;
        y: number;
        z: number;
        health: number;
        maxHealth?: number;
        score: number;
        alive: boolean;
        isBot?: boolean;
        isDummy?: boolean;
      }) => {
        if (rp.id === socket.id || rp.id === this.myId) return;
        if (this.fighters.some((f) => f.id === rp.id)) return;
        const rem = this.makeFighter(rp.spec, false, Boolean(rp.isBot), true);
        rem.id = rp.id;
        rem.isDummy = Boolean(rp.isDummy);
        rem.pos.set(rp.x, rp.y, rp.z);
        rem.targetPos = new THREE.Vector3(rp.x, rp.y, rp.z);
        rem.maxHealth = rp.maxHealth ?? computeMaxHealth(rp.spec.stats.health, 1);
        rem.health = rp.health;
        rem.score = rp.score;
        rem.alive = rp.alive;
        rem.built.group.visible = rp.alive;
        this.fighters.push(rem);
      });

      socket.on("player-left", (data: { id: string }) => {
        const idx = this.fighters.findIndex((f) => f.id === data.id && f.isRemote);
        if (idx >= 0) {
          this.removeFighter(this.fighters[idx]);
          this.fighters.splice(idx, 1);
        }
      });

      socket.on("room-delta", (payload: {
        deltas: Array<{
          id: string;
          x: number;
          y: number;
          z: number;
          facing: number;
          health: number;
          maxHealth?: number;
          score: number;
          alive: boolean;
        }>;
        activeRule?: RuleMod | null;
        ruleTimer?: number;
        domes?: DomeState[];
      }) => {
        for (const d of payload.deltas || []) {
          if (d.id === socket.id || d.id === this.myId) {
            if (typeof d.maxHealth === "number") this.player.maxHealth = d.maxHealth;
            this.player.health = d.health;
            this.player.score = Math.max(this.player.score, d.score);
            this.player.alive = d.alive;
            this.player.built.group.visible = d.alive;
            continue;
          }
          const rem = this.fighters.find((f) => f.id === d.id);
          if (rem) {
            if (!rem.targetPos) rem.targetPos = new THREE.Vector3();
            rem.targetPos.set(d.x, d.y, d.z);
            rem.facing = d.facing;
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
      });

      socket.on("combat-hit-resolved", (evt: CombatHitDebug) => {
        this.lastHitDebug = evt;
        const target = this.fighters.find((f) => f.id === evt.targetId);
        const attacker = this.fighters.find((f) => f.id === evt.attackerId);
        if (target) {
          this.showHitEffects(target, attacker || this.player, evt.finalDamage, evt.source);
        }
      });

      socket.on("bot-projectile", (proj: {
        id: string;
        attackId: string;
        ownerId: string;
        x: number;
        y: number;
        z: number;
        vx: number;
        vz: number;
        el: ElementType;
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
        (slot.mesh.material as THREE.MeshBasicMaterial).color.set(ELEMENT_COLORS[slot.el]);
        slot.mesh.position.set(proj.x, proj.y || 0.9, proj.z);
        slot.vel.set(proj.vx, 0, proj.vz);
        slot.mesh.visible = true;
      });

      socket.on("bot-shockwave", (evt: { x: number; z: number; el: ElementType }) => {
        this.spawnRing(new THREE.Vector3(evt.x, 0, evt.z), evt.el || "gravity");
      });

      socket.on("card-confirmed", (evt: { card: RuleCard; maxHealth?: number; health?: number }) => {
        if (typeof evt?.maxHealth === "number") this.player.maxHealth = evt.maxHealth;
        if (typeof evt?.health === "number") this.player.health = evt.health;
      });

      socket.on("player-eliminated", (evt: {
        targetId: string;
        attackerId: string;
        attackerName: string;
        targetName: string;
        isDummy?: boolean;
      }) => {
        this.addLog(`${evt.attackerName} eliminated ${evt.targetName}`);
        sfx.defeat();
        if (evt.attackerId === this.myId) {
          this.rulePoints += RULE_REWARD;
          this.comboCount++;
          this.comboTimer = 4.5;
          const inDome = !!this.getDomeAt(this.player.pos.x, this.player.pos.z);
          const chargeGain = (35 + (this.comboCount >= 2 ? 20 : 0)) * this.cardDomeChargeMult;
          this.domeCharge = Math.min(100, this.domeCharge + chargeGain);
          this.waveKills++;

          if (this.comboCount >= 2) {
            this.comboText = `${this.comboCount >= 3 ? "TRIPLE" : "DOUBLE"} KILL x${this.comboCount}`;
            this.triggerHighlightClip(`${this.comboText}!`);
          } else if (inDome) {
            this.triggerHighlightClip("Rule Dome Elimination!");
          }
          vibrate([40, 25, 75]);
          this.cb.onKill?.(evt.targetName, this.activeRuleMod?.id || "standard", { combo: this.comboCount, inDome });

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
      });

      socket.on("rule-activated", (evt: { rule: RuleMod; byName: string; durationSec: number }) => {
        this.applyCustomRule(evt.rule, evt.byName, evt.durationSec || 25);
      });

      socket.on("dome-activated", (dome: DomeState) => {
        this.upsertDome(dome);
      });
    } catch {
      this.connStatus = "offline";
      this.serverAuthoritative = false;
      this.cb.onConnectionChange?.("offline");
    }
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
    this.touchJump = true;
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

  public activateDome() {
    if (this.domeCharge < 100 || !this.player.alive) return;
    this.domeCharge = 0;
    sfx.domeActivate();
    vibrate([30, 20, 60]);
    trackAnalyticsEvent("dome_used", { ruleId: this.equippedRuleMod.id });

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
    return {
      gravity: 22 * (r ? r.gravity : 1.0),
      speedMult: (r ? r.speedMult : 1.0) * (isPlayer ? this.cardSpeedMult : 1.0),
      dmgMult: (r ? r.damageMult : 1.0) * (isPlayer ? this.cardDmgMult : 1.0),
      jumpMult: (r ? r.jumpMult : 1.0) * (isPlayer ? this.cardJumpMult : 1.0),
      sizeScale: r ? r.size : 1.0,
      projSpeed: (r ? r.projectileSpeed : 1.0) * (isPlayer ? this.cardProjSpeedMult : 1.0),
      cdMult: (r ? Math.max(0.25, 1 - r.chaos * 0.006) : 1.0) * (isPlayer ? this.cardCdMult : 1.0),
      dome,
    };
  }

  private upsertDome(dome: DomeState) {
    // Remove previous dome by same owner or id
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
      // Fail silently if browser blocks captureStream or MediaRecorder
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
        if (ev.data && ev.data.size > 0) {
          this.recordedChunks.push(ev.data);
        }
      };
      rec.onstop = () => {
        if (this.pendingClipReason && this.recordedChunks.length > 0 && !this.disposed) {
          const blob = new Blob(this.recordedChunks, { type: this.recordMime });
          const reason = this.pendingClipReason;
          this.pendingClipReason = null;
          if (blob.size > 1024) {
            this.cb.onHighlightClip?.(blob, reason);
          }
        }
        this.recordedChunks = [];
        if (!this.disposed) {
          this.startRollingRecorder();
        }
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
          if (this.recorder && this.recorder.state === "recording") {
            this.recorder.stop();
          }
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
    this.player.spec = spec;
    this.player.name = (spec.name || "FIGHTER").replace(/[^a-zA-Z0-9 #_-]/g, "").trim();
    const built = buildCharacter(spec);
    built.group.scale.setScalar(this.sizeScale);
    this.scene.add(built.group);
    this.player.built = built;
    if (this.player.spriteName) built.group.add(this.player.spriteName);
    this.player.maxHealth = computeMaxHealth(spec.stats.health, this.cardHpMult);
    this.player.health = this.player.maxHealth;
    this.socket?.emit("update-spec", { spec });
  }

  public proposeRule(r: WorldRule, customRule?: RuleMod) {
    if (this.rulePoints < RULE_COST && !customRule) return;
    this.rulePoints = Math.max(0, this.rulePoints - RULE_COST);

    if (customRule) {
      this.applyCustomRule(customRule, this.player.name, 25);
      this.socket?.emit("propose-rule", { rule: customRule });
      return;
    }

    const preset = this.presetToRuleMod(r);
    this.applyCustomRule(preset, this.player.name, 25);
    this.socket?.emit("propose-rule", { rule: preset });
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
    this.scene.fog = new THREE.FogExp2(p.fogColor, p.fogDensity);
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiInt;
    this.dirLight.color.setHex(p.dirColor);
    this.rimLight.color.setHex(p.rimColor);
    (this.floorMesh.material as THREE.MeshStandardMaterial).color.setHex(p.floorColor);
    const pillarMat = this.pillarInstanced.material as THREE.MeshStandardMaterial;
    pillarMat.emissive.setHex(p.pillarEmissive);
    pillarMat.emissiveIntensity = presetKey === "glitch" ? 1.45 : 1.1;

    this.scene.remove(this.gridHelper);
    this.gridHelper.geometry.dispose();
    (this.gridHelper.material as THREE.Material).dispose();
    this.gridHelper = new THREE.GridHelper(ARENA * 2, 24, p.gridPrimary, 0x1a2636);
    this.gridHelper.position.y = 0.01;
    this.scene.add(this.gridHelper);
  }

  private addLog(txt: string) {
    this.killFeed.unshift(txt);
    if (this.killFeed.length > 5) this.killFeed.pop();
  }

  private spawnFloat(pos: THREE.Vector3, text: string, color = "#22d3ee") {
    const slot = this.floatPool.find((f) => !f.active) || this.floatPool[0];
    if (!slot) return;
    slot.active = true;
    slot.life = 0.85;
    slot.vy = 1.9;
    slot.ctx.clearRect(0, 0, 192, 96);
    slot.ctx.font = "bold 40px 'Orbitron', sans-serif";
    slot.ctx.textAlign = "center";
    slot.ctx.textBaseline = "middle";
    slot.ctx.fillStyle = color;
    slot.ctx.strokeStyle = "rgba(0,0,0,0.9)";
    slot.ctx.lineWidth = 5;
    slot.ctx.strokeText(text, 96, 48);
    slot.ctx.fillText(text, 96, 48);
    slot.tex.needsUpdate = true;
    slot.sprite.position.copy(pos).add(new THREE.Vector3(0, 1.8 * this.sizeScale, 0));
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
      p.mesh.position.copy(pos).add(new THREE.Vector3(0, 0.8, 0));
      p.vel.set((Math.random() - 0.5) * 7, 2 + Math.random() * 4, (Math.random() - 0.5) * 7);
      p.mesh.visible = true;
      spawned++;
      if (spawned >= limit) break;
    }
  }

  private spawnRing(pos: THREE.Vector3, el: ElementType) {
    const col = ELEMENT_COLORS[el];
    const slot = this.ringPool.find((r) => !r.active) || this.ringPool[0];
    if (slot) {
      slot.active = true;
      slot.life = 0;
      slot.maxLife = 0.55;
      slot.mesh.scale.set(1, 1, 1);
      (slot.mesh.material as THREE.MeshBasicMaterial).color.set(col);
      (slot.mesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
      slot.mesh.position.copy(pos).add(new THREE.Vector3(0, 0.12, 0));
      slot.mesh.visible = true;
    }
    this.spawnParticles(pos, col, 6);
    if (el === "fire") sfx.fireBurst();
    else if (el === "ice") sfx.iceBurst();
    else sfx.gravityBurst();
  }

  private spawnProjectile(shooter: Fighter, el: ElementType) {
    const slot = this.projPool.find((p) => !p.active);
    if (!slot) return;
    const phys = this.getPhysicsForPos(shooter.pos.x, shooter.pos.z, shooter.isPlayer);
    const fwd = new THREE.Vector3(Math.sin(shooter.facing), 0, Math.cos(shooter.facing));
    slot.active = true;
    slot.attackId = `proj-${shooter.id}-${++this.atkSeq}`;
    slot.visualOnly = false;
    slot.hitTargets.clear();
    slot.ownerId = shooter.id;
    slot.life = 1.4;
    slot.el = el;
    (slot.mesh.material as THREE.MeshBasicMaterial).color.set(ELEMENT_COLORS[el]);
    slot.mesh.position.copy(shooter.pos).add(new THREE.Vector3(0, 0.9 * phys.sizeScale, 0)).addScaledVector(fwd, 0.7);
    slot.vel.copy(fwd).multiplyScalar(14 * phys.projSpeed);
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
    f.cooldown = Math.max(0.6, (3.0 - f.spec.stats.power * 0.03) * phys.cdMult);
    const el = f.spec.power.element;
    this.spawnRing(f.pos, el);
    this.spawnProjectile(f, el);

    const shockId = `shock-${f.id}-${++this.atkSeq}`;
    for (const o of this.fighters) {
      if (o === f || !o.alive) continue;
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
          const dir = o.pos.clone().sub(f.pos).setY(0).normalize();
          o.vel.add(dir.multiplyScalar(12));
          o.vel.y += 8;
        }
      }
    }
  }

  private showHitEffects(target: Fighter, from: Fighter, amount: number, source: AttackSource) {
    this.spawnFloat(target.pos, `-${Math.round(amount)}`, target.isPlayer ? "#ef4444" : "#ffdd55");
    this.spawnParticles(target.pos, from.spec.auraColor, 5);
    sfx.hit();

    if (from.isPlayer || target.isPlayer) {
      vibrate(25);
      this.hitStopTimer = this.reducedMotion ? 0 : 0.045;
      this.shakeTimer = this.reducedMotion ? 0 : 0.1;
    }
    if (target.isPlayer && source !== "projectile" && from !== target) {
      const dir = target.pos.clone().sub(from.pos).setY(0);
      if (dir.lengthSq() > 0.001) {
        dir.normalize();
        target.vel.add(dir.multiplyScalar(source === "shockwave" ? 8 : 4.5));
      }
    }
  }

  private applyOfflineDamage(target: Fighter, source: AttackSource, attackId: string, from: Fighter) {
    if (!target.alive || target.id === from.id) return;
    const now = Date.now();
    if (!target.hitAttackIds) target.hitAttackIds = new Map();
    for (const [aid, ts] of target.hitAttackIds.entries()) {
      if (now - ts > 6000) target.hitAttackIds.delete(aid);
    }
    if (target.hitAttackIds.has(attackId)) return;
    if (target.invulnUntil && now < target.invulnUntil) return;
    target.hitAttackIds.set(attackId, now);

    const baseDamage = computeBaseDamage(source, from.spec.stats.power);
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

    const scaled = Math.max(1, Math.round(baseDamage * clampedCombined));
    const perHitCap = Math.max(1, Math.floor(target.maxHealth * MAX_HIT_HP_FRAC));
    target.damageHistory = (target.damageHistory || []).filter((e) => now - e.at < 1000);
    const dmgLastSec = target.damageHistory.reduce((a, b) => a + b.amount, 0);
    const secBudget = Math.max(0, Math.floor(target.maxHealth * MAX_DPS_HP_FRAC) - dmgLastSec);
    const finalDamage = Math.max(0, Math.min(scaled, perHitCap, secBudget));
    if (finalDamage <= 0) return;

    const hpBefore = Math.round(target.health);
    target.health = Math.max(0, target.health - finalDamage);
    const hpAfter = Math.round(target.health);
    target.invulnUntil = now + IFRAME_MS;
    target.damageHistory.push({ at: now, amount: finalDamage });

    this.lastHitDebug = {
      attackId,
      attackerId: from.id,
      attackerName: from.name,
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
      cappedBy: finalDamage < scaled ? (finalDamage === secBudget ? "per_sec_cap" : "35pct_cap") : null,
      iFramesMs: IFRAME_MS,
      at: now,
    };

    this.showHitEffects(target, from, finalDamage, source);

    if (target.health <= 0) {
      target.alive = false;
      target.built.group.visible = false;
      target.respawnAt = this.clock.elapsedTime + 4.0;
      from.score += 50;
      if (from.isPlayer) {
        this.rulePoints += RULE_REWARD;
        this.comboCount++;
        this.comboTimer = 4.5;
        const inDome = !!this.getDomeAt(from.pos.x, from.pos.z);
        const chargeGain = (35 + (this.comboCount >= 2 ? 20 : 0)) * this.cardDomeChargeMult;
        this.domeCharge = Math.min(100, this.domeCharge + chargeGain);
        this.waveKills++;

        if (this.comboCount >= 2) {
          this.comboText = `${this.comboCount >= 3 ? "TRIPLE" : "DOUBLE"} KILL x${this.comboCount}`;
          this.triggerHighlightClip(`${this.comboText}!`);
        } else if (inDome) {
          this.triggerHighlightClip("Rule Dome Elimination!");
        }
        vibrate([40, 25, 80]);
        this.cb.onKill?.(target.name, this.activeRuleMod?.id || "standard", { combo: this.comboCount, inDome });

        if (this.waveKills >= 4 && !this.waveModalOpen) {
          this.waveKills = 0;
          this.waveTimer = 0;
          this.waveNumber++;
          this.setWaveModalOpen(true);
          this.cb.onWaveComplete?.(this.waveNumber);
        }
      }
      this.addLog(`${from.name} eliminated ${target.name}`);
      sfx.defeat();

      if (target.isPlayer) {
        this.cb.onDefeat?.(from.name);
      }
    }
  }

  private meleeSwipe(p: Fighter) {
    const phys = this.getPhysicsForPos(p.pos.x, p.pos.z, p.isPlayer);
    const fwd = new THREE.Vector3(Math.sin(p.facing), 0, Math.cos(p.facing));
    const tip = p.pos.clone().add(fwd.multiplyScalar(1.6 * phys.sizeScale));
    const attackId = `melee-${p.id}-${++this.atkSeq}`;

    for (const o of this.fighters) {
      if (o === p || !o.alive) continue;
      if (o.pos.distanceTo(tip) < 1.8 * phys.sizeScale) {
        if (this.serverAuthoritative) {
          if (p.isPlayer) {
            this.socket?.emit("combat-hit", { targetId: o.id, kind: "melee", attackId });
          }
        } else {
          this.applyOfflineDamage(o, "melee", attackId, p);
        }
        if (!o.isRemote) {
          const dir = o.pos.clone().sub(p.pos).setY(0).normalize();
          o.vel.add(dir.multiplyScalar(6));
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

      if (this.qualityWindowActive && elapsed >= 3.0) {
        this.qualityWindowActive = false;
        this.applyQualityDecision();
      } else if (!this.qualityWindowActive && elapsed >= this.qualityNextCheckAt) {
        this.qualityNextCheckAt = elapsed + 30;
        this.applyQualityDecision();
      }
    }
  }

  private applyQualityDecision() {
    if (isLowDataMode() || this.fpsValue < 40) {
      if (this.quality !== "low") {
        this.quality = "low";
        this.renderer.setPixelRatio(1);
        this.renderer.shadowMap.enabled = false;
      }
    }
  }

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.1);
    const t = this.clock.elapsedTime;

    this.checkAutoQuality(rawDt || 0.016, t);

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }

    // Expire & animate Rule Domes + rotate rolling highlight recorder every 10s
    const nowReal = Date.now();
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
    this.updateJuice(dt);

    // Check Glitch Shard pickup
    if (this.isColony) {
      const shard = this.scene.getObjectByName("GlitchShard");
      if (shard) {
        shard.rotation.y += dt * 2;
        if (this.player.alive && this.player.pos.distanceTo(shard.position) < 1.5) {
          const score = this.player.score + 500;
          const best = Math.max(score, Number(localStorage.getItem("charaverse_best_score") || 0));
          localStorage.setItem("charaverse_best_score", best.toString());
          shard.position.set((Math.random() - 0.5) * 18, 1.5, (Math.random() - 0.5) * 18);
          this.cb.onVictory?.(score);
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

    // Update fighter health bars & dynamic dome scale cleanly
    for (const f of this.fighters) {
      if (!f.alive) continue;
      const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, f.isPlayer);
      f.built.group.scale.setScalar(phys.sizeScale);
      if (f.spriteName) f.spriteName.quaternion.copy(this.camera.quaternion);
      if (f.healthCtx && f.healthTex && f.lastRenderedHp !== Math.round(f.health)) {
        f.lastRenderedHp = Math.round(f.health);
        redrawFighterSprite(f.healthCtx, f.healthTex, f.name, f.health, f.maxHealth);
      }
    }

    const cdFrac = this.player.cooldown <= 0 ? 1 : 1 - this.player.cooldown / 3;
    const lb = [...this.fighters]
      .filter((f) => !f.isDummy)
      .map((f) => ({ name: f.name, score: f.score, isPlayer: f.isPlayer }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    const humans = this.fighters.filter((f) => !f.isBot && !f.isDummy).length;
    const bots = this.fighters.filter((f) => f.isBot).length;
    const playerDome = this.getDomeAt(this.player.pos.x, this.player.pos.z);
    const cbSafe = getAccessibilitySettings().colorblindSafe;

    this.cb.onHud?.({
      health: Math.max(0, Math.round(this.player.health)),
      maxHealth: Math.round(this.player.maxHealth),
      cooldown: Math.max(0, Math.min(1, cdFrac)),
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
      comboText: this.comboTimer > 0 ? this.comboText : undefined,
      lastHitDebug: this.lastHitDebug,
    });
    this.cb.onRuleReady?.(this.rulePoints >= RULE_COST);

    this.renderer.render(this.scene, this.camera);
  };

  private updatePlayer(dt: number, t: number) {
    const p = this.player;
    if (!p.alive) {
      if (this.clock.elapsedTime >= p.respawnAt) {
        p.alive = true;
        p.health = p.maxHealth;
        p.built.group.visible = true;
        p.pos.set(0, 0, 6);
      }
      return;
    }

    if (p.cooldown > 0) p.cooldown -= dt;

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
      const fwd = new THREE.Vector3(Math.sin(p.facing), 0, Math.cos(p.facing));
      p.vel.add(fwd.multiplyScalar(10 * phys.speedMult));
      if (p.spec.power.trigger === "ON_DASH") this.triggerAbility(p);
      sfx.whoosh();
      this.touchDash = false;
    }
    if (this.touchAttack) {
      if (p.spec.power.trigger === "ON_ATTACK" && p.cooldown <= 0) {
        this.triggerAbility(p);
      } else {
        this.meleeSwipe(p);
        sfx.laser();
      }
      this.touchAttack = false;
    }

    p.built.update(dt, t, {
      speed: Math.hypot(p.vel.x, p.vel.z),
      isAir: !p.onGround,
      dashing: this.keys["ShiftLeft"],
      attacking: this.touchAttack,
    });
    p.built.group.position.copy(p.pos);
    p.built.group.rotation.y = p.facing;
  }

  private updateRemoteFighters(dt: number, t: number) {
    for (const f of this.fighters) {
      if (!f.isRemote || !f.alive) continue;
      if (f.targetPos) {
        f.pos.lerp(f.targetPos, 0.25);
      }
      f.built.group.position.copy(f.pos);
      f.built.group.rotation.y = f.facing;
      f.built.update(dt, t, { speed: f.targetPos ? f.pos.distanceTo(f.targetPos) * 10 : 0, isAir: f.pos.y > 0.2, attacking: false, dashing: false });
    }
  }

  private updateBots(dt: number, t: number) {
    if (this.serverAuthoritative) return;
    for (const f of this.fighters) {
      if (!f.isBot) continue;
      if (!f.alive) {
        if (this.clock.elapsedTime >= f.respawnAt && f.respawnAt > 0) {
          f.alive = true;
          f.health = f.maxHealth;
          f.built.group.visible = true;
          f.pos.set((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 12);
        }
        continue;
      }
      if (f.cooldown > 0) f.cooldown -= dt;

      const target = this.player.alive ? this.player : this.fighters.find((o) => o !== f && o.alive && !o.isDummy);
      if (!target) continue;

      const dist = f.pos.distanceTo(target.pos);
      const dir = target.pos.clone().sub(f.pos).setY(0).normalize();

      const phys = this.getPhysicsForPos(f.pos.x, f.pos.z, false);
      if (f.botType === "tank") {
        f.vel.add(dir.clone().multiplyScalar(2.4 * phys.speedMult * dt * 4));
        if (dist < 3.2 && Math.random() < 0.03) this.triggerAbility(f);
      } else if (f.botType === "shooter") {
        const s = 3.2 * phys.speedMult;
        if (dist > 7) f.vel.add(dir.clone().multiplyScalar(s * dt * 5));
        else if (dist < 4) f.vel.add(dir.clone().multiplyScalar(-s * dt * 4));
        if (Math.random() < 0.025) this.triggerAbility(f);
      } else {
        f.vel.add(dir.clone().multiplyScalar(4.0 * phys.speedMult * dt * 5));
        if (dist < 2.2 && Math.random() < 0.05) this.meleeSwipe(f);
      }

      if (dist > 1.0) f.facing = Math.atan2(dir.x, dir.z);

      f.built.update(dt, t, { speed: Math.hypot(f.vel.x, f.vel.z), isAir: !f.onGround, attacking: false, dashing: false });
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
    }
  }

  private updateProjectiles(dt: number) {
    for (const pr of this.projPool) {
      if (!pr.active) continue;
      pr.life -= dt;
      pr.mesh.position.addScaledVector(pr.vel, dt);
      if (pr.life <= 0 || Math.abs(pr.mesh.position.x) > ARENA || Math.abs(pr.mesh.position.z) > ARENA) {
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
        const dist = Math.hypot(t.pos.x - pr.mesh.position.x, t.pos.z - pr.mesh.position.z);
        if (dist < 0.9 * this.sizeScale) {
          pr.hitTargets.add(t.id);
          if (this.serverAuthoritative) {
            if (pr.ownerId === this.myId) {
              this.socket?.emit("combat-hit", { targetId: t.id, kind: "projectile", attackId: pr.attackId });
            }
          } else if (owner) {
            this.applyOfflineDamage(t, "projectile", pr.attackId, owner);
          }
          pr.active = false;
          pr.mesh.visible = false;
          break;
        }
      }
    }
  }

  private updateCrowdCulling(t: number) {
    const dummy = new THREE.Object3D();
    for (let i = 0; i < this.crowdPositions.length; i++) {
      const cp = this.crowdPositions[i];
      const dist = Math.hypot(cp.x - this.player.pos.x, cp.z - this.player.pos.z);
      if (dist > 28 || (this.quality === "low" && i % 2 === 1)) {
        dummy.scale.set(0, 0, 0);
      } else {
        const bounce = this.reducedMotion ? 0 : Math.abs(Math.sin(t * 4 + cp.phase)) * 0.18;
        dummy.position.set(cp.x, 0.7 + bounce, cp.z);
        dummy.scale.set(1, 1, 1);
      }
      dummy.updateMatrix();
      this.crowdInstanced.setMatrixAt(i, dummy.matrix);
    }
    this.crowdInstanced.instanceMatrix.needsUpdate = true;
  }

  private updateJuice(dt: number) {
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      this.camera.position.x += (Math.random() - 0.5) * 0.3;
      this.camera.position.y += (Math.random() - 0.5) * 0.3;
    }

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.comboCount = 0;
      }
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
      const scale = 1 + rm.life * 6.5 * this.sizeScale;
      rm.mesh.scale.set(scale, scale, 1);
      (rm.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - rm.life / rm.maxLife);
      if (rm.life >= rm.maxLife) {
        rm.active = false;
        rm.mesh.visible = false;
      }
    }

    const targetCamPos = new THREE.Vector3(
      this.player.pos.x,
      this.player.pos.y + 6.2,
      this.player.pos.z + 9.2,
    );
    this.camera.position.lerp(targetCamPos, 0.08);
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
    this.renderer.domElement.removeEventListener("webglcontextlost", this.onContextLostBound);

    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }

    for (const d of this.domes) {
      this.disposeDomeVisual(d);
    }
    this.domes = [];

    for (const f of this.fighters) {
      this.removeFighter(f);
    }
    this.fighters = [];

    for (const ft of this.floatPool) {
      ft.tex.dispose();
      ft.sprite.material.dispose();
    }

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
