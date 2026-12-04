export interface DailyQuest {
  id: string;
  title: string;
  description: string;
  metric: "skill_kills" | "streak" | "dome_or_wave" | "weapon_hits" | "glitch_shards";
  target: number;
  progress: number;
  completed: boolean;
  claimed: boolean;
  rewardXp: number;
  rewardAura?: string;
  rewardIcon?: string;
  rewardLabel: string;
}

export interface ProgressionState {
  xp: number;
  level: number;
  bonusStatPoints: number;
  allocatedMastery: {
    speed: number;
    health: number;
    power: number;
  };
  unlockedSkillSlots: number; // 1 at Lv1, 2 at Lv2, 3 at Lv4
  unlockedAuras: string[];
  unlockedIcons: string[];
  equippedCosmeticAura: string | null;
  questDayKey: string;
  quests: DailyQuest[];
}

export interface SystemEventPopup {
  id: string;
  title: string;
  subtitle: string;
  kind: "levelup" | "quest" | "glitch" | "rule";
  rewardText?: string;
}

const PROG_KEY = "charaverse_progression_v1";

export const AURA_REWARD_CATALOG: Array<{ id: string; name: string; color: string }> = [
  { id: "aura-plasma", name: "Cyber Plasma Aura", color: "#22d3ee" },
  { id: "aura-solar", name: "Solar Flare Aura", color: "#fb923c" },
  { id: "aura-prism", name: "Glitch Prism Aura", color: "#e879f9" },
  { id: "aura-volt", name: "Volt Overclock Aura", color: "#facc15" },
];

export function xpForNextLevel(level: number): number {
  return 60 + Math.max(0, level - 1) * 45;
}

export function unlockedSlotsForLevel(level: number): number {
  if (level >= 4) return 3;
  if (level >= 2) return 2;
  return 1;
}

