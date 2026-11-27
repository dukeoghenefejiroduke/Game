import { useEffect, useRef, useState } from "react";
import { ShoppingBag, Volume2, VolumeX, Crown, ChevronLeft, Gamepad2 } from "lucide-react";
import { Engine, type EngineHud, type WorldRule } from "@/game/Engine";
import type { CharacterSpec } from "@/types/character";
import { SHOP_SEED } from "@/types/character";
import { isMuted, setMuted, sfx } from "@/game/audio";
import CreatorShop from "./CreatorShop";

interface Props {
  spec: CharacterSpec;
  roomName: string;
  isColony: boolean;
  published: CharacterSpec[];
  onBack: () => void;
  onPublishEquip: (spec: CharacterSpec) => void;
}

const ROOMS = [
  { id: "colony-01", name: "Colony #01 — Neon Sector" },
  { id: "colony-02", name: "Colony #02 — Void District" },
  { id: "colony-03", name: "Colony #03 — Ember Core" },
];

const RULE_INFO: Record<WorldRule, { label: string; desc: string }> = {
  none: { label: "Standard Rules", desc: "Default physics" },
  lowgravity: { label: "Low Gravity", desc: "3x jump, floaty knockback" },
  hyperspeed: { label: "Hyper Speed", desc: "2x movement for all" },
  overdrive: { label: "Overdrive Damage", desc: "2x damage & giant explosions" },
  chaos: { label: "Chaos Arena", desc: "Halved cooldowns" },
};

