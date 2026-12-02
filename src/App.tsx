import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import ArenaStage from "@/components/ArenaStage";
import BottomNav, { type NavTab } from "@/components/BottomNav";
import LandingScreen from "@/components/LandingScreen";
import CookieNotice from "@/components/CookieNotice";
import type { LegalTab } from "@/components/LegalModal";
import { newDefaultCharacter, SHOP_SEED, type CharacterSpec } from "@/types/character";
import { newDefaultRule, SEED_RULES, type ModPack, type RuleMod } from "@/types/mods";
import { initAudio, isMuted, setMuted, sfx } from "@/game/audio";
import { getGuestProfile, getSessionId, trackAnalyticsEvent } from "@/utils/guest";
import { useOnlineStatus } from "@/hooks/usePWAInstall";
import {
  applyDocumentDirection,
  detectLanguage,
  setLanguage,
  t,
  type LangCode,
} from "@/i18n/translations";
import {
  applyAccessibilityToDocument,
  getAccessibilitySettings,
  type AccessibilitySettings,
} from "@/utils/accessibility";
import {
  Volume2,
  VolumeX,
  WifiOff,
  Zap,
  Play,
  Sliders,
  Sparkles,
  Compass,
  ShieldCheck,
  AlertTriangle,
  Globe2,
} from "lucide-react";

const RoutineCity = lazy(() => import("@/components/RoutineCity"));
const CharacterLab = lazy(() => import("@/components/CharacterLab"));
const RuleWorkshop = lazy(() => import("@/components/RuleWorkshop"));
const CreatorShop = lazy(() => import("@/components/CreatorShop"));
const ProfileScreen = lazy(() => import("@/components/ProfileScreen"));
const LegalModal = lazy(() => import("@/components/LegalModal"));

type Stage = "landing" | "intro" | "play" | "lab" | "test" | "colony" | "workshop" | "shop" | "profile";

const PUBLISHED_KEY = "charaverse_published";
const PUBLISHED_RULES_KEY = "charaverse_published_rules";
const BOOT_MS = Date.now();

function ModuleLoadingProgress({ label }: { label: string }) {
  return (
    <div className="h-full w-full flex flex-col items-center justify-center bg-[#05060a] text-slate-200 p-6 gap-3">
      <div className="text-xs font-orbitron tracking-widest text-cyan-300 uppercase">{label}</div>
      <div className="w-56 h-2 rounded-full bg-white/10 overflow-hidden">
        <div className="h-full w-2/3 bg-gradient-to-r from-cyan-400 to-emerald-400 animate-pulse rounded-full" />
      </div>
    </div>
  );
}

function loadPublished(): CharacterSpec[] {
  try {
    const raw = localStorage.getItem(PUBLISHED_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) return arr as CharacterSpec[];
  } catch {
    /* ignore */
  }
  return [];
}

