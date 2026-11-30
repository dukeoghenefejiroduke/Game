import { useEffect, useRef, useState } from "react";
import { ShoppingBag, Volume2, VolumeX, Crown, ChevronLeft, Gamepad2, RotateCcw, Trophy, Skull, ShieldCheck } from "lucide-react";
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
  onRemixBuild: (spec: CharacterSpec) => void;
}

const ROOMS = [
  { id: "colony-01", name: "Colony #01 — Neon Sector" },
  { id: "colony-02", name: "Colony #02 — Void District" },
  { id: "colony-03", name: "Colony #03 — Ember Core" },
];

const RULE_INFO: Record<WorldRule, { label: string; desc: string }> = {
  none: { label: "Standard Rules", desc: "Default physics" },
  lowgravity: { label: "ACTIVE RULE: LOW GRAVITY (0.35x Gravity)", desc: "3x jump, floaty knockback" },
  hyperspeed: { label: "ACTIVE RULE: HYPER SPEED (1.8x Speed)", desc: "2x movement for all" },
  overdrive: { label: "ACTIVE RULE: OVERDRIVE (2x DMG)", desc: "2x damage & giant explosions" },
  chaos: { label: "ACTIVE RULE: CHAOS ARENA (0.4x CD)", desc: "Halved cooldowns" },
};

interface CareerProfile {
  kills: number;
  rulesEnacted: number;
}

