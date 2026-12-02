import { useEffect, useMemo, useState } from "react";
import { Share2, Copy, Check, Film, Download, X } from "lucide-react";
import { t, type LangCode } from "@/i18n/translations";
import { trackAnalyticsEvent } from "@/utils/guest";

interface Props {
  open: boolean;
  onClose: () => void;
  lang: LangCode;
  ruleName: string;
  rank: string;
  kills: number;
  survivalSec: number;
  domeUses: number;
  cardsPicked: number;
  clipBlob: Blob | null;
  clipReason?: string | null;
}

export default function DailyGridModal({
  open,
  onClose,
  lang,
  ruleName,
  rank,
  kills,
  survivalSec,
  domeUses,
  cardsPicked,
  clipBlob,
  clipReason,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [clipMsg, setClipMsg] = useState<string | null>(null);

  const clipUrl = useMemo(() => {
    if (!clipBlob) return null;
    return URL.createObjectURL(clipBlob);
  }, [clipBlob]);

  useEffect(() => {
    return () => {
      if (clipUrl) URL.revokeObjectURL(clipUrl);
    };
  }, [clipUrl]);

  if (!open) return null;

  const today = new Date().toISOString().slice(0, 10);
  const killTiles = Array.from({ length: 5 }, (_, i) => (i < Math.min(5, kills) ? "🟩" : "⬛")).join("");
  const domeTiles = Array.from({ length: 3 }, (_, i) => (i < Math.min(3, domeUses) ? "🟦" : "⬛")).join("");
  const cardTiles = Array.from({ length: 3 }, (_, i) => (i < Math.min(3, cardsPicked) ? "🟨" : "⬛")).join("");

  const gridText = [
    `CHARAVERSE DAILY · ${today}`,
    `Rule: ${ruleName}`,
    `Rank: ${rank} | Kills: ${kills} | Time: ${survivalSec}s`,
    `Kills  ${killTiles}`,
    `Domes  ${domeTiles}  Cards ${cardTiles}`,
    typeof window !== "undefined" ? window.location.origin : "",
  ]
    .filter(Boolean)
    .join("\n");

  const copyGrid = async () => {
    try {
      await navigator.clipboard.writeText(gridText);
      setCopied(true);
      trackAnalyticsEvent("grid_shared");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* fallback silent */
    }
  };

  const shareGrid = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `CHARAVERSE Daily · ${ruleName}`,
          text: gridText,
        });
        trackAnalyticsEvent("grid_shared");
        return;
      } catch {
        /* fallback to copy */
      }
    }
    await copyGrid();
  };

  const handleShareOrSaveClip = async () => {
    if (!clipBlob || !clipUrl) return;
    trackAnalyticsEvent("clip_shared");
    const ext = clipBlob.type.includes("mp4") ? "mp4" : "webm";
    const fileName = `charaverse-highlight-${Date.now()}.${ext}`;

    try {
      const file = new File([clipBlob], fileName, { type: clipBlob.type || "video/webm" });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        await navigator.share({
          title: `CHARAVERSE Highlight (${clipReason || "Colony"})`,
          files: [file],
        });
        setClipMsg("Highlight shared!");
        return;
      }
    } catch {
      /* fallback to download */
    }

    const a = document.createElement("a");
    a.href = clipUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setClipMsg("Clip downloaded!");
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("dailyGridTitle", lang)}
        className="w-full max-w-md rounded-2xl border border-cyan-500/40 bg-[#0a0f1b] text-slate-100 p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-black font-orbitron text-cyan-300">{t("dailyGridTitle", lang)}</h2>
          <button
            onClick={onClose}
            aria-label={t("legalClose", lang)}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-slate-300"
          >
            <X size={18} />
          </button>
        </div>

        <pre className="rounded-xl bg-black/70 border border-white/10 p-3.5 text-xs font-mono text-slate-200 whitespace-pre-wrap leading-relaxed select-all">
          {gridText}
        </pre>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            onClick={shareGrid}
            className="min-h-[48px] px-4 rounded-xl bg-cyan-500 text-black font-black text-xs font-orbitron hover:bg-cyan-400 flex items-center justify-center gap-1.5"
          >
            <Share2 size={15} /> {t("shareGrid", lang)}
          </button>
          <button
            onClick={copyGrid}
            className="min-h-[48px] px-4 rounded-xl bg-white/10 border border-white/15 text-slate-100 font-bold text-xs font-orbitron hover:bg-white/15 flex items-center justify-center gap-1.5"
          >
            {copied ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
            {copied ? t("copied", lang) : t("copyGrid", lang)}
          </button>
        </div>

        {clipBlob && clipUrl && (
          <div className="pt-3 border-t border-white/10 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold font-orbitron text-amber-300 flex items-center gap-1.5">
                <Film size={14} /> {t("highlightReady", lang)}
              </span>
              {clipReason && <span className="text-slate-400">{clipReason}</span>}
            </div>
            <video
              src={clipUrl}
              controls
              playsInline
              muted
              className="w-full rounded-xl border border-white/10 bg-black max-h-44 object-contain"
            />
            <button
              onClick={handleShareOrSaveClip}
              className="w-full min-h-[48px] px-4 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold text-xs font-orbitron hover:bg-amber-500/30 flex items-center justify-center gap-2"
            >
              <Download size={15} /> {t("saveShareClip", lang)}
            </button>
            {clipMsg && <div className="text-center text-xs text-emerald-300">{clipMsg}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
