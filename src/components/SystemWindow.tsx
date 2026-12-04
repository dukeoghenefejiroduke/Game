import { Sparkles, Trophy, Zap, Crown, X } from "lucide-react";
import type { SystemEventPopup } from "@/utils/progression";
import { sfx } from "@/game/audio";

interface Props {
  popup: SystemEventPopup | null;
  onDismiss: () => void;
}

export default function SystemWindow({ popup, onDismiss }: Props) {
  if (!popup) return null;

  const palette =
    popup.kind === "levelup"
      ? {
          border: "border-cyan-400/70",
          glow: "shadow-[0_0_32px_rgba(34,211,238,0.35)]",
          bg: "from-cyan-950/95 via-[#070d1a]/95 to-slate-950/95",
          badge: "bg-cyan-500/20 text-cyan-200 border-cyan-400/40",
          icon: <Sparkles size={18} className="text-cyan-300" />,
          tag: "SYSTEM // LEVEL UP",
        }
      : popup.kind === "quest"
        ? {
            border: "border-amber-400/70",
            glow: "shadow-[0_0_32px_rgba(250,204,21,0.35)]",
            bg: "from-amber-950/90 via-[#100c05]/95 to-slate-950/95",
            badge: "bg-amber-500/20 text-amber-200 border-amber-400/40",
            icon: <Trophy size={18} className="text-amber-300" />,
            tag: "SYSTEM // QUEST COMPLETE",
          }
        : popup.kind === "glitch"
          ? {
              border: "border-fuchsia-400/70",
              glow: "shadow-[0_0_32px_rgba(232,121,249,0.35)]",
              bg: "from-fuchsia-950/90 via-[#12061c]/95 to-slate-950/95",
              badge: "bg-fuchsia-500/20 text-fuchsia-200 border-fuchsia-400/40",
              icon: <Zap size={18} className="text-fuchsia-300" />,
              tag: "SYSTEM // GLITCH ANOMALY",
            }
          : {
              border: "border-emerald-400/70",
              glow: "shadow-[0_0_32px_rgba(52,211,153,0.35)]",
              bg: "from-emerald-950/90 via-[#05130f]/95 to-slate-950/95",
              badge: "bg-emerald-500/20 text-emerald-200 border-emerald-400/40",
              icon: <Crown size={18} className="text-emerald-300" />,
              tag: "SYSTEM // RULE OVERRIDE",
            };

  return (
    <div className="fixed top-20 left-1/2 -translate-x-1/2 z-[75] w-[92vw] max-w-sm pointer-events-auto animate-in fade-in slide-in-from-top-4 duration-200">
      <div
        className={`rounded-2xl border ${palette.border} ${palette.glow} bg-gradient-to-br ${palette.bg} backdrop-blur-md p-3.5 text-slate-100`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-2 rounded-xl bg-black/50 border border-white/15 shrink-0">{palette.icon}</div>
            <div className="min-w-0">
              <div className="text-[10px] font-black tracking-widest font-orbitron text-cyan-300/90">
                [ {palette.tag} ]
              </div>
              <div className="text-sm font-black font-orbitron text-white truncate mt-0.5">{popup.title}</div>
            </div>
          </div>
          <button
            onClick={() => {
              sfx.uiClick();
              onDismiss();
            }}
            aria-label="Skip notification"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 text-xs"
          >
            <X size={14} />
          </button>
        </div>

        <p className="text-xs text-slate-200 mt-2 leading-snug">{popup.subtitle}</p>

        <div className="mt-2.5 flex items-center justify-between gap-2">
          {popup.rewardText ? (
            <span className={`text-[11px] font-bold font-orbitron px-2.5 py-1 rounded-lg border ${palette.badge}`}>
              {popup.rewardText}
            </span>
          ) : (
            <span />
          )}
          <button
            onClick={() => {
              sfx.uiClick();
              onDismiss();
            }}
            className="text-[11px] font-bold font-orbitron text-slate-300 hover:text-white px-2.5 py-1 rounded-lg bg-white/10"
          >
            Skip
          </button>
        </div>
      </div>
    </div>
  );
}