function loadProfile(): CareerProfile {
  try {
    const raw = localStorage.getItem("charaverse_profile");
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return { kills: 0, rulesEnacted: 0 };
}

function saveProfile(p: CareerProfile) {
  try {
    localStorage.setItem("charaverse_profile", JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

function getRank(kills: number, rules: number): string {
  if (kills >= 25 || rules >= 5) return "Architect";
  if (kills >= 10 || rules >= 3) return "Rule Breaker";
  if (kills >= 3 || rules >= 1) return "Awakened";
  return "Routine Citizen";
}

export default function ArenaStage({ spec, roomName, isColony, published, onBack, onPublishEquip, onRemixBuild }: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [hud, setHud] = useState<EngineHud | null>(null);
  const [banner, setBanner] = useState<{ rule: WorldRule; by: string } | null>(null);
  const [ruleReady, setRuleReady] = useState(false);
  const [ruleModal, setRuleModal] = useState(false);
  const [votingRule, setVotingRule] = useState<WorldRule | null>(null);
  const [voteProgress, setVoteProgress] = useState(0);
  const [shopOpen, setShopOpen] = useState(false);
  const [muted, setMutedState] = useState(isMuted());
  const [showControls, setShowControls] = useState(true);
  const [roomBrowser, setRoomBrowser] = useState(!isColony ? false : !roomName);
  const [activeRoom, setActiveRoom] = useState(roomName);
  const [defeat, setDefeat] = useState<string | null>(null);
  const [victory, setVictory] = useState<number | null>(null);
  const [profile, setProfile] = useState<CareerProfile>(loadProfile());

  const bestScore = Number(localStorage.getItem("charaverse_best_score") || 450);
  const rank = getRank(profile.kills, profile.rulesEnacted);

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
        onDefeat: (name) => {
          setDefeat(name);
          const p = loadProfile();
          p.kills += 1;
          saveProfile(p);
          setProfile(p);
        },
        onVictory: (score) => setVictory(score),
        onRuleBanner: (rule, by) => {
          setBanner({ rule, by });
          setTimeout(() => setBanner(null), 3500);
          const p = loadProfile();
          p.rulesEnacted += 1;
          saveProfile(p);
          setProfile(p);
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

  const startVoting = (r: WorldRule) => {
    setRuleModal(false);
    setVotingRule(r);
    setVoteProgress(0);
    sfx.ruleActivate();

    let prog = 0;
    const interval = setInterval(() => {
      prog += 25;
      setVoteProgress(prog);
      if (prog >= 100) {
        clearInterval(interval);
        setTimeout(() => {
          setVotingRule(null);
          engineRef.current?.proposeRule(r);
        }, 600);
      }
    }, 1000);
  };

  // mobile touch joystick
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
      <div className="absolute top-2 left-2 right-2 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none z-30">
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button onClick={onBack} className="p-1.5 rounded-lg bg-black/70 backdrop-blur border border-white/10 hover:bg-white/10">
            <ChevronLeft size={16} />
          </button>
          <div className="bg-black/70 backdrop-blur border border-white/10 rounded-lg px-2.5 py-1">
            <div className="text-[9px] text-cyan-400 uppercase tracking-wider font-orbitron">{isColony ? activeRoom.replace("colony-", "Colony #") : "Test Room"}</div>
            <div className="text-xs font-bold text-slate-100 truncate max-w-[80px] sm:max-w-none">{spec.name}</div>
            <div className="text-[9px] text-amber-400 font-orbitron flex items-center gap-1">
              <ShieldCheck size={10} /> {rank}
            </div>
          </div>
        </div>

        <div className="flex-1 max-w-[220px] sm:max-w-xs mx-1 pointer-events-auto">
          <div className="bg-black/70 backdrop-blur border border-white/10 rounded-lg px-2.5 py-1.5">
            <div className="flex items-center justify-between text-[9px] text-slate-400 mb-0.5">
              <span>HP</span>
              <span className="font-mono">Best: {bestScore}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mb-1">
              <div className="h-full bg-gradient-to-r from-rose-500 to-emerald-400 transition-all" style={{ width: `${hpPct}%` }} />
            </div>
            <div className="flex items-center justify-between text-[9px] text-slate-400">
              <span>ABILITY CD</span>
              <span className="font-mono text-cyan-400">{cdPct >= 100 ? "READY" : `${cdPct}%`}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          {isColony && (
            <button
              onClick={() => setShopOpen(true)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-black/70 backdrop-blur border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20 text-xs font-bold font-orbitron"
            >
              <ShoppingBag size={13} /> <span className="hidden sm:inline">Shop</span>
            </button>
          )}
          <button onClick={toggleMute} className="p-1.5 rounded-lg bg-black/70 backdrop-blur border border-white/10 hover:bg-white/10">
            {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
          <button
            onClick={() => setShowControls((v) => !v)}
            className={`p-1.5 rounded-lg backdrop-blur border ${showControls ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-300" : "bg-black/70 border-white/10 hover:bg-white/10"}`}
          >
            <Gamepad2 size={15} />
          </button>
        </div>
      </div>

      {/* Real-Time Telemetry & Rule Timer Readout in The Colony */}
      {isColony && hud && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 pointer-events-none z-30 text-center">
          {ruleReady || hud.rulePoints >= 100 ? (
            <button
              onClick={() => setRuleModal(true)}
              className="pointer-events-auto px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 text-black font-black text-xs font-orbitron animate-pulse shadow-lg shadow-amber-500/40"
            >
              <Crown size={13} className="inline mr-1 -mt-0.5" /> PROPOSE WORLD RULE — {hud.rulePoints}/100 PTS
            </button>
          ) : (
            <div className="px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur border border-white/10 text-xs flex items-center gap-3">
              <span>Rule Pts: <strong className="text-amber-300 font-mono">{hud.rulePoints}/100</strong></span>
              <span className="text-slate-500">|</span>
              <span className="font-mono text-cyan-300">🕒 {hud.clockTime}</span>
              <span className="text-slate-500">|</span>
              <span className="font-mono text-emerald-300">👥 {hud.activeFighters} Active</span>
              {hud.rule !== "none" && (
                <>
                  <span className="text-slate-500">|</span>
                  <span className="font-mono text-rose-400 animate-pulse">Rule Timer: {hud.ruleTimer}s</span>
                </>
              )}
            </div>
          )}
          {hud.killFeed.length > 0 && hud.killFeed[0].includes("+25") && (
            <div className="mt-1 text-[10px] font-bold text-emerald-400 animate-pulse bg-black/60 px-2 py-0.5 rounded backdrop-blur">
              {hud.killFeed[0]}
            </div>
          )}
        </div>
      )}

      {/* Active Rule banner */}
      {hud && hud.rule !== "none" && (
        <div className="absolute top-28 left-1/2 -translate-x-1/2 px-3 py-1 rounded-xl bg-black/70 backdrop-blur border border-amber-500/40 text-[11px] text-amber-300 font-bold font-orbitron z-30 text-center">
          {RULE_INFO[hud.rule].label} ({hud.ruleTimer}s)
        </div>
      )}

      {/* Combo text */}
      {hud && hud.comboText && (
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 pointer-events-none z-40 text-center animate-bounce">
          <div className="text-2xl sm:text-4xl font-black text-amber-400 tracking-wider font-orbitron drop-shadow-[0_0_15px_rgba(245,158,11,0.7)]">
            {hud.comboText}
          </div>
        </div>
      )}

      {/* Rule banner popup */}
      {banner && (
        <div className="absolute inset-x-0 top-1/3 flex justify-center pointer-events-none z-40">
          <div className="px-5 py-2.5 rounded-xl bg-black/90 backdrop-blur border border-amber-500/50 text-center shadow-2xl">
            <div className="text-lg sm:text-xl font-black text-amber-300 font-orbitron">WORLD RULE ENACTED</div>
            <div className="text-xs sm:text-sm text-slate-200 mt-0.5">{RULE_INFO[banner.rule].label}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Proposed by {banner.by}</div>
          </div>
        </div>
      )}

      {/* Live Rule Voting Modal Overlay */}
      {votingRule && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur p-4">
          <div className="w-full max-w-sm rounded-2xl border border-amber-500/60 bg-[#0a0e16] p-6 text-center shadow-2xl">
            <Crown size={38} className="mx-auto text-amber-400 mb-2 animate-bounce" />
            <div className="text-lg font-black text-amber-300 font-orbitron">WORLD RULE VOTE IN PROGRESS</div>
            <div className="text-xs text-slate-300 mt-1">{RULE_INFO[votingRule].label}</div>
            <div className="my-5">
              <div className="flex justify-between text-xs font-mono text-slate-400 mb-1.5">
                <span>APPROVE (Bots & Players)</span>
                <span className="text-emerald-400 font-bold">{voteProgress}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full bg-emerald-400 transition-all duration-500" style={{ width: `${voteProgress}%` }} />
              </div>
            </div>
            <div className="text-[11px] text-amber-400/80 animate-pulse font-orbitron">
              AI Colony bots casting votes...
            </div>
          </div>
        </div>
      )}

      {/* Leaderboard */}
      {isColony && hud && hud.leaderboard.length > 0 && (
        <div className="absolute top-16 right-2 w-44 bg-black/70 backdrop-blur border border-white/10 rounded-lg p-2 hidden sm:block z-30">
          <div className="text-[9px] text-slate-400 uppercase tracking-wider mb-1 px-1 font-orbitron">Leaderboard</div>
          {hud.leaderboard.map((l, i) => (
            <div key={i} className={`flex items-center justify-between text-xs px-1 py-0.5 rounded ${l.isPlayer ? "text-cyan-300 font-bold" : "text-slate-300"}`}>
              <span className="truncate">{i + 1}. {l.name}</span>
              <span className="font-mono">{l.score}</span>
            </div>
          ))}
        </div>
      )}

      {/* Restored Visible Mobile Joystick & Action Buttons */}
      {showControls && (
        <>
          <div
            ref={stickBaseRef}
            className="absolute bottom-6 left-6 w-28 h-28 rounded-full bg-white/10 border border-white/30 backdrop-blur touch-none z-30 relative flex items-center justify-center shadow-inner"
            onTouchStart={onStickStart}
            onTouchMove={onStickMove}
            onTouchEnd={onStickEnd}
          >
            <div className="w-12 h-12 rounded-full bg-cyan-400/50 border border-cyan-400 shadow-lg pointer-events-none flex items-center justify-center text-[10px] text-black font-bold font-orbitron">
              MOVE
            </div>
          </div>
          <div className="absolute bottom-6 right-6 flex flex-col gap-2.5 items-end touch-none z-35">
            <button
              className="w-15 h-15 rounded-full bg-cyan-500/30 border border-cyan-500/60 text-cyan-200 font-bold text-xs font-orbitron touch-none active:bg-cyan-500/60 shadow-xl flex items-center justify-center"
              onTouchStart={(e) => { e.preventDefault(); engineRef.current?.pressAttack(); }}
            >
              ATK
            </button>
            <div className="flex gap-2.5">
              <button
                className="w-14 h-14 rounded-full bg-amber-500/30 border border-amber-500/60 text-amber-200 font-bold text-xs font-orbitron touch-none active:bg-amber-500/60 shadow-xl flex items-center justify-center"
                onTouchStart={(e) => { e.preventDefault(); engineRef.current?.pressDash(); }}
              >
                DASH
              </button>
              <button
                className="w-14 h-14 rounded-full bg-emerald-500/30 border border-emerald-500/60 text-emerald-200 font-bold text-xs font-orbitron touch-none active:bg-emerald-500/60 shadow-xl flex items-center justify-center"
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
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur p-4">
          <div className="w-full max-w-md rounded-2xl border border-cyan-500/30 bg-[#0a0e16] p-5 shadow-2xl">
            <h2 className="text-lg font-black text-cyan-300 font-orbitron mb-1">CHOOSE COLONY SECTOR</h2>
            <p className="text-xs text-slate-400 mb-4">Battle AI bots and real players across the neon colony.</p>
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

      {/* Defeat Screen */}
      {defeat && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur p-4">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/40 bg-[#0a0e16] p-6 text-center shadow-2xl">
            <Skull size={40} className="mx-auto text-rose-500 mb-2 animate-pulse" />
            <div className="text-xl font-black text-rose-400 font-orbitron">YOU WERE ELIMINATED</div>
            <div className="text-xs text-slate-400 mt-1">Defeated by {defeat}</div>
            <div className="mt-6 flex gap-3">
              <button
                onClick={() => setDefeat(null)}
                className="flex-1 py-2.5 text-xs font-bold rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/40 hover:bg-rose-500/30 font-orbitron flex items-center justify-center gap-1.5"
              >
                <RotateCcw size={14} /> Retry (-10 Pts)
              </button>
              <button onClick={onBack} className="px-4 py-2.5 text-xs font-bold rounded-xl bg-white/5 text-slate-300 hover:bg-white/10 border border-white/10 font-orbitron">
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Victory Screen */}
      {victory !== null && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur p-4">
          <div className="w-full max-w-sm rounded-2xl border border-cyan-500/40 bg-[#0a0e16] p-6 text-center shadow-2xl">
            <Trophy size={44} className="mx-auto text-amber-400 mb-2 animate-bounce" />
            <div className="text-2xl font-black text-cyan-300 font-orbitron">GLITCH SHARD SECURED</div>
            <div className="text-sm font-mono text-amber-300 mt-1">Final Score: {victory} PTS</div>
            <div className="text-xs text-emerald-400 mt-0.5">High Score Saved!</div>
            <div className="mt-6">
              <button
                onClick={onBack}
                className="w-full py-3 text-xs font-bold rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30 font-orbitron"
              >
                Return to Menu
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rule Modal */}
      {ruleModal && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur p-4" onClick={() => setRuleModal(false)}>
          <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[#0a0e16] p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-lg font-black text-amber-300 font-orbitron mb-1">PROPOSE WORLD RULE (100 PTS)</h2>
            <p className="text-xs text-slate-400 mb-4">Trigger a live colony vote to mutate arena physics.</p>
            <div className="space-y-2">
              {(["lowgravity", "hyperspeed", "overdrive", "chaos"] as WorldRule[]).map((r) => (
                <button
                  key={r}
                  onClick={() => startVoting(r)}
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
      <CreatorShop open={shopOpen} onClose={() => setShopOpen(false)} published={[...SHOP_SEED, ...published]} onEquip={equip} onRemix={onRemixBuild} />
    </div>
  );
}
