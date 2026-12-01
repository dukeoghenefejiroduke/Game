import fs from "fs";
import { join } from "path";

export interface ModStat {
  plays: number;
  remixes: number;
  votes: number;
  createdAt: number;
}

export interface StoredCharacterBuild {
  id: string;
  name: string;
  creator: string;
  headGear: "standard" | "visor" | "crown" | "hood";
  bodyArmor: "slim" | "mech" | "rogue";
  primaryColor: string;
  auraColor: string;
  stats: { speed: number; health: number; power: number };
  power: { trigger: "ON_DASH" | "ON_JUMP" | "ON_ATTACK"; element: "fire" | "ice" | "gravity" };
  createdAt?: number;
}

export interface StoredRuleMod {
  id: string;
  name: string;
  creator: string;
  creatorId?: string;
  gravity: number;
  speedMult: number;
  damageMult: number;
  jumpMult: number;
  size: number;
  projectileSpeed: number;
  lighting: "neon" | "dusk" | "void" | "glitch";
  chaos: number;
  createdAt: number;
}

export interface StoredModPack {
  id: string;
  name: string;
  creator: string;
  creatorId?: string;
  character: StoredCharacterBuild;
  rule: StoredRuleMod;
  createdAt: number;
}

export interface DailyLeaderboardEntry {
  playerId: string;
  name: string;
  kills: number;
  updatedAt: number;
}

export interface AnalyticsEventRecord {
  event: string;
  sessionId: string;
  ts: number;
  elapsedMs?: number;
  timeToPlayMs?: number;
  timeToPublishMs?: number;
  sessionLengthMs?: number;
  targetId?: string;
}

export interface ReportRecord {
  id: string;
  targetType: "build" | "rule" | "pack" | "creator";
  targetId: string;
  targetName: string;
  reason: string;
  sessionId: string;
  createdAt: number;
}

export interface AnalyticsSummary {
  totalEvents: number;
  counts: Record<string, number>;
  averages: {
    timeToPlayMs: number;
    timeToPublishMs: number;
    sessionLengthMs: number;
  };
  reportsCount: number;
  recentReports: ReportRecord[];
}

export interface StorageAdapter {
  getBuild(id: string): StoredCharacterBuild | null;
  saveBuild(build: StoredCharacterBuild): StoredCharacterBuild;
  listBuilds(): StoredCharacterBuild[];
  incrementPlays(id: string): ModStat;
  incrementRemixes(id: string): ModStat;
  incrementVotes(id: string): ModStat;

  getRule(id: string): StoredRuleMod | null;
  saveRule(rule: StoredRuleMod): StoredRuleMod;
  listRules(): StoredRuleMod[];
  incrementRulePlays(id: string): ModStat;
  incrementRuleRemixes(id: string): ModStat;
  incrementRuleVotes(id: string): ModStat;

  getPack(id: string): StoredModPack | null;
  savePack(pack: StoredModPack): StoredModPack;
  listPacks(): StoredModPack[];
  incrementPackPlays(id: string): ModStat;
  incrementPackRemixes(id: string): ModStat;

  getStats(): Record<string, ModStat>;
  recordDailyKill(dayKey: string, ruleId: string, playerId: string, name: string, killsDelta: number): void;
  getDailyLeaderboard(dayKey: string, ruleId: string): DailyLeaderboardEntry[];

  recordAnalyticsEvent(evt: AnalyticsEventRecord): void;
  getAnalyticsSummary(): AnalyticsSummary;
  addReport(report: ReportRecord): void;
}

