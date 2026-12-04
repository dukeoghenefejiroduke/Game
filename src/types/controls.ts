export type ActionSlotId = "attack" | "jump" | "dash" | "skill1" | "skill2" | "skill3" | "skill4" | "utility";
export type ButtonSize = "S" | "M" | "L";
export type UtilityKind = "heal" | "emote";

export interface ActionButtonConfig {
  id: ActionSlotId;
  label: string;
  fixed: boolean;
  enabled: boolean;
  keyHint: string;
  xPct: number; // 45..95 right-thumb zone
  yPct: number; // 35..92
  size: ButtonSize;
  opacity: number; // 0.35..1.0
}

export interface CustomControlLayout {
  profileId: string;
  utilityKind: UtilityKind;
  buttons: ActionButtonConfig[];
}

export const BUTTON_SIZE_PX: Record<ButtonSize, number> = {
  S: 48,
  M: 58,
  L: 68,
};

export const MAX_ACTIVE_BUTTONS = 6;
export const AWAKENED_MAX_ACTIVE_BUTTONS = 7;

// Forbidden left joystick zone (matches bottom-left virtual stick area)
export const JOYSTICK_EXCLUSION = {
  xMaxPct: 34,
  yMinPct: 58,
};

// Top HUD exclusion band
export const TOP_HUD_MIN_Y_PCT = 24;

export function getDefaultButtons(): ActionButtonConfig[] {
  return [
    { id: "attack", label: "ATK", fixed: true, enabled: true, keyHint: "LMB", xPct: 89, yPct: 79, size: "L", opacity: 0.92 },
    { id: "jump", label: "JUMP", fixed: true, enabled: true, keyHint: "SPC", xPct: 89, yPct: 60, size: "M", opacity: 0.9 },
    { id: "dash", label: "DASH", fixed: true, enabled: true, keyHint: "SHF", xPct: 77, yPct: 83, size: "M", opacity: 0.9 },
    { id: "skill1", label: "SKL1", fixed: false, enabled: true, keyHint: "1", xPct: 76, yPct: 65, size: "M", opacity: 0.92 },
    { id: "skill2", label: "SKL2", fixed: false, enabled: true, keyHint: "2", xPct: 65, yPct: 78, size: "M", opacity: 0.92 },
    { id: "skill3", label: "SKL3", fixed: false, enabled: false, keyHint: "3", xPct: 65, yPct: 60, size: "M", opacity: 0.9 },
    { id: "skill4", label: "SKL4", fixed: false, enabled: false, keyHint: "5", xPct: 54, yPct: 70, size: "M", opacity: 0.9 },
    { id: "utility", label: "HEAL", fixed: false, enabled: true, keyHint: "4", xPct: 89, yPct: 43, size: "S", opacity: 0.9 },
  ];
}

export function getDefaultControlLayout(profileId: string): CustomControlLayout {
  return {
    profileId,
    utilityKind: "heal",
    buttons: getDefaultButtons(),
  };
}

export function snapPctToGrid(val: number, grid = 2): number {
  return Math.round(val / grid) * grid;
}

export function clampButtonPosition(xPct: number, yPct: number): { xPct: number; yPct: number } {
  let x = snapPctToGrid(Math.max(12, Math.min(94, xPct)));
  let y = snapPctToGrid(Math.max(TOP_HUD_MIN_Y_PCT, Math.min(90, yPct)));

  // Keep outside bottom-left joystick exclusion zone
  if (x <= JOYSTICK_EXCLUSION.xMaxPct && y >= JOYSTICK_EXCLUSION.yMinPct) {
    const pushRightDist = JOYSTICK_EXCLUSION.xMaxPct + 4 - x;
    const pushUpDist = y - (JOYSTICK_EXCLUSION.yMinPct - 4);
    if (pushRightDist <= pushUpDist) {
      x = snapPctToGrid(JOYSTICK_EXCLUSION.xMaxPct + 4);
    } else {
      y = snapPctToGrid(JOYSTICK_EXCLUSION.yMinPct - 4);
    }
  }
  return { xPct: x, yPct: y };
}

export function enforceMaxButtons(
  buttons: ActionButtonConfig[],
  maxActive = MAX_ACTIVE_BUTTONS,
): ActionButtonConfig[] {
  let activeCount = 0;
  return buttons.map((b) => {
    if (b.id === "skill4" && maxActive < AWAKENED_MAX_ACTIVE_BUTTONS) {
      return { ...b, enabled: false };
    }
    if (b.fixed) {
      activeCount++;
      return { ...b, enabled: true };
    }
    if (b.enabled && activeCount < maxActive) {
      activeCount++;
      return b;
    }
    return { ...b, enabled: false };
  });
}

export function enforceMaxSixButtons(buttons: ActionButtonConfig[]): ActionButtonConfig[] {
  return enforceMaxButtons(buttons, MAX_ACTIVE_BUTTONS);
}

export function loadControlLayout(profileId: string, maxActive = MAX_ACTIVE_BUTTONS): CustomControlLayout {
  const key = `charaverse_btn_layout_${profileId || "default"}`;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CustomControlLayout>;
      const defaults = getDefaultButtons();
      const map = new Map<ActionSlotId, ActionButtonConfig>();
      defaults.forEach((d) => map.set(d.id, d));
      if (Array.isArray(parsed.buttons)) {
        for (const item of parsed.buttons) {
          const def = map.get(item.id);
          if (!def) continue;
          const pos = clampButtonPosition(item.xPct ?? def.xPct, item.yPct ?? def.yPct);
          map.set(item.id, {
            ...def,
            enabled: def.fixed ? true : Boolean(item.enabled),
            xPct: pos.xPct,
            yPct: pos.yPct,
            size: item.size === "S" || item.size === "M" || item.size === "L" ? item.size : def.size,
            opacity: Math.max(0.35, Math.min(1, Number(item.opacity) || def.opacity)),
          });
        }
      }
      return {
        profileId,
        utilityKind: parsed.utilityKind === "emote" ? "emote" : "heal",
        buttons: enforceMaxButtons(Array.from(map.values()), maxActive),
      };
    }
  } catch {
    /* ignore */
  }
  return getDefaultControlLayout(profileId);
}

export function saveControlLayout(layout: CustomControlLayout, maxActive = MAX_ACTIVE_BUTTONS): void {
  const key = `charaverse_btn_layout_${layout.profileId || "default"}`;
  try {
    localStorage.setItem(
      key,
      JSON.stringify({
        ...layout,
        buttons: enforceMaxButtons(layout.buttons, maxActive),
      }),
    );
  } catch {
    /* ignore */
  }
}