export default function ArenaStage({ spec, roomName, isColony, published, onBack, onPublishEquip }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [hud, setHud] = useState<EngineHud | null>(null);
  const [banner, setBanner] = useState<{ rule: WorldRule; by: string } | null>(null);
  const [ruleReady, setRuleReady] = useState(false);
  const [ruleModal, setRuleModal] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [muted, setMutedState] = useState(isMuted());
  const [showControls, setShowControls] = useState(false);
  const [roomBrowser, setRoomBrowser] = useState(!isColony ? false : !roomName);
  const [activeRoom, setActiveRoom] = useState(roomName);
  const [lastDefeat, setLastDefeat] = useState<string | null>(null);

  // build engine when room confirmed
  useEffect(() => {
    if (isColony && !activeRoom) return;
    if (!mountRef.current) return;
    const eng = new Engine(
      mountRef.current,
      spec,
      isColony ? activeRoom : "test",
      isColony,
      {
        onHud: (h) => setHud(h),
        onDefeat: (name) => setLastDefeat(name),
        onRuleBanner: (rule, by) => {
          setBanner({ rule, by });
          setTimeout(() => setBanner(null), 3500);
        },
        onRuleReady: (ready) => setRuleReady(ready),
      },
    );
    engineRef.current = eng;
    return () => {
      eng.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRoom, isColony]);

  const toggleMute = () => {
    const m = !muted;
    setMuted(m);
    setMutedState(m);
  };

  const equip = (s: CharacterSpec) => {
    engineRef.current?.equip(s);
    onPublishEquip(s);
    setShopOpen(false);
  };

  const proposeRule = (r: WorldRule) => {
    engineRef.current?.proposeRule(r);
    setRuleModal(false);
  };

  // mobile control handlers
  const moveStickRef = useRef<{ id: number | null; cx: number; cy: number }>({ id: null, cx: 0, cy: 0 });
  const stickBaseRef = useRef<HTMLDivElement>(null);

  const onStickStart = (e: React.TouchEvent) => {
    const t = e.touches[0];
    const rect = stickBaseRef.current?.getBoundingClientRect();
    if (!rect) return;
    moveStickRef.current = { id: t.identifier, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
  };
  const onStickMove = (e: React.TouchEvent) => {
    const ms = moveStickRef.current;
    if (ms.id === null) return;
    const t = Array.from(e.touches).find((tt) => tt.identifier === ms.id);
    if (!t) return;
    const dx = (t.clientX - ms.cx) / 45;
    const dy = (t.clientY - ms.cy) / 45;
    const cl = (v: number) => Math.max(-1, Math.min(1, v));
    engineRef.current?.setMoveInput(cl(dx), cl(dy));
  };
  const onStickEnd = () => {
    moveStickRef.current = { id: null, cx: 0, cy: 0 };
    engineRef.current?.setMoveInput(0, 0);
  };

  const cdPct = hud ? Math.round(hud.cooldown * 100) : 100;
  const hpPct = hud ? (hud.health / hud.maxHealth) * 100 : 100;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#05060a] text-slate-100 select-none">
      <div ref={mountRef} className="absolute inset-0" />

      {/* Top HUD */}
      <div className="absolute top-3 left-3 right-3 flex items-start justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-2 pointer-events-auto">
          <button onClick={onBack} className="p-2 rounded-lg bg-black/50 backdrop-blur border border-white/10 hover:bg-white/10">
            <ChevronLeft size={18} />
          </button>
          <div className="bg-black/50 backdrop-blur border border-white/10 rounded-lg px-3 py-1.5">
            <div className="text-[10px] text-slate-400 uppercase tracking-wider">{isColony ? activeRoom.replace("colony-", "Colony #") : "Test Room"}</div>
            <div className="text-xs font-bold text-cyan-300">{spec.name}</div>
          </div>
        </div>

        <div className="flex-1 max-w-xs mx-2 pointer-events-auto">
          <div className="bg-black/50 backdrop-blur border border-white/10 rounded-lg px-3 py-2">
            <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
              <span>HEALTH</span>
              <span className="font-mono">{hud?.health ?? spec.stats.health}/{hud?.maxHealth ?? 100}</span>
            </div>
            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-gradient-to-r from-rose-500 to-emerald-400 transition-all" style={{ width: `${hpPct}%` }} />
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-400 mt-2 mb-1">
              <span>ABILITY CD</span>
              <span className="font-mono">{cdPct >= 100 ? "READY" : `${cdPct}%`}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className={`h-full transition-all ${cdPct >= 100 ? "bg-cyan-400" : "bg-amber-400"}`} style={{ width: `${cdPct}%` }} />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          {isColony && (
            <button
              onClick={() => setShopOpen(true)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-black/50 backdrop-blur border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/15 text-xs font-bold"
            >
              <ShoppingBag size={14} /> Shop
            </button>
          )}
          <button onClick={toggleMute} className="p-2 rounded-lg bg-black/50 backdrop-blur border border-white/10 hover:bg-white/10">
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button
            onClick={() => { setShowControls((v) => !v); engineRef.current?.setKeyboardEnabled(true); }}
            className={`p-2 rounded-lg backdrop-blur border ${showControls ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-300" : "bg-black/50 border-white/10 hover:bg-white/10"}`}
          >
            <Gamepad2 size={16} />
          </button>
        </div>
      </div>

      {/* Rule points / propose banner */}
      {isColony && hud && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 pointer-events-none">
          {ruleReady || (hud.rulePoints >= 100 && hud.rulePoints > 0) ? (
            <button
              onClick={() => setRuleModal(true)}
              className="pointer-events-auto px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 text-black font-black text-sm animate-pulse shadow-lg shadow-amber-500/40"
            >
              <Crown size={14} className="inline mr-1.5 -mt-0.5" /> PROPOSE WORLD RULE — {hud.rulePoints} PTS
            </button>
          ) : (
            <div className="px-3 py-1.5 rounded-lg bg-black/50 backdrop-blur border border-white/10 text-xs">
              <span className="text-slate-400">Rule Points: </span>
              <span className="font-mono text-amber-300 font-bold">{hud.rulePoints}</span>
              <span className="text-slate-500"> / 100</span>
            </div>
          )}
        </div>
      )}

      {/* Current rule indicator */}
      {hud && hud.rule !== "none" && (
        <div className="absolute top-40 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-black/60 backdrop-blur border border-amber-500/40 text-[11px] text-amber-300 font-bold">
          ACTIVE RULE: {RULE_INFO[hud.rule].label}
        </div>
      )}

      {/* Rule banner */}
      {banner && (
        <div className="absolute inset-x-0 top-1/3 flex justify-center pointer-events-none z-40">
          <div className="px-6 py-3 rounded-xl bg-black/80 backdrop-blur border border-amber-500/50 text-center animate-[bannerPop_0.4s_ease-out]">
            <div className="text-2xl font-black text-amber-300">RULE CHANGED</div>
            <div className="text-sm text-slate-200">{RULE_INFO[banner.rule].label} — by {banner.by}</div>
            <div className="text-xs text-slate-400 mt-0.5">{RULE_INFO[banner.rule].desc}</div>
          </div>
        </div>
      )}

      {/* Defeat toast */}
      {lastDefeat && (
        <div className="absolute bottom-24 left-1/2 -translate-x-1/2 px-4 py-2 rounded-lg bg-black/70 backdrop-blur border border-emerald-500/40 text-xs text-emerald-300 animate-[fadeUp_1.6s_ease-out]">
          +25 Points — {lastDefeat} defeated
        </div>
      )}

      {/* Leaderboard */}
      {isColony && hud && hud.leaderboard.length > 0 && (
        <div className="absolute top-24 right-3 w-44 bg-black/50 backdrop-blur border border-white/10 rounded-lg p-2 hidden sm:block">
          <div className="text-[10px] text-slate-400 uppercase tracking-wider mb-1.5 px-1">Leaderboard</div>
          {hud.leaderboard.map((l, i) => (
            <div key={i} className={`flex items-center justify-between text-xs px-1 py-0.5 rounded ${l.isPlayer ? "text-cyan-300 font-bold" : "text-slate-300"}`}>
              <span className="truncate">{i + 1}. {l.name}</span>
              <span className="font-mono">{l.score}</span>
            </div>
          ))}
        </div>
      )}

      {/* Mobile touch controls */}
      {showControls && (
        <>
          {/* joystick */}
          <div
            ref={stickBaseRef}
            className="absolute bottom-6 left-6 w-28 h-28 rounded-full bg-white/5 border border-white/20 backdrop-blur touch-none"
            onTouchStart={onStickStart}
            onTouchMove={onStickMove}
            onTouchEnd={onStickEnd}
          >
            <div className="absolute inset-0 flex items-center justify-center text-[9px] text-slate-500">MOVE</div>
          </div>
          <div className="absolute bottom-6 right-6 flex flex-col gap-2 items-end touch-none">
            <button
              className="w-14 h-14 rounded-full bg-cyan-500/20 border border-cyan-500/50 text-cyan-300 font-bold text-xs touch-none active:bg-cyan-500/40"
              onTouchStart={(e) => { e.preventDefault(); engineRef.current?.pressAttack(); }}
            >
              ATK
            </button>
            <div className="flex gap-2">
              <button
                className="w-14 h-14 rounded-full bg-amber-500/20 border border-amber-500/50 text-amber-300 font-bold text-xs touch-none active:bg-amber-500/40"
                onTouchStart={(e) => { e.preventDefault(); engineRef.current?.pressDash(); }}
              >
                DASH
              </button>
              <button
                className="w-14 h-14 rounded-full bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-bold text-xs touch-none active:bg-emerald-500/40"
                onTouchStart={(e) => { e.preventDefault(); engineRef.current?.pressJump(); }}
              >
                JUMP
              </button>
            </div>
          </div>
        </>
      )}

      {/* Room browser */}
      {roomBrowser && isColony && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/80 backdrop-blur p-4">
          <div className="w-full max-w-md rounded-2xl border border-cyan-500/30 bg-[#0a0e16] p-5">
            <h2 className="text-lg font-black text-cyan-300 mb-1">DROP INTO A COLONY</h2>
            <p className="text-xs text-slate-400 mb-4">Open a room in two browser tabs to fight another real player live, plus 5 AI bots.</p>
            <div className="space-y-2">
              {ROOMS.map((r) => (
                <button
                  key={r.id}
                  onClick={() => { setActiveRoom(r.id); setRoomBrowser(false); sfx.whoosh(); }}
                  className="w-full text-left px-4 py-3 rounded-xl border border-white/10 hover:border-cyan-500/50 hover:bg-cyan-500/10 transition"
                >
                  <div className="text-sm font-bold text-slate-100">{r.name}</div>
                  <div className="text-[11px] text-slate-500">Click to drop in</div>
                </button>
              ))}
            </div>
            <button onClick={onBack} className="mt-4 w-full py-2 text-xs text-slate-400 hover:text-slate-200">Back</button>
          </div>
        </div>
      )}

      {/* Rule modal */}
      {ruleModal && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur p-4" onClick={() => setRuleModal(false)}>
          <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[#0a0e16] p-5" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-black text-amber-300 mb-1">PROPOSE WORLD RULE</h2>
            <p className="text-xs text-slate-400 mb-4">Spend 100 points to mutate physics for everyone in this arena.</p>
            <div className="space-y-2">
              {(["lowgravity", "hyperspeed", "overdrive", "chaos"] as WorldRule[]).map((r) => (
                <button
                  key={r}
                  onClick={() => proposeRule(r)}
                  className="w-full text-left px-4 py-3 rounded-xl border border-white/10 hover:border-amber-500/50 hover:bg-amber-500/10 transition"
                >
                  <div className="text-sm font-bold text-slate-100">{RULE_INFO[r].label}</div>
                  <div className="text-[11px] text-slate-500">{RULE_INFO[r].desc}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Shop */}
      <CreatorShop open={shopOpen} onClose={() => setShopOpen(false)} published={[...SHOP_SEED, ...published]} onEquip={equip} />

      <style>{`
        @keyframes bannerPop { 0%{opacity:0;transform:translateY(-10px) scale(0.95)} 100%{opacity:1;transform:translateY(0) scale(1)} }
        @keyframes fadeUp { 0%{opacity:0;transform:translate(-50%,10px)} 20%{opacity:1} 80%{opacity:1} 100%{opacity:0} }
      `}</style>
    </div>
  );
}
