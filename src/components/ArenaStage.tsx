import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  Heart,
  Sparkles,
  Swords,
  ArrowUp,
  Wind,
  X,
  Package,
  FlaskConical,
  Bot,
} from "lucide-react";
import { Engine, type ConnectionStatus, type EngineHud } from "@/game/Engine";
import type { CharacterSpec } from "@/types/character";
import { SHOP_SEED } from "@/types/character";
import { LIGHTING_PRESETS, SEED_RULES, type ModPack, type RuleCard, type RuleMod } from "@/types/mods";
import {
  SKILL_ELEMENT_COLORS,
  STARTER_SKILLS,
  type CustomSkill,
  type EquippedSkillSlots,
} from "@/types/skills";
import {
  AWAKENED_MAX_ACTIVE_BUTTONS,
  BUTTON_SIZE_PX,
  MAX_ACTIVE_BUTTONS,
  loadControlLayout,
  saveControlLayout,
  type ActionButtonConfig,
  type CustomControlLayout,
} from "@/types/controls";
import {
  AWAKENED_CLASSES,
  PART_LABELS,
  buildPlayerHeaders,
  getRuleProposeCost,
  type BrewId,
  type LootDropLogEntry,
  type ServerPlayerProfile,
} from "@/types/loot";
import {
  AURA_REWARD_CATALOG,
  advanceDailyQuest,
  grantXp,
  loadProgression,
  type DailyQuest,
  type SystemEventPopup,
} from "@/utils/progression";
import { isMuted, setMuted, sfx } from "@/game/audio";
import { getGuestProfile, getRank, getSessionId, saveGuestProfile } from "@/utils/guest";
import { vibrate } from "@/utils/lowData";
import { getAccessibilitySettings } from "@/utils/accessibility";
import { usePWAInstall } from "@/hooks/usePWAInstall";
import { t, type LangCode } from "@/i18n/translations";
import ShareCardModal from "./ShareCardModal";
import RuleCardsOverlay from "./RuleCardsOverlay";
import DailyGridModal from "./DailyGridModal";
import SkillIcon from "./SkillIcon";
import SystemWindow from "./SystemWindow";
import ButtonLayoutEditor from "./ButtonLayoutEditor";

const CreatorShop = lazy(() => import("./CreatorShop"));

interface Props {
  spec: CharacterSpec;
  roomName: string;
  isColony: boolean;
  published: CharacterSpec[];
  publishedRules: RuleMod[];
  activeRule: RuleMod | null;
  equippedSkills?: EquippedSkillSlots;
  savedSkills?: CustomSkill[];
  controlLayout?: CustomControlLayout;
  playerProfile?: ServerPlayerProfile | null;
  brewRequest?: { id: BrewId; seq: number } | null;
  lang?: LangCode;
  colorblindSafe?: boolean;
  isDailyRun?: boolean;
  onActiveRuleChange: (rule: RuleMod | null) => void;
  onControlLayoutChange?: (layout: CustomControlLayout) => void;
  onEquipSkill?: (slotIndex: 0 | 1 | 2 | 3, skill: CustomSkill) => void;
  onRemixSkill?: (skill: CustomSkill) => void;
  onProfileUpdate?: (next: ServerPlayerProfile) => void;
  onOpenInventory?: () => void;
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
  equippedSkills: propSkills,
  savedSkills = [],
  controlLayout: propLayout,
  playerProfile = null,
  brewRequest = null,
  lang = "en",
  colorblindSafe = false,
  isDailyRun = false,
  onActiveRuleChange,
  onControlLayoutChange,
  onEquipSkill,
  onRemixSkill,
  onProfileUpdate,
  onOpenInventory,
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
  const [layoutModalOpen, setLayoutModalOpen] = useState(false);
  const [pressedBtnId, setPressedBtnId] = useState<string | null>(null);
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
  const [localLayout, setLocalLayout] = useState<CustomControlLayout>(() =>
    propLayout || loadControlLayout(guest.id, playerProfile?.awakenedClass ? AWAKENED_MAX_ACTIVE_BUTTONS : MAX_ACTIVE_BUTTONS),
  );
  const [systemPopup, setSystemPopup] = useState<SystemEventPopup | null>(null);
  const [lootPopup, setLootPopup] = useState<LootDropLogEntry | null>(null);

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
  const [hideBotTags, setHideBotTags] = useState(() => getAccessibilitySettings().hideBotTags);

  useEffect(() => {
    const syncA11y = () => setHideBotTags(getAccessibilitySettings().hideBotTags);
    window.addEventListener("charaverse-a11y-changed", syncA11y);
    return () => window.removeEventListener("charaverse-a11y-changed", syncA11y);
  }, []);

