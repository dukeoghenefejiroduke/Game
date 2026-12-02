import { getAccessibilitySettings } from "./accessibility";

const LOW_DATA_KEY = "charaverse_low_data";

interface NetInfo {
  saveData?: boolean;
  effectiveType?: string;
}

export function detectAutoLowData(): boolean {
  if (typeof navigator === "undefined") return false;
  const conn = (navigator as unknown as { connection?: NetInfo }).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  const et = conn.effectiveType || "";
  return et === "2g" || et === "slow-2g" || et === "3g";
}

export function isLowDataMode(): boolean {
  try {
    const saved = localStorage.getItem(LOW_DATA_KEY);
    if (saved === "true") return true;
    if (saved === "false") return false;
  } catch {
    /* ignore */
  }
  return detectAutoLowData();
}

export function setLowDataMode(on: boolean): void {
  try {
    localStorage.setItem(LOW_DATA_KEY, on ? "true" : "false");
  } catch {
    /* ignore */
  }
}

export function prefersReducedMotion(): boolean {
  if (getAccessibilitySettings().reducedMotion) return true;
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function vibrate(pattern: number | number[]): void {
  if (prefersReducedMotion()) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    /* ignore */
  }
}
