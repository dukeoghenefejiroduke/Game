import { useState } from "react";
import { Award, Check, Crown, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import {
  AWAKENED_CLASSES,
  buildPlayerHeaders,
  type AwakenedClassId,
  type ServerPlayerProfile,
} from "@/types/loot";
import { sfx } from "@/game/audio";

interface Props {
  profile: ServerPlayerProfile | null;
  localLevel: number;
  onProfileUpdate: (next: ServerPlayerProfile) => void;
  onToast: (msg: string) => void;
  onErrorToast?: (msg: string) => void;
}

const CLASS_ORDER: AwakenedClassId[] = ["striker", "warden", "trickster", "architect"];

export default function ClassAwakeningPanel({
  profile,
  localLevel,
  onProfileUpdate,
  onToast,
  onErrorToast,
}: Props) {
  const [busyClass, setBusyClass] = useState<AwakenedClassId | null>(null);

  const effectiveLevel = Math.max(localLevel, profile?.level || 1);
  const awakening = profile?.awakening;
  const activeClass = profile?.awakenedClass || null;
  const todayKey = new Date().toISOString().slice(0, 10);
  const respecUsedToday = Boolean(activeClass && profile?.lastRespecDayKey === todayKey);

  const handleChooseClass = async (classId: AwakenedClassId) => {
    if (busyClass || activeClass === classId) return;
    setBusyClass(classId);
    try {
      const res = await fetch("/api/awakening/choose", {
        method: "POST",
        headers: buildPlayerHeaders(),
        body: JSON.stringify({ classId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast?.(data.error || "Could not awaken class.");
        return;
      }
      if (data.profile) {
        onProfileUpdate(data.profile);
      }
      sfx.levelUp();
      const def = AWAKENED_CLASSES[classId];
      onToast(`Class Awakened: ${def.name} [${def.shortTag}] — Slot #4 [Key 5] unlocked!`);
    } catch {
      onErrorToast?.("Server unreachable — connect to choose Awakening Class.");
    } finally {
      setBusyClass(null);
    }
  };

  return (
    <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-950/20 via-[#080d18] to-[#05060a] p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-black tracking-widest font-orbitron text-amber-300 uppercase">
            LEVEL 10 PROTOCOL · SERVER-VERIFIED
          </div>
          <h3 className="text-lg font-black font-orbitron text-white flex items-center gap-2">
            <Crown size={18} className="text-amber-400 shrink-0" /> Class Awakening
          </h3>
        </div>

        {activeClass ? (
          <div
            className="px-3 py-1.5 rounded-xl border text-xs font-black font-orbitron flex items-center gap-1.5"
            style={{
              borderColor: AWAKENED_CLASSES[activeClass].color,
              color: AWAKENED_CLASSES[activeClass].color,
              background: `${AWAKENED_CLASSES[activeClass].color}18`,
            }}
          >
            <Award size={14} /> [{AWAKENED_CLASSES[activeClass].shortTag}] {AWAKENED_CLASSES[activeClass].name}
          </div>
        ) : (
          <span className="text-xs font-mono text-slate-300 tabular-nums">Lv {effectiveLevel} / 10</span>
        )}
      </div>

      {/* State 1: Below Level 10 */}
      {effectiveLevel < 10 && (
        <div className="rounded-xl border border-white/10 bg-black/45 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-200 font-semibold">
            <span className="flex items-center gap-1.5">
              <Lock size={14} className="text-amber-400" /> Reach System Level 10 to unlock the 3-step Awakening Quest Chain
            </span>
            <span className="font-mono text-amber-300 tabular-nums">{effectiveLevel}/10</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-amber-500 to-cyan-400 transition-all"
              style={{ width: `${Math.min(100, (effectiveLevel / 10) * 100)}%` }}
            />
          </div>
          <p className="text-[11px] text-slate-400">
            Completion unlocks 1 permanent Class Passive (Striker, Warden, Trickster, or Architect) + a 4th Custom Skill Slot [Key 5].
          </p>
        </div>
      )}

      {/* State 2: Lv 10 Reached, Quest Chain in Progress */}
      {effectiveLevel >= 10 && awakening && !awakening.completed && (
        <div className="space-y-2.5">
          <div className="text-xs text-cyan-200 font-semibold">
            3-Step Awakening Chain active — complete all 3 in Arena/Colony matches (server-verified):
          </div>
          <div className="space-y-2">
            {awakening.steps.map((step, idx) => {
              const pct = Math.min(100, Math.round((step.progress / Math.max(1, step.target)) * 100));
              return (
                <div
                  key={step.id}
                  className={`rounded-xl border p-3 ${
                    step.done ? "border-emerald-400/50 bg-emerald-950/20" : "border-white/10 bg-black/45"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold font-orbitron text-white flex items-center gap-1.5">
                      {step.done ? (
                        <Check size={14} className="text-emerald-400" />
                      ) : (
                        <span className="text-amber-300 font-mono">0{idx + 1}.</span>
                      )}
                      {step.title}
                    </span>
                    <span className="font-mono text-amber-300 tabular-nums">
                      {step.progress}/{step.target}
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all ${step.done ? "bg-emerald-400" : "bg-amber-400"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* State 3: Chain Complete — Choose or Respec Class */}
      {effectiveLevel >= 10 && awakening?.completed && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-emerald-300 font-bold inline-flex items-center gap-1.5">
              <ShieldCheck size={14} /> Awakening Verified · Bounded Passives (10% damage caps intact)
            </span>
            {activeClass && (
              <span className="text-[11px] text-slate-400 inline-flex items-center gap-1">
                <RefreshCw size={11} />
                {respecUsedToday ? "Daily respec used (resets 00:00 UTC)" : "Respec available (1/day)"}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {CLASS_ORDER.map((cid) => {
              const cls = AWAKENED_CLASSES[cid];
              const isSelected = activeClass === cid;
              const disabled = isSelected || respecUsedToday || Boolean(busyClass);
              return (
                <div
                  key={cid}
                  className={`rounded-xl border p-3 flex flex-col justify-between gap-2.5 transition ${
                    isSelected ? "bg-white/[0.06]" : "border-white/10 bg-black/45"
                  }`}
                  style={isSelected ? { borderColor: cls.color } : undefined}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-black font-orbitron" style={{ color: cls.color }}>
                        [{cls.shortTag}] {cls.name}
                      </span>
                      <span className="text-[10px] font-orbitron text-cyan-300">{cls.extraSlot}</span>
                    </div>
                    <div className="text-xs font-bold text-white mt-1">{cls.passiveTitle}</div>
                    <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">{cls.passiveDesc}</p>
                  </div>

                  <button
                    onClick={() => handleChooseClass(cid)}
                    disabled={disabled}
                    className={`min-h-[44px] w-full rounded-xl text-xs font-black font-orbitron border transition whitespace-nowrap ${
                      isSelected
                        ? "bg-emerald-500/20 border-emerald-400 text-emerald-200 cursor-default"
                        : "bg-white/10 hover:bg-white/20 border-white/20 text-white disabled:opacity-35"
                    }`}
                  >
                    {busyClass === cid
                      ? "Awakening..."
                      : isSelected
                        ? "Active Class"
                        : activeClass
                          ? "Respec (1/day)"
                          : "Awaken Class"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