  const activeSkills: EquippedSkillSlots = useMemo(
    () => propSkills || [STARTER_SKILLS[0], STARTER_SKILLS[1], STARTER_SKILLS[2]],
    [propSkills],
  );
  const activeLayout = propLayout || localLayout;

  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const dailyRuleIdRef = useRef<string | null>(null);
  dailyRuleIdRef.current = dailyRuleId;
  const systemTimerRef = useRef<number | null>(null);
  const lootTimerRef = useRef<number | null>(null);

  const triggerLootBanner = useCallback((drop: LootDropLogEntry) => {
    sfx.lootDrop(drop.weapon ? "epic" : drop.parts.essence > 0 ? "epic" : drop.parts.core > 0 ? "rare" : "common");
    setLootPopup(drop);
    if (lootTimerRef.current) window.clearTimeout(lootTimerRef.current);
    lootTimerRef.current = window.setTimeout(() => {
      setLootPopup((cur) => (cur?.id === drop.id ? null : cur));
    }, 3600);
  }, []);

  const showSystemPopup = useCallback((popup: SystemEventPopup) => {
    setSystemPopup(popup);
    if (systemTimerRef.current) window.clearTimeout(systemTimerRef.current);
    systemTimerRef.current = window.setTimeout(() => {
      setSystemPopup((cur) => (cur?.id === popup.id ? null : cur));
    }, 4500);
  }, []);

  const handleQuestFeedback = useCallback(
    (res: {
      completedQuests: DailyQuest[];
      levelEvent: { leveledUp: boolean; newLevel: number; rewardText: string | null };
    }) => {
      if (res.levelEvent.leveledUp) {
        sfx.levelUp();
        showSystemPopup({
          id: `lv-${Date.now()}`,
          title: `REACHED LEVEL ${res.levelEvent.newLevel}`,
          subtitle:
            res.levelEvent.newLevel === 10
              ? "LEVEL 10 REACHED! Your 3-Step Class Awakening Chain is now active in Profile."
              : "Combat synchronization increased. Mastery points ready in Profile.",
          kind: "levelup",
          rewardText: res.levelEvent.rewardText || "+3 Stat Points",
        });
      } else if (res.completedQuests.length > 0) {
        sfx.levelUp();
        const q = res.completedQuests[0];
        showSystemPopup({
          id: `q-${Date.now()}`,
          title: q.title,
          subtitle: q.description,
          kind: "quest",
          rewardText: q.rewardLabel,
        });
      }
      for (const cq of res.completedQuests) {
        fetch("/api/quests/claim", {
          method: "POST",
          headers: buildPlayerHeaders(),
          body: JSON.stringify({ questId: cq.id }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.profile) onProfileUpdate?.(d.profile);
            if (d?.drop) triggerLootBanner(d.drop);
          })
          .catch(() => {});
      }
    },
    [onProfileUpdate, showSystemPopup, triggerLootBanner],
  );

  useEffect(() => {
    setActiveRoom(roomName);
    if (isColony && !roomName) setRoomBrowser(true);
  }, [roomName, isColony]);

  useEffect(() => {
    engineRef.current?.setEquippedRule(activeRule);
  }, [activeRule]);

  useEffect(() => {
    engineRef.current?.setEquippedSkills(activeSkills);
  }, [activeSkills]);

  useEffect(() => {
    engineRef.current?.setUtilityKind(activeLayout.utilityKind);
  }, [activeLayout.utilityKind]);

  useEffect(() => {
    engineRef.current?.setAwakenedClass(playerProfile?.awakenedClass ?? spec.awakenedClass ?? null);
  }, [playerProfile?.awakenedClass, spec.awakenedClass]);

  useEffect(() => {
    engineRef.current?.equip(spec);
  }, [spec]);

  useEffect(() => {
    if (brewRequest) {
      engineRef.current?.useBrew(brewRequest.id);
    }
  }, [brewRequest]);

  useEffect(() => {
    const prog = loadProgression();
    const auraColor = AURA_REWARD_CATALOG.find((a) => a.id === prog.equippedCosmeticAura)?.color || null;
    engineRef.current?.setCosmeticAura(auraColor);
  }, []);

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

  const handleWaveComplete = useCallback(
    async (wave: number) => {
      setCardWave(wave);
      try {
        const res = await fetch("/api/cards/draw", {
          method: "POST",
          headers: buildPlayerHeaders(),
          body: JSON.stringify({ sessionId: getSessionId(), reason: "wave" }),
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.profile) onProfileUpdate?.(data.profile);
          if (data?.lootDrop) triggerLootBanner(data.lootDrop);
          if (Array.isArray(data?.cards) && data.cards.length >= 3) {
            setCardChoices(data.cards);
            return;
          }
        }
      } catch {
        /* fallback below */
      }
      setCardChoices(OFFLINE_FALLBACK_CARDS);
    },
    [onProfileUpdate, triggerLootBanner],
  );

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