export function generateDailyQuests(dayKey: string): DailyQuest[] {
  const hash = dayKey.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const auraPick = AURA_REWARD_CATALOG[hash % AURA_REWARD_CATALOG.length];
  const auraPick2 = AURA_REWARD_CATALOG[(hash + 1) % AURA_REWARD_CATALOG.length];
  return [
    {
      id: `${dayKey}-q1`,
      title: "Custom Skill Mastery",
      description: "Eliminate 3 fighters using Custom Skills",
      metric: "skill_kills",
      target: 3,
      progress: 0,
      completed: false,
      claimed: false,
      rewardXp: 80,
      rewardAura: auraPick.id,
      rewardLabel: `${auraPick.name} + 80 XP`,
    },
    {
      id: `${dayKey}-q2`,
      title: "Unstoppable Streak",
      description: "Reach a 5-kill streak or 5 Arena eliminations",
      metric: "streak",
      target: 5,
      progress: 0,
      completed: false,
      claimed: false,
      rewardXp: 110,
      rewardIcon: "Crown",
      rewardLabel: "Crown Crest + 110 XP",
    },
    {
      id: `${dayKey}-q3`,
      title: "Dome & Reality Hacker",
      description: "Activate 2 Rule Domes or collect 2 Glitch Shards",
      metric: "dome_or_wave",
      target: 2,
      progress: 0,
      completed: false,
      claimed: false,
      rewardXp: 90,
      rewardAura: auraPick2.id,
      rewardLabel: `${auraPick2.name} + 90 XP`,
    },
  ];
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function loadProgression(): ProgressionState {
  const dayKey = todayKey();
  try {
    const raw = localStorage.getItem(PROG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ProgressionState;
      if (parsed.questDayKey !== dayKey || !Array.isArray(parsed.quests) || parsed.quests.length === 0) {
        parsed.questDayKey = dayKey;
        parsed.quests = generateDailyQuests(dayKey);
        saveProgression(parsed);
      }
      return {
        xp: Number(parsed.xp) || 0,
        level: Math.max(1, Number(parsed.level) || 1),
        bonusStatPoints: Number(parsed.bonusStatPoints) || 0,
        allocatedMastery: parsed.allocatedMastery || { speed: 0, health: 0, power: 0 },
        unlockedSkillSlots: Math.max(1, unlockedSlotsForLevel(Number(parsed.level) || 1)),
        unlockedAuras: Array.isArray(parsed.unlockedAuras) ? parsed.unlockedAuras : [],
        unlockedIcons: Array.isArray(parsed.unlockedIcons) ? parsed.unlockedIcons : [],
        equippedCosmeticAura: parsed.equippedCosmeticAura || null,
        questDayKey: dayKey,
        quests: parsed.quests,
      };
    }
  } catch {
    /* ignore */
  }
  const fresh: ProgressionState = {
    xp: 0,
    level: 1,
    bonusStatPoints: 0,
    allocatedMastery: { speed: 0, health: 0, power: 0 },
    unlockedSkillSlots: 1,
    unlockedAuras: [],
    unlockedIcons: [],
    equippedCosmeticAura: null,
    questDayKey: dayKey,
    quests: generateDailyQuests(dayKey),
  };
  saveProgression(fresh);
  return fresh;
}

export function saveProgression(state: ProgressionState): void {
  try {
    localStorage.setItem(PROG_KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

export function grantXp(amount: number): {
  state: ProgressionState;
  leveledUp: boolean;
  newLevel: number;
  rewardText: string | null;
} {
  const state = loadProgression();
  state.xp += Math.max(0, Math.round(amount));
  let leveledUp = false;
  let rewardText: string | null = null;

  while (state.xp >= xpForNextLevel(state.level)) {
    state.xp -= xpForNextLevel(state.level);
    state.level += 1;
    leveledUp = true;
    if (state.level === 2 || state.level === 4) {
      state.unlockedSkillSlots = unlockedSlotsForLevel(state.level);
      rewardText = `Skill Slot #${state.unlockedSkillSlots} Unlocked + 3 Stat Pts!`;
      state.bonusStatPoints += 3;
    } else {
      state.bonusStatPoints += 3;
      rewardText = "+3 System Stat Points Awarded";
    }
  }

  saveProgression(state);
  return { state, leveledUp, newLevel: state.level, rewardText };
}

export function advanceDailyQuest(
  metric: DailyQuest["metric"],
  delta = 1,
  setAbsolute = false,
): {
  state: ProgressionState;
  completedQuests: DailyQuest[];
  levelEvent: { leveledUp: boolean; newLevel: number; rewardText: string | null };
} {
  let state = loadProgression();
  const newlyCompleted: DailyQuest[] = [];
  let xpToGrant = 0;

  state.quests = state.quests.map((q) => {
    if (q.metric !== metric || q.completed) return q;
    const nextProg = setAbsolute ? Math.max(q.progress, delta) : q.progress + delta;
    const done = nextProg >= q.target;
    const updated: DailyQuest = {
      ...q,
      progress: Math.min(q.target, nextProg),
      completed: done,
      claimed: done,
    };
    if (done) {
      newlyCompleted.push(updated);
      xpToGrant += q.rewardXp;
      if (q.rewardAura && !state.unlockedAuras.includes(q.rewardAura)) {
        state.unlockedAuras = [...state.unlockedAuras, q.rewardAura];
      }
      if (q.rewardIcon && !state.unlockedIcons.includes(q.rewardIcon)) {
        state.unlockedIcons = [...state.unlockedIcons, q.rewardIcon];
      }
    }
    return updated;
  });

  saveProgression(state);
  let levelEvent: { leveledUp: boolean; newLevel: number; rewardText: string | null } = {
    leveledUp: false,
    newLevel: state.level,
    rewardText: null,
  };
  if (xpToGrant > 0) {
    const g = grantXp(xpToGrant);
    state = g.state;
    levelEvent = { leveledUp: g.leveledUp, newLevel: g.newLevel, rewardText: g.rewardText };
  }
  return { state, completedQuests: newlyCompleted, levelEvent };
}