const DEFAULT_BUILDS: StoredCharacterBuild[] = [
  {
    id: "seed-ignis",
    name: "Ignis Runner",
    creator: "Ada",
    headGear: "crown",
    bodyArmor: "slim",
    primaryColor: "#ff5a2c",
    auraColor: "#ff7a33",
    stats: { speed: 45, health: 20, power: 35 },
    power: { trigger: "ON_DASH", element: "fire" },
    createdAt: 1700000000000,
  },
  {
    id: "seed-frost",
    name: "Frost Warden",
    creator: "Kofi",
    headGear: "visor",
    bodyArmor: "mech",
    primaryColor: "#4cd2ff",
    auraColor: "#7defff",
    stats: { speed: 20, health: 45, power: 35 },
    power: { trigger: "ON_ATTACK", element: "ice" },
    createdAt: 1700000001000,
  },
  {
    id: "seed-void",
    name: "Void Striker",
    creator: "Fatima",
    headGear: "hood",
    bodyArmor: "rogue",
    primaryColor: "#b86bff",
    auraColor: "#d4a8ff",
    stats: { speed: 40, health: 25, power: 35 },
    power: { trigger: "ON_JUMP", element: "gravity" },
    createdAt: 1700000002000,
  },
];

const DEFAULT_RULES: StoredRuleMod[] = [
  {
    id: "rule-lowgravity",
    name: "Moonrunner Protocol",
    creator: "Ada",
    gravity: 0.35,
    speedMult: 1.15,
    damageMult: 1.0,
    jumpMult: 2.2,
    size: 1.0,
    projectileSpeed: 0.85,
    lighting: "void",
    chaos: 30,
    createdAt: 1700000000000,
  },
  {
    id: "rule-hyperspeed",
    name: "Lagos Express 2x",
    creator: "Kofi",
    gravity: 1.1,
    speedMult: 2.2,
    damageMult: 1.15,
    jumpMult: 1.3,
    size: 0.9,
    projectileSpeed: 1.7,
    lighting: "neon",
    chaos: 45,
    createdAt: 1700000001000,
  },
  {
    id: "rule-overdrive",
    name: "Solar Overdrive",
    creator: "Fatima",
    gravity: 1.2,
    speedMult: 1.25,
    damageMult: 2.4,
    jumpMult: 1.1,
    size: 1.25,
    projectileSpeed: 1.5,
    lighting: "dusk",
    chaos: 65,
    createdAt: 1700000002000,
  },
  {
    id: "rule-chaos",
    name: "Glitch Titan Chaos",
    creator: "Tunde",
    gravity: 0.7,
    speedMult: 1.8,
    damageMult: 1.7,
    jumpMult: 1.8,
    size: 1.45,
    projectileSpeed: 1.9,
    lighting: "glitch",
    chaos: 90,
    createdAt: 1700000003000,
  },
];

interface StoreData {
  builds: Record<string, StoredCharacterBuild>;
  rules: Record<string, StoredRuleMod>;
  packs: Record<string, StoredModPack>;
  dailyLeaderboards: Record<string, DailyLeaderboardEntry[]>;
}

