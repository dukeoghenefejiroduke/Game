import * as THREE from "three";
import type { CharacterSpec, ElementType } from "@/types/character";
import { ELEMENT_COLORS } from "@/types/character";
import { buildCharacter, type BuiltCharacter } from "./characterBuilder";
import { sfx } from "./audio";

export type WorldRule = "none" | "lowgravity" | "hyperspeed" | "overdrive" | "chaos";

export interface EngineHud {
  health: number;
  maxHealth: number;
  cooldown: number; // 0..1 ready fraction
  rulePoints: number;
  rule: WorldRule;
  leaderboard: { name: string; score: number; isPlayer: boolean }[];
}

export interface EngineCallbacks {
  onHud?: (hud: EngineHud) => void;
  onDefeat?: (name: string) => void;
  onRuleBanner?: (rule: WorldRule, byName: string) => void;
  onRuleReady?: (ready: boolean) => void;
}

interface Fighter {
  id: string;
  name: string;
  spec: CharacterSpec;
  built: BuiltCharacter;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  facing: number;
  health: number;
  maxHealth: number;
  cooldown: number; // seconds remaining
  isPlayer: boolean;
  isBot: boolean;
  isRemote: boolean;
  score: number;
  alive: boolean;
  respawnAt: number;
  jumpHeld: boolean;
  onGround: boolean;
  color: THREE.Color;
  botTimer: number;
  flashUntil: number;
  ringT?: number; // element ring timer
  ringEl?: ElementType;
  frozenUntil?: number;
}

interface FloatText {
  mesh: THREE.Sprite;
  life: number;
  vy: number;
}

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  fade: boolean;
}

const ARENA = 18;
const RULE_COST = 100;
const RULE_REWARD = 25;

function makeTextSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx2 = canvas.getContext("2d")!;
  ctx2.clearRect(0, 0, 256, 128);
  ctx2.font = "bold 64px Arial";
  ctx2.textAlign = "center";
  ctx2.textBaseline = "middle";
  ctx2.fillStyle = color;
  ctx2.strokeStyle = "rgba(0,0,0,0.8)";
  ctx2.lineWidth = 6;
  ctx2.strokeText(text, 128, 64);
  ctx2.fillText(text, 128, 64);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(1.6, 0.8, 1);
  return spr;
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
  private particles: Particle[] = [];
  private floats: FloatText[] = [];
  private ringMeshes: { mesh: THREE.Mesh; life: number; maxLife: number; el: ElementType }[] = [];

  private keys: Record<string, boolean> = {};
  private mouseDown = false;
  private camYaw = 0;
  private camPitch = 0.5;
  private camDist = 11;
  private orbiting = false;
  private lastDrag = { x: 0, y: 0 };

  private rule: WorldRule = "none";
  private gravity = 22;
  private speedMult = 1;
  private dmgMult = 1;
  private cdMult = 1;

  // mobile
  private touchMove = new THREE.Vector2(0, 0);
  private touchJump = false;
  private touchDash = false;
  private touchAttack = false;
  private enabledKeys = true;

  private channel?: BroadcastChannel;
  private myId = `p-${Math.random().toString(36).slice(2, 8)}`;
  private roomName: string;
  private remotePulse = 0;
  private hudTimer = 0;

  constructor(
    container: HTMLElement,
    playerSpec: CharacterSpec,
    roomName: string,
    isColony: boolean,
    cb: EngineCallbacks,
  ) {
    this.container = container;
    this.cb = cb;
    this.roomName = roomName;

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x05060a, 0.022);

    this.camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 200);
    this.camera.position.set(0, 8, 12);

    this.buildArena();
    this.buildLights();

    // Player
    this.player = this.makeFighter(playerSpec, true, false, false);
    this.player.pos.set(0, 0, 6);
    this.fighters.push(this.player);

    if (isColony) {
      // 5 bots
      const botSpecs = this.pickBots(5);
      botSpecs.forEach((spec, i) => {
        const f = this.makeFighter(spec, false, true, false);
        const a = (i / 5) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 6, 0, Math.sin(a) * 6);
        this.fighters.push(f);
      });
      this.setupChannel();
    } else {
      // test room dummies
      for (let i = 0; i < 3; i++) {
        const dummy: CharacterSpec = {
          id: `dummy-${i}`,
          name: "Training Dummy",
          creator: "Training",
          headGear: "standard",
          bodyArmor: "mech",
          primaryColor: "#6b7280",
          auraColor: "#9ca3af",
          stats: { speed: 10, health: 60, power: 10 },
          power: { trigger: "ON_ATTACK", element: "fire" },
        };
        const f = this.makeFighter(dummy, false, true, false);
        const a = (i / 3) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 4, 0, Math.sin(a) * 4 - 2);
        f.isBot = false; // dummies: passive, no AI
        (f as Fighter & { isDummy: boolean }).isDummy = true;
        f.health = 999;
        f.maxHealth = 999;
        this.fighters.push(f);
      }
    }

    this.bindEvents();
    this.animate();
  }

  private buildArena() {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(ARENA, 48),
      new THREE.MeshStandardMaterial({
        color: 0x0a0e16,
        metalness: 0.6,
        roughness: 0.4,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // grid
    const grid = new THREE.GridHelper(ARENA * 2, 36, 0x22d3ee, 0x16323f);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.25;
    this.scene.add(grid);

    // arena ring
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(ARENA - 0.4, 0.18, 10, 80),
      new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x22d3ee,
        emissiveIntensity: 1.4,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.05;
    this.scene.add(ring);

    // pillars
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const p = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 4, 0.5),
        new THREE.MeshStandardMaterial({
          color: 0x0e1320,
          emissive: 0x0e1320,
          emissiveIntensity: 0.2,
          metalness: 0.7,
        }),
      );
      p.position.set(Math.cos(a) * (ARENA - 0.6), 2, Math.sin(a) * (ARENA - 0.6));
      p.castShadow = true;
      this.scene.add(p);
      const top = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.2, 0.6),
        new THREE.MeshStandardMaterial({
          color: 0x22d3ee,
          emissive: 0x22d3ee,
          emissiveIntensity: 1.6,
        }),
      );
      top.position.set(p.position.x, 4.1, p.position.z);
      this.scene.add(top);
    }
  }

  private buildLights() {
    this.scene.add(new THREE.AmbientLight(0x223044, 0.6));
    const dir = new THREE.DirectionalLight(0x99bbff, 1.1);
    dir.position.set(6, 14, 8);
    dir.castShadow = true;
    dir.shadow.mapSize.set(1024, 1024);
    dir.shadow.camera.left = -ARENA;
    dir.shadow.camera.right = ARENA;
    dir.shadow.camera.top = ARENA;
    dir.shadow.camera.bottom = -ARENA;
    this.scene.add(dir);
    const pt = new THREE.PointLight(0x22d3ee, 1.2, 40);
    pt.position.set(0, 8, 0);
    this.scene.add(pt);
  }

  private makeFighter(
    spec: CharacterSpec,
    isPlayer: boolean,
    isBot: boolean,
    isRemote: boolean,
  ): Fighter {
    const built = buildCharacter(spec);
    this.scene.add(built.group);
    const maxHealth = 80 + spec.stats.health * 2.4;
    return {
      id: isPlayer ? this.myId : isRemote ? spec.id : `bot-${spec.id}-${Math.random().toString(36).slice(2, 5)}`,
      name: spec.name,
      spec,
      built,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      facing: 0,
      health: maxHealth,
      maxHealth,
      cooldown: 0,
      isPlayer,
      isBot,
      isRemote,
      score: 0,
      alive: true,
      respawnAt: 0,
      jumpHeld: false,
      onGround: true,
      color: new THREE.Color(spec.auraColor),
      botTimer: Math.random() * 2,
      flashUntil: 0,
    };
  }

  private pickBots(n: number): CharacterSpec[] {
    const pool = [
      ...Array.from({ length: 3 }, (_, i) => this.shopBotSpec(i)),
    ];
    while (pool.length < n) pool.push(this.shopBotSpec(pool.length % 3));
    return pool.slice(0, n);
  }

  private shopBotSpec(i: number): CharacterSpec {
    const seeds = [
      {
        id: "ignis",
        name: "Ignis Runner",
        creator: "Ada",
        headGear: "crown" as const,
        bodyArmor: "slim" as const,
        primaryColor: "#ff5a2c",
        auraColor: "#ff7a33",
        stats: { speed: 45, health: 20, power: 35 },
        power: { trigger: "ON_DASH" as const, element: "fire" as const },
      },
      {
        id: "frost",
        name: "Frost Warden",
        creator: "Kofi",
        headGear: "visor" as const,
        bodyArmor: "mech" as const,
        primaryColor: "#4cd2ff",
        auraColor: "#7defff",
        stats: { speed: 20, health: 45, power: 35 },
        power: { trigger: "ON_ATTACK" as const, element: "ice" as const },
      },
      {
        id: "void",
        name: "Void Striker",
        creator: "Fatima",
        headGear: "hood" as const,
        bodyArmor: "rogue" as const,
        primaryColor: "#b86bff",
        auraColor: "#d4a8ff",
        stats: { speed: 40, health: 25, power: 35 },
        power: { trigger: "ON_JUMP" as const, element: "gravity" as const },
      },
    ];
    return seeds[i % 3];
  }

  private setupChannel() {
    try {
      this.channel = new BroadcastChannel(`charaverse-${this.roomName}`);
      this.channel.onmessage = (e) => this.onChannelMsg(e.data);
      // announce self
      this.sendChannel({ type: "join", spec: this.player.spec, name: this.player.name });
      // request roster
      this.sendChannel({ type: "hello", id: this.myId });
    } catch {
      this.channel = undefined;
    }
  }

  private sendChannel(msg: object) {
    try {
      this.channel?.postMessage(msg);
    } catch {
      /* ignore */
    }
  }

  private onChannelMsg(msg: { type: string; id?: string; spec?: CharacterSpec; name?: string; pos?: number[]; vel?: number[]; facing?: number; health?: number; rule?: WorldRule; ruleBy?: string }) {
    if (!msg) return;
    if (msg.type === "hello" || msg.type === "join") {
      if (msg.id && msg.id !== this.myId && msg.spec) {
        let f = this.fighters.find((x) => x.id === msg.id);
        if (!f) {
          f = this.makeFighter(msg.spec, false, false, true);
          f.pos.set((Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8);
          this.fighters.push(f);
          if (msg.type === "join") this.sendChannel({ type: "hello", id: this.myId });
        }
      }
    } else if (msg.type === "state" && msg.id && msg.id !== this.myId) {
      const f = this.fighters.find((x) => x.id === msg.id);
      if (f && msg.pos) {
        f.pos.fromArray(msg.pos);
        f.facing = msg.facing ?? 0;
        f.health = msg.health ?? f.health;
        f.alive = f.health > 0;
        f.built.group.position.copy(f.pos);
        f.built.group.rotation.y = f.facing;
      }
    } else if (msg.type === "ability" && msg.id) {
      const f = this.fighters.find((x) => x.id === msg.id);
      if (f) this.triggerAbility(f);
    } else if (msg.type === "rule" && msg.rule) {
      this.applyRule(msg.rule, msg.ruleBy ?? "Another player", false);
    } else if (msg.type === "leave" && msg.id) {
      const idx = this.fighters.findIndex((x) => x.id === msg.id);
      if (idx >= 0) {
        const f = this.fighters[idx];
        f.built.dispose();
        this.scene.remove(f.built.group);
        this.fighters.splice(idx, 1);
      }
    }
  }

  private bindEvents() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    const el = this.renderer.domElement;
    el.addEventListener("mousedown", this.onMouseDown);
    window.addEventListener("mouseup", this.onMouseUp);
    el.addEventListener("mousemove", this.onMouseMove);
    el.addEventListener("wheel", this.onWheel, { passive: false });
    el.addEventListener("touchstart", this.onTouchStart, { passive: false });
    el.addEventListener("touchmove", this.onTouchMove, { passive: false });
    el.addEventListener("touchend", this.onTouchEnd);
    window.addEventListener("resize", this.onResize);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (!this.enabledKeys) return;
    this.keys[e.code] = true;
    if (e.code === "Space") e.preventDefault();
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.keys[e.code] = false;
  };
  private onMouseDown = () => {
    this.mouseDown = true;
    this.orbiting = true;
    this.lastDrag = { x: 0, y: 0 };
    // click = attack
    this.touchAttack = true;
  };
  private onMouseUp = () => {
    this.mouseDown = false;
    this.orbiting = false;
  };
  private onMouseMove = (e: MouseEvent) => {
    if (!this.orbiting) return;
    if (this.lastDrag.x === 0 && this.lastDrag.y === 0) {
      this.lastDrag = { x: e.clientX, y: e.clientY };
      return;
    }
    const dx = e.clientX - this.lastDrag.x;
    const dy = e.clientY - this.lastDrag.y;
    this.lastDrag = { x: e.clientX, y: e.clientY };
    this.camYaw -= dx * 0.005;
    this.camPitch = Math.max(0.1, Math.min(1.2, this.camPitch + dy * 0.005));
  };
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.camDist = Math.max(5, Math.min(20, this.camDist + e.deltaY * 0.01));
  };
  private onTouchStart = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length === 1) {
      this.touchAttack = true;
      this.orbiting = true;
      this.lastDrag = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
  };
  private onTouchMove = (e: TouchEvent) => {
    e.preventDefault();
    if (e.touches.length === 1 && this.orbiting) {
      const t = e.touches[0];
      const dx = t.clientX - this.lastDrag.x;
      const dy = t.clientY - this.lastDrag.y;
      this.lastDrag = { x: t.clientX, y: t.clientY };
      this.camYaw -= dx * 0.005;
      this.camPitch = Math.max(0.1, Math.min(1.2, this.camPitch + dy * 0.005));
    }
  };
  private onTouchEnd = () => {
    this.orbiting = false;
  };
  private onResize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  // public mobile control setters
  setMoveInput(x: number, y: number) {
    this.touchMove.set(x, -y);
  }
  pressJump() {
    this.touchJump = true;
  }
  pressDash() {
    this.touchDash = true;
  }
  pressAttack() {
    this.touchAttack = true;
  }
  setKeyboardEnabled(on: boolean) {
    this.enabledKeys = on;
    if (!on) this.keys = {};
  }

  // equip a new spec live
  equip(spec: CharacterSpec) {
    const old = this.player.built;
    this.scene.remove(old.group);
    old.dispose();
    const built = buildCharacter(spec);
    this.scene.add(built.group);
    this.player.built = built;
    this.player.spec = spec;
    this.player.maxHealth = 80 + spec.stats.health * 2.4;
    this.player.health = this.player.maxHealth;
    this.player.color = new THREE.Color(spec.auraColor);
    this.sendChannel({ type: "join", spec, name: spec.name });
  }

  proposeRule(rule: WorldRule) {
    if (this.player.score < RULE_COST) return;
    this.player.score -= RULE_COST;
    this.applyRule(rule, "You", true);
    this.sendChannel({ type: "rule", rule, ruleBy: "Another player" });
    this.cb.onRuleReady?.(false);
  }

  private applyRule(rule: WorldRule, byName: string, broadcast: boolean) {
    this.rule = rule;
    this.gravity = rule === "lowgravity" ? 7 : 22;
    this.speedMult = rule === "hyperspeed" ? 2 : 1;
    this.dmgMult = rule === "overdrive" ? 2 : 1;
    this.cdMult = rule === "chaos" ? 0.5 : 1;
    // arena lighting changes
    const colors: Record<WorldRule, number> = {
      none: 0x22d3ee,
      lowgravity: 0x9d7bff,
      hyperspeed: 0xffe14c,
      overdrive: 0xff3c5a,
      chaos: 0x3cff8a,
    };
    this.scene.fog = new THREE.FogExp2(rule === "none" ? 0x05060a : 0x0a0506, 0.022);
    const pl = this.scene.children.find((c) => c instanceof THREE.PointLight) as THREE.PointLight | undefined;
    if (pl) pl.color.setHex(colors[rule]);
    sfx.ruleActivate();
    sfx.alarm();
    this.cb.onRuleBanner?.(rule, byName);
    if (broadcast) this.sendChannel({ type: "rule", rule, ruleBy: byName });
  }

  private triggerAbility(f: Fighter) {
    if (f.cooldown > 0 || !f.alive) return;
    const cdBase = 4;
    f.cooldown = cdBase * this.cdMult;
    const el = f.spec.power.element;
    this.spawnAbility(f, el);
    if (el === "fire") sfx.fireBurst();
    else if (el === "ice") sfx.iceBurst();
    else sfx.gravityBurst();
  }

  private spawnAbility(f: Fighter, el: ElementType) {
    const colorHex = ELEMENT_COLORS[el];
    const color = new THREE.Color(colorHex);
    const center = f.pos.clone();
    center.y = 0.1;
    const radius = el === "gravity" ? 5 : 3.5;
    // ring
    const ringGeo = new THREE.RingGeometry(0.3, radius, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.6,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(center);
    this.scene.add(ring);
    this.ringMeshes.push({ mesh: ring, life: 0.6, maxLife: 0.6, el });

    // particles
    const n = el === "gravity" ? 40 : 26;
    for (let i = 0; i < n; i++) {
      const g = new THREE.SphereGeometry(0.08, 6, 6);
      const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
      const p = new THREE.Mesh(g, m);
      p.position.copy(center);
      const a = Math.random() * Math.PI * 2;
      const sp = 4 + Math.random() * 6;
      const vy = el === "gravity" ? 8 + Math.random() * 6 : 2 + Math.random() * 3;
      this.particles.push({
        mesh: p,
        vel: new THREE.Vector3(Math.cos(a) * sp, vy, Math.sin(a) * sp),
        life: 0.7,
        maxLife: 0.7,
        fade: true,
      });
      this.scene.add(p);
    }

    // apply effects to fighters in radius
    const dmg = (10 + f.spec.stats.power * 0.9) * this.dmgMult * (el === "gravity" ? 0.6 : 1);
    for (const o of this.fighters) {
      if (o === f || !o.alive) continue;
      if (o.isRemote) continue; // don't simulate remote HP
      const d = o.pos.distanceTo(center);
      if (d <= radius) {
        this.damage(o, dmg, f);
        if (el === "ice") o.frozenUntil = this.clock.elapsedTime + 1.6;
        if (el === "gravity") {
          const dir = o.pos.clone().sub(center).setY(0).normalize();
          o.vel.add(dir.multiplyScalar(14));
          o.vel.y += 10;
        }
        if (el === "fire") o.ringT = this.clock.elapsedTime + 1.2, o.ringEl = "fire";
      }
    }
  }

  private damage(target: Fighter, amount: number, from: Fighter) {
    if (!target.alive || (target as Fighter & { isDummy?: boolean }).isDummy) {
      // dummies show numbers but don't die
      this.spawnFloat(target.pos, Math.round(amount), "#ffdd55");
      target.flashUntil = this.clock.elapsedTime + 0.15;
      sfx.hit();
      return;
    }
    target.health -= amount;
    target.flashUntil = this.clock.elapsedTime + 0.15;
    this.spawnFloat(target.pos, Math.round(amount), "#ff5566");
    sfx.hit();
    if (target.health <= 0) {
      target.alive = false;
      target.respawnAt = this.clock.elapsedTime + 2.5;
      from.score += RULE_REWARD;
      this.cb.onDefeat?.(target.name);
      sfx.defeat();
      this.burst(target.pos, target.color);
      if (from.isPlayer) this.cb.onRuleReady?.(from.score >= RULE_COST);
    }
  }

  private burst(pos: THREE.Vector3, color: THREE.Color) {
    for (let i = 0; i < 30; i++) {
      const g = new THREE.SphereGeometry(0.1, 6, 6);
      const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 });
      const p = new THREE.Mesh(g, m);
      p.position.copy(pos);
      p.position.y += 0.6;
      const a = Math.random() * Math.PI * 2;
      const sp = 3 + Math.random() * 5;
      this.particles.push({
        mesh: p,
        vel: new THREE.Vector3(Math.cos(a) * sp, 4 + Math.random() * 4, Math.sin(a) * sp),
        life: 0.8,
        maxLife: 0.8,
        fade: true,
      });
      this.scene.add(p);
    }
  }

  private spawnFloat(pos: THREE.Vector3, val: number, color: string) {
    const spr = makeTextSprite(`${val}`, color);
    spr.position.copy(pos);
    spr.position.y += 1.4;
    this.scene.add(spr);
    this.floats.push({ mesh: spr, life: 0.9, vy: 1.6 });
  }

  private animate = () => {
    this.raf = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.update(dt, t);
    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number, t: number) {
    this.updatePlayer(dt, t);
    this.updateBots(dt, t);
    this.updateFighters(dt, t);
    this.updateParticles(dt);
    this.updateRings(dt);
    this.updateFloats(dt);
    this.updateCamera(dt);
    this.broadcastState(t);
    this.pushHud(t);
  }

  private updatePlayer(dt: number, _t: number) {
    const p = this.player;
    if (!p.alive) {
      if (this.clock.elapsedTime >= p.respawnAt) this.respawn(p);
      return;
    }
    const speed = (4 + p.spec.stats.speed * 0.14) * this.speedMult * (p.frozenUntil && t_frozen(p, this.clock.elapsedTime) ? 0.4 : 1);
    let mx = 0, mz = 0;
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
      // rotate by camera yaw
      const cos = Math.cos(this.camYaw), sin = Math.sin(this.camYaw);
      const wx = mx * cos - mz * sin;
      const wz = mx * sin + mz * cos;
      p.vel.x = wx * speed;
      p.vel.z = wz * speed;
      p.facing = Math.atan2(wx, wz);
    } else {
      p.vel.x *= 0.8;
      p.vel.z *= 0.8;
    }

    // jump
    const jumpPressed = this.enabledKeys && (this.keys["Space"] || false) || this.touchJump;
    if (jumpPressed && p.onGround) {
      p.vel.y = 9 * (this.rule === "lowgravity" ? 2.4 : 1);
      p.onGround = false;
      sfx.jump();
      if (p.spec.power.trigger === "ON_JUMP") this.triggerAbility(p);
    }
    this.touchJump = false;

    // dash / ability
    const dashPressed = (this.enabledKeys && this.keys["ShiftLeft"]) || this.touchDash;
    if (dashPressed) {
      // dash impulse + ability if ON_DASH
      const dir = new THREE.Vector3(Math.sin(p.facing), 0, Math.cos(p.facing));
      p.vel.add(dir.multiplyScalar(8 * this.speedMult));
      if (p.spec.power.trigger === "ON_DASH") this.triggerAbility(p);
      sfx.whoosh();
    }
    this.touchDash = false;

    // attack
    if (this.touchAttack) {
      if (p.spec.power.trigger === "ON_ATTACK") this.triggerAbility(p);
      else {
        // melee swipe
        this.meleeSwipe(p);
        sfx.laser();
      }
    }
    this.touchAttack = false;
  }

  private meleeSwipe(p: Fighter) {
    const fwd = new THREE.Vector3(Math.sin(p.facing), 0, Math.cos(p.facing));
    const tip = p.pos.clone().add(fwd.multiplyScalar(1.4));
    for (const o of this.fighters) {
      if (o === p || !o.alive) continue;
      if (o.isRemote) continue;
      if (o.pos.distanceTo(tip) < 1.4) {
        const dmg = (8 + p.spec.stats.power * 0.6) * this.dmgMult;
        this.damage(o, dmg, p);
        const dir = o.pos.clone().sub(p.pos).setY(0).normalize();
        o.vel.add(dir.multiplyScalar(6));
      }
    }
  }

  private updateBots(dt: number, _t: number) {
    for (const f of this.fighters) {
      if (!f.isBot || !f.alive) continue;
      if (this.clock.elapsedTime >= f.respawnAt && f.respawnAt > 0) {
        this.respawn(f);
      }
      f.botTimer -= dt;
      // pick target = nearest other fighter
      let target: Fighter | null = null;
      let bd = Infinity;
      for (const o of this.fighters) {
        if (o === f || !o.alive) continue;
        const d = o.pos.distanceTo(f.pos);
        if (d < bd) {
          bd = d;
          target = o;
        }
      }
      if (target) {
        const dir = target.pos.clone().sub(f.pos).setY(0);
        const dist = dir.length();
        dir.normalize();
        const speed = (3.5 + f.spec.stats.speed * 0.1) * this.speedMult * (f.frozenUntil && t_frozen(f, this.clock.elapsedTime) ? 0.4 : 1);
        if (dist > 3) {
          f.vel.x = dir.x * speed;
          f.vel.z = dir.z * speed;
          f.facing = Math.atan2(dir.x, dir.z);
        } else {
          f.vel.x *= 0.7;
          f.vel.z *= 0.7;
          if (f.cooldown <= 0 && f.botTimer <= 0) {
            f.botTimer = 0.8 + Math.random() * 1.2;
            this.triggerAbility(f);
          }
        }
        // occasional jump
        if (f.onGround && Math.random() < 0.005) {
          f.vel.y = 8 * (this.rule === "lowgravity" ? 2.4 : 1);
          f.onGround = false;
          if (f.spec.power.trigger === "ON_JUMP") this.triggerAbility(f);
        }
      }
    }
  }

  private updateFighters(dt: number, t: number) {
    for (const f of this.fighters) {
      // dummies idle
      if ((f as Fighter & { isDummy?: boolean }).isDummy) {
        f.built.group.position.copy(f.pos);
        f.built.update(dt, t);
        if (f.flashUntil > t) f.built.setEmphasis(true);
        else f.built.setEmphasis(false);
        continue;
      }
      if (!f.alive) {
        if (!f.isRemote && this.clock.elapsedTime >= f.respawnAt && f.respawnAt > 0) this.respawn(f);
        f.built.group.visible = false;
        continue;
      }
      f.built.group.visible = true;
      if (!f.isRemote) {
        // gravity
        const frozen = f.frozenUntil && t_frozen(f, t) ? true : false;
        if (!frozen) {
          f.vel.y -= this.gravity * dt;
        }
        f.pos.addScaledVector(f.vel, dt);
        // ground
        if (f.pos.y <= 0) {
          f.pos.y = 0;
          f.vel.y = 0;
          f.onGround = true;
        } else f.onGround = false;
        // arena bounds
        const r = Math.hypot(f.pos.x, f.pos.z);
        if (r > ARENA - 1) {
          const nrm = new THREE.Vector3(f.pos.x, 0, f.pos.z).normalize();
          f.pos.x = nrm.x * (ARENA - 1);
          f.pos.z = nrm.z * (ARENA - 1);
          f.vel.x *= -0.3;
          f.vel.z *= -0.3;
        }
        // friction
        f.vel.x *= 0.92;
        f.vel.z *= 0.92;
      }
      // fire burn dot
      if (f.ringT && f.ringEl === "fire" && t < f.ringT) {
        // small burn damage over time (not on dummies handled in damage)
        if (!f.isPlayer && !f.isRemote && Math.random() < 0.1) {
          this.damage(f, 2 * this.dmgMult, this.player);
        }
      } else if (f.ringT && t >= f.ringT) {
        f.ringT = undefined;
        f.ringEl = undefined;
      }

      f.cooldown = Math.max(0, f.cooldown - dt);
      f.built.group.position.copy(f.pos);
      f.built.group.rotation.y = f.facing;
      f.built.update(dt, t);
      if (f.flashUntil > t) f.built.setEmphasis(true);
      else f.built.setEmphasis(false);
    }
  }

  private respawn(f: Fighter) {
    f.alive = true;
    f.health = f.maxHealth;
    const a = Math.random() * Math.PI * 2;
    const r = 6 + Math.random() * 4;
    f.pos.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    f.vel.set(0, 0, 0);
    f.respawnAt = 0;
  }

  private updateParticles(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.vel.y -= this.gravity * dt * 0.5;
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.fade) {
        const k = p.life / p.maxLife;
        (p.mesh.material as THREE.MeshBasicMaterial).opacity = k;
        p.mesh.scale.setScalar(0.5 + k);
      }
    }
  }

  private updateRings(dt: number) {
    for (let i = this.ringMeshes.length - 1; i >= 0; i--) {
      const r = this.ringMeshes[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.ringMeshes.splice(i, 1);
        continue;
      }
      const k = 1 - r.life / r.maxLife;
      r.mesh.scale.setScalar(0.4 + k * 1.1);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - k) * 0.6;
    }
  }

  private updateFloats(dt: number) {
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life -= dt;
      f.mesh.position.y += f.vy * dt;
      f.vy -= dt * 0.5;
      if (f.life <= 0) {
        this.scene.remove(f.mesh);
        (f.mesh.material as THREE.SpriteMaterial).map?.dispose();
        (f.mesh.material as THREE.SpriteMaterial).dispose();
        this.floats.splice(i, 1);
      } else {
        (f.mesh.material as THREE.SpriteMaterial).opacity = Math.min(1, f.life * 2);
      }
    }
  }

  private updateCamera(dt: number) {
    const p = this.player.pos;
    const tx = p.x + Math.sin(this.camYaw) * this.camDist * Math.cos(this.camPitch);
    const tz = p.z + Math.cos(this.camYaw) * this.camDist * Math.cos(this.camPitch);
    const ty = p.y + this.camDist * Math.sin(this.camPitch) + 1.5;
    this.camera.position.lerp(new THREE.Vector3(tx, ty, tz), 1 - Math.pow(0.001, dt));
    this.camera.lookAt(p.x, p.y + 1, p.z);
  }

  private broadcastState(t: number) {
    if (!this.channel) return;
    this.remotePulse += t;
    if (this.remotePulse < 0.05) return;
    this.remotePulse = 0;
    this.sendChannel({
      type: "state",
      id: this.myId,
      pos: [this.player.pos.x, this.player.pos.y, this.player.pos.z],
      facing: this.player.facing,
      health: this.player.health,
    });
  }

  private pushHud(t: number) {
    this.hudTimer += t;
    if (this.hudTimer < 0.08) return;
    this.hudTimer = 0;
    const lb = this.fighters
      .filter((f) => f.alive && !(f as Fighter & { isDummy?: boolean }).isDummy)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((f) => ({ name: f.name, score: f.score, isPlayer: f.isPlayer }));
    this.cb.onHud?.({
      health: Math.max(0, Math.round(this.player.health)),
      maxHealth: Math.round(this.player.maxHealth),
      cooldown: this.player.cooldown > 0 ? 1 - this.player.cooldown / (4 * this.cdMult) : 1,
      rulePoints: this.player.score,
      rule: this.rule,
      leaderboard: lb,
    });
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("resize", this.onResize);
    if (this.channel) {
      this.sendChannel({ type: "leave", id: this.myId });
      this.channel.close();
    }
    for (const f of this.fighters) {
      this.scene.remove(f.built.group);
      f.built.dispose();
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

function t_frozen(f: Fighter, t: number): boolean {
  return !!(f.frozenUntil && t < f.frozenUntil);
}
