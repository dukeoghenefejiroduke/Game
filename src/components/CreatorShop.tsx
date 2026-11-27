import { X, Zap } from "lucide-react";
import { ELEMENT_LABELS, HEAD_GEAR_LABELS, BODY_ARMOR_LABELS, statArchetype, type CharacterSpec } from "@/types/character";
import { sfx } from "@/game/audio";

interface Props {
  open: boolean;
  onClose: () => void;
  published: CharacterSpec[];
  onEquip: (spec: CharacterSpec) => void;
}

export default function CreatorShop({ open, onClose, published, onEquip }: Props) {
  if (!open) return null;
  const all = [...published];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl border border-cyan-500/30 bg-[#0a0e16] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 flex items-center justify-between p-4 border-b border-white/10 bg-[#0a0e16]/95 backdrop-blur z-10">
          <div>
            <h2 className="text-lg font-black tracking-tight text-cyan-300">CREATOR SHOP</h2>
            <p className="text-xs text-slate-400">1-Click equip — free demo builds</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/10 text-slate-400">
            <X size={18} />
          </button>
        </div>

        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {all.length === 0 && (
            <div className="col-span-full text-center py-10 text-slate-500 text-sm">
              No builds published yet. Publish one from the Character Lab to see it here.
            </div>
          )}
          {all.map((c) => (
            <ShopCard key={c.id} spec={c} onEquip={() => { sfx.ruleActivate(); onEquip(c); }} />
          ))}
        </div>
      </div>
    </div>
  );
}

function ShopCard({ spec, onEquip }: { spec: CharacterSpec; onEquip: () => void }) {
  const arch = statArchetype(spec.stats);
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 hover:border-cyan-500/40 transition group">
      <div className="flex items-start gap-3">
        <div
          className="w-12 h-12 rounded-lg flex-shrink-0 flex items-center justify-center"
          style={{ background: `radial-gradient(circle, ${spec.auraColor}40, transparent)`, border: `1px solid ${spec.auraColor}50` }}
        >
          <div className="w-6 h-6 rounded-md" style={{ background: spec.primaryColor, boxShadow: `0 0 10px ${spec.auraColor}` }} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-sm text-slate-100 truncate">{spec.name}</div>
          <div className="text-[11px] text-slate-500">by {spec.creator}</div>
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
      <button
        onClick={onEquip}
        className="mt-3 w-full py-2 text-xs font-bold rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/25 flex items-center justify-center gap-1.5"
      >
        <Zap size={12} /> Equip Build (Free Demo / 1-Click)
      </button>
    </div>
  );
}

function Tag({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return (
    <span className={`px-1.5 py-0.5 text-[9px] rounded ${accent ? "bg-amber-500/15 text-amber-300" : "bg-white/5 text-slate-400"}`}>{children}</span>
  );
}
