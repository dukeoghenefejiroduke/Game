import { Play, Globe2 } from "lucide-react";
import { t, type LangCode } from "@/i18n/translations";
import type { LegalTab } from "./LegalModal";

interface Props {
  lang: LangCode;
  onPlay: () => void;
  onOpenLegal: (tab: LegalTab) => void;
}

export default function LandingScreen({ lang, onPlay, onOpenLegal }: Props) {
  return (
    <div className="h-full w-full flex flex-col justify-between bg-gradient-to-b from-[#070b15] via-[#05060a] to-[#080e1c] text-slate-100 px-5 py-6 overflow-y-auto">
      <div className="flex items-center justify-between max-w-4xl w-full mx-auto">
        <div className="font-orbitron font-black tracking-widest text-sm text-cyan-300">
          {t("brand", lang)}
        </div>
        <div className="flex items-center gap-1.5 text-xs text-slate-400">
          <Globe2 size={14} className="text-cyan-400" />
          <span>{t("regionNote", lang)}</span>
        </div>
      </div>

      <main className="max-w-2xl w-full mx-auto text-center space-y-6 my-auto py-8">
        <h1 className="text-4xl sm:text-6xl font-black font-orbitron tracking-tight text-white drop-shadow-[0_0_24px_rgba(34,211,238,0.28)]">
          {t("brand", lang)}
        </h1>
        <p className="text-lg sm:text-xl font-bold text-cyan-200 leading-snug">
          {t("tagline", lang)}
        </p>
        <p className="text-sm sm:text-base text-slate-300 max-w-lg mx-auto leading-relaxed">
          {t("landingSubtitle", lang)}
        </p>

        <div className="pt-2 flex justify-center">
          <button
            onClick={onPlay}
            className="min-h-[54px] min-w-[220px] px-8 rounded-2xl bg-gradient-to-r from-cyan-400 to-emerald-400 text-black font-black text-base font-orbitron shadow-xl shadow-cyan-500/25 hover:brightness-110 active:scale-[0.98] transition flex items-center justify-center gap-2.5"
          >
            <Play size={20} fill="currentColor" /> {t("play", lang)}
          </button>
        </div>
      </main>

      <footer className="max-w-4xl w-full mx-auto pt-4 border-t border-white/10 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-400">
        <button onClick={() => onOpenLegal("terms")} className="min-h-[44px] px-2 hover:text-cyan-300">
          {t("terms", lang)}
        </button>
        <button onClick={() => onOpenLegal("privacy")} className="min-h-[44px] px-2 hover:text-cyan-300">
          {t("privacy", lang)}
        </button>
        <button onClick={() => onOpenLegal("content")} className="min-h-[44px] px-2 hover:text-cyan-300">
          {t("contentPolicy", lang)}
        </button>
        <button onClick={() => onOpenLegal("report")} className="min-h-[44px] px-2 hover:text-cyan-300">
          {t("reportTakedown", lang)}
        </button>
      </footer>
    </div>
  );
}
