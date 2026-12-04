export type TextScale = "normal" | "large" | "xlarge";
export type AnalyticsConsent = "pending" | "accepted" | "declined";

const ACCESS_KEY = "charaverse_a11y";
const CONSENT_KEY = "charaverse_analytics_consent";

export interface AccessibilitySettings {
  reducedMotion: boolean;
  colorblindSafe: boolean;
  textScale: TextScale;
  hideBotTags: boolean;
}

export function getAccessibilitySettings(): AccessibilitySettings {
  const osReduced =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  try {
    const raw = localStorage.getItem(ACCESS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AccessibilitySettings>;
      return {
        reducedMotion: typeof parsed.reducedMotion === "boolean" ? parsed.reducedMotion : osReduced,
        colorblindSafe: Boolean(parsed.colorblindSafe),
        textScale: parsed.textScale === "large" || parsed.textScale === "xlarge" ? parsed.textScale : "normal",
        hideBotTags: Boolean(parsed.hideBotTags),
      };
    }
  } catch {
    /* ignore */
  }
  return {
    reducedMotion: osReduced,
    colorblindSafe: false,
    textScale: "normal",
    hideBotTags: false,
  };
}

export function saveAccessibilitySettings(next: AccessibilitySettings): void {
  try {
    localStorage.setItem(ACCESS_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  applyAccessibilityToDocument(next);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("charaverse-a11y-changed", { detail: next }));
  }
}

export function applyAccessibilityToDocument(s: AccessibilitySettings): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("reduce-motion", s.reducedMotion);
  root.classList.toggle("colorblind-safe", s.colorblindSafe);
  root.style.fontSize = s.textScale === "xlarge" ? "19px" : s.textScale === "large" ? "17.5px" : "16px";
}

export function getAnalyticsConsent(): AnalyticsConsent {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (raw === "accepted" || raw === "declined") return raw;
  } catch {
    /* ignore */
  }
  return "pending";
}

export function setAnalyticsConsent(val: Exclude<AnalyticsConsent, "pending">): void {
  try {
    localStorage.setItem(CONSENT_KEY, val);
  } catch {
    /* ignore */
  }
}

export function hasAnalyticsConsent(): boolean {
  return getAnalyticsConsent() === "accepted";
}
