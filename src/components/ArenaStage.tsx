import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import {
  ShoppingBag,
  Volume2,
  VolumeX,
  Crown,
  ChevronLeft,
  Gamepad2,
  RotateCcw,
  Trophy,
  Skull,
  ShieldCheck,
  Flame,
  Zap,
  Share2,
  Download,
  Users,
  WifiOff,
  RefreshCw,
  ArrowRight,
  Sliders,
  Globe2,
  Film,
  Grid3X3,
  Bug,
} from "lucide-react";
import { Engine, type ConnectionStatus, type EngineHud } from "@/game/Engine";
import type { CharacterSpec } from "@/types/character";
import { SHOP_SEED } from "@/types/character";
import { LIGHTING_PRESETS, SEED_RULES, type ModPack, type RuleCard, type RuleMod } from "@/types/mods";
import { isMuted, setMuted, sfx } from "@/game/audio";
import { getGuestProfile, getRank, getSessionId, saveGuestProfile } from "@/utils/guest";
import { usePWAInstall } from "@/hooks/usePWAInstall";
import { t, type LangCode } from "@/i18n/translations";
import ShareCardModal from "./ShareCardModal";
import RuleCardsOverlay from "./RuleCardsOverlay";
import DailyGridModal from "./DailyGridModal";

const CreatorShop = lazy(() => import("./CreatorShop"));

interface Props {
  spec: CharacterSpec;
  roomName: string;
  isColony: boolean;
  published: CharacterSpec[];
  publishedRules: RuleMod[];
  activeRule: RuleMod | null;
  lang?: LangCode;
  colorblindSafe?: boolean;
  isDailyRun?: boolean;
  onActiveRuleChange: (rule: RuleMod | null) => void;
  onBack: () => void;
  onEnterColonyFromTest?: () => void;
  onOpenWorkshop?: () => void;
  onPublishEquip: (spec: CharacterSpec) => void;
  onRemixBuild: (spec: CharacterSpec) => void;
  onRemixRule: (rule: RuleMod) => void;
  onRemixPack: (pack: ModPack) => void;
  onToast: (msg: string) => void;
}

interface RoomSummary {
  id: string;
  name: string;
  humans: number;
  bots: number;
  maxPlayers: number;
  activeRule: string | null;
}

const OFFLINE_FALLBACK_CARDS: RuleCard[] = [
  {
    id: "card-offline-1",
    name: "Glass Striker",
    rarity: "rare",
    buff: { stat: "damage", pct: 35 },
    drawback: { stat: "health", pct: 20 },
    netScore: 8,
  },
  {
    id: "card-offline-2",
    name: "Turbo Frame",
    rarity: "common",
    buff: { stat: "speed", pct: 25 },
    drawback: { stat: "damage", pct: 15 },
    netScore: 5,
  },
  {
    id: "card-offline-3",
    name: "Bubble Reactor",
    rarity: "epic",
    buff: { stat: "domeCharge", pct: 40 },
    drawback: { stat: "jump", pct: 20 },
    netScore: 10,
  },
];