function savePublished(list: CharacterSpec[]) {
  try {
    localStorage.setItem(PUBLISHED_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

function loadPublishedRules(): RuleMod[] {
  try {
    const raw = localStorage.getItem(PUBLISHED_RULES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) return arr as RuleMod[];
  } catch {
    /* ignore */
  }
  return [];
}

function savePublishedRules(list: RuleMod[]) {
  try {
    localStorage.setItem(PUBLISHED_RULES_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

function recordDeepLinkPlayOnce(kind: "build" | "rule" | "pack", id: string) {
  const key = `played_${kind}_${id}`;
  try {
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
  } catch {
    /* ignore */
  }
  const sid = getSessionId();
  if (kind === "build") {
    fetch("/api/builds/play", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": sid },
      body: JSON.stringify({ buildId: id }),
    }).catch(() => {});
  } else if (kind === "rule") {
    fetch(`/api/rules/${encodeURIComponent(id)}/play`, {
      method: "POST",
      headers: { "x-session-id": sid },
    }).catch(() => {});
  } else {
    fetch(`/api/packs/${encodeURIComponent(id)}/play`, {
      method: "POST",
      headers: { "x-session-id": sid },
    }).catch(() => {});
  }
}

function hasDeepLinkParam(): boolean {
  if (typeof window === "undefined") return false;
  const p = new URLSearchParams(window.location.search);
  return Boolean(p.get("build") || p.get("rule") || p.get("pack"));
}

export default function App() {
  const [lang, setLang] = useState<LangCode>(() => detectLanguage());
  const [a11y, setA11y] = useState<AccessibilitySettings>(() => getAccessibilitySettings());
  const [guestName] = useState(() => getGuestProfile().name);
  const [stage, setStage] = useState<Stage>(() => (hasDeepLinkParam() ? "test" : "landing"));
  const [spec, setSpec] = useState<CharacterSpec>(() => ({
    ...newDefaultCharacter(),
    creator: guestName,
  }));
  const [activeRule, setActiveRule] = useState<RuleMod | null>(null);
  const [workshopRule, setWorkshopRule] = useState<RuleMod>(() => newDefaultRule(guestName));
  const [published, setPublished] = useState<CharacterSpec[]>([]);
  const [publishedRules, setPublishedRules] = useState<RuleMod[]>([]);
  const [roomName, setRoomName] = useState("colony-01");
  const [muted, setMutedState] = useState(isMuted());
  const [toast, setToast] = useState<string | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [legalModal, setLegalModal] = useState<{ open: boolean; tab: LegalTab }>({ open: false, tab: "terms" });
  const isOnline = useOnlineStatus();
  const firstPlayLoggedRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3600);
  }, []);

  const showError = useCallback((msg: string) => {
    setErrorToast(msg);
    setTimeout(() => setErrorToast((cur) => (cur === msg ? null : cur)), 4200);
  }, []);

  useEffect(() => {
    applyDocumentDirection(lang);
  }, [lang]);

  useEffect(() => {
    applyAccessibilityToDocument(a11y);
  }, [a11y]);

  const handleLangChange = useCallback((next: LangCode) => {
    setLanguage(next);
    setLang(next);
  }, []);

  // Track anonymous session analytics (respects consent inside trackAnalyticsEvent)
  useEffect(() => {
    getGuestProfile();
    trackAnalyticsEvent("first_load");
    const sendSessionLength = () => {
      trackAnalyticsEvent("session_length", { sessionLengthMs: Date.now() - BOOT_MS });
    };
    window.addEventListener("pagehide", sendSessionLength);
    window.addEventListener("beforeunload", sendSessionLength);
    return () => {
      window.removeEventListener("pagehide", sendSessionLength);
      window.removeEventListener("beforeunload", sendSessionLength);
    };
  }, []);

  // Load persisted mods & resolve deep links (?build=ID, ?rule=ID, ?pack=ID)
  useEffect(() => {
    const allPub = loadPublished();
    setPublished(allPub);
    const allRules = loadPublishedRules();
    setPublishedRules(allRules);

    const params = new URLSearchParams(window.location.search);
    const buildId = params.get("build");
    const ruleId = params.get("rule");
    const packId = params.get("pack");

    if (packId) {
      fetch(`/api/packs/${encodeURIComponent(packId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((pack: ModPack | null) => {
          if (pack?.character && pack?.rule) {
            setSpec(pack.character);
            setActiveRule(pack.rule);
            setWorkshopRule(pack.rule);
            setRoomName("colony-01");
            setStage("colony");
            recordDeepLinkPlayOnce("pack", packId);
            showToast(`Loaded Mod Pack: ${pack.name}`);
          } else {
            showError("Mod Pack link not found.");
          }
        })
        .catch(() => showError("Unable to load Mod Pack offline."));
      return;
    }

    if (ruleId) {
      const localRule = [...allRules, ...SEED_RULES].find((r) => r.id === ruleId);
      fetch(`/api/rules/${encodeURIComponent(ruleId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((rule: RuleMod | null) => {
          const picked = rule || localRule;
          if (picked) {
            setActiveRule(picked);
            setWorkshopRule(picked);
            setRoomName("colony-01");
            setStage("colony");
            recordDeepLinkPlayOnce("rule", picked.id);
            showToast(`Rule Mod Active: ${picked.name}`);
          } else {
            showError("Rule Mod link not found.");
          }
        })
        .catch(() => {
          if (localRule) {
            setActiveRule(localRule);
            setWorkshopRule(localRule);
            setRoomName("colony-01");
            setStage("colony");
          }
        });
      return;
    }

    if (buildId) {
      const localBuild = [...SHOP_SEED, ...allPub].find((b) => b.id === buildId);
      fetch(`/api/builds/${encodeURIComponent(buildId)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((remoteBuild: CharacterSpec | null) => {
          const picked = remoteBuild || localBuild;
          if (picked) {
            setSpec(picked);
            setRoomName("colony-01");
            setStage("colony");
            recordDeepLinkPlayOnce("build", picked.id);
            showToast(`Loaded Fighter: ${picked.name}`);
          } else {
            showError("Fighter build link not found.");
          }
        })
        .catch(() => {
          if (localBuild) {
            setSpec(localBuild);
            setRoomName("colony-01");
            setStage("colony");
          }
        });
    }
  }, [showError, showToast]);

  const enterPlayFromLanding = useCallback(() => {
    initAudio();
    sfx.whoosh();
    if (!firstPlayLoggedRef.current) {
      firstPlayLoggedRef.current = true;
      trackAnalyticsEvent("first_play", { timeToPlayMs: Date.now() - BOOT_MS });
    }
    setStage("test");
  }, []);

  const quickJoinColony = useCallback(async (overrideRule?: RuleMod | null) => {
    initAudio();
    sfx.whoosh();
    if (overrideRule !== undefined) setActiveRule(overrideRule);
    try {
      const res = await fetch("/api/rooms/quick-join", {
        method: "POST",
        headers: { "x-session-id": getSessionId() },
      });
      const data = await res.json();
      if (data?.id) {
        setRoomName(data.id);
        setStage("colony");
        return;
      }
    } catch {
      /* fallback */
    }
    setRoomName("colony-01");
    setStage("colony");
  }, []);

  const handlePublishBuild = useCallback(
    (s: CharacterSpec) => {
      setPublished((prev) => {
        const id = s.id === "self" ? `pub-${Date.now()}` : s.id;
        const entry: CharacterSpec = { ...s, id, name: s.name || "Custom Build" };
        const next = [entry, ...prev.filter((p) => p.id !== id)];
        savePublished(next);
        showToast(`Published ${entry.name}! Share ID: ${id}`);
        return next;
      });
    },
    [showToast],
  );

  const handlePublishRule = useCallback(
    (rule: RuleMod) => {
      setPublishedRules((prev) => {
        const next = [rule, ...prev.filter((r) => r.id !== rule.id)];
        savePublishedRules(next);
        return next;
      });
      setActiveRule(rule);
      showToast(`Rule Mod Published: ${rule.name}`);
    },
    [showToast],
  );

  const handlePublishPack = useCallback(
    (pack: ModPack) => {
      setPublished((prev) => {
        const next = [pack.character, ...prev.filter((p) => p.id !== pack.character.id)];
        savePublished(next);
        return next;
      });
      setPublishedRules((prev) => {
        const next = [pack.rule, ...prev.filter((r) => r.id !== pack.rule.id)];
        savePublishedRules(next);
        return next;
      });
      setActiveRule(pack.rule);
      showToast(`Mod Pack Published: ${pack.name}`);
    },
    [showToast],
  );

  const handleEquipLive = useCallback((s: CharacterSpec) => {
    setSpec({ ...s, id: "self", creator: getGuestProfile().name });
  }, []);

  const handleRemixBuild = useCallback((s: CharacterSpec) => {
    setSpec({ ...s, id: "self", creator: getGuestProfile().name });
    setStage("lab");
  }, []);

  const handleRemixRule = useCallback((r: RuleMod) => {
    setWorkshopRule({ ...r, id: "self-rule", creator: getGuestProfile().name });
    setStage("workshop");
  }, []);

  const handleRemixPack = useCallback((pack: ModPack) => {
    const gName = getGuestProfile().name;
    setSpec({ ...pack.character, id: "self", creator: gName });
    setWorkshopRule({ ...pack.rule, id: "self-rule", creator: gName });
    setStage("workshop");
  }, []);

  const toggleMute = () => {
    initAudio();
    const m = !muted;
    setMuted(m);
    setMutedState(m);
  };

  const handleBottomNav = (tab: NavTab) => {
    initAudio();
    sfx.uiClick();
    if (tab === "play") setStage("play");
    else if (tab === "workshop") setStage("workshop");
    else if (tab === "shop") setStage("shop");
    else setStage("profile");
  };

  const navVisible = stage === "play" || stage === "workshop" || stage === "shop" || stage === "profile" || stage === "lab";
  const activeNavTab: NavTab =
    stage === "workshop" ? "workshop" : stage === "shop" ? "shop" : stage === "profile" ? "profile" : "play";

  const myModIds = Array.from(
    new Set([
      ...published.map((b) => b.id),
      ...publishedRules.map((r) => r.id),
    ]),
  );

  return (
    <div className="fixed inset-0 bg-[#05060a] text-slate-100 overflow-hidden font-sans">
      {/* Global Offline Banner */}
      {!isOnline && (
        <div className="fixed top-0 left-0 right-0 z-[90] bg-amber-500 text-black text-xs font-bold px-3 py-1.5 flex items-center justify-center gap-2 shadow-lg">
          <WifiOff size={13} />
          {t("offlineBanner", lang)}
        </div>
      )}

      {/* Global Mute Button on Non-Arena Screens */}
      {navVisible && (
        <button
          onClick={toggleMute}
          aria-label="Toggle audio"
          className="fixed top-3 end-3 z-[60] min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-black/75 backdrop-blur border border-white/15 hover:bg-white/10"
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
      )}

      {/* Success Toast */}
      {toast && (
        <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[85] max-w-[92vw] px-4 py-2.5 rounded-xl bg-cyan-500/25 border border-cyan-400/60 backdrop-blur-md text-cyan-100 text-xs font-bold shadow-2xl text-center">
          {toast}
        </div>
      )}

      {/* Clear Error Toast */}
      {errorToast && (
        <div className="fixed top-12 left-1/2 -translate-x-1/2 z-[86] max-w-[92vw] px-4 py-2.5 rounded-xl bg-rose-500/25 border border-rose-400/60 backdrop-blur-md text-rose-100 text-xs font-bold shadow-2xl flex items-center gap-2">
          <AlertTriangle size={14} className="text-rose-300 shrink-0" />
          <span>{errorToast}</span>
        </div>
      )}

      {/* Branded Clean Landing Screen */}
      {stage === "landing" && (
        <LandingScreen
          lang={lang}
          onPlay={enterPlayFromLanding}
          onOpenLegal={(tab) => setLegalModal({ open: true, tab })}
        />
      )}

      {/* Stage: Play Hub (one-thumb launcher) */}
      {stage === "play" && (
        <div className="h-full w-full overflow-y-auto px-4 pt-6 pb-28 bg-gradient-to-b from-[#070b14] via-[#05060a] to-[#080d18]">
          <div className="max-w-xl mx-auto space-y-5">
            <header>
              <div className="text-[11px] font-orbitron uppercase tracking-widest text-cyan-300">
                {t("brand", lang)} · COLONY HUB
              </div>
              <h1 className="text-2xl sm:text-3xl font-black font-orbitron text-white mt-0.5">DROP INTO BATTLE</h1>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300 mt-1">
                <span>
                  Playing as <span className="text-cyan-300 font-semibold">{getGuestProfile().name}</span>
                </span>
                <span className="text-slate-600">·</span>
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <Globe2 size={12} className="text-cyan-400" /> {t("regionNote", lang)}
                </span>
              </div>
            </header>

            {/* Primary CTA: Quick-Join Always-Alive Colony */}
            <button
              onClick={() => quickJoinColony()}
              className="w-full min-h-[64px] p-4 rounded-2xl bg-gradient-to-r from-cyan-500 via-teal-400 to-emerald-400 text-black font-black text-base font-orbitron flex items-center justify-between shadow-xl shadow-cyan-500/25 active:scale-[0.98] transition"
            >
              <div className="text-start">
                <div className="flex items-center gap-2">
                  <Zap size={18} /> {t("quickJoinColony", lang)}
                </div>
                <div className="text-xs font-sans font-semibold text-slate-900/85 mt-0.5">
                  {t("quickJoinSub", lang)}
                </div>
              </div>
              <Play size={22} />
            </button>

            {/* Active Loadout Summary */}
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-300 font-orbitron">
                    {t("equippedFighter", lang)}
                  </div>
                  <div className="text-base font-bold text-slate-100">{spec.name}</div>
                </div>
                <button
                  onClick={() => {
                    sfx.uiClick();
                    setStage("lab");
                  }}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-orbitron flex items-center gap-1.5"
                >
                  <Sparkles size={14} /> {t("customize", lang)}
                </button>
              </div>

              <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] uppercase tracking-wider text-slate-300 font-orbitron">
                    {t("activeRuleMod", lang)}
                  </div>
                  <div className="text-sm font-bold text-amber-300 flex items-center gap-1.5">
                    {activeRule ? activeRule.name : "Standard Colony Rules"}
                    <span className="inline-flex items-center gap-0.5 text-[11px] text-emerald-300 font-normal">
                      <ShieldCheck size={11} /> Verified
                    </span>
                  </div>
                </div>
                <button
                  onClick={() => {
                    sfx.uiClick();
                    setStage("workshop");
                  }}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-bold font-orbitron flex items-center gap-1.5"
                >
                  <Sliders size={14} /> {t("editRule", lang)}
                </button>
              </div>
            </div>

            {/* Quick Mode Tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                onClick={() => {
                  initAudio();
                  sfx.uiClick();
                  setRoomName("");
                  setStage("colony");
                }}
                className="min-h-[56px] p-4 rounded-2xl border border-white/10 bg-white/[0.03] text-start active:bg-white/10"
              >
                <div className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Compass size={16} className="text-cyan-400" /> {t("browseSectors", lang)}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">See human + bot counts per room</div>
              </button>

              <button
                onClick={() => {
                  initAudio();
                  sfx.uiClick();
                  setStage("test");
                }}
                className="min-h-[56px] p-4 rounded-2xl border border-white/10 bg-white/[0.03] text-start active:bg-white/10"
              >
                <div className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Play size={16} className="text-emerald-400" /> {t("tutorialArena", lang)}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">Practice moves against target dummies</div>
              </button>

              <button
                onClick={() => {
                  initAudio();
                  sfx.uiClick();
                  setStage("lab");
                }}
                className="min-h-[56px] p-4 rounded-2xl border border-white/10 bg-white/[0.03] text-start active:bg-white/10"
              >
                <div className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Sparkles size={16} className="text-purple-400" /> {t("aiCharacterLab", lang)}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">Describe a fighter in any language</div>
              </button>

              <button
                onClick={() => {
                  initAudio();
                  sfx.uiClick();
                  setStage("intro");
                }}
                className="min-h-[56px] p-4 rounded-2xl border border-white/10 bg-white/[0.03] text-start active:bg-white/10"
              >
                <div className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <ShieldCheck size={16} className="text-amber-400" /> {t("routineIntro", lang)}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">Replay the Awakening sequence</div>
              </button>
            </div>

            <footer className="pt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-slate-400">
              <button onClick={() => setLegalModal({ open: true, tab: "terms" })} className="min-h-[44px] px-2 hover:text-cyan-300">
                {t("terms", lang)}
              </button>
              <button onClick={() => setLegalModal({ open: true, tab: "privacy" })} className="min-h-[44px] px-2 hover:text-cyan-300">
                {t("privacy", lang)}
              </button>
              <button onClick={() => setLegalModal({ open: true, tab: "content" })} className="min-h-[44px] px-2 hover:text-cyan-300">
                {t("contentPolicy", lang)}
              </button>
              <button onClick={() => setLegalModal({ open: true, tab: "report" })} className="min-h-[44px] px-2 hover:text-cyan-300">
                {t("reportTakedown", lang)}
              </button>
            </footer>
          </div>
        </div>
      )}

      {stage === "intro" && (
        <Suspense fallback={<ModuleLoadingProgress label={t("loadingScreen", lang)} />}>
          <RoutineCity
            spec={spec}
            onAwakened={() => setStage("lab")}
            onSkip={() => {
              initAudio();
              quickJoinColony();
            }}
          />
        </Suspense>
      )}

      {stage === "lab" && (
        <div className="h-full w-full pb-16">
          <Suspense fallback={<ModuleLoadingProgress label={t("loadingScreen", lang)} />}>
            <CharacterLab
              initial={spec}
              onBack={() => setStage("play")}
              onTestRoom={(s) => {
                setSpec(s);
                setStage("test");
              }}
              onEnterColony={(s) => {
                setSpec(s);
                quickJoinColony();
              }}
              onPublish={handlePublishBuild}
              onErrorToast={showError}
            />
          </Suspense>
        </div>
      )}

      {stage === "workshop" && (
        <Suspense fallback={<ModuleLoadingProgress label={t("loadingScreen", lang)} />}>
          <RuleWorkshop
            character={spec}
            initialRule={workshopRule}
            onRuleChange={(r) => setWorkshopRule(r)}
            onPlayWithRule={(r) => {
              setWorkshopRule(r);
              quickJoinColony(r);
            }}
            onPublishRule={handlePublishRule}
            onPublishPack={handlePublishPack}
            onErrorToast={showError}
            onOpenLab={() => setStage("lab")}
          />
        </Suspense>
      )}

      {stage === "shop" && (
        <Suspense fallback={<ModuleLoadingProgress label={t("loadingScreen", lang)} />}>
          <CreatorShop
            open={true}
            inline={true}
            published={[...SHOP_SEED, ...published]}
            publishedRules={publishedRules}
            onEquip={(s) => {
              handleEquipLive(s);
              showToast(`Equipped ${s.name}`);
              quickJoinColony();
            }}
            onRemix={handleRemixBuild}
            onPlayRule={(r) => {
              setWorkshopRule(r);
              quickJoinColony(r);
            }}
            onRemixRule={handleRemixRule}
            onPlayPack={(p) => {
              handleEquipLive(p.character);
              setWorkshopRule(p.rule);
              quickJoinColony(p.rule);
            }}
            onRemixPack={handleRemixPack}
            onToast={showToast}
          />
        </Suspense>
      )}

      {stage === "profile" && (
        <Suspense fallback={<ModuleLoadingProgress label={t("loadingScreen", lang)} />}>
          <ProfileScreen
            myModIds={myModIds}
            lang={lang}
            onLangChange={handleLangChange}
            onA11yChange={setA11y}
            onOpenLab={() => setStage("lab")}
            onOpenLegal={(tab) => setLegalModal({ open: true, tab })}
            onToast={showToast}
          />
        </Suspense>
      )}

      {stage === "test" && (
        <ArenaStage
          spec={spec}
          roomName="test"
          isColony={false}
          published={published}
          publishedRules={publishedRules}
          activeRule={activeRule}
          lang={lang}
          colorblindSafe={a11y.colorblindSafe}
          onActiveRuleChange={setActiveRule}
          onBack={() => setStage("play")}
          onEnterColonyFromTest={() => quickJoinColony()}
          onOpenWorkshop={() => setStage("workshop")}
          onPublishEquip={handleEquipLive}
          onRemixBuild={handleRemixBuild}
          onRemixRule={handleRemixRule}
          onRemixPack={handleRemixPack}
          onToast={showToast}
        />
      )}

      {stage === "colony" && (
        <ArenaStage
          spec={spec}
          roomName={roomName}
          isColony={true}
          published={published}
          publishedRules={publishedRules}
          activeRule={activeRule}
          lang={lang}
          colorblindSafe={a11y.colorblindSafe}
          onActiveRuleChange={setActiveRule}
          onBack={() => setStage("play")}
          onPublishEquip={handleEquipLive}
          onRemixBuild={handleRemixBuild}
          onRemixRule={handleRemixRule}
          onRemixPack={handleRemixPack}
          onToast={showToast}
        />
      )}

      {navVisible && <BottomNav active={activeNavTab} lang={lang} onSelect={handleBottomNav} />}

      <CookieNotice lang={lang} onOpenPrivacy={() => setLegalModal({ open: true, tab: "privacy" })} />

      {legalModal.open && (
        <Suspense fallback={null}>
          <LegalModal
            open={legalModal.open}
            initialTab={legalModal.tab}
            lang={lang}
            onClose={() => setLegalModal((prev) => ({ ...prev, open: false }))}
          />
        </Suspense>
      )}

      <div className="pointer-events-none fixed inset-0 z-10" style={{ boxShadow: "inset 0 0 180px rgba(0,0,0,0.6)" }} />
    </div>
  );
}
