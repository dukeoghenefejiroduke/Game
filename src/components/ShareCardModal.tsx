import { useEffect, useRef, useState } from "react";
import { X, Copy, Check, Share2, Download, ShieldCheck } from "lucide-react";
import type { CharacterSpec } from "@/types/character";
import type { RuleMod } from "@/types/mods";
import { LIGHTING_PRESETS } from "@/types/mods";
import { trackAnalyticsEvent } from "@/utils/guest";
import { sfx } from "@/game/audio";

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  character: CharacterSpec;
  rule?: RuleMod | null;
  shareUrl: string;
  targetId: string;
}

export default function ShareCardModal({ open, onClose, title, character, rule, shareUrl, targetId }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const w = 720;
    const h = 400;
    canvas.width = w;
    canvas.height = h;

    const preset = rule ? LIGHTING_PRESETS[rule.lighting] : LIGHTING_PRESETS.neon;

    // Background gradient
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "#050814");
    grad.addColorStop(1, "#111827");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Accent glow circle
    const rad = ctx.createRadialGradient(145, 200, 10, 145, 200, 150);
    rad.addColorStop(0, `${character.auraColor}66`);
    rad.addColorStop(1, "transparent");
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, 320, h);

    // Border
    ctx.strokeStyle = preset.accentHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(14, 14, w - 28, h - 28);

    // Stylized character emblem
    ctx.fillStyle = character.primaryColor;
    ctx.beginPath();
    ctx.arc(145, 165, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(112, 212, 66, 84);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 3;
    ctx.strokeRect(112, 212, 66, 84);

    // Header
    ctx.fillStyle = preset.accentHex;
    ctx.font = "bold 20px sans-serif";
    ctx.fillText("CHARAVERSE · SANDBOX-VERIFIED", 255, 68);

    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 36px sans-serif";
    ctx.fillText(title.slice(0, 24), 255, 118);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "22px sans-serif";
    ctx.fillText(`Fighter: ${character.name}`, 255, 165);

    if (rule) {
      ctx.fillStyle = "#fde047";
      ctx.font = "bold 22px sans-serif";
      ctx.fillText(`Rule: ${rule.name}`, 255, 205);
      ctx.fillStyle = "#cbd5e1";
      ctx.font = "18px monospace";
      ctx.fillText(
        `Grav ${rule.gravity}x · Spd ${rule.speedMult}x · Dmg ${rule.damageMult}x · Size ${rule.size}x`,
        255,
        240,
      );
    }

    ctx.fillStyle = "#34d399";
    ctx.font = "18px monospace";
    ctx.fillText(shareUrl.replace(/^https?:\/\//, "").slice(0, 44), 255, 315);

    ctx.fillStyle = "#64748b";
    ctx.font = "16px sans-serif";
    ctx.fillText(`by ${character.creator} · Tap link to play or remix`, 255, 350);
  }, [open, title, character, rule, shareUrl]);

  if (!open) return null;

  const handleCopy = () => {
    sfx.uiClick();
    navigator.clipboard.writeText(shareUrl).catch(() => {});
    setCopied(true);
    trackAnalyticsEvent("share", { targetId });
    setTimeout(() => setCopied(false), 2000);
  };

  const handleWhatsApp = () => {
    sfx.uiClick();
    trackAnalyticsEvent("share", { targetId });
    const msg = encodeURIComponent(
      `Play my CHARAVERSE ${rule ? `Rule "${rule.name}"` : `Fighter "${character.name}"`} right now: ${shareUrl}`,
    );
    window.open(`https://wa.me/?text=${msg}`, "_blank", "noopener,noreferrer");
  };

  const handleDownload = () => {
    if (!canvasRef.current) return;
    sfx.uiClick();
    trackAnalyticsEvent("share", { targetId });
    const a = document.createElement("a");
    a.download = `charaverse-${targetId}.png`;
    a.href = canvasRef.current.toDataURL("image/png");
    a.click();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full max-w-lg rounded-2xl border border-cyan-500/40 bg-[#0a0e16] p-4 sm:p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold font-orbitron">
            <ShieldCheck size={16} /> SHARE CARD READY
          </div>
          <button
            onClick={onClose}
            aria-label="Close share card"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-400"
          >
            <X size={20} />
          </button>
        </div>

        <canvas ref={canvasRef} className="w-full rounded-xl border border-white/15 bg-black" />

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            onClick={handleWhatsApp}
            className="min-h-[48px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 font-orbitron"
          >
            <Share2 size={16} /> WhatsApp
          </button>
          <button
            onClick={handleCopy}
            className="min-h-[48px] px-3 py-2 rounded-xl bg-cyan-500/20 border border-cyan-500/40 hover:bg-cyan-500/30 text-cyan-200 font-bold text-xs flex items-center justify-center gap-2 font-orbitron"
          >
            {copied ? <Check size={16} className="text-emerald-400" /> : <Copy size={16} />}
            {copied ? "Copied!" : "Copy Link"}
          </button>
          <button
            onClick={handleDownload}
            className="min-h-[48px] px-3 py-2 rounded-xl bg-white/10 border border-white/15 hover:bg-white/20 text-slate-200 font-bold text-xs flex items-center justify-center gap-2 font-orbitron"
          >
            <Download size={16} /> Save Card
          </button>
        </div>
      </div>
    </div>
  );
}
