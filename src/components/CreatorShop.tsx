import { X, Zap, Copy, Sparkles, Check } from "lucide-react";
import { ELEMENT_LABELS, HEAD_GEAR_LABELS, BODY_ARMOR_LABELS, statArchetype, type CharacterSpec } from "@/types/character";
import { sfx } from "@/game/audio";
import { useState } from "react";

interface Props {
  open: boolean;
  onClose: () => void;
  published: CharacterSpec[];
  onEquip: (spec: CharacterSpec) => void;
  onRemix: (spec: CharacterSpec) => void;
}

export default function CreatorShop({ open, onClose, published, onEquip, onRemix }: Props) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  if (!open) return null;
  const all = [...published];

  const handleCopy = (spec: CharacterSpec) => {
    sfx.uiClick();
    const url = `${window.location.origin}/?build=${spec.id}`;
    navigator.clipboard.writeText(url);
    setCopiedId(spec.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl border border-cyan-500/30 bg-[#0a0e16] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between p-4 border-b border-white/10 bg-[#0a0e16]/95 backdrop-blur z-10">
          <div>
            <h2 className="text-lg font-black tracking-tight text-cyan-300">CREATOR SHOP & COMMUNITY BUILDS</h2>
            <p className="text-xs text-slate-400">Equip demo builds, remix, or copy shareable links</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/10 text-slate-400">
            <X size={18} />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {all.length === 0 && (
            <div className="col-span-full text-center py-10 text-slate-500 text-sm">
              No builds published yet. Publish one from the Character Lab to feature it here.
            </div>
          )}
          {all.map((c, i) => {
            const revenue = (142.50 + i * 38.25).toFixed(2);
            const sales = 285 + i * 42;
            const winRate = 74 + (i * 3) % 22;
            return (
              <ShopCard
                key={c.id || i}
                spec={c}
                revenue={revenue}
                sales={sales}
                winRate={winRate}
                copied={copiedId === c.id}
                onEquip={() => { sfx.ruleActivate(); onEquip(c); }}
                onRemix={() => { sfx.uiClick(); onRemix(c); }}
                onCopy={() => handleCopy(c)}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ShopCard({
  spec,
  revenue,
  sales,
  winRate,
  copied,
  onEquip,
  onRemix,
  onCopy,
}: {
  spec: CharacterSpec;
  revenue: string;
  sales: number;
  winRate: number;
  copied: boolean;
  onEquip: () => void;
  onRemix: () => void;
  onCopy: () => void;
}) {
  const arch = statArchetype(spec.stats);
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3.5 hover:border-cyan-500/40 transition group">
      <div className="flex items-start gap-3">
        <div
          className="w-12 h-12 rounded-lg flex-shrink-0 flex items-center justify-center"
          style={{ background: `radial-gradient(circle, ${spec.auraColor}40, transparent)`, border: `1px solid ${spec.auraColor}50` }}
        >
          <div className="w-6 h-6 rounded-md" style={{ background: spec.primaryColor, boxShadow: `0 0 10px ${spec.auraColor}` }} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between">
            <div className="font-bold text-sm text-slate-100 truncate">{spec.name}</div>
            <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
              ${revenue} / {sales} Sales
            </span>
          </div>
          <div className="text-[11px] text-slate-500">by {spec.creator} · <span className="text-cyan-400 font-semibold">{winRate}% Win Rate</span></div>
          <div className="flex flex-wrap gap-1 mt-1.5">
            <Tag>{HEAD_GEAR_LABELS[spec.headGear]}</Tag>
            <Tag>{BODY_ARMOR_LABELS[spec.bodyArmor]}</Tag>
            <Tag accent>{arch}</Tag>
          </div>
          <div className="text-[11px] text-slate-400 mt-1.5">
            ⚡{spec.stats.speed} ❤{spec.stats.health} ✦{spec.stats.power} · {ELEMENT_LABELS[spec.power.element].split(" — ")[0]}
          </div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5">
        <button
          onClick={onEquip}
          className="py-1.5 text-[11px] font-bold rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/25 flex items-center justify-center gap-1"
        >
          <Zap size={11} /> Equip
        </button>
        <button
          onClick={onRemix}
          className="py-1.5 text-[11px] font-bold rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 flex items-center justify-center gap-1"
        >
          <Sparkles size={11} /> Remix
        </button>
        <button
          onClick={onCopy}
          className="py-1.5 text-[11px] font-bold rounded-lg bg-white/5 text-slate-300 border border-white/10 hover:bg-white/10 flex items-center justify-center gap-1"
        >
          {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />} {copied ? "Copied" : "Link"}
        </button>
      </div>
    </div>
  );
}

function Tag({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span className={`px-1.5 py-0.5 text-[9px] rounded ${accent ? "bg-amber-500/15 text-amber-300" : "bg-white/5 text-slate-400"}`}>{children}</span>
  );
}