    const prog = loadProgression();
    const cosmeticColor = AURA_REWARD_CATALOG.find((a) => a.id === prog.equippedCosmeticAura)?.color || null;

    const eng = new Engine(
      mountRef.current,
      spec,
      isColony ? activeRoom : "test",
      isColony,
      {
        onHud: (h) => setHud(h),
        onKill: (_targetName, ruleId, meta) => {
          setMatchKills((k) => k + 1);
          const p = getGuestProfile();
          p.kills += 1;
          saveGuestProfile(p);
          setGuest({ ...p });

          const xpRes = grantXp(meta?.targetIsBot ? 10 : 25);
          if (xpRes.leveledUp) {
            sfx.levelUp();
            showSystemPopup({
              id: `lv-${Date.now()}`,
              title: `REACHED LEVEL ${xpRes.newLevel}`,
              subtitle:
                xpRes.newLevel === 10
                  ? "LEVEL 10 REACHED! Your 3-Step Class Awakening Chain is now active in Profile."
                  : "Combat synchronization increased. Mastery points ready in Profile.",
              kind: "levelup",
              rewardText: xpRes.rewardText || "+3 Stat Points",
            });
          }
          if (meta?.source === "skill") {
            handleQuestFeedback(advanceDailyQuest("skill_kills", 1, false));
          }
          if (meta?.combo && meta.combo >= 1) {
            handleQuestFeedback(advanceDailyQuest("streak", meta.combo, true));
          }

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
        onDomeActivated: () => {
          handleQuestFeedback(advanceDailyQuest("dome_or_wave", 1, false));
        },
        onGlitchClaimed: (skill) => {
          const xpRes = grantXp(35);
          showSystemPopup({
            id: `gl-${Date.now()}`,
            title: `GLITCH OVERRIDE: ${skill.name}`,
            subtitle: `Temporary 15s ${skill.element.toUpperCase()} anomaly armed!`,
            kind: "glitch",
            rewardText: xpRes.leveledUp ? `LV ${xpRes.newLevel}! +35 XP` : "+35 XP",
          });
          handleQuestFeedback(advanceDailyQuest("dome_or_wave", 1, false));
        },
        onLootDrop: (drop, updatedProf) => {
          onProfileUpdate?.(updatedProf);
          triggerLootBanner(drop);
        },
        onAwakeningUpdate: (aw, completedNow) => {
          if (completedNow) {
            sfx.levelUp();
            showSystemPopup({
              id: `aw-${Date.now()}`,
              title: "CLASS AWAKENING UNLOCKED!",
              subtitle: "Choose Striker, Warden, Trickster, or Architect in Profile!",
              kind: "levelup",
              rewardText: "+1 Class Passive · +1 Skill Slot",
            });
          } else {
            const doneCount = aw.steps.filter((s) => s.done).length;
            showSystemPopup({
              id: `awstep-${Date.now()}`,
              title: `AWAKENING PROGRESS (${doneCount}/3)`,
              subtitle: aw.steps.map((s) => `${s.title}: ${s.progress}/${s.target}`).join(" · "),
              kind: "quest",
              rewardText: "Lv10 Class Chain",
            });
          }
        },
        onPlayerProfileSync: (updatedProf) => {
          onProfileUpdate?.(updatedProf);
        },
        onBrewUsed: (_id, name, durationSec) => {
          onToast(`Brew Active: ${name} (${durationSec}s)`);
        },
      },
      activeRule,
      chaosMode,
      activeSkills,
      activeLayout.utilityKind,
      cosmeticColor,
    );
    engineRef.current = eng;
    return () => {
      if (systemTimerRef.current) window.clearTimeout(systemTimerRef.current);
      if (lootTimerRef.current) window.clearTimeout(lootTimerRef.current);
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
    sfx.ruleActivate();

    fetch(`/api/rules/${encodeURIComponent(ruleMod.id)}/vote`, {
      method: "POST",
      headers: { "x-session-id": getSessionId() },
    }).catch(() => {});

    if (isColony && connStatus === "connected") {
      engineRef.current?.proposeRule("custom", ruleMod);
      onToast("Weighted World Rule vote started! Real players vote 3×.");
      return;
    }

    setVotingRule(ruleMod);
    setVoteProgress(0);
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
  const energyPct = hud ? (hud.energy / Math.max(1, hud.maxEnergy)) * 100 : 100;
  const domePct = hud ? Math.round(hud.domeCharge) : 0;
  const rank = getRank(guest.kills, guest.rulesEnacted);
  const canPromptInstall = guest.matchesCompleted >= 1 && !isInstalled && (isInstallable || isIOS);
  const isPlayingDaily = isDailyRun || (Boolean(dailyRuleId) && activeRule?.id === dailyRuleId);
  const survivalSec = Math.max(1, Math.round((Date.now() - matchStartRef.current) / 1000));

  const activeClassId = hud?.awakenedClass || playerProfile?.awakenedClass || spec.awakenedClass || null;
  const proposeCost = hud?.ruleProposeCost ?? getRuleProposeCost(activeClassId);
  const maxActionButtons = activeClassId ? AWAKENED_MAX_ACTIVE_BUTTONS : MAX_ACTIVE_BUTTONS;

  const triggerActionButton = (btn: ActionButtonConfig) => {
    setPressedBtnId(btn.id);
    window.setTimeout(() => setPressedBtnId((cur) => (cur === btn.id ? null : cur)), 130);
    vibrate(14);
    if (btn.id === "attack") engineRef.current?.pressAttack();
    else if (btn.id === "jump") engineRef.current?.pressJump();
    else if (btn.id === "dash") engineRef.current?.pressDash();
    else if (btn.id === "skill1") engineRef.current?.useCustomSkill(0);
    else if (btn.id === "skill2") engineRef.current?.useCustomSkill(1);
    else if (btn.id === "skill3") engineRef.current?.useCustomSkill(2);
    else if (btn.id === "skill4") engineRef.current?.useCustomSkill(3);
    else if (btn.id === "utility") engineRef.current?.useUtility();
  };

  const handleLayoutChange = (nextLayout: CustomControlLayout) => {
    setLocalLayout(nextLayout);
    saveControlLayout(nextLayout, maxActionButtons);
    onControlLayoutChange?.(nextLayout);
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#05060a] text-slate-100 select-none">
      <div ref={mountRef} className="absolute inset-0" />

      {/* Atmospheric Soft Vignette */}
      <div
        className="pointer-events-none absolute inset-0 z-10"
        style={{ background: "radial-gradient(circle at center, transparent 58%, rgba(3,5,12,0.52) 100%)" }}
      />

      {/* Glitch Anomaly Screen Flicker */}
      {hud?.glitchFlicker && (
        <div className="pointer-events-none absolute inset-0 z-25 bg-fuchsia-500/15 mix-blend-screen animate-pulse" />
      )}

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
            <div className="text-xs font-bold text-slate-100 truncate max-w-[120px] sm:max-w-none flex items-center gap-1">
              {activeClassId && (
                <span className="font-black" style={{ color: AWAKENED_CLASSES[activeClassId].color }}>
                  [{AWAKENED_CLASSES[activeClassId].shortTag}]
                </span>
              )}
              <span>{spec.name}</span>
            </div>
            <div className="text-[10px] text-amber-300 font-orbitron flex items-center gap-1">
              <ShieldCheck size={10} /> {rank}
              {hud?.activeBrew && (
                <span className="ml-1 font-mono" style={{ color: hud.activeBrew.color }}>
                  · {hud.activeBrew.name.split(" ")[0]} {hud.activeBrew.remainingSec}s
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1 max-w-[235px] sm:max-w-xs mx-1 pointer-events-auto">
          <div className="bg-black/80 backdrop-blur border border-white/10 rounded-xl px-2.5 py-1.5 space-y-1 shadow-lg">
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>HP {hud ? `${Math.round(hud.health)}/${hud.maxHealth}` : ""}</span>
              <span className="font-mono">Best: {guest.bestScore || 0}</span>
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-gradient-to-r from-rose-500 to-emerald-400 transition-all" style={{ width: `${hpPct}%` }} />
            </div>
            {/* Energy Bar */}
            <div className="flex items-center gap-1.5">
              <span className="text-[9px] font-orbitron text-cyan-300">EN</span>
              <div className="flex-1 h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-cyan-400 to-indigo-400 transition-all" style={{ width: `${energyPct}%` }} />
              </div>
              <span className="text-[9px] font-mono text-cyan-200 tabular-nums">{hud ? Math.round(hud.energy) : 100}</span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>
                ABL <strong className="font-mono text-cyan-300">{cdPct >= 100 ? "OK" : `${cdPct}%`}</strong>
              </span>
              {hud?.hasEchoAlly && (
                <span className="text-[9px] font-bold font-orbitron text-sky-300">ECHO ON</span>
              )}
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
          {onOpenInventory && (
            <button
              onClick={onOpenInventory}
              aria-label="Inventory and Brews"
              title="Mod Parts Inventory & Brews"
              className="min-h-[44px] flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-black/80 backdrop-blur border border-purple-500/35 text-purple-200 hover:bg-purple-500/20 text-xs font-bold font-orbitron"
            >
              <Package size={14} />
              {hud?.brewCooldownSec ? (
                <span className="font-mono text-[10px] text-amber-300 tabular-nums">{hud.brewCooldownSec}s</span>
              ) : (
                <span className="hidden sm:inline">Vault</span>
              )}
            </button>
          )}
          <button
            onClick={() => setLayoutModalOpen(true)}
            aria-label="Customize My Buttons"
            title="Customize My Buttons"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-black/80 backdrop-blur border border-white/10 text-cyan-300 hover:bg-cyan-500/15"
          >
            <Sliders size={16} />
          </button>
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
            <span className="text-[10px] text-slate-400">0.4s i-frame · 10% cap · 25% DPS</span>
          </div>
          <div className="space-y-0.5 border-b border-white/10 pb-1">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Hits Taken (Life):</span>
              <span className="text-amber-300 font-bold">{hud?.hitsTakenThisLife ?? 0}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Last Death HTK:</span>
              <span className="text-cyan-300 font-bold truncate">
                {hud?.lastDeathHitsToKill
                  ? `${hud.lastDeathHitsToKill.hits} hits (${hud.lastDeathHitsToKill.targetName})`
                  : "—"}
              </span>
            </div>
          </div>
          {!hud?.lastHitDebug ? (
            <div className="text-slate-400 text-[10px] py-1">
              Land or take a hit to inspect server damage math.
            </div>
          ) : (
            <div className="space-y-0.5 leading-snug">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Source:</span>
                <span
                  className={`font-bold ${
                    hud.lastHitDebug.attackerKind === "bot" ? "text-amber-300" : "text-emerald-300"
                  }`}
                >
                  source: {hud.lastHitDebug.attackerKind || "player"}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Attack:</span>
                <span className="text-cyan-300 font-bold truncate">
                  {hud.lastHitDebug.source.toUpperCase()}
                  {hud.lastHitDebug.element ? ` [${hud.lastHitDebug.element}]` : ""}
                  {hud.lastHitDebug.isCrit ? " CRIT!" : ""} ({hud.lastHitDebug.attackerName} → {hud.lastHitDebug.targetName})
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
                  {hud.lastHitDebug.cappedBy === "10pct_cap"
                    ? " [10% HP CAP]"
                    : hud.lastHitDebug.cappedBy === "per_sec_cap"
                      ? " [25% DPS CAP]"
                      : ""}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Target HP:</span>
                <span className="text-emerald-300 font-bold">
                  {hud.lastHitDebug.hpBefore} → {hud.lastHitDebug.hpAfter} / {hud.lastHitDebug.targetMaxHp} ({hud.lastHitDebug.targetHitsThisLife} hits)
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
          {ruleReady || hud.rulePoints >= proposeCost ? (
            <button
              onClick={() => setRuleModal(true)}
              className="pointer-events-auto min-h-[44px] px-4 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 text-black font-black text-xs font-orbitron animate-pulse shadow-lg shadow-amber-500/40"
            >
              <Crown size={14} className="inline mr-1 -mt-0.5" /> PROPOSE WORLD RULE — {hud.rulePoints}/{proposeCost} PTS
            </button>
          ) : (
            <div className="px-2.5 py-1 rounded-lg bg-black/80 backdrop-blur border border-white/10 text-[11px] flex flex-wrap items-center justify-center gap-2 tabular-nums">
              <span>
                Pts:{" "}
                <strong className="text-amber-300 font-mono">
                  {hud.rulePoints}/{proposeCost}
                </strong>
              </span>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-cyan-300">{hud.clockTime}</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono text-emerald-300">
                Real players: {hud.humanCount} | Bots: {hud.botCount}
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

          {hud.killFeedItems.length > 0 && (
            <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300 bg-black/80 border border-white/10 px-2.5 py-0.5 rounded-lg backdrop-blur">
              {!hideBotTags && (hud.killFeedItems[0].attackerIsBot || hud.killFeedItems[0].targetIsBot) && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[9px] font-black font-orbitron">
                  <Bot size={10} /> BOT
                </span>
              )}
              <span>{hud.killFeedItems[0].text}</span>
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

      {/* Live Weighted Server Rule Vote Banner */}
      {isColony && hud?.activeVote && (
        <div className="absolute bottom-32 sm:bottom-24 left-1/2 -translate-x-1/2 z-35 w-[92vw] max-w-sm rounded-2xl border border-amber-400/60 bg-[#080d18]/95 backdrop-blur-md p-3 shadow-2xl">
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="text-[10px] font-black font-orbitron text-amber-300 flex items-center gap-1">
              <Crown size={12} /> WORLD RULE VOTE (REAL 3× · BOT 1×)
            </div>
            <span className="text-[10px] font-mono text-slate-300">
              {Math.max(1, Math.ceil((hud.activeVote.expiresAt - Date.now()) / 1000))}s
            </span>
          </div>
          <div className="text-xs font-bold text-white flex items-center gap-1.5 flex-wrap">
            <span>{hud.activeVote.rule.name}</span>
            <span className="text-[10px] font-normal text-slate-300">by {hud.activeVote.proposerName}</span>
            {!hideBotTags && hud.activeVote.proposerIsBot && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[9px] font-black font-orbitron">
                <Bot size={9} /> BOT
              </span>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] font-mono">
            <span className="text-emerald-300">
              YES {hud.activeVote.approveWeight} ({hud.activeVote.realApproveCount}P / {hud.activeVote.botApproveCount}B)
            </span>
            <span className="text-rose-300">
              NO {hud.activeVote.rejectWeight} ({hud.activeVote.realRejectCount}P / {hud.activeVote.botRejectCount}B)
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-rose-500/30 overflow-hidden mt-1 mb-2">
            <div
              className="h-full bg-emerald-400 transition-all"
              style={{
                width: `${Math.round(
                  (hud.activeVote.approveWeight /
                    Math.max(1, hud.activeVote.approveWeight + hud.activeVote.rejectWeight)) *
                    100,
                )}%`,
              }}
            />
          </div>
          <div className="flex gap-2">
            <button
              disabled={hud.activeVote.myVote !== undefined}
              onClick={() => engineRef.current?.castRuleVote(true)}
              className={`flex-1 min-h-[36px] rounded-lg text-[11px] font-black font-orbitron border transition ${
                hud.activeVote.myVote === true
                  ? "bg-emerald-500/30 border-emerald-400 text-emerald-100"
                  : "bg-emerald-500/15 border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
              }`}
            >
              Approve (3×)
            </button>
            <button
              disabled={hud.activeVote.myVote !== undefined}
              onClick={() => engineRef.current?.castRuleVote(false)}
              className={`flex-1 min-h-[36px] rounded-lg text-[11px] font-black font-orbitron border transition ${
                hud.activeVote.myVote === false
                  ? "bg-rose-500/30 border-rose-400 text-rose-100"
                  : "bg-rose-500/15 border-rose-500/40 text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
              }`}
            >
              Reject (3×)
            </button>
          </div>
        </div>
      )}

      {/* Offline Rule Voting Modal Overlay */}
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

      {/* Scoreboard */}
      {isColony && hud && hud.leaderboard.length > 0 && (
        <div className="absolute top-16 right-2 w-52 bg-black/80 backdrop-blur border border-white/10 rounded-xl p-2 hidden md:block z-30">
          <div className="flex items-center justify-between px-1 mb-0.5">
            <span className="text-[10px] text-slate-300 uppercase tracking-wider font-orbitron">Scoreboard</span>
            <span className="text-[9px] font-mono text-emerald-300">
              {hud.humanCount}P / {hud.botCount}B
            </span>
          </div>
          {hud.leaderboard.map((l, i) => (
            <div
              key={i}
              className={`flex items-center justify-between gap-1 text-xs px-1 py-0.5 rounded ${
                l.isPlayer ? "text-cyan-300 font-bold" : "text-slate-300"
              }`}
            >
              <span className="truncate flex items-center gap-1">
                <span>{i + 1}. {l.name}</span>
                {!hideBotTags && l.isBot && (
                  <span className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[9px] font-black font-orbitron shrink-0">
                    <Bot size={9} /> BOT
                  </span>
                )}
              </span>
              <span className="font-mono shrink-0">{l.score}</span>
            </div>
          ))}
        </div>
      )}

      {/* Active Glitch Temp Skill Banner */}
      {hud?.activeTempSkill && (
        <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-30 pointer-events-none px-3 py-1 rounded-full bg-fuchsia-950/90 border border-fuchsia-400/70 text-[11px] font-bold font-orbitron text-fuchsia-200 shadow-lg shadow-fuchsia-500/30">
          GLITCH SKILL: {hud.activeTempSkill.name} ({hud.activeTempSkill.remainingSec}s)
        </div>
      )}

      {/* Desktop DOME Indicator (when custom buttons hidden) */}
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

      {/* Customizable Mobile Joystick & My Buttons Action HUD */}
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

          {/* Dome Trigger Button pinned neatly above bottom-right thumb arc */}
          <button
            onTouchStart={(e) => {
              e.preventDefault();
              triggerDome();
            }}
            onClick={triggerDome}
            disabled={domePct < 100}
            aria-label={t("dome", lang)}
            className={`absolute bottom-4 left-36 sm:left-40 w-13 h-13 rounded-full border-2 font-black text-[9px] font-orbitron touch-none shadow-xl flex flex-col items-center justify-center leading-tight transition z-30 ${
              domePct >= 100
                ? "bg-amber-400/95 border-amber-200 text-black animate-pulse shadow-amber-500/50"
                : "bg-black/75 border-white/25 text-slate-300"
            }`}
          >
            <span>DOME</span>
            <span className="font-mono text-[9px]">{domePct}%</span>
          </button>

          {/* 6 (or 7 Awakened) Customizable Action Slots ("My Buttons") */}
          {activeLayout.buttons
            .filter((b) => b.enabled && (b.id !== "skill4" || Boolean(activeClassId)))
            .slice(0, maxActionButtons)
            .map((btn) => {
              const px = BUTTON_SIZE_PX[btn.size];
              const isPressed = pressedBtnId === btn.id;
              const skillIdx =
                btn.id === "skill1"
                  ? 0
                  : btn.id === "skill2"
                    ? 1
                    : btn.id === "skill3"
                      ? 2
                      : btn.id === "skill4"
                        ? 3
                        : -1;
              const slotHud = skillIdx >= 0 ? hud?.skillSlots?.[skillIdx] : undefined;
              const isSkill = skillIdx >= 0 && Boolean(slotHud);
              const isUtility = btn.id === "utility";
              const readyFrac = isSkill
                ? slotHud!.readyFrac
                : isUtility && hud
                  ? Math.max(0, Math.min(1, 1 - hud.utilityCooldown / Math.max(1, hud.utilityTotal)))
                  : 1;
              const cdRem = isSkill ? slotHud!.cooldownRemaining : isUtility && hud ? hud.utilityCooldown : 0;
              const canAfford = isSkill ? slotHud!.canAfford : true;
              const ringColor = isSkill
                ? slotHud!.skill.color || SKILL_ELEMENT_COLORS[slotHud!.skill.element]
                : btn.id === "attack"
                  ? "#22d3ee"
                  : btn.id === "dash"
                    ? "#f59e0b"
                    : btn.id === "jump"
                      ? "#34d399"
                      : "#c084fc";

              const r = px / 2 - 3;
              const circ = 2 * Math.PI * r;
              const dashOffset = circ * (1 - readyFrac);

              return (
                <button
                  key={btn.id}
                  onTouchStart={(e) => {
                    e.preventDefault();
                    triggerActionButton(btn);
                  }}
                  onClick={() => triggerActionButton(btn)}
                  style={{
                    left: `${btn.xPct}%`,
                    top: `${btn.yPct}%`,
                    width: px,
                    height: px,
                    opacity: canAfford ? btn.opacity : Math.max(0.32, btn.opacity * 0.55),
                    transform: `translate(-50%, -50%) scale(${isPressed ? 0.88 : 1})`,
                    borderColor: `${ringColor}aa`,
                    boxShadow: isPressed ? `0 0 24px ${ringColor}` : `0 4px 16px rgba(0,0,0,0.65)`,
                  }}
                  className="absolute z-30 rounded-full bg-black/80 border-2 touch-none flex flex-col items-center justify-center text-white transition-transform duration-100 select-none"
                >
                  {/* Circular Cooldown Progress Ring */}
                  {(isSkill || isUtility) && (
                    <svg className="absolute inset-0 -rotate-90 pointer-events-none" width={px} height={px}>
                      <circle
                        cx={px / 2}
                        cy={px / 2}
                        r={r}
                        fill="none"
                        stroke="rgba(255,255,255,0.12)"
                        strokeWidth="3"
                      />
                      <circle
                        cx={px / 2}
                        cy={px / 2}
                        r={r}
                        fill="none"
                        stroke={ringColor}
                        strokeWidth="3"
                        strokeDasharray={circ}
                        strokeDashoffset={dashOffset}
                        strokeLinecap="round"
                      />
                    </svg>
                  )}

                  {/* Icon or Core Label */}
                  {isSkill && slotHud ? (
                    <SkillIcon name={slotHud.skill.icon} size={Math.round(px * 0.34)} style={{ color: ringColor }} />
                  ) : isUtility ? (
                    activeLayout.utilityKind === "heal" ? (
                      <Heart size={Math.round(px * 0.34)} className="text-emerald-300" />
                    ) : (
                      <Sparkles size={Math.round(px * 0.34)} className="text-fuchsia-300" />
                    )
                  ) : btn.id === "attack" ? (
                    <Swords size={Math.round(px * 0.32)} className="text-cyan-300" />
                  ) : btn.id === "jump" ? (
                    <ArrowUp size={Math.round(px * 0.3)} className="text-emerald-300" />
                  ) : (
                    <Wind size={Math.round(px * 0.3)} className="text-amber-300" />
                  )}

                  <span className="text-[8px] font-black font-orbitron tracking-tight leading-none mt-0.5">
                    {cdRem > 0.05
                      ? `${cdRem.toFixed(1)}s`
                      : isSkill && slotHud
                        ? `${slotHud.skill.cost}E`
                        : btn.label}
                  </span>

                  {/* Desktop Key Hint Badge */}
                  <span className="hidden sm:flex absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded bg-black border border-white/25 text-[8px] font-mono text-slate-200 items-center justify-center">
                    {btn.keyHint}
                  </span>
                </button>
              );
            })}
        </>
      )}

      {/* Animated Loot Drop Pickup Toast */}
      {lootPopup && (
        <div className="fixed bottom-28 sm:bottom-8 left-1/2 -translate-x-1/2 z-[65] pointer-events-none animate-in fade-in slide-in-from-bottom-4 duration-200">
          <div className="rounded-2xl border border-amber-400/70 bg-gradient-to-r from-[#120d05]/95 via-[#0b1220]/95 to-[#14091d]/95 px-4 py-2.5 shadow-[0_0_28px_rgba(245,158,11,0.35)] flex items-center gap-3 backdrop-blur-md">
            <FlaskConical size={18} className="text-amber-300 shrink-0" />
            <div className="min-w-0">
              <div className="text-[10px] font-black font-orbitron tracking-widest text-amber-300 uppercase">
                LOOT PICKUP · {lootPopup.source}
              </div>
              <div className="text-xs font-bold text-white flex flex-wrap items-center gap-2 font-mono tabular-nums">
                {lootPopup.parts.shard > 0 && (
                  <span style={{ color: PART_LABELS.shard.color }}>+{lootPopup.parts.shard} Shard</span>
                )}
                {lootPopup.parts.core > 0 && (
                  <span style={{ color: PART_LABELS.core.color }}>+{lootPopup.parts.core} Core</span>
                )}
                {lootPopup.parts.essence > 0 && (
                  <span style={{ color: PART_LABELS.essence.color }}>+{lootPopup.parts.essence} Essence</span>
                )}
                {lootPopup.weapon && (
                  <span className="text-purple-300 font-orbitron">· DROP: {lootPopup.weapon.name}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* System Window Popup */}
      <SystemWindow popup={systemPopup} onDismiss={() => setSystemPopup(null)} />

      {/* Live Inline My Buttons Editor Overlay */}
      {layoutModalOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur p-3"
          onClick={() => setLayoutModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl h-[85vh] rounded-2xl border border-cyan-500/40 bg-[#050814] overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <div className="text-sm font-black font-orbitron text-cyan-300">MY BUTTONS — LIVE HUD EDITOR</div>
              <button
                onClick={() => setLayoutModalOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg bg-white/10 text-slate-200"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              <ButtonLayoutEditor
                layout={activeLayout}
                equippedSkills={activeSkills}
                awakened={Boolean(activeClassId)}
                onChange={handleLayoutChange}
                onToast={onToast}
              />
            </div>
          </div>
        </div>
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
                      { id: "colony-01", name: "Colony #01", humans: 0, bots: 6, maxPlayers: 12, activeRule: null },
                      { id: "colony-02", name: "Colony #02", humans: 0, bots: 6, maxPlayers: 12, activeRule: null },
                      { id: "colony-03", name: "Colony #03", humans: 0, bots: 6, maxPlayers: 12, activeRule: null },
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
                        <Users size={12} /> Real players: {r.humans} | {!hideBotTags && <Bot size={11} className="text-amber-300" />} Bots: {r.bots}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {r.humans + r.bots}/{r.maxPlayers} Active
                      </div>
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
              <h2 className="text-base sm:text-lg font-black text-amber-300 font-orbitron">
                PROPOSE WORLD RULE ({proposeCost} PTS)
              </h2>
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
            savedSkills={savedSkills}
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
            onEquipSkill={(sk) => {
              onEquipSkill?.(0, sk);
              onToast(`Equipped ${sk.name} to Skill Slot 1`);
              setShopOpen(false);
            }}
            onRemixSkill={(sk) => {
              setShopOpen(false);
              onRemixSkill?.(sk);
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
