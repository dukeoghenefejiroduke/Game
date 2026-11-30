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
  ruleTimer: number;
  clockTime: string;
  activeFighters: number;
  leaderboard: { name: string; score: number; isPlayer: boolean }[];
  killFeed: string[];
  comboText?: string;
}

export interface EngineCallbacks {
  onHud?: (hud: EngineHud) => void;
  onDefeat?: (name: string) => void;
  onVictory?: (score: number) => void;
  onRuleBanner?: (rule: WorldRule, byName: string) => void;
  onRuleReady?: (ready: boolean) => void;
}

type BotType = "chaser" | "shooter" | "tank";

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
  botType: BotType;
  ringT?: number;
  ringEl?: ElementType;
  frozenUntil?: number;
  spriteName?: THREE.Sprite;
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
  const cleanText = text.replace(/[^a-zA-Z0-9 #_-]/g, "").trim() || "CHAR";
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx2 = canvas.getContext("2d")!;
  ctx2.clearRect(0, 0, 256, 128);
  ctx2.font = "bold 40px 'Orbitron', sans-serif";
  ctx2.textAlign = "center";
  ctx2.textBaseline = "middle";
  ctx2.fillStyle = color;
  ctx2.strokeStyle = "rgba(0,0,0,0.9)";
  ctx2.lineWidth = 6;
  ctx2.strokeText(cleanText, 128, 64);
  ctx2.fillText(cleanText, 128, 64);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(1.4, 0.7, 1);
  return spr;
}

function makeHealthBarSprite(name: string, hp: number, maxHp: number): THREE.Sprite {
  const cleanName = name.replace(/[^a-zA-Z0-9 #_-]/g, "").trim() || "FIGHTER";
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx2 = canvas.getContext("2d")!;
  ctx2.clearRect(0, 0, 256, 96);
  ctx2.font = "bold 30px 'Rajdhani', sans-serif";
  ctx2.textAlign = "center";
  ctx2.textBaseline = "top";
  ctx2.fillStyle = "#ffffff";
  ctx2.strokeStyle = "rgba(0,0,0,0.85)";
  ctx2.lineWidth = 4;
  ctx2.strokeText(cleanName, 128, 4);
  ctx2.fillText(cleanName, 128, 4);

  // HP bar background
  ctx2.fillStyle = "rgba(0,0,0,0.65)";
  ctx2.fillRect(38, 52, 180, 20);
  ctx2.strokeStyle = "rgba(255,255,255,0.35)";
  ctx2.lineWidth = 2;
  ctx2.strokeRect(38, 52, 180, 20);

  // HP fill
  const pct = Math.max(0, Math.min(1, hp / maxHp));
  ctx2.fillStyle = pct > 0.5 ? "#22c55e" : pct > 0.25 ? "#f59e0b" : "#ef4444";
  ctx2.fillRect(40, 54, 176 * pct, 16);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(1.8, 0.7, 1);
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
  private camYaw = 0;
  private camPitch = 0.5;
  private camDist = 11;

  private rule: WorldRule = "none";
  private ruleTimer = 0;
  private gravity = 22;
  private speedMult = 1;
  private dmgMult = 1;
  private cdMult = 1;
  private rulePoints = 0;

  // touch
  private touchMove = new THREE.Vector2(0, 0);
  private touchJump = false;
  private touchDash = false;
  private touchAttack = false;
  private enabledKeys = true;

  private channel?: BroadcastChannel;
  private myId = `p-${Math.random().toString(36).slice(2, 8)}`;
  private roomName: string;
  private isColony: boolean;
  private killFeed: string[] = [];
  private comboCount = 0;
  private comboTimer = 0;
  private comboText = "";
  private hitStopTimer = 0;
  private shakeTimer = 0;
  private gameOver = false;
  private victory = false;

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
    this.isColony = isColony;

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
    this.buildLighting();

    // Player
    this.player = this.makeFighter(playerSpec, true, false, false);
    this.player.pos.set(0, 0, 6);
    this.fighters.push(this.player);

    if (isColony) {
      const botTypes: BotType[] = ["chaser", "shooter", "tank", "chaser", "shooter"];
      botTypes.forEach((bType, i) => {
        const spec: CharacterSpec = {
          id: `bot-${i}`,
          name: `${bType.toUpperCase()} #${i + 1}`,
          creator: "Colony AI",
          headGear: i % 2 === 0 ? "visor" : "crown",
          bodyArmor: bType === "tank" ? "mech" : "slim",
          primaryColor: bType === "tank" ? "#b86bff" : bType === "shooter" ? "#4cd2ff" : "#ff5a2c",
          auraColor: bType === "tank" ? "#d4a8ff" : bType === "shooter" ? "#7defff" : "#ff7a33",
          stats: { speed: bType === "tank" ? 25 : bType === "shooter" ? 38 : 42, health: bType === "tank" ? 80 : 35, power: 35 },
          power: { trigger: bType === "tank" ? "ON_JUMP" : "ON_ATTACK", element: bType === "tank" ? "gravity" : bType === "shooter" ? "fire" : "ice" },
        };
        const f = this.makeFighter(spec, false, true, false);
        f.botType = bType;
        if (bType === "tank") {
          f.maxHealth = 80;
          f.health = 80;
        }
        const a = (i / 5) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 8, 0, Math.sin(a) * 8);
        this.fighters.push(f);
      });
      this.setupChannel();
    } else {
      // Test room dummies with clean names
      for (let i = 0; i < 3; i++) {
        const dummy: CharacterSpec = {
          id: `dummy-${i}`,
          name: `Training Dummy #${i + 1}`,
          creator: "Training",
          headGear: "standard",
          bodyArmor: "mech",
          primaryColor: "#6b7280",
          auraColor: "#9ca3af",
          stats: { speed: 10, health: 100, power: 10 },
          power: { trigger: "ON_ATTACK", element: "fire" },
        };
        const f = this.makeFighter(dummy, false, true, false);
        const a = (i / 3) * Math.PI * 2;
        f.pos.set(Math.cos(a) * 5, 0, Math.sin(a) * 5 - 2);
        f.isBot = false;
        (f as Fighter & { isDummy: boolean }).isDummy = true;
        f.health = 999;
        f.maxHealth = 999;
        this.fighters.push(f);
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      this.keys[e.code] = true;
      if (e.code === "Space") {
        if (this.player.onGround) {
          this.player.vel.y = 9 * (this.rule === "lowgravity" ? 2.4 : 1);
          this.player.onGround = false;
          sfx.jump();
          if (this.player.spec.power.trigger === "ON_JUMP") this.triggerAbility(this.player);
        }
      }
      if (e.code === "KeyE" || e.code === "KeyK") {
        this.triggerAbility(this.player);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => { this.keys[e.code] = false; };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 0) {
        if (this.player.spec.power.trigger === "ON_ATTACK") this.triggerAbility(this.player);
        else {
          this.meleeSwipe(this.player);
          sfx.laser();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("mousedown", onMouseDown);

    const onResize = () => {
      const nw = container.clientWidth || 800;
      const nh = container.clientHeight || 600;
      renderer.setSize(nw, nh);
      this.camera.aspect = nw / nh;
      this.camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    this.loop();
  }

  private buildLighting() {
    this.scene.add(new THREE.AmbientLight(0x445577, 1.4));
    const hemi = new THREE.HemisphereLight(0x99ccff, 0x332244, 1.2);
    this.scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xffeedd, 1.6);
    dir.position.set(15, 25, 15);
    dir.castShadow = true;
    this.scene.add(dir);

    const rim = new THREE.DirectionalLight(0x22d3ee, 1.2);
    rim.position.set(-15, 10, -15);
    this.scene.add(rim);
  }

  private buildArena() {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(ARENA * 2, ARENA * 2, 24, 24),
      new THREE.MeshStandardMaterial({
        color: 0x0c101a,
        roughness: 0.6,
        metalness: 0.4,
      }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(ARENA * 2, 24, 0x22d3ee, 0x1a2636);
    grid.position.y = 0.01;
    this.scene.add(grid);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const x = Math.cos(a) * (ARENA - 1.5);
      const z = Math.sin(a) * (ARENA - 1.5);

      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.3, 0.4, 6, 8),
        new THREE.MeshStandardMaterial({
          color: 0x1f293d,
          emissive: i % 2 === 0 ? 0x22d3ee : 0xb86bff,
          emissiveIntensity: 0.8,
          metalness: 0.8,
          roughness: 0.2,
        }),
      );
      pillar.position.set(x, 3, z);
      this.scene.add(pillar);

      const pLight = new THREE.PointLight(i % 2 === 0 ? 0x22d3ee : 0xb86bff, 2, 10);
      pLight.position.set(x, 5.5, z);
      this.scene.add(pLight);
    }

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

  private makeFighter(spec: CharacterSpec, isPlayer: boolean, isBot: boolean, isRemote: boolean): Fighter {
    const built = buildCharacter(spec);
    this.scene.add(built.group);

    const cleanName = (spec.name || "FIGHTER").replace(/[^a-zA-Z0-9 #_-]/g, "").trim();
    const nameSprite = makeHealthBarSprite(cleanName, spec.stats.health * 2, spec.stats.health * 2);
    nameSprite.position.set(0, 2.1, 0);
    built.group.add(nameSprite);

    return {
      id: isPlayer ? this.myId : `f-${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      spec,
      built,
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      facing: 0,
      health: spec.stats.health * 2,
      maxHealth: spec.stats.health * 2,
      cooldown: 0,
      isPlayer,
      isBot,
      isRemote,
      score: 0,
      alive: true,
      respawnAt: 0,
      jumpHeld: false,
      onGround: true,
      color: new THREE.Color(spec.primaryColor),
      botTimer: Math.random() * 2,
      flashUntil: 0,
      botType: "chaser",
      spriteName: nameSprite,
    };
  }

  private setupChannel() {
    try {
      this.channel = new BroadcastChannel(`charaverse_${this.roomName}`);
      this.channel.onmessage = (e) => {
        const msg = e.data;
        if (!msg || msg.id === this.myId) return;
        let remote = this.fighters.find((f) => f.id === msg.id);
        if (!remote) {
          remote = this.makeFighter(msg.spec, false, false, true);
          remote.id = msg.id;
          this.fighters.push(remote);
        }
        remote.pos.copy(msg.pos);
        remote.health = msg.health;
        remote.score = msg.score;
        remote.alive = msg.alive;
        remote.built.group.visible = msg.alive;
      };
    } catch {
      /* ignore */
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
  }
  public setKeyboardEnabled(enabled: boolean) {
    this.enabledKeys = enabled;
  }

  public equip(spec: CharacterSpec) {
    this.scene.remove(this.player.built.group);
    this.player.built.dispose();
    this.player.spec = spec;
    this.player.name = (spec.name || "FIGHTER").replace(/[^a-zA-Z0-9 #_-]/g, "").trim();
    const built = buildCharacter(spec);
    this.scene.add(built.group);
    this.player.built = built;
    this.player.maxHealth = spec.stats.health * 2;
    this.player.health = this.player.maxHealth;
  }

  public proposeRule(r: WorldRule) {
    if (this.rulePoints < RULE_COST && !this.victory) return;
    this.rulePoints = Math.max(0, this.rulePoints - RULE_COST);
    this.rule = r;
    this.ruleTimer = 25; // 25s rule countdown
    this.applyRulePhysics();
    sfx.ruleActivate();
    this.cb.onRuleBanner?.(r, this.player.name);
    this.addLog(`Rule enacted: ${r.toUpperCase()} by ${this.player.name}`);
  }

  private applyRulePhysics() {
    if (this.rule === "lowgravity") this.gravity = 8;
    else if (this.rule === "hyperspeed") this.speedMult = 1.8;
    else if (this.rule === "overdrive") this.dmgMult = 2;
    else if (this.rule === "chaos") this.cdMult = 0.4;
    else {
      this.gravity = 22;
      this.speedMult = 1;
      this.dmgMult = 1;
      this.cdMult = 1;
    }
  }

  private addLog(txt: string) {
    this.killFeed.unshift(txt);
    if (this.killFeed.length > 5) this.killFeed.pop();
  }

  private spawnFloat(pos: THREE.Vector3, text: string, color = "#22d3ee") {
    const spr = makeTextSprite(text, color);
    spr.position.copy(pos).add(new THREE.Vector3(0, 1.8, 0));
    this.scene.add(spr);
    this.floats.push({ mesh: spr, life: 1.0, vy: 1.8 });
  }

  private spawnRing(pos: THREE.Vector3, el: ElementType) {
    const col = ELEMENT_COLORS[el];
    const mesh = new THREE.Mesh(
      new THREE.RingGeometry(0.2, 0.4, 24),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(pos).add(new THREE.Vector3(0, 0.1, 0));
    this.scene.add(mesh);
    this.ringMeshes.push({ mesh, life: 0, maxLife: 0.6, el });
    if (el === "fire") sfx.fireBurst();
    else if (el === "ice") sfx.iceBurst();
    else sfx.gravityBurst();
  }

  private triggerAbility(f: Fighter) {
    if (f.cooldown > 0) return;
    f.cooldown = (3.0 - f.spec.stats.power * 0.03) * this.cdMult;
    const el = f.spec.power.element;
    this.spawnRing(f.pos, el);

    for (const o of this.fighters) {
      if (o === f || !o.alive) continue;
      const d = o.pos.distanceTo(f.pos);
      if (d <= 5) {
        const dmg = (18 + f.spec.stats.power * 0.8) * this.dmgMult;
        this.damage(o, dmg, f);
        if (el === "ice") o.frozenUntil = this.clock.elapsedTime + 1.8;
        if (el === "gravity") {
          const dir = o.pos.clone().sub(f.pos).setY(0).normalize();
          o.vel.add(dir.multiplyScalar(12));
          o.vel.y += 8;
        }
      }
    }
  }

  private damage(target: Fighter, amount: number, from: Fighter) {
    if (!target.alive) return;
    target.health -= amount;
    this.spawnFloat(target.pos, `-${Math.round(amount)}`, target.isPlayer ? "#ef4444" : "#ffdd55");
    target.flashUntil = this.clock.elapsedTime + 0.15;
    sfx.hit();
    this.hitStopTimer = 0.06;
    this.shakeTimer = 0.12;

    if (target.health <= 0) {
      target.alive = false;
      target.built.group.visible = false;
      target.respawnAt = this.clock.elapsedTime + 4.0;
      from.score += 50;
      this.rulePoints += RULE_REWARD;
      this.comboCount++;
      this.comboTimer = 2.5;
      if (this.comboCount >= 2) {
        this.comboText = `${this.comboCount >= 3 ? "TRIPLE" : "DOUBLE"} KILL x${this.comboCount}`;
      }
      this.addLog(`${from.name} eliminated ${target.name} (+25 Rule Pts)`);
      sfx.defeat();

      if (target.isPlayer) {
        this.gameOver = true;
        this.cb.onDefeat?.(from.name);
      }
    }
  }

  private meleeSwipe(p: Fighter) {
    const fwd = new THREE.Vector3(Math.sin(p.facing), 0, Math.cos(p.facing));
    const tip = p.pos.clone().add(fwd.multiplyScalar(1.6));
    for (const o of this.fighters) {
      if (o === p || !o.alive) continue;
      if (o.pos.distanceTo(tip) < 1.6) {
        const dmg = (10 + p.spec.stats.power * 0.6) * this.dmgMult;
        this.damage(o, dmg, p);
        const dir = o.pos.clone().sub(p.pos).setY(0).normalize();
        o.vel.add(dir.multiplyScalar(6));
      }
    }
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.1);
    const t = this.clock.elapsedTime;

    if (this.hitStopTimer > 0) {
      this.hitStopTimer -= dt;
      return;
    }

    if (this.rule !== "none" && this.ruleTimer > 0) {
      this.ruleTimer -= dt;
      if (this.ruleTimer <= 0) {
        this.rule = "none";
        this.applyRulePhysics();
      }
    }

    // Update animations & particles
    this.updatePlayer(dt, t);
    this.updateBots(dt, t);
    this.updatePhysics(dt);
    this.updateJuice(dt);

    if (this.isColony) {
      // Check Shard pickup
      const shard = this.scene.getObjectByName("GlitchShard");
      if (shard && this.player.alive && this.player.pos.distanceTo(shard.position) < 1.5) {
        this.victory = true;
        const best = Math.max(this.player.score, Number(localStorage.getItem("charaverse_best_score") || 0));
        localStorage.setItem("charaverse_best_score", best.toString());
        this.cb.onVictory?.(this.player.score + 500);
      }
    }

    // Broadcast state
    if (this.channel && Math.random() < 0.25) {
      try {
        this.channel.postMessage({
          id: this.myId,
          spec: this.player.spec,
          pos: this.player.pos,
          health: this.player.health,
          score: this.player.score,
          alive: this.player.alive,
        });
      } catch {
        /* ignore */
      }
    }

    // Callback HUD with real-time telemetry
    const cdFrac = this.player.cooldown <= 0 ? 1 : 1 - this.player.cooldown / 3;
    const lb = [...this.fighters]
      .map((f) => ({ name: f.name, score: f.score, isPlayer: f.isPlayer }))
      .sort((a, b) => b.score - a.score);

    this.cb.onHud?.({
      health: Math.max(0, Math.round(this.player.health)),
      maxHealth: Math.round(this.player.maxHealth),
      cooldown: Math.max(0, Math.min(1, cdFrac)),
      rulePoints: this.rulePoints,
      rule: this.rule,
      ruleTimer: Math.max(0, Math.ceil(this.ruleTimer)),
      clockTime: new Date().toTimeString().split(" ")[0],
      activeFighters: this.fighters.filter((f) => f.alive).length,
      leaderboard: lb,
      killFeed: this.killFeed,
      comboText: this.comboTimer > 0 ? this.comboText : undefined,
    });
    this.cb.onRuleReady?.(this.rulePoints >= RULE_COST);

    this.renderer.render(this.scene, this.camera);
  };

  private updatePlayer(_dt: number, t: number) {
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

    if (p.cooldown > 0) p.cooldown -= _dt;

    const speed = (4 + p.spec.stats.speed * 0.12) * this.speedMult;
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
      const cos = Math.cos(this.camYaw), sin = Math.sin(this.camYaw);
      p.vel.x = (mx * cos - mz * sin) * speed;
      p.vel.z = (mx * sin + mz * cos) * speed;
      p.facing = Math.atan2(p.vel.x, p.vel.z);
    } else {
      p.vel.x *= 0.8;
      p.vel.z *= 0.8;
    }

    if (this.touchDash || this.keys["ShiftLeft"]) {
      const fwd = new THREE.Vector3(Math.sin(p.facing), 0, Math.cos(p.facing));
      p.vel.add(fwd.multiplyScalar(10));
      if (p.spec.power.trigger === "ON_DASH") this.triggerAbility(p);
      sfx.whoosh();
      this.touchDash = false;
    }
    if (this.touchAttack) {
      this.meleeSwipe(p);
      sfx.laser();
      this.touchAttack = false;
    }

    p.built.update(_dt, t, {
      speed: Math.hypot(p.vel.x, p.vel.z),
      isAir: !p.onGround,
      dashing: this.keys["ShiftLeft"],
      attacking: this.touchAttack,
    });
    p.built.group.position.copy(p.pos);
    p.built.group.rotation.y = p.facing;
    if (p.spriteName) p.spriteName.quaternion.copy(this.camera.quaternion);
  }

  private updateBots(dt: number, t: number) {
    for (const f of this.fighters) {
      if (!f.isBot || !f.alive) continue;
      if (this.clock.elapsedTime >= f.respawnAt && f.respawnAt > 0) {
        f.alive = true;
        f.health = f.maxHealth;
        f.built.group.visible = true;
        f.pos.set((Math.random() - 0.5) * 12, 0, (Math.random() - 0.5) * 12);
      }
      if (f.cooldown > 0) f.cooldown -= dt;

      const target = this.player.alive ? this.player : this.fighters.find((o) => o !== f && o.alive);
      if (!target) continue;

      const dist = f.pos.distanceTo(target.pos);
      const dir = target.pos.clone().sub(f.pos).setY(0).normalize();

      let targetSpeed = 3.5;
      if (f.botType === "tank") {
        targetSpeed = 2.2;
        if (dist < 3 && Math.random() < 0.03) this.triggerAbility(f);
      } else if (f.botType === "shooter") {
        targetSpeed = 3.0;
        if (dist > 7) {
          f.vel.add(dir.clone().multiplyScalar(targetSpeed * dt * 5));
        } else if (dist < 4) {
          f.vel.add(dir.clone().multiplyScalar(-targetSpeed * dt * 4));
        }
        if (Math.random() < 0.02) this.triggerAbility(f);
      } else {
        targetSpeed = 4.2;
        f.vel.add(dir.clone().multiplyScalar(targetSpeed * dt * 6));
        if (dist < 2.2 && Math.random() < 0.05) {
          this.meleeSwipe(f);
        }
      }

      for (const o of this.fighters) {
        if (o === f) continue;
        const d = f.pos.distanceTo(o.pos);
        if (d < 1.5 && d > 0.01) {
          const push = f.pos.clone().sub(o.pos).setY(0).normalize().multiplyScalar(4);
          f.vel.add(push);
        }
      }

      if (dist > 1.2) {
        f.facing = Math.atan2(dir.x, dir.z);
      }

      f.built.update(dt, t, { speed: Math.hypot(f.vel.x, f.vel.z), isAir: !f.onGround });
      f.built.group.position.copy(f.pos);
      f.built.group.rotation.y = f.facing;
      if (f.spriteName) f.spriteName.quaternion.copy(this.camera.quaternion);
    }
  }

  private updatePhysics(dt: number) {
    for (const f of this.fighters) {
      if (!f.alive) continue;
      if (!f.onGround) {
        f.vel.y -= this.gravity * dt;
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

  private updateJuice(dt: number) {
    if (this.shakeTimer > 0) {
      this.shakeTimer -= dt;
      this.camera.position.x += (Math.random() - 0.5) * 0.4;
      this.camera.position.y += (Math.random() - 0.5) * 0.4;
    }

    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
    }

    for (let i = this.floats.length - 1; i >= 0; i--) {
      const ft = this.floats[i];
      ft.life -= dt;
      ft.mesh.position.y += ft.vy * dt;
      if (ft.life <= 0) {
        this.scene.remove(ft.mesh);
        this.floats.splice(i, 1);
      }
    }

    for (let i = this.ringMeshes.length - 1; i >= 0; i--) {
      const rm = this.ringMeshes[i];
      rm.life += dt;
      const scale = 1 + rm.life * 6;
      rm.mesh.scale.set(scale, scale, 1);
      (rm.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - rm.life / rm.maxLife);
      if (rm.life >= rm.maxLife) {
        this.scene.remove(rm.mesh);
        this.ringMeshes.splice(i, 1);
      }
    }

    const targetCamPos = new THREE.Vector3(
      this.player.pos.x,
      this.player.pos.y + 6,
      this.player.pos.z + 9,
    );
    this.camera.position.lerp(targetCamPos, 0.08);
    this.camera.lookAt(this.player.pos.x, this.player.pos.y + 1, this.player.pos.z);
  }

  public dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", () => {});
    if (this.channel) this.channel.close();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
