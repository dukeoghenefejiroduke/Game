import { sanitizeText } from "./profanity";
import { hasAnalyticsConsent } from "./accessibility";

const GUEST_KEY = "charaverse_guest";
const SESSION_KEY = "charaverse_session_id";
const BOOT_TS = Date.now();

export interface GuestProfile {
  id: string;
  name: string;
  createdAt: number;
  lastVisitDay: string;
  streak: number;
  kills: number;
  rulesEnacted: number;
  modsPublished: number;
  matchesCompleted: number;
  bestScore: number;
  following: string[];
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function yesterdayKey(): string {
  return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
}

export function getSessionId(): string {
  try {
    let sid = sessionStorage.getItem(SESSION_KEY);
    if (!sid) {
      sid = `s-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
      sessionStorage.setItem(SESSION_KEY, sid);
    }
    return sid;
  } catch {
    return `s-${BOOT_TS.toString(36)}`;
  }
}

export function getGuestProfile(): GuestProfile {
  const today = todayKey();
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    if (raw) {
      const p = JSON.parse(raw) as GuestProfile;
      let changed = false;
      if (p.lastVisitDay !== today) {
        if (p.lastVisitDay === yesterdayKey()) {
          p.streak = (p.streak || 1) + 1;
        } else {
          p.streak = 1;
        }
        // Track day1 return if account created on an earlier day
        if (new Date(p.createdAt).toISOString().slice(0, 10) !== today) {
          trackAnalyticsEvent("day1_return");
        }
        p.lastVisitDay = today;
        changed = true;
      }
      if (!Array.isArray(p.following)) {
        p.following = [];
        changed = true;
      }
      if (changed) saveGuestProfile(p);
      return p;
    }
  } catch {
    /* ignore */
  }

  const randNum = Math.floor(1000 + Math.random() * 9000);
  const fresh: GuestProfile = {
    id: `g-${Math.random().toString(36).slice(2, 9)}`,
    name: `Runner-${randNum}`,
    createdAt: Date.now(),
    lastVisitDay: today,
    streak: 1,
    kills: 0,
    rulesEnacted: 0,
    modsPublished: 0,
    matchesCompleted: 0,
    bestScore: 0,
    following: [],
  };
  saveGuestProfile(fresh);
  return fresh;
}

export function saveGuestProfile(p: GuestProfile): void {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export function updateGuestName(rawName: string): GuestProfile {
  const p = getGuestProfile();
  const clean = sanitizeText(rawName, 20) || p.name;
  p.name = clean;
  saveGuestProfile(p);
  return p;
}

export function toggleFollowCreator(creatorName: string): GuestProfile {
  const p = getGuestProfile();
  const clean = sanitizeText(creatorName, 24);
  if (!clean) return p;
  if (p.following.includes(clean)) {
    p.following = p.following.filter((c) => c !== clean);
  } else {
    p.following = [...p.following, clean];
  }
  saveGuestProfile(p);
  return p;
}

export function getRank(kills: number, rules: number): string {
  if (kills >= 25 || rules >= 5) return "Architect";
  if (kills >= 10 || rules >= 3) return "Rule Breaker";
  if (kills >= 3 || rules >= 1) return "Awakened";
  return "Routine Citizen";
}

const sentFlags = new Set<string>();

export function trackAnalyticsEvent(
  event:
    | "first_load"
    | "first_play"
    | "publish"
    | "share"
    | "remix"
    | "session_length"
    | "day1_return"
    | "dome_used"
    | "card_picked"
    | "grid_shared"
    | "clip_shared"
    | "skill_used"
    | "skill_published"
    | "brew_used"
    | "class_awakened",
  data?: Record<string, number | string>,
): void {
  if (!hasAnalyticsConsent()) return;
  if ((event === "first_load" || event === "first_play" || event === "day1_return") && sentFlags.has(event)) {
    return;
  }
  if (event === "first_load" || event === "first_play" || event === "day1_return") {
    sentFlags.add(event);
  }
  const payload = {
    event,
    sessionId: getSessionId(),
    ts: Date.now(),
    elapsedMs: Date.now() - BOOT_TS,
    ...data,
  };
  try {
    if (event === "session_length" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
      navigator.sendBeacon("/api/analytics", blob);
      return;
    }
    fetch("/api/analytics", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    /* ignore */
  }
}
