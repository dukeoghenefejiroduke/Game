import { useEffect, useState } from "react";
import {
  Flame,
  ShieldCheck,
  Trophy,
  Sparkles,
  Wifi,
  Download,
  UserMinus,
  Check,
  Wrench,
  Globe2,
  Eye,
  BarChart3,
} from "lucide-react";
import {
  getGuestProfile,
  getRank,
  toggleFollowCreator,
  updateGuestName,
  type GuestProfile,
} from "@/utils/guest";
import { containsProfanity } from "@/utils/profanity";
import { detectAutoLowData, isLowDataMode, setLowDataMode } from "@/utils/lowData";
import {
  getAccessibilitySettings,
  getAnalyticsConsent,
  saveAccessibilitySettings,
  setAnalyticsConsent,
  type AccessibilitySettings,
  type TextScale,
} from "@/utils/accessibility";
import { SUPPORTED_LANGUAGES, t, type LangCode } from "@/i18n/translations";
import { usePWAInstall } from "@/hooks/usePWAInstall";
import { sfx } from "@/game/audio";
import type { LegalTab } from "./LegalModal";

interface Props {
  myModIds: string[];
  lang: LangCode;
  onLangChange: (lang: LangCode) => void;
  onA11yChange: (settings: AccessibilitySettings) => void;
  onOpenLab: () => void;
  onOpenLegal: (tab: LegalTab) => void;
  onToast: (msg: string) => void;
}

