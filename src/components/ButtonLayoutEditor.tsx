import { useRef, useState } from "react";
import { RotateCcw, Sliders, Heart, Sparkles, Lock } from "lucide-react";
import {
  AWAKENED_MAX_ACTIVE_BUTTONS,
  BUTTON_SIZE_PX,
  JOYSTICK_EXCLUSION,
  MAX_ACTIVE_BUTTONS,
  TOP_HUD_MIN_Y_PCT,
  clampButtonPosition,
  enforceMaxButtons,
  getDefaultControlLayout,
  type ActionButtonConfig,
  type ActionSlotId,
  type ButtonSize,
  type CustomControlLayout,
  type UtilityKind,
} from "@/types/controls";
import type { EquippedSkillSlots } from "@/types/skills";
import SkillIcon from "./SkillIcon";

interface Props {
  layout: CustomControlLayout;
  equippedSkills: EquippedSkillSlots;
  awakened?: boolean;
  onChange: (next: CustomControlLayout) => void;
  onToast?: (msg: string) => void;
}

const SIZES: ButtonSize[] = ["S", "M", "L"];

export default function ButtonLayoutEditor({
  layout,
  equippedSkills,
  awakened = false,
  onChange,
  onToast,
}: Props) {
  const [selectedId, setSelectedId] = useState<ActionSlotId>("attack");
  const surfaceRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<ActionSlotId | null>(null);

  const maxAllowed = awakened ? AWAKENED_MAX_ACTIVE_BUTTONS : MAX_ACTIVE_BUTTONS;
  const activeCount = layout.buttons.filter((b) => b.enabled).length;
  const selectedBtn = layout.buttons.find((b) => b.id === selectedId) || layout.buttons[0];

  const updateButton = (id: ActionSlotId, patch: Partial<ActionButtonConfig>) => {
    const updated = layout.buttons.map((b) => (b.id === id ? { ...b, ...patch } : b));
    onChange({
      ...layout,
      buttons: enforceMaxButtons(updated, maxAllowed),
    });
  };

  const handlePointerMove = (clientX: number, clientY: number) => {
    const id = draggingRef.current;
    const rect = surfaceRef.current?.getBoundingClientRect();
    if (!id || !rect || rect.width <= 0 || rect.height <= 0) return;

    const rawX = ((clientX - rect.left) / rect.width) * 100;
    const rawY = ((clientY - rect.top) / rect.height) * 100;
    let clamped = clampButtonPosition(rawX, rawY);

    // Prevent overlap with other enabled buttons
    for (const other of layout.buttons) {
      if (other.id === id || !other.enabled) continue;
      const dx = clamped.xPct - other.xPct;
      const dy = clamped.yPct - other.yPct;
      const dist = Math.hypot(dx, dy);
      if (dist < 10) {
        const push = 10 - dist;
        const nx = dist > 0.01 ? dx / dist : 0;
        const ny = dist > 0.01 ? dy / dist : -1;
        clamped = clampButtonPosition(clamped.xPct + nx * push, clamped.yPct + ny * push);
      }
    }

    updateButton(id, { xPct: clamped.xPct, yPct: clamped.yPct });
  };

  const buttonDisplay = (b: ActionButtonConfig) => {
    if (b.id === "skill1") return { label: equippedSkills[0].name.slice(0, 6), color: equippedSkills[0].color, icon: equippedSkills[0].icon };
    if (b.id === "skill2") return { label: equippedSkills[1].name.slice(0, 6), color: equippedSkills[1].color, icon: equippedSkills[1].icon };
    if (b.id === "skill3") return { label: equippedSkills[2].name.slice(0, 6), color: equippedSkills[2].color, icon: equippedSkills[2].icon };
    if (b.id === "skill4") {
      const s4 = equippedSkills[3];
      return { label: s4 ? s4.name.slice(0, 6) : "SKL4", color: s4 ? s4.color : "#f59e0b", icon: s4 ? s4.icon : null };
    }
    if (b.id === "utility") return { label: layout.utilityKind === "heal" ? "HEAL" : "EMOTE", color: "#4ade80", icon: null };
    return { label: b.label, color: b.id === "attack" ? "#fbbf24" : "#22d3ee", icon: null };
  };

  return (
    <div className="flex-1 w-full flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden p-4 gap-4">
      {/* Left Interactive Snap-Grid Thumb Zone Canvas */}
      <div className="lg:w-[58%] flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-bold font-orbitron text-cyan-300 flex items-center gap-1.5">
            <Sliders size={14} /> Drag Buttons · Snap to Grid · {activeCount}/{maxAllowed} Active
          </div>
          <button
            onClick={() => {
              onChange(getDefaultControlLayout(layout.profileId));
              onToast?.("Reset button layout to default.");
            }}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-orbitron text-slate-200 flex items-center gap-1.5"
          >
            <RotateCcw size={13} /> Reset layout
          </button>
        </div>

        <div
          ref={surfaceRef}
          onPointerMove={(e) => handlePointerMove(e.clientX, e.clientY)}
          onPointerUp={() => { draggingRef.current = null; }}
          onPointerLeave={() => { draggingRef.current = null; }}
          className="relative w-full aspect-[16/10] min-h-[250px] rounded-2xl border border-cyan-500/35 bg-[#070b14] overflow-hidden select-none touch-none"
          style={{
            backgroundImage:
              "linear-gradient(to right, rgba(34,211,238,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(34,211,238,0.08) 1px, transparent 1px)",
            backgroundSize: "10% 10%",
          }}
        >
          {/* Top HUD Exclusion Zone */}
          <div
            className="absolute left-0 right-0 top-0 bg-slate-900/70 border-b border-dashed border-white/15 flex items-center justify-center text-[10px] font-orbitron text-slate-400 pointer-events-none"
            style={{ height: `${TOP_HUD_MIN_Y_PCT - 2}%` }}
          >
            TOP HUD AREA (HP / ENERGY / RULE TIMER)
          </div>

          {/* Left Joystick Exclusion Zone */}
          <div
            className="absolute left-0 bottom-0 bg-red-950/30 border-t border-r border-dashed border-red-400/50 flex flex-col items-center justify-center pointer-events-none"
            style={{ width: `${JOYSTICK_EXCLUSION.xMaxPct}%`, top: `${JOYSTICK_EXCLUSION.yMinPct}%` }}
          >
            <div className="w-16 h-16 rounded-full border-2 border-red-400/50 flex items-center justify-center text-[9px] font-orbitron text-red-300 text-center">
              JOYSTICK ZONE
            </div>
          </div>

          {/* Draggable Action Buttons */}
          {layout.buttons
            .filter((b) => b.enabled)
            .map((b) => {
              const px = BUTTON_SIZE_PX[b.size];
              const disp = buttonDisplay(b);
              const isSelected = selectedId === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    draggingRef.current = b.id;
                    setSelectedId(b.id);
                  }}
                  style={{
                    left: `${b.xPct}%`,
                    top: `${b.yPct}%`,
                    width: `${px}px`,
                    height: `${px}px`,
                    opacity: b.opacity,
                    transform: "translate(-50%, -50%)",
                    borderColor: isSelected ? "#ffffff" : disp.color,
                  }}
                  className={`absolute rounded-full border-2 bg-black/75 flex flex-col items-center justify-center shadow-lg cursor-grab active:cursor-grabbing transition-shadow ${
                    isSelected ? "ring-2 ring-cyan-400 z-20" : "z-10"
                  }`}
                >
                  {disp.icon ? (
                    <SkillIcon name={disp.icon} size={15} color={disp.color} />
                  ) : b.id === "utility" ? (
                    layout.utilityKind === "heal" ? <Heart size={14} className="text-emerald-400" /> : <Sparkles size={14} className="text-amber-300" />
                  ) : null}
                  <span className="text-[9px] font-black font-orbitron text-white leading-none mt-0.5">
                    {disp.label}
                  </span>
                  <span className="text-[8px] font-mono text-slate-300">{b.keyHint}</span>
                </button>
              );
            })}
        </div>
      </div>

      {/* Right Slot Properties & Toggles */}
      <div className="lg:w-[42%] flex flex-col gap-4">
        <div className="rounded-2xl border border-white/15 bg-white/[0.03] p-4 space-y-3">
          <div className="text-xs font-bold font-orbitron text-white">
            Action Slots (Max {maxAllowed} Active{awakened ? " · Awakened +1" : ""})
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {layout.buttons.map((b) => {
              const disp = buttonDisplay(b);
              const slotLocked = b.id === "skill4" && !awakened;
              return (
                <div
                  key={b.id}
                  onClick={() => setSelectedId(b.id)}
                  className={`p-2.5 rounded-xl border flex items-center justify-between cursor-pointer transition ${
                    selectedId === b.id
                      ? "border-cyan-400 bg-cyan-500/15"
                      : "border-white/10 bg-black/40 hover:border-white/25"
                  } ${slotLocked ? "opacity-55" : ""}`}
                >
                  <div>
                    <div className="text-xs font-bold font-orbitron text-white flex items-center gap-1.5">
                      {slotLocked && <Lock size={11} className="text-amber-300" />}
                      <span>{disp.label}</span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-slate-300 font-mono">
                        {b.keyHint}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {slotLocked ? "Lv10 Awakening Slot" : b.fixed ? "Core Fixed" : "Custom Slot"} · Size {b.size}
                    </div>
                  </div>
                  {!b.fixed && !slotLocked && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!b.enabled && activeCount >= maxAllowed) return;
                        updateButton(b.id, { enabled: !b.enabled });
                      }}
                      disabled={!b.enabled && activeCount >= maxAllowed}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-orbitron font-bold ${
                        b.enabled
                          ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                          : "bg-white/10 text-slate-400 border border-white/10 disabled:opacity-35"
                      }`}
                    >
                      {b.enabled ? "ON" : "OFF"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Selected Button Controls */}
        <div className="rounded-2xl border border-white/15 bg-white/[0.03] p-4 space-y-4">
          <div className="text-xs font-bold font-orbitron text-cyan-300">
            Configure: {buttonDisplay(selectedBtn).label} ({selectedBtn.keyHint})
          </div>

          <div>
            <div className="text-[11px] text-slate-400 font-orbitron mb-1.5">Button Size</div>
            <div className="grid grid-cols-3 gap-2">
              {SIZES.map((sz) => (
                <button
                  key={sz}
                  onClick={() => updateButton(selectedBtn.id, { size: sz })}
                  className={`py-2 rounded-xl border text-xs font-bold font-orbitron ${
                    selectedBtn.size === sz
                      ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                      : "border-white/10 text-slate-400"
                  }`}
                >
                  {sz} ({BUTTON_SIZE_PX[sz]}px)
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs font-orbitron mb-1">
              <span className="text-slate-300">Opacity</span>
              <span className="text-cyan-300 font-mono">{Math.round(selectedBtn.opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.35}
              max={1}
              step={0.05}
              value={selectedBtn.opacity}
              onChange={(e) => updateButton(selectedBtn.id, { opacity: parseFloat(e.target.value) })}
              className="w-full h-2.5 accent-cyan-400"
            />
          </div>

          <div>
            <div className="text-[11px] text-slate-400 font-orbitron mb-1.5">Utility Action [4]</div>
            <div className="grid grid-cols-2 gap-2">
              {(["heal", "emote"] as UtilityKind[]).map((uk) => (
                <button
                  key={uk}
                  onClick={() => onChange({ ...layout, utilityKind: uk })}
                  className={`py-2 rounded-xl border text-xs font-bold font-orbitron uppercase ${
                    layout.utilityKind === uk
                      ? "border-emerald-400 bg-emerald-500/20 text-emerald-200"
                      : "border-white/10 text-slate-400"
                  }`}
                >
                  {uk === "heal" ? "Nano Heal (25 EN)" : "GG Flare Emote"}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
