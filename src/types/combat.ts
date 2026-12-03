export type AttackSource = "melee" | "projectile" | "shockwave";

export const MIN_MAX_HP = 60;
export const IFRAME_MS = 400;
export const MAX_COMBINED_MULT = 2.5;
export const MAX_HIT_HP_FRAC = 0.35;
export const MAX_DPS_HP_FRAC = 0.55;

export interface CombatHitMultipliers {
  rule: number;
  card: number;
  combo: number;
  dome: number;
  rawCombined: number;
  clampedCombined: number;
}

export interface CombatHitDebug {
  attackId: string;
  attackerId: string;
  attackerName: string;
  targetId: string;
  targetName: string;
  source: AttackSource;
  baseDamage: number;
  multipliers: CombatHitMultipliers;
  finalDamage: number;
  hpBefore: number;
  hpAfter: number;
  targetMaxHp: number;
  cappedBy: "35pct_cap" | "per_sec_cap" | null;
  iFramesMs: number;
  at: number;
}

export function computeMaxHealth(healthStat: number, hpMult = 1): number {
  const safeStat = Number.isFinite(healthStat) ? healthStat : 35;
  const safeMult = Number.isFinite(hpMult) ? hpMult : 1;
  return Math.max(MIN_MAX_HP, Math.round((40 + safeStat * 2) * safeMult));
}

export function computeBaseDamage(source: AttackSource, powerStat: number): number {
  const p = Number.isFinite(powerStat) ? Math.max(10, Math.min(60, powerStat)) : 30;
  if (source === "shockwave") return Math.round(14 + p * 0.45);
  if (source === "projectile") return Math.round(11 + p * 0.35);
  return Math.round(10 + p * 0.4);
}

export function computeComboMultiplier(comboCount: number): number {
  const c = Math.max(0, Math.min(4, Math.floor(comboCount || 0)));
  return Math.round((1 + c * 0.08) * 100) / 100;
}

export function computeCombinedMultiplier(parts: {
  rule: number;
  card: number;
  combo: number;
  dome: number;
}): { raw: number; clamped: number } {
  const raw = Math.round(parts.rule * parts.card * parts.combo * parts.dome * 100) / 100;
  const clamped = Math.min(MAX_COMBINED_MULT, Math.max(0.25, raw));
  return { raw, clamped };
}