export default function ArenaStage({
  spec,
  roomName,
  isColony,
  published,
  publishedRules,
  activeRule,
  lang = "en",
  colorblindSafe = false,
  isDailyRun = false,
  onActiveRuleChange,
  onBack,
  onEnterColonyFromTest,
  onOpenWorkshop,
  onPublishEquip,
  onRemixBuild,
  onRemixRule,
  onRemixPack,
  onToast,
}: Props) {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const matchStartRef = useRef<number>(Date.now());
  const [hud, setHud] = useState<EngineHud | null>(null);
  const [banner, setBanner] = useState<{ ruleName: string; by: string; ruleMod?: RuleMod } | null>(null);
  const [ruleReady, setRuleReady] = useState(false);
  const [ruleModal, setRuleModal] = useState(false);
  const [availableRules, setAvailableRules] = useState<RuleMod[]>(SEED_RULES);
  const [loadingRules, setLoadingRules] = useState(false);
  const [votingRule, setVotingRule] = useState<RuleMod | null>(null);
  const [voteProgress, setVoteProgress] = useState(0);
  const [shopOpen, setShopOpen] = useState(false);
  const [muted, setMutedState] = useState(isMuted());
  const [showControls, setShowControls] = useState(true);
  const [roomBrowser, setRoomBrowser] = useState(!isColony ? false : !roomName);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);
  const [activeRoom, setActiveRoom] = useState(roomName);
  const [defeat, setDefeat] = useState<string | null>(null);
  const [victory, setVictory] = useState<number | null>(null);
  const [chaosMode, setChaosMode] = useState(false);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>("connected");
  const [guest, setGuest] = useState(() => getGuestProfile());
  const [dailyRuleId, setDailyRuleId] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [showIOSInstall, setShowIOSInstall] = useState(false);
  const [thumbOffset, setThumbOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Rule Cards & Daily Grid + Highlight Clip state
  const [cardChoices, setCardChoices] = useState<RuleCard[]>([]);
  const [cardWave, setCardWave] = useState(1);
  const [matchKills, setMatchKills] = useState(0);
  const [domeUses, setDomeUses] = useState(0);
  const [cardsPicked, setCardsPicked] = useState(0);
  const [dailyGridOpen, setDailyGridOpen] = useState(false);
  const [clipBlob, setClipBlob] = useState<Blob | null>(null);
  const [clipReason, setClipReason] = useState<string | null>(null);
  const [debugOpen, setDebugOpen] = useState(false);

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const dailyRuleIdRef = useRef<string | null>(null);
  dailyRuleIdRef.current = dailyRuleId;

  useEffect(() => {
    setActiveRoom(roomName);
    if (isColony && !roomName) setRoomBrowser(true);
  }, [roomName, isColony]);

  useEffect(() => {
    engineRef.current?.setEquippedRule(activeRule);
  }, [activeRule]);

  useEffect(() => {
    fetch("/api/daily-rule")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.rule?.id) setDailyRuleId(d.rule.id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F9") {
        e.preventDefault();
        setDebugOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!roomBrowser || !isColony) return;
    setLoadingRooms(true);
    fetch("/api/rooms")
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (Array.isArray(list) && list.length > 0) {
          setRooms(list);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingRooms(false));
  }, [roomBrowser, isColony]);

  useEffect(() => {
    if (!ruleModal) return;
    setLoadingRules(true);
    fetch("/api/rules")
      .then((r) => (r.ok ? r.json() : []))
      .then((list: RuleMod[]) => {
        const map = new Map<string, RuleMod>();
        for (const r of [...(Array.isArray(list) ? list : []), ...publishedRules, ...SEED_RULES]) {
          if (r && r.id && !map.has(r.id)) map.set(r.id, r);
        }
        setAvailableRules(Array.from(map.values()));
      })
      .catch(() => {
        const map = new Map<string, RuleMod>();
        for (const r of [...publishedRules, ...SEED_RULES]) {
          if (!map.has(r.id)) map.set(r.id, r);
        }
        setAvailableRules(Array.from(map.values()));
      })
      .finally(() => setLoadingRules(false));
  }, [ruleModal, publishedRules]);

  const handleWaveComplete = useCallback(async (wave: number) => {
    setCardWave(wave);
    try {
      const res = await fetch("/api/cards/draw", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify({ sessionId: getSessionId() }),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.cards) && data.cards.length === 3) {
          setCardChoices(data.cards);
          return;
        }
      }
    } catch {
      /* fallback below */
    }
    setCardChoices(OFFLINE_FALLBACK_CARDS);
  }, []);

  const handlePickCard = useCallback((card: RuleCard) => {
    setCardChoices([]);
    setCardsPicked((c) => c + 1);
    engineRef.current?.applyRuleCard(card);
    fetch("/api/cards/pick", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
      body: JSON.stringify({ cardId: card.id, sessionId: getSessionId() }),
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (isColony && !activeRoom) return;
    if (!mountRef.current) return;
    matchStartRef.current = Date.now();
    setMatchKills(0);
    setDomeUses(0);
    setCardsPicked(0);

    const eng = new Engine(
      mountRef.current,
      spec,
      isColony ? activeRoom : "test",
      isColony,
      {
        onHud: (h) => setHud(h),
        onKill: (_targetName, ruleId) => {
          setMatchKills((k) => k + 1);
          const p = getGuestProfile();
          p.kills += 1;
          saveGuestProfile(p);
          setGuest({ ...p });
          if (dailyRuleIdRef.current && ruleId === dailyRuleIdRef.current) {
            fetch("/api/daily-rule/score", {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
              body: JSON.stringify({ ruleId, playerId: p.id, name: p.name, kills: 1 }),
            }).catch(() => {});
          }
        },
        onDefeat: (name) => {
          setDefeat(name);
          const p = getGuestProfile();
          p.matchesCompleted += 1;
          saveGuestProfile(p);
          setGuest({ ...p });
        },
        onVictory: (score) => {
          setVictory(score);
          const p = getGuestProfile();
          p.matchesCompleted += 1;
          p.bestScore = Math.max(p.bestScore || 0, score);
          saveGuestProfile(p);
          setGuest({ ...p });
        },
        onRuleBanner: (ruleName, by, ruleMod) => {
          setBanner({ ruleName, by, ruleMod });
          setTimeout(() => setBanner(null), 3500);
          if (ruleMod) onActiveRuleChange(ruleMod);
          const p = getGuestProfile();
          p.rulesEnacted += 1;
          saveGuestProfile(p);
          setGuest({ ...p });
        },
        onRuleReady: (ready) => setRuleReady(ready),
        onConnectionChange: (st) => setConnStatus(st),
        onWaveComplete: (wave) => {
          void handleWaveComplete(wave);
        },
        onHighlightClip: (blob, reason) => {
          setClipBlob(blob);
          setClipReason(reason);
          onToast(`${t("highlightReady", lang)} (${reason})`);
        },
      },
      activeRule,
      chaosMode,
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

  const triggerDome = () => {
    if (!hud || hud.domeCharge < 100) return;
    setDomeUses((d) => d + 1);
    engineRef.current?.activateDome();
  };

  const equip = (s: CharacterSpec) => {
    engineRef.current?.equip(s);
    onPublishEquip(s);
    setShopOpen(false);
  };

  const handleToggleChaos = () => {
    const next = !chaosMode;
    setChaosMode(next);
    engineRef.current?.setChaosMode(next);
    sfx.uiClick();
    onToast(next ? "Chaos Mode ON — random top rule every 60s!" : "Chaos Mode paused.");
  };

  const handleQuickJoin = async () => {
    sfx.whoosh();
    try {
      const res = await fetch("/api/rooms/quick-join", {
        method: "POST",
        headers: { "x-session-id": getSessionId() },
      });
      const data = await res.json();
      if (data?.id) {
        setActiveRoom(data.id);
        setRoomBrowser(false);
        return;
      }
    } catch {
      /* fallback */
    }
    setActiveRoom("colony-01");
    setRoomBrowser(false);
  };

  const startVoting = (ruleMod: RuleMod) => {
    setRuleModal(false);
    setVotingRule(ruleMod);
    setVoteProgress(0);
    sfx.ruleActivate();

    fetch(`/api/rules/${encodeURIComponent(ruleMod.id)}/vote`, {
      method: "POST",
      headers: { "x-session-id": getSessionId() },
    }).catch(() => {});

    let prog = 0;
    const interval = setInterval(() => {
      prog += 25;
      setVoteProgress(prog);
      if (prog >= 100) {
        clearInterval(interval);
        setTimeout(() => {
          setVotingRule(null);
          engineRef.current?.proposeRule("custom", ruleMod);
        }, 500);
      }
    }, 650);
  };

  // Mobile touch joystick with visual thumb tracking
  const moveStickRef = useRef<{ id: number | null; cx: number; cy: number }>({ id: null, cx: 0, cy: 0 });
  const stickBaseRef = useRef<HTMLDivElement>(null);

  const onStickStart = (e: React.TouchEvent) => {
    const tTouch = e.touches[0];
    const rect = stickBaseRef.current?.getBoundingClientRect();
    if (!rect || !tTouch) return;
    moveStickRef.current = { id: tTouch.identifier, cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 };
  };
  const onStickMove = (e: React.TouchEvent) => {
    const ms = moveStickRef.current;
    if (ms.id === null) return;
    const tTouch = Array.from(e.touches).find((tt) => tt.identifier === ms.id);
    if (!tTouch) return;
    const rawDx = tTouch.clientX - ms.cx;
    const rawDy = tTouch.clientY - ms.cy;
    const dist = Math.hypot(rawDx, rawDy);
    const maxR = 36;
    const clampedR = Math.min(dist, maxR);
    const angle = Math.atan2(rawDy, rawDx);
    const vx = dist > 0 ? Math.cos(angle) * clampedR : 0;
    const vy = dist > 0 ? Math.sin(angle) * clampedR : 0;
    setThumbOffset({ x: vx, y: vy });
    engineRef.current?.setMoveInput(vx / maxR, vy / maxR);
  };
  const onStickEnd = () => {
    moveStickRef.current = { id: null, cx: 0, cy: 0 };
    setThumbOffset({ x: 0, y: 0 });
    engineRef.current?.setMoveInput(0, 0);
  };

  const cdPct = hud ? Math.round(hud.cooldown * 100) : 100;
  const hpPct = hud ? (hud.health / Math.max(1, hud.maxHealth)) * 100 : 100;
  const domePct = hud ? Math.round(hud.domeCharge) : 0;
  const rank = getRank(guest.kills, guest.rulesEnacted);
  const canPromptInstall = guest.matchesCompleted >= 1 && !isInstalled && (isInstallable || isIOS);
  const isPlayingDaily = isDailyRun || (Boolean(dailyRuleId) && activeRule?.id === dailyRuleId);
  const survivalSec = Math.max(1, Math.round((Date.now() - matchStartRef.current) / 1000));

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#05060a] text-slate-100 select-none">
      <div ref={mountRef} className="absolute inset-0" />

      {/* Rule Dome Screen-Edge Tint */}
      {hud?.insideDome && (
        <div
          className="pointer-events-none absolute inset-0 z-20 transition-opacity"
          style={{ boxShadow: `inset 0 0 72px ${hud.insideDome.color}77` }}
        >
          <div
            className="absolute top-28 sm:top-24 left-1/2 -translate-x-1/2 px-3 py-1 rounded-lg bg-black/85 border text-[11px] font-bold font-orbitron whitespace-nowrap"
            style={{ borderColor: hud.insideDome.color, color: hud.insideDome.color }}
          >
            {t("insideDome", lang)}: {hud.insideDome.name} ({hud.insideDome.remainingSec}s)
          </div>
        </div>
      )}

      {/* Top HUD */}
      <div className="absolute top-2 left-2 right-2 flex flex-wrap items-center justify-between gap-1.5 pointer-events-none z-30">
        <div className="flex items-center gap-1.5 pointer-events-auto">
          <button
            onClick={onBack}
            aria-label="Back to hub"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-black/80 backdrop-blur border border-white/15 active:bg-white/15"
          >
            <ChevronLeft size={18} />
          </button>
          <div className="bg-black/80 backdrop-blur border border-white/10 rounded-xl px-2.5 py-1">
            <div className="text-[10px] text-cyan-300 uppercase tracking-wider font-orbitron">
              {isColony ? activeRoom.replace("colony-", "Colony #") : "Tutorial Arena"}
            </div>
            <div className="text-xs font-bold text-slate-100 truncate max-w-[90px] sm:max-w-none">{spec.name}</div>
            <div className="text-[10px] text-amber-300 font-orbitron flex items-center gap-1">
              <ShieldCheck size={10} /> {rank}
            </div>
          </div>
        </div>

        <div className="flex-1 max-w-[220px] sm:max-w-xs mx-1 pointer-events-auto">
          <div className="bg-black/80 backdrop-blur border border-white/10 rounded-xl px-2.5 py-1.5 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>HP</span>
              <span className="font-mono">Best: {guest.bestScore || 0}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-gradient-to-r from-rose-500 to-emerald-400 transition-all" style={{ width: `${hpPct}%` }} />
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>
                ABL <strong className="font-mono text-cyan-300">{cdPct >= 100 ? "OK" : `${cdPct}%`}</strong>
              </span>
              <span>
                {t("domeCharging", lang)}{" "}
                <strong className={`font-mono ${domePct >= 100 ? "text-amber-300" : "text-sky-300"}`}>
                  {domePct}%
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 pointer-events-auto">
          {!isColony && onEnterColonyFromTest && (
            <button
              onClick={onEnterColonyFromTest}
              className="min-h-[44px] flex items-center gap-1 px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-400 text-black font-black text-xs font-orbitron shadow-lg shadow-cyan-500/30 active:scale-95"
            >
              Colony <ArrowRight size={14} />
            </button>
          )}
          {!isColony && onOpenWorkshop && (
            <button
              onClick={onOpenWorkshop}
              className="min-h-[44px] flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-black/80 backdrop-blur border border-amber-500/35 text-amber-300 text-xs font-bold font-orbitron"
            >
              <Sliders size={14} /> <span className="hidden sm:inline">{t("navWorkshop", lang)}</span>
            </button>
          )}
          {isColony && (
            <>
              {(isPlayingDaily || clipBlob !== null) && (
                <button
                  onClick={() => setDailyGridOpen(true)}
                  className="min-h-[44px] flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-black/80 backdrop-blur border border-emerald-400/40 text-emerald-300 text-xs font-bold font-orbitron"
                >
                  {clipBlob ? <Film size={14} /> : <Grid3X3 size={14} />}
                  <span className="hidden sm:inline">{t("finishDailyRun", lang)}</span>
                </button>
              )}
              <button
                onClick={handleToggleChaos}
                className={`min-h-[44px] flex items-center gap-1 px-2.5 py-1.5 rounded-xl backdrop-blur border text-xs font-bold font-orbitron transition ${
                  chaosMode
                    ? "bg-rose-500/30 border-rose-400 text-rose-200 shadow-lg shadow-rose-500/20"
                    : "bg-black/80 border-white/15 text-slate-300"
                }`}
              >
                <Flame size={14} className={chaosMode ? "text-amber-300 animate-pulse" : ""} />
                <span className="hidden sm:inline">{chaosMode ? `Chaos ${hud?.chaosCountdown ?? 60}s` : "Chaos"}</span>
              </button>
              <button
                onClick={() => setShopOpen(true)}
                className="min-h-[44px] flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-black/80 backdrop-blur border border-cyan-500/30 text-cyan-300 hover:bg-cyan-500/20 text-xs font-bold font-orbitron"
              >
                <ShoppingBag size={14} /> <span className="hidden sm:inline">{t("navShop", lang)}</span>
              </button>
            </>
          )}
          <button
            onClick={() => setDebugOpen((v) => !v)}
            aria-label="Toggle combat debug overlay"
            title="Combat Debug [F9]"
            className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl backdrop-blur border ${
              debugOpen ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-300" : "bg-black/80 border-white/10 text-slate-300"
            }`}
          >
            <Bug size={16} />
          </button>
          <button
            onClick={toggleMute}
            aria-label="Toggle audio"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-black/80 backdrop-blur border border-white/10"
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <button
            onClick={() => setShowControls((v) => !v)}
            aria-label="Toggle touch controls"
            className={`min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl backdrop-blur border ${
              showControls ? "bg-cyan-500/20 border-cyan-500/50 text-cyan-300" : "bg-black/80 border-white/10"
            }`}
          >
            <Gamepad2 size={16} />
          </button>
        </div>
      </div>

      {/* Combat Debug Overlay (Toggle via Bug button or F9) */}
      {debugOpen && (
        <div
          className="absolute top-16 left-2 z-30 pointer-events-none w-[285px] sm:w-[325px] rounded-xl bg-black/85 backdrop-blur border border-emerald-400/40 p-2.5 text-[11px] font-mono text-slate-200 shadow-2xl space-y-1"
          data-testid="combat-debug-overlay"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-1">
            <span className="font-bold text-emerald-300 font-orbitron">COMBAT DEBUG [F9]</span>
            <span className="text-[10px] text-slate-400">0.4s i-frame · 35% cap</span>
          </div>
          {!hud?.lastHitDebug ? (
            <div className="text-slate-400 text-[10px] py-1">
              Land or take a hit to inspect server damage math.
            </div>
          ) : (
            <div className="space-y-0.5 leading-snug">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Source:</span>
                <span className="text-cyan-300 font-bold truncate">
                  {hud.lastHitDebug.source.toUpperCase()} ({hud.lastHitDebug.attackerName} → {hud.lastHitDebug.targetName})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Base DMG:</span>
                <span className="text-white font-bold">{hud.lastHitDebug.baseDamage}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Multipliers:</span>
                <span className="text-amber-300 text-right">
                  R {hud.lastHitDebug.multipliers.rule}× · C {hud.lastHitDebug.multipliers.card}× · Cb {hud.lastHitDebug.multipliers.combo}× · D {hud.lastHitDebug.multipliers.dome}×
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Combined:</span>
                <span className="text-sky-300">
                  {hud.lastHitDebug.multipliers.clampedCombined}×
                  {hud.lastHitDebug.multipliers.rawCombined > hud.lastHitDebug.multipliers.clampedCombined
                    ? ` (raw ${hud.lastHitDebug.multipliers.rawCombined}× → 2.5× cap)`
                    : ""}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Final DMG:</span>
                <span className="text-rose-300 font-bold">
                  {hud.lastHitDebug.finalDamage}
                  {hud.lastHitDebug.cappedBy === "35pct_cap"
                    ? " [35% HP CAP]"
                    : hud.lastHitDebug.cappedBy === "per_sec_cap"
                      ? " [DPS CAP]"
                      : ""}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Target HP:</span>
                <span className="text-emerald-300 font-bold">
                  {hud.lastHitDebug.hpBefore} → {hud.lastHitDebug.hpAfter} / {hud.lastHitDebug.targetMaxHp}
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tutorial quick hint */}
      {!isColony && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-30 pointer-events-none">
          <div className="px-3 py-1 rounded-lg bg-black/80 border border-cyan-500/30 text-xs text-cyan-200 font-orbitron whitespace-nowrap">
            Test moves on dummies, then tap <strong className="text-emerald-300">Colony</strong>!
          </div>
        </div>
      )}

      {/* Real-Time Telemetry, Ping & Rule Timer Readout in The Colony */}
      {isColony && hud && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 pointer-events-none z-30 text-center max-w-[95vw]">
          {ruleReady || hud.rulePoints >= 100 ? (
            <button
              onClick={() => setRuleModal(true)}
              className="pointer-events-auto min-h-[44px] px-4 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 text-black font-black text-xs font-orbitron animate-pulse shadow-lg shadow-amber-500/40"
            >
              <Crown size={14} className="inline mr-1 -mt-0.5" /> PROPOSE WORLD RULE — {hud.rulePoints}/100 PTS
            </button>
          ) : (
            <div className="px-2.5 py-1 rounded-lg bg-black/80 backdrop-blur border border-white/10 text-[11px] flex flex-wrap items-center justify-center gap-2 tabular-nums">
              <span>
                Pts: <strong className="text-amber-300 font-mono">{hud.rulePoints}/100</strong>
              </span>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-cyan-300">{hud.clockTime}</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-emerald-300">
                {hud.activeFighters} ({hud.humanCount}P/{hud.botCount}B)
              </span>
              <span className="hidden sm:inline text-slate-600">·</span>
              <span className="hidden sm:inline font-mono text-slate-300">
                {hud.fps} FPS · {hud.pingMs > 0 ? `${hud.pingMs}ms` : `${hud.quality.toUpperCase()}`}
              </span>
              {hud.rule !== "none" && hud.ruleTimer < 900 && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="font-mono text-rose-300 animate-pulse">{hud.ruleTimer}s</span>
                </>
              )}
            </div>
          )}

          {connStatus !== "connected" && (
            <div className="mt-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-[11px] text-amber-200 font-semibold">
              {connStatus === "reconnecting" ? <RefreshCw size={10} className="animate-spin" /> : <WifiOff size={10} />}
              {connStatus === "reconnecting" ? "Reconnecting to Colony..." : "Offline Arena Mode"}
            </div>
          )}

          {hud.killFeed.length > 0 && (
            <div className="mt-1 text-[11px] font-semibold text-emerald-300 bg-black/75 px-2.5 py-0.5 rounded backdrop-blur inline-block">
              {hud.killFeed[0]}
            </div>
          )}
        </div>
      )}

      {/* Active Rule banner */}
      {hud && hud.rule !== "none" && !hud.insideDome && (
        <div className="absolute top-28 left-1/2 -translate-x-1/2 px-3 py-1 rounded-xl bg-black/80 backdrop-blur border border-amber-500/40 text-[11px] text-amber-300 font-bold font-orbitron z-30 text-center max-w-[90vw] truncate">
          ACTIVE: {hud.activeRuleName} {hud.ruleTimer < 900 ? `(${hud.ruleTimer}s)` : "(LOCKED)"}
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
        <div className="absolute inset-x-0 top-1/3 flex justify-center pointer-events-none z-40 px-4">
          <div className="px-5 py-3 rounded-2xl bg-black/90 backdrop-blur border border-amber-500/50 text-center shadow-2xl max-w-sm">
            <div className="text-base sm:text-lg font-black text-amber-300 font-orbitron">WORLD RULE ENACTED</div>
            <div className="text-xs sm:text-sm text-slate-100 font-bold mt-0.5">{banner.ruleName}</div>
            <div className="text-[11px] text-slate-300 mt-0.5">Proposed by {banner.by}</div>
          </div>
        </div>
      )}

      {/* Live Rule Voting Modal Overlay */}
      {votingRule && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur p-4">
          <div className="w-full max-w-sm rounded-2xl border border-amber-500/60 bg-[#0a0e16] p-6 text-center shadow-2xl">
            <Crown size={38} className="mx-auto text-amber-400 mb-2 animate-bounce" />
            <div className="text-lg font-black text-amber-300 font-orbitron">WORLD RULE VOTE</div>
            <div className="text-sm font-bold text-slate-100 mt-1">{votingRule.name}</div>
            <div className="inline-flex items-center gap-1 mt-1 text-[11px] text-emerald-300">
              <ShieldCheck size={12} /> Sandbox-Verified: cannot break the game
            </div>
            <div className="my-5">
              <div className="flex justify-between text-xs font-mono text-slate-300 mb-1.5">
                <span>COLONY APPROVAL</span>
                <span className="text-emerald-400 font-bold">{voteProgress}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full bg-emerald-400 transition-all duration-500" style={{ width: `${voteProgress}%` }} />
              </div>
            </div>
            <div className="text-[11px] text-amber-300 animate-pulse font-orbitron">
              Colony fighters casting votes...
            </div>
          </div>
        </div>
      )}

      {/* Leaderboard */}
      {isColony && hud && hud.leaderboard.length > 0 && (
        <div className="absolute top-16 right-2 w-44 bg-black/80 backdrop-blur border border-white/10 rounded-xl p-2 hidden md:block z-30">
          <div className="text-[10px] text-slate-300 uppercase tracking-wider mb-1 px-1 font-orbitron">Leaderboard</div>
          {hud.leaderboard.map((l, i) => (
            <div
              key={i}
              className={`flex items-center justify-between text-xs px-1 py-0.5 rounded ${
                l.isPlayer ? "text-cyan-300 font-bold" : "text-slate-300"
              }`}
            >
              <span className="truncate">
                {i + 1}. {l.name}
              </span>
              <span className="font-mono">{l.score}</span>
            </div>
          ))}
        </div>
      )}

      {/* Desktop DOME / Card Indicator (even when touch controls are hidden) */}
      {!showControls && (
        <div className="absolute bottom-5 right-5 z-30 flex items-center gap-2">
          <button
            onClick={triggerDome}
            disabled={domePct < 100}
            className={`min-h-[48px] px-4 rounded-xl font-black text-xs font-orbitron border transition ${
              domePct >= 100
                ? "bg-amber-400 text-black border-amber-200 shadow-lg shadow-amber-500/40 animate-pulse"
                : "bg-black/80 text-slate-300 border-white/15 opacity-80"
            }`}
          >
            {domePct >= 100 ? `${t("domeReady", lang)} [Q]` : `${t("dome", lang)} ${domePct}%`}
          </button>
        </div>
      )}

      {/* Visible Mobile Joystick & Action Buttons */}
      {showControls && (
        <>
          <div
            ref={stickBaseRef}
            className="absolute bottom-6 left-5 w-24 h-24 sm:w-28 sm:h-28 rounded-full bg-white/10 border border-white/25 backdrop-blur touch-none z-30 flex items-center justify-center shadow-inner"
            onTouchStart={onStickStart}
            onTouchMove={onStickMove}
            onTouchEnd={onStickEnd}
            onTouchCancel={onStickEnd}
          >
            <div
              className="w-11 h-11 rounded-full bg-cyan-400/70 border-2 border-cyan-200 shadow-lg pointer-events-none flex items-center justify-center text-[9px] text-black font-black font-orbitron transition-transform duration-75"
              style={{ transform: `translate(${thumbOffset.x}px, ${thumbOffset.y}px)` }}
            >
              MOVE
            </div>
          </div>

          <div className="absolute bottom-6 right-5 flex flex-col gap-2.5 items-end touch-none z-30">
            <div className="flex items-center gap-2.5">
              <button
                onTouchStart={(e) => {
                  e.preventDefault();
                  triggerDome();
                }}
                onClick={triggerDome}
                disabled={domePct < 100}
                aria-label={t("dome", lang)}
                className={`w-14 h-14 rounded-full border-2 font-black text-[10px] font-orbitron touch-none shadow-xl flex flex-col items-center justify-center leading-tight transition ${
                  domePct >= 100
                    ? "bg-amber-400/90 border-amber-200 text-black animate-pulse shadow-amber-500/40"
                    : "bg-black/75 border-white/25 text-slate-300"
                }`}
              >
                <span>{t("dome", lang)}</span>
                <span className="font-mono text-[9px]">{domePct}%</span>
              </button>
              <button
                className="w-16 h-16 rounded-full bg-cyan-500/40 border-2 border-cyan-300/80 text-white font-black text-xs font-orbitron touch-none active:bg-cyan-500/70 shadow-xl flex items-center justify-center"
                onTouchStart={(e) => {
                  e.preventDefault();
                  engineRef.current?.pressAttack();
                }}
                onClick={() => engineRef.current?.pressAttack()}
              >
                ATK
              </button>
            </div>
            <div className="flex gap-2.5">
              <button
                className="w-14 h-14 rounded-full bg-amber-500/35 border-2 border-amber-400/70 text-amber-100 font-black text-xs font-orbitron touch-none active:bg-amber-500/70 shadow-xl flex items-center justify-center"
                onTouchStart={(e) => {
                  e.preventDefault();
                  engineRef.current?.pressDash();
                }}
                onClick={() => engineRef.current?.pressDash()}
              >
                DASH
              </button>
              <button
                className="w-14 h-14 rounded-full bg-emerald-500/35 border-2 border-emerald-400/70 text-emerald-100 font-black text-xs font-orbitron touch-none active:bg-emerald-500/70 shadow-xl flex items-center justify-center"
                onTouchStart={(e) => {
                  e.preventDefault();
                  engineRef.current?.pressJump();
                }}
                onClick={() => engineRef.current?.pressJump()}
              >
                JUMP
              </button>
            </div>
          </div>
        </>
      )}

      {/* Rule Cards Wave Draft Overlay */}
      <RuleCardsOverlay
        cards={cardChoices}
        waveNumber={cardWave}
        lang={lang}
        colorblindSafe={colorblindSafe}
        onPick={handlePickCard}
      />

      {/* Always-Alive Room Browser */}
      {roomBrowser && isColony && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur p-4">
          <div className="w-full max-w-md rounded-2xl border border-cyan-500/30 bg-[#0a0e16] p-5 shadow-2xl max-h-[88vh] overflow-y-auto">
            <h2 className="text-lg font-black text-cyan-300 font-orbitron mb-1">CHOOSE COLONY SECTOR</h2>
            <p className="text-xs text-slate-300 mb-2">
              Max 12 fighters per room. Empty slots auto-fill with AI bots so every sector is live.
            </p>
            <div className="flex items-center justify-between gap-2 text-xs text-cyan-300 mb-3">
              <span className="flex items-center gap-1.5">
                <Globe2 size={13} /> {t("regionLobbyNote", lang)}
              </span>
              {hud && hud.pingMs > 0 && (
                <span className="font-mono text-emerald-300">
                  {t("pingLabel", lang)}: {hud.pingMs}ms
                </span>
              )}
            </div>

            <button
              onClick={handleQuickJoin}
              className="w-full min-h-[48px] mb-4 py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-400 text-black font-black text-xs font-orbitron flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/25 active:scale-95"
            >
              <Zap size={16} /> QUICK-JOIN OPEN COLONY
            </button>

            <div className="space-y-2">
              {loadingRooms ? (
                <>
                  {[1, 2, 3].map((k) => (
                    <div key={k} className="h-16 rounded-xl bg-white/5 animate-pulse border border-white/10" />
                  ))}
                </>
              ) : (
                (rooms.length > 0
                  ? rooms
                  : [
                      { id: "colony-01", name: "Colony #01", humans: 1, bots: 11, maxPlayers: 12, activeRule: null },
                      { id: "colony-02", name: "Colony #02", humans: 0, bots: 12, maxPlayers: 12, activeRule: null },
                      { id: "colony-03", name: "Colony #03", humans: 0, bots: 12, maxPlayers: 12, activeRule: null },
                    ]
                ).map((r) => (
                  <button
                    key={r.id}
                    onClick={() => {
                      setActiveRoom(r.id);
                      setRoomBrowser(false);
                      sfx.whoosh();
                    }}
                    className="w-full min-h-[56px] text-left px-4 py-3 rounded-xl border border-white/10 bg-white/[0.02] hover:border-cyan-500/50 active:bg-cyan-500/15 transition flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-100">{r.name}</div>
                      <div className="text-xs text-slate-300">
                        {r.activeRule ? `Rule: ${r.activeRule}` : "Standard Physics"}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono text-emerald-300 flex items-center gap-1 justify-end">
                        <Users size={12} /> {r.humans}P + {r.bots}B
                      </div>
                      <div className="text-[11px] text-slate-400">12/12 Active</div>
                    </div>
                  </button>
                ))
              )}
            </div>
            <button onClick={onBack} className="mt-4 w-full min-h-[44px] py-2 text-xs text-slate-300 hover:text-white">
              Back
            </button>
          </div>
        </div>
      )}

      {/* Defeat Screen */}
      {defeat && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur p-4">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/40 bg-[#0a0e16] p-6 text-center shadow-2xl space-y-4">
            <Skull size={40} className="mx-auto text-rose-500 animate-pulse" />
            <div>
              <div className="text-xl font-black text-rose-400 font-orbitron">YOU WERE ELIMINATED</div>
              <div className="text-xs text-slate-300 mt-1">Defeated by {defeat} · Auto-respawning in Colony</div>
            </div>

            {canPromptInstall && (
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-left">
                <div className="text-xs font-bold text-cyan-200 flex items-center gap-1.5">
                  <Download size={14} /> Install CHARAVERSE App
                </div>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Play fullscreen offline & jump into Colony rooms in 1 tap.
                </p>
                <button
                  onClick={() => {
                    if (isInstallable) install();
                    else setShowIOSInstall((v) => !v);
                  }}
                  className="mt-2 w-full min-h-[44px] py-2 rounded-lg bg-cyan-500 text-black text-xs font-black font-orbitron"
                >
                  {isIOS ? "How to Install on iPhone" : "Install App Now"}
                </button>
                {showIOSInstall && (
                  <div className="mt-1.5 text-[11px] text-cyan-200">
                    Tap Safari Share button → &ldquo;Add to Home Screen&rdquo;.
                  </div>
                )}
              </div>
            )}

            <button
              onClick={() => setDailyGridOpen(true)}
              className="w-full min-h-[46px] py-2 text-xs font-bold rounded-xl bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 font-orbitron flex items-center justify-center gap-2"
            >
              <Grid3X3 size={14} /> {t("dailyGridTitle", lang)} {clipBlob ? "· Clip" : ""}
            </button>

            <div className="flex gap-3">
              <button
                onClick={() => setDefeat(null)}
                className="flex-1 min-h-[48px] py-2.5 text-xs font-bold rounded-xl bg-rose-500/20 text-rose-300 border border-rose-500/40 font-orbitron flex items-center justify-center gap-1.5"
              >
                <RotateCcw size={14} /> Re-enter Fight
              </button>
              <button
                onClick={onBack}
                className="min-h-[48px] px-4 py-2.5 text-xs font-bold rounded-xl bg-white/5 text-slate-200 border border-white/10 font-orbitron"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Victory Screen */}
      {victory !== null && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur p-4">
          <div className="w-full max-w-sm rounded-2xl border border-cyan-500/40 bg-[#0a0e16] p-6 text-center shadow-2xl space-y-4">
            <Trophy size={44} className="mx-auto text-amber-400 animate-bounce" />
            <div>
              <div className="text-2xl font-black text-cyan-300 font-orbitron">GLITCH SHARD SECURED</div>
              <div className="text-sm font-mono text-amber-300 mt-1">Final Score: {victory} PTS</div>
              <div className="text-xs text-emerald-300 mt-0.5">Personal Best: {guest.bestScore} PTS</div>
            </div>

            {canPromptInstall && (
              <button
                onClick={() => {
                  if (isInstallable) install();
                  else setShowIOSInstall((v) => !v);
                }}
                className="w-full min-h-[48px] py-2.5 px-3 rounded-xl bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-orbitron flex items-center justify-center gap-2"
              >
                <Download size={14} /> {isIOS ? "Add CHARAVERSE to Home Screen" : "Install CHARAVERSE App"}
              </button>
            )}
            {showIOSInstall && (
              <div className="text-xs text-cyan-200 bg-black/40 rounded-lg p-2">
                In Safari, tap Share → &ldquo;Add to Home Screen&rdquo;.
              </div>
            )}

            <button
              onClick={() => setDailyGridOpen(true)}
              className="w-full min-h-[46px] py-2 text-xs font-bold rounded-xl bg-amber-500/15 text-amber-300 border border-amber-500/40 font-orbitron flex items-center justify-center gap-2"
            >
              <Grid3X3 size={14} /> {t("shareGrid", lang)} {clipBlob ? "+ Clip" : ""}
            </button>

            <div className="flex gap-2">
              <button
                onClick={() => setShareOpen(true)}
                className="flex-1 min-h-[48px] py-2.5 text-xs font-bold rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-orbitron flex items-center justify-center gap-1.5"
              >
                <Share2 size={14} /> Share Win
              </button>
              <button
                onClick={() => setVictory(null)}
                className="flex-1 min-h-[48px] py-2.5 text-xs font-bold rounded-xl bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-orbitron"
              >
                Keep Fighting
              </button>
            </div>
            <button onClick={onBack} className="w-full min-h-[44px] py-2 text-xs text-slate-300">
              Return to Hub
            </button>
          </div>
        </div>
      )}

      {/* Rule Vote Modal — Loads ALL published community rules + seed presets */}
      {ruleModal && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur p-4"
          onClick={() => setRuleModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-[#0a0e16] p-5 shadow-2xl max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-1">
              <h2 className="text-base sm:text-lg font-black text-amber-300 font-orbitron">PROPOSE WORLD RULE (100 PTS)</h2>
              <button
                onClick={() => setRuleModal(false)}
                className="min-h-[44px] min-w-[44px] text-xs text-slate-300 px-2 py-1 rounded bg-white/5"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-300 mb-3">
              Pick any community Rule Mod to trigger a live Colony vote.
            </p>

            <div className="space-y-2 overflow-y-auto pr-1 flex-1">
              {loadingRules ? (
                <>
                  {[1, 2, 3].map((k) => (
                    <div key={k} className="h-16 rounded-xl bg-white/5 animate-pulse border border-white/10" />
                  ))}
                </>
              ) : (
                availableRules.map((r) => {
                  const lp = LIGHTING_PRESETS[r.lighting] || LIGHTING_PRESETS.neon;
                  return (
                    <button
                      key={r.id}
                      onClick={() => startVoting(r)}
                      className="w-full min-h-[56px] text-left px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/[0.02] hover:border-amber-500/50 active:bg-amber-500/10 transition"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-100 truncate">{r.name}</span>
                        <span
                          className="text-[10px] px-2 py-0.5 rounded font-orbitron shrink-0 border"
                          style={{ borderColor: lp.accentHex, color: lp.accentHex }}
                        >
                          {r.lighting.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-xs text-slate-300 mt-0.5 flex flex-wrap gap-x-2">
                        <span>by {r.creator}</span>
                        <span>Grav {r.gravity}x</span>
                        <span>Spd {r.speedMult}x</span>
                        <span>DMG {r.damageMult}x</span>
                        <span>Chaos {r.chaos}%</span>
                      </div>
                      <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-emerald-300">
                        <ShieldCheck size={11} /> Sandbox-Verified: cannot break the game
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Creator Shop Overlay inside Colony */}
      {shopOpen && (
        <Suspense fallback={null}>
          <CreatorShop
            open={shopOpen}
            onClose={() => setShopOpen(false)}
            published={[...SHOP_SEED, ...published]}
            publishedRules={publishedRules}
            onEquip={equip}
            onRemix={onRemixBuild}
            onPlayRule={(r) => {
              engineRef.current?.applyCustomRule(r, r.creator, 45);
              onActiveRuleChange(r);
              setShopOpen(false);
            }}
            onRemixRule={(r) => {
              setShopOpen(false);
              onRemixRule(r);
            }}
            onPlayPack={(p) => {
              equip(p.character);
              engineRef.current?.applyCustomRule(p.rule, p.creator, 45);
              onActiveRuleChange(p.rule);
              setShopOpen(false);
            }}
            onRemixPack={(p) => {
              setShopOpen(false);
              onRemixPack(p);
            }}
            onToast={onToast}
          />
        </Suspense>
      )}

      <ShareCardModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title={`${spec.name} — ${victory ?? 0} PTS Victory`}
        character={spec}
        rule={activeRule}
        shareUrl={
          spec.id && spec.id !== "self"
            ? `${window.location.origin}/?build=${encodeURIComponent(spec.id)}`
            : window.location.origin
        }
        targetId={spec.id || "victory"}
      />

      <DailyGridModal
        open={dailyGridOpen}
        onClose={() => setDailyGridOpen(false)}
        lang={lang}
        ruleName={hud?.activeRuleName || activeRule?.name || "Standard Colony"}
        rank={rank}
        kills={matchKills}
        survivalSec={survivalSec}
        domeUses={domeUses}
        cardsPicked={cardsPicked}
        clipBlob={clipBlob}
        clipReason={clipReason}
      />
    </div>
  );
}