export class JsonFileStorage implements StorageAdapter {
  private dataDir: string;
  private statsFile: string;
  private storeFile: string;
  private analyticsFile: string;
  private reportsFile: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    this.statsFile = join(dataDir, "build_stats.json");
    this.storeFile = join(dataDir, "mods_store.json");
    this.analyticsFile = join(dataDir, "analytics.json");
    this.reportsFile = join(dataDir, "reports.json");
    this.ensureDir();
    this.seedDefaults();
  }

  private ensureDir() {
    try {
      if (!fs.existsSync(this.dataDir)) {
        fs.mkdirSync(this.dataDir, { recursive: true });
      }
    } catch {
      /* ignore */
    }
  }

  private atomicWrite(filePath: string, data: unknown) {
    this.ensureDir();
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
      fs.renameSync(tmp, filePath);
    } catch {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {
        /* ignore */
      }
    }
  }

  private readJson<T>(filePath: string, fallback: T): T {
    this.ensureDir();
    try {
      if (fs.existsSync(filePath)) {
        return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
      }
    } catch {
      /* ignore */
    }
    return fallback;
  }

  private loadStore(): StoreData {
    return this.readJson<StoreData>(this.storeFile, {
      builds: {},
      rules: {},
      packs: {},
      dailyLeaderboards: {},
    });
  }

  private saveStore(store: StoreData) {
    this.atomicWrite(this.storeFile, store);
  }

  private loadStatsMap(): Record<string, ModStat> {
    const raw = this.readJson<Record<string, Partial<ModStat>>>(this.statsFile, {});
    const out: Record<string, ModStat> = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = {
        plays: Number(v.plays) || 0,
        remixes: Number(v.remixes) || 0,
        votes: Number(v.votes) || 0,
        createdAt: Number(v.createdAt) || Date.now(),
      };
    }
    return out;
  }

  private saveStatsMap(stats: Record<string, ModStat>) {
    this.atomicWrite(this.statsFile, stats);
  }

  private seedDefaults() {
    const store = this.loadStore();
    const stats = this.loadStatsMap();
    let changedStore = false;
    let changedStats = false;

    for (const b of DEFAULT_BUILDS) {
      if (!store.builds[b.id]) {
        store.builds[b.id] = b;
        changedStore = true;
      }
      if (!stats[b.id]) {
        stats[b.id] = { plays: 12, remixes: 3, votes: 5, createdAt: b.createdAt || Date.now() };
        changedStats = true;
      }
    }

    for (const r of DEFAULT_RULES) {
      if (!store.rules[r.id]) {
        store.rules[r.id] = r;
        changedStore = true;
      }
      if (!stats[r.id]) {
        stats[r.id] = { plays: 18, remixes: 4, votes: 9, createdAt: r.createdAt || Date.now() };
        changedStats = true;
      }
    }

    if (changedStore) this.saveStore(store);
    if (changedStats) this.saveStatsMap(stats);
  }

  private bumpStat(id: string, field: "plays" | "remixes" | "votes"): ModStat {
    const stats = this.loadStatsMap();
    if (!stats[id]) {
      stats[id] = { plays: 0, remixes: 0, votes: 0, createdAt: Date.now() };
    }
    stats[id][field] += 1;
    this.saveStatsMap(stats);
    return stats[id];
  }

  private ensureStat(id: string): ModStat {
    const stats = this.loadStatsMap();
    if (!stats[id]) {
      stats[id] = { plays: 0, remixes: 0, votes: 0, createdAt: Date.now() };
      this.saveStatsMap(stats);
    }
    return stats[id];
  }

  getBuild(id: string): StoredCharacterBuild | null {
    const store = this.loadStore();
    return store.builds[id] || null;
  }

  saveBuild(build: StoredCharacterBuild): StoredCharacterBuild {
    const store = this.loadStore();
    store.builds[build.id] = build;
    this.saveStore(store);
    this.ensureStat(build.id);
    return build;
  }

  listBuilds(): StoredCharacterBuild[] {
    const store = this.loadStore();
    return Object.values(store.builds);
  }

  incrementPlays(id: string): ModStat {
    return this.bumpStat(id, "plays");
  }

  incrementRemixes(id: string): ModStat {
    return this.bumpStat(id, "remixes");
  }

  incrementVotes(id: string): ModStat {
    return this.bumpStat(id, "votes");
  }

  getRule(id: string): StoredRuleMod | null {
    const store = this.loadStore();
    return store.rules[id] || null;
  }

  saveRule(rule: StoredRuleMod): StoredRuleMod {
    const store = this.loadStore();
    store.rules[rule.id] = rule;
    this.saveStore(store);
    this.ensureStat(rule.id);
    return rule;
  }

  listRules(): StoredRuleMod[] {
    const store = this.loadStore();
    return Object.values(store.rules);
  }

  incrementRulePlays(id: string): ModStat {
    return this.bumpStat(id, "plays");
  }

  incrementRuleRemixes(id: string): ModStat {
    return this.bumpStat(id, "remixes");
  }

  incrementRuleVotes(id: string): ModStat {
    return this.bumpStat(id, "votes");
  }

  getPack(id: string): StoredModPack | null {
    const store = this.loadStore();
    return store.packs[id] || null;
  }

  savePack(pack: StoredModPack): StoredModPack {
    const store = this.loadStore();
    store.packs[pack.id] = pack;
    this.saveStore(store);
    this.ensureStat(pack.id);
    return pack;
  }

  listPacks(): StoredModPack[] {
    const store = this.loadStore();
    return Object.values(store.packs);
  }

  incrementPackPlays(id: string): ModStat {
    return this.bumpStat(id, "plays");
  }

  incrementPackRemixes(id: string): ModStat {
    return this.bumpStat(id, "remixes");
  }

  getStats(): Record<string, ModStat> {
    return this.loadStatsMap();
  }

  recordDailyKill(dayKey: string, ruleId: string, playerId: string, name: string, killsDelta: number): void {
    const store = this.loadStore();
    const key = `${dayKey}:${ruleId}`;
    const list = store.dailyLeaderboards[key] || [];
    const existing = list.find((e) => e.playerId === playerId);
    if (existing) {
      existing.kills += killsDelta;
      existing.name = name || existing.name;
      existing.updatedAt = Date.now();
    } else {
      list.push({ playerId, name: name || "Runner", kills: killsDelta, updatedAt: Date.now() });
    }
    list.sort((a, b) => b.kills - a.kills);
    store.dailyLeaderboards[key] = list.slice(0, 25);
    this.saveStore(store);
  }

  getDailyLeaderboard(dayKey: string, ruleId: string): DailyLeaderboardEntry[] {
    const store = this.loadStore();
    const key = `${dayKey}:${ruleId}`;
    return store.dailyLeaderboards[key] || [];
  }

  recordAnalyticsEvent(evt: AnalyticsEventRecord): void {
    const events = this.readJson<AnalyticsEventRecord[]>(this.analyticsFile, []);
    events.push(evt);
    // Keep up to 5000 recent anonymous events
    const trimmed = events.length > 5000 ? events.slice(-5000) : events;
    this.atomicWrite(this.analyticsFile, trimmed);
  }

  getAnalyticsSummary(): AnalyticsSummary {
    const events = this.readJson<AnalyticsEventRecord[]>(this.analyticsFile, []);
    const reports = this.readJson<ReportRecord[]>(this.reportsFile, []);
    const counts: Record<string, number> = {};
    let playSum = 0;
    let playN = 0;
    let pubSum = 0;
    let pubN = 0;
    let sessSum = 0;
    let sessN = 0;

    for (const e of events) {
      counts[e.event] = (counts[e.event] || 0) + 1;
      if (e.event === "first_play" && typeof e.timeToPlayMs === "number" && e.timeToPlayMs > 0) {
        playSum += e.timeToPlayMs;
        playN++;
      }
      if (e.event === "publish" && typeof e.timeToPublishMs === "number" && e.timeToPublishMs > 0) {
        pubSum += e.timeToPublishMs;
        pubN++;
      }
      if (e.event === "session_length" && typeof e.sessionLengthMs === "number" && e.sessionLengthMs > 0) {
        sessSum += e.sessionLengthMs;
        sessN++;
      }
    }

    return {
      totalEvents: events.length,
      counts,
      averages: {
        timeToPlayMs: playN ? Math.round(playSum / playN) : 0,
        timeToPublishMs: pubN ? Math.round(pubSum / pubN) : 0,
        sessionLengthMs: sessN ? Math.round(sessSum / sessN) : 0,
      },
      reportsCount: reports.length,
      recentReports: reports.slice(-20).reverse(),
    };
  }

  addReport(report: ReportRecord): void {
    const reports = this.readJson<ReportRecord[]>(this.reportsFile, []);
    reports.push(report);
    this.atomicWrite(this.reportsFile, reports.slice(-500));
  }
}
