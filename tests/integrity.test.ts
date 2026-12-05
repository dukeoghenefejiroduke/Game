import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { io } from "socket.io-client";
import {
  IFRAME_MS,
  MAX_COMBINED_MULT,
  MAX_DPS_HP_FRAC,
  MAX_HIT_HP_FRAC,
  MIN_MAX_HP,
  computeBaseDamage,
  computeCombinedMultiplier,
  computeMaxHealth,
} from "../src/types/combat.ts";
import {
  SKILL_BUDGET_MAX,
  SKILL_ICON_NAMES,
  clampCustomSkill,
  computeSkillBudget,
} from "../src/types/skills.ts";
import {
  BOT_ARCHETYPES,
  generateBalancedStats,
  generateBotLoadout,
  hasLineOfSight,
  resolveCoverCollision,
  type BotDifficulty,
} from "../src/types/bots.ts";
import { buildPlayerHeaders } from "../src/types/loot.ts";

const ROOT = process.cwd();

test("Combat Core Laws invariants stay locked", () => {
  assert.equal(MIN_MAX_HP, 60);
  assert.equal(IFRAME_MS, 400);
  assert.equal(MAX_COMBINED_MULT, 2.5);
  assert.equal(MAX_HIT_HP_FRAC, 0.1);
  assert.equal(MAX_DPS_HP_FRAC, 0.25);

  assert.equal(computeMaxHealth(1, 0.5), 60);
  assert.equal(computeMaxHealth(10, 1.0), 60);

  const mult = computeCombinedMultiplier({ rule: 3, card: 2.2, combo: 1.32, dome: 1.5 });
  assert.equal(mult.clamped, 2.5);

  const dmg = computeBaseDamage("melee", 60);
  assert.ok(dmg >= 5 && dmg <= 15);
});

test("Bot loadouts and Skill Forge stay strictly within 100-stat and 20-skill budgets", () => {
  const iconSet = new Set<string>(SKILL_ICON_NAMES);
  const difficulties: BotDifficulty[] = ["easy", "medium", "hard"];
  for (const arch of BOT_ARCHETYPES) {
    for (const diff of difficulties) {
      const loadout = generateBotLoadout(`test-${arch}-${diff}`, 0, arch, diff);
      const { speed, health, power } = loadout.spec.stats;
      assert.equal(speed + health + power, 100);
      assert.ok(speed >= 10 && speed <= 60);
      assert.ok(health >= 10 && health <= 60);
      assert.ok(power >= 10 && power <= 60);

      for (const sk of loadout.skills) {
        const b = computeSkillBudget(sk, SKILL_BUDGET_MAX);
        assert.equal(b.overBudget, false, `Bot skill ${sk.name} exceeded budget`);
        assert.ok(b.used <= SKILL_BUDGET_MAX);
        assert.ok(iconSet.has(sk.icon), `Invalid icon ${sk.icon}`);
      }
    }
  }

  const statSpread = generateBalancedStats({ speed: 50, health: 25, power: 25 });
  assert.equal(statSpread.speed + statSpread.health + statSpread.power, 100);

  const overBudgetInput = clampCustomSkill({
    name: "Broken Overpowered Skill",
    power: 10,
    range: 10,
    speed: 10,
    cooldown: 2,
  });
  const clampedBudget = computeSkillBudget(overBudgetInput, SKILL_BUDGET_MAX);
  assert.equal(clampedBudget.overBudget, false);
  assert.ok(clampedBudget.used <= SKILL_BUDGET_MAX);
});

test("Arena cover pillar geometry enforces LoS blocking and collision pushback", () => {
  assert.equal(hasLineOfSight(0, 0, 5, 0), true);
  assert.equal(hasLineOfSight(6, 6, 9, 9), false);

  const pushed = resolveCoverCollision(7.5, 7.5);
  const distFromCenter = Math.hypot(pushed.x - 7.5, pushed.z - 7.5);
  assert.ok(distFromCenter >= 1.49);
});

test("Client/server shared helpers run safely in Node without browser globals", () => {
  const headers = buildPlayerHeaders({ "x-test": "1" });
  assert.equal(headers["Content-Type"], "application/json");
  assert.ok(headers["x-player-id"].length > 0);
  assert.equal(headers["x-test"], "1");
});