export default function ProfileScreen({
  myModIds,
  lang,
  onLangChange,
  onA11yChange,
  onOpenLab,
  onOpenLegal,
  onToast,
}: Props) {
  const [profile, setProfile] = useState<GuestProfile>(getGuestProfile());
  const [nameInput, setNameInput] = useState(profile.name);
  const [savedFlag, setSavedFlag] = useState(false);
  const [lowData, setLowData] = useState(isLowDataMode());
  const [a11y, setA11y] = useState<AccessibilitySettings>(() => getAccessibilitySettings());
  const [analyticsAccepted, setAnalyticsAccepted] = useState(() => getAnalyticsConsent() === "accepted");
  const [totalPlays, setTotalPlays] = useState(0);
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    fetch("/api/builds/stats")
      .then((r) => r.json())
      .then((map: Record<string, { plays: number }>) => {
        let sum = 0;
        for (const id of myModIds) {
          if (map[id]) sum += Number(map[id].plays) || 0;
        }
        setTotalPlays(sum);
      })
      .catch(() => {});
  }, [myModIds]);

  const rank = getRank(profile.kills, profile.rulesEnacted);

  const handleSaveName = () => {
    if (containsProfanity(nameInput)) {
      onToast("Display name contains restricted words.");
      return;
    }
    sfx.uiClick();
    const updated = updateGuestName(nameInput);
    setProfile(updated);
    setNameInput(updated.name);
    setSavedFlag(true);
    setTimeout(() => setSavedFlag(false), 1800);
  };

  const handleToggleLowData = () => {
    const next = !lowData;
    setLowData(next);
    setLowDataMode(next);
    sfx.uiClick();
    onToast(next ? "Low-Data Mode enabled (procedural rigs, 1x pixel ratio)" : "Standard graphics enabled");
  };

  const updateA11y = (patch: Partial<AccessibilitySettings>) => {
    const next = { ...a11y, ...patch };
    setA11y(next);
    saveAccessibilitySettings(next);
    onA11yChange(next);
    sfx.uiClick();
  };

  const toggleAnalytics = () => {
    const next = !analyticsAccepted;
    setAnalyticsAccepted(next);
    setAnalyticsConsent(next ? "accepted" : "declined");
    sfx.uiClick();
  };

  const handleUnfollow = (creator: string) => {
    sfx.uiClick();
    setProfile(toggleFollowCreator(creator));
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-[#05060a] text-slate-100 pb-24">
      <div className="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black font-orbitron text-cyan-300">RUNNER PROFILE</h1>
            <p className="text-xs text-slate-400">Zero signup · Guest ID {profile.id}</p>
          </div>
          <button
            onClick={onOpenLab}
            className="min-h-[48px] px-4 rounded-xl bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-orbitron flex items-center gap-2"
          >
            <Wrench size={15} /> Character Lab
          </button>
        </div>

        {/* Editable Guest Name */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <label className="block text-xs text-slate-300 uppercase tracking-wider mb-2 font-orbitron">
            Display Name
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={nameInput}
              maxLength={20}
              onChange={(e) => setNameInput(e.target.value)}
              className="flex-1 min-h-[48px] bg-black/70 border border-white/20 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-cyan-400"
            />
            <button
              onClick={handleSaveName}
              className="min-h-[48px] px-5 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron hover:bg-cyan-400 flex items-center gap-1.5"
            >
              {savedFlag ? <Check size={15} /> : null}
              {savedFlag ? "Saved" : "Save"}
            </button>
          </div>
        </div>

        {/* Career Stats Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard icon={<Flame size={18} className="text-amber-400" />} label="Day Streak" value={`${profile.streak}d`} />
          <StatCard icon={<ShieldCheck size={18} className="text-cyan-400" />} label="Rank" value={rank} />
          <StatCard icon={<Sparkles size={18} className="text-purple-400" />} label="Mods Published" value={`${profile.modsPublished}`} />
          <StatCard icon={<Trophy size={18} className="text-emerald-400" />} label="Plays on My Mods" value={`${totalPlays}`} />
        </div>

        {/* Global Language Switcher */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
          <div className="text-sm font-bold text-slate-200 flex items-center gap-2 font-orbitron">
            <Globe2 size={16} className="text-cyan-400" /> {t("languageLabel", lang)}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {SUPPORTED_LANGUAGES.map((l) => {
              const active = lang === l.code;
              return (
                <button
                  key={l.code}
                  onClick={() => {
                    sfx.uiClick();
                    onLangChange(l.code);
                  }}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border transition ${
                    active
                      ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                      : "bg-white/5 border-white/15 text-slate-300 hover:bg-white/10"
                  }`}
                >
                  {l.native}
                </button>
              );
            })}
          </div>
        </div>

        {/* Accessibility & Comfort */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-4">
          <div className="text-sm font-bold text-slate-200 flex items-center gap-2 font-orbitron">
            <Eye size={16} className="text-cyan-400" /> {t("accessibilityTitle", lang)}
          </div>

          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-slate-200">{t("reducedMotionLabel", lang)}</div>
              <div className="text-xs text-slate-400">Disables camera shake and non-essential UI animations.</div>
            </div>
            <button
              onClick={() => updateA11y({ reducedMotion: !a11y.reducedMotion })}
              aria-pressed={a11y.reducedMotion}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-bold font-orbitron border ${
                a11y.reducedMotion
                  ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                  : "bg-white/5 border-white/15 text-slate-300"
              }`}
            >
              {a11y.reducedMotion ? "ON" : "OFF"}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/10">
            <div>
              <div className="text-sm font-semibold text-slate-200">{t("colorblindLabel", lang)}</div>
              <div className="text-xs text-slate-400">Uses high-contrast Okabe-Ito accents for Rule Domes & Cards.</div>
            </div>
            <button
              onClick={() => updateA11y({ colorblindSafe: !a11y.colorblindSafe })}
              aria-pressed={a11y.colorblindSafe}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-bold font-orbitron border ${
                a11y.colorblindSafe
                  ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                  : "bg-white/5 border-white/15 text-slate-300"
              }`}
            >
              {a11y.colorblindSafe ? "ON" : "OFF"}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
            <div className="text-sm font-semibold text-slate-200">{t("textSizeLabel", lang)}</div>
            <div className="flex gap-1.5">
              {(
                [
                  { id: "normal", label: t("textNormal", lang) },
                  { id: "large", label: t("textLarge", lang) },
                  { id: "xlarge", label: t("textXLarge", lang) },
                ] as { id: TextScale; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => updateA11y({ textScale: opt.id })}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-bold border ${
                    a11y.textScale === opt.id
                      ? "bg-cyan-500/20 border-cyan-400 text-cyan-200"
                      : "bg-white/5 border-white/15 text-slate-300"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Creators I Follow */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-300 font-orbitron mb-3">
            Creators I Follow ({profile.following.length})
          </div>
          {profile.following.length === 0 ? (
            <p className="text-xs text-slate-400">
              Follow creators inside the Shop to keep track of their builds and rules.
            </p>
          ) : (
            <div className="space-y-2">
              {profile.following.map((c) => (
                <div
                  key={c}
                  className="flex items-center justify-between px-3 py-2 rounded-xl border border-white/10 bg-black/40"
                >
                  <span className="text-sm font-semibold text-slate-200">{c}</span>
                  <button
                    onClick={() => handleUnfollow(c)}
                    className="min-h-[44px] px-3 rounded-lg bg-white/5 hover:bg-rose-500/20 text-xs text-slate-300 hover:text-rose-300 flex items-center gap-1"
                  >
                    <UserMinus size={14} /> Unfollow
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Performance, Low-Data Mode, Analytics & PWA Install */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-slate-200 flex items-center gap-2 font-orbitron">
                <Wifi size={16} className="text-cyan-400" /> Low-Data Mode
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Skips external GLB downloads, disables shadows, lowers pixel ratio.
                {detectAutoLowData() ? " Auto-detected slow network." : ""}
              </div>
            </div>
            <button
              onClick={handleToggleLowData}
              className={`min-h-[48px] px-4 rounded-xl text-xs font-bold font-orbitron border transition ${
                lowData
                  ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                  : "bg-white/5 border-white/15 text-slate-300"
              }`}
            >
              {lowData ? "ON" : "OFF"}
            </button>
          </div>

          <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-slate-200 flex items-center gap-2 font-orbitron">
                <BarChart3 size={16} className="text-cyan-400" /> {t("analyticsOptLabel", lang)}
              </div>
              <div className="text-xs text-slate-400 mt-0.5">
                Helps improve match quality without tracking cookies.
              </div>
            </div>
            <button
              onClick={toggleAnalytics}
              aria-pressed={analyticsAccepted}
              className={`min-h-[48px] px-4 rounded-xl text-xs font-bold font-orbitron border transition ${
                analyticsAccepted
                  ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-300"
                  : "bg-white/5 border-white/15 text-slate-300"
              }`}
            >
              {analyticsAccepted ? "ON" : "OFF"}
            </button>
          </div>

          {!isInstalled && (isInstallable || isIOS) && (
            <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-300">Install CHARAVERSE for offline arena & instant launch.</div>
              <button
                onClick={() => (isIOS ? setShowIOSGuide(true) : void install())}
                className="min-h-[48px] px-4 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron flex items-center gap-1.5 shrink-0"
              >
                <Download size={15} /> Install App
              </button>
            </div>
          )}
        </div>

        {/* Legal & Safety Footer Links */}
        <footer className="pt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-slate-400">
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

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4" onClick={() => setShowIOSGuide(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-[#0a0e16] border border-cyan-500/40 p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold font-orbitron text-cyan-300">Install on iPhone / iPad</h3>
            <p className="mt-2 text-sm text-slate-300 leading-relaxed">
              1. Tap the <strong>Share</strong> icon in Safari.<br />
              2. Tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full min-h-[48px] rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
      <div className="flex items-center gap-2 text-xs text-slate-300">
        {icon}
        <span>{label}</span>
      </div>
      <div className="text-lg font-black font-orbitron text-slate-100 mt-1 tabular-nums">{value}</div>
    </div>
  );
}