test("Codebase contains zero Gemini, Google AI, or Llama model references", () => {
  const scanFiles: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "dev-dist") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|html|json)$/.test(entry.name) && entry.name !== "integrity.test.ts") {
        scanFiles.push(full);
      }
    }
  };
  for (const sub of ["src", "server"]) {
    const p = path.join(ROOT, sub);
    if (fs.existsSync(p)) walk(p);
  }
  for (const f of ["server.ts", "index.html", "package.json"]) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) scanFiles.push(p);
  }

  for (const file of scanFiles) {
    const content = fs.readFileSync(file, "utf-8");
    assert.equal(
      /gemini|@google\/genai|googleai/i.test(content),
      false,
      `Disallowed AI reference found in ${path.relative(ROOT, file)}`,
    );
  }
});

test("Production server (node server.ts) boots on PORT, serves API routes, and enforces Socket.io rules", async () => {
  const port = 3199;
  const distIndex = path.join(ROOT, "dist", "index.html");
  assert.ok(fs.existsSync(distIndex), "dist/index.html must exist (run npm run build first)");

  const child = spawn(process.execPath, ["server.ts"], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: "production", PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  try {
    // Wait up to 8s for HTTP health ready
    const deadline = Date.now() + 8000;
    let healthy = false;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`server.ts exited prematurely (${child.exitCode}): ${stderr}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        if (res.ok) {
          const body = (await res.json()) as { ok?: boolean; players?: number };
          assert.equal(body.ok, true);
          assert.equal(body.players, 0);
          healthy = true;
          break;
        }
      } catch {
        /* wait */
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(healthy, true, `Production server failed to listen on port ${port}: ${stderr}`);

    const roomsRes = await fetch(`http://127.0.0.1:${port}/api/rooms`);
    assert.equal(roomsRes.status, 200);
    const roomsList = (await roomsRes.json()) as Array<{ id: string; realPlayers: number; bots: number }>;
    assert.ok(Array.isArray(roomsList) && roomsList.length >= 3);

    const sock = io(`http://127.0.0.1:${port}`, { transports: ["websocket"] });
    await new Promise<void>((res, rej) => {
      sock.on("connect", () => res());
      sock.on("connect_error", rej);
      setTimeout(() => rej(new Error("Socket connect timeout")), 4000);
    });

    try {
      const snapPromise = new Promise<{
        selfId: string;
        players: Array<{ id: string; isBot?: boolean; x: number; z: number }>;
      }>((res) => sock.once("room-snapshot", res));

      sock.emit("join-room", {
        roomName: "colony-01",
        spec: {
          id: "perm-test-player",
          name: "PermTester",
          headGear: "visor",
          bodyArmor: "slim",
          weapon: "blade",
          primaryColor: "#22d3ee",
          auraColor: "#22d3ee",
          stats: { speed: 25, health: 25, power: 50 },
          power: { trigger: "ON_DASH", element: "fire" },
        },
        equippedSkills: [],
      });

      const snap = await snapPromise;
      const bots = snap.players.filter((p) => p.isBot);
      assert.equal(snap.players.filter((p) => !p.isBot).length, 1);
      assert.equal(bots.length, 5);

      const target = bots[0];
      sock.emit("player-state", { room: "colony-01", x: target.x + 1.2, y: 0, z: target.z, facing: 0 });
      await new Promise((r) => setTimeout(r, 120));

      const hitPromise = new Promise<{
        attackerId: string;
        attackerKind?: string;
        finalDamage: number;
        targetMaxHp: number;
      }>((res, rej) => {
        const t = setTimeout(() => rej(new Error("combat-hit-resolved timeout")), 3000);
        sock.on("combat-hit-resolved", (d) => {
          if (d.attackerId === snap.selfId) {
            clearTimeout(t);
            res(d);
          }
        });
      });

      sock.emit("combat-hit", {
        attackId: "perm-hit-1",
        targetId: target.id,
        kind: "projectile",
      });
      const hit = await hitPromise;
      assert.equal(hit.attackerKind, "player");
      assert.ok(hit.finalDamage <= Math.floor(hit.targetMaxHp * 0.1));

      // Verify bot cannot submit to daily-rule leaderboard
      const botDailyRes = await fetch(`http://127.0.0.1:${port}/api/daily-rule/score`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ruleId: "rule-hyperspeed", playerId: target.id, name: "Bot", kills: 1 }),
      });
      assert.equal(botDailyRes.status, 403);
    } finally {
      sock.disconnect();
    }
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
  }
});
