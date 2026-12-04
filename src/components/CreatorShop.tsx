import { useEffect, useState } from "react";
import {
  X,
  Zap,
  Copy,
  Sparkles,
  Check,
  Activity,
  RefreshCw,
  ShieldCheck,
  Flame,
  Flag,
  UserPlus,
  UserCheck,
  ThumbsUp,
  Trophy,
  Package,
  Sliders,
} from "lucide-react";
import { ELEMENT_LABELS, HEAD_GEAR_LABELS, BODY_ARMOR_LABELS, statArchetype, type CharacterSpec } from "@/types/character";
import type { ModPack, RuleMod } from "@/types/mods";
import { LIGHTING_PRESETS } from "@/types/mods";
import {
  SKILL_BUDGET_MAX,
  SKILL_ELEMENT_COLORS,
  computeSkillBudget,
  type CustomSkill,
} from "@/types/skills";
import { sfx } from "@/game/audio";
import { getGuestProfile, getSessionId, toggleFollowCreator, trackAnalyticsEvent } from "@/utils/guest";
import SkillIcon from "./SkillIcon";

interface ModStat {
  plays: number;
  remixes: number;
  votes: number;
  createdAt: number;
}

type BuildWithStat = CharacterSpec & { statsMeta?: ModStat };
type RuleWithStat = RuleMod & { stats?: ModStat };
type PackWithStat = ModPack & { stats?: ModStat };
type SkillWithStat = CustomSkill & { stats?: ModStat };

interface DailyRulePayload {
  dayKey: string;
  countdownMs: number;
  rule: RuleMod | null;
  leaderboard: { playerId: string; name: string; kills: number }[];
}

interface Props {
  open: boolean;
  inline?: boolean;
  onClose?: () => void;
  published: CharacterSpec[];
  publishedRules?: RuleMod[];
  savedSkills?: CustomSkill[];
  onEquip: (spec: CharacterSpec) => void;
  onRemix: (spec: CharacterSpec) => void;
  onPlayRule?: (rule: RuleMod) => void;
  onRemixRule?: (rule: RuleMod) => void;
  onPlayPack?: (pack: ModPack) => void;
  onRemixPack?: (pack: ModPack) => void;
  onEquipSkill?: (skill: CustomSkill) => void;
  onRemixSkill?: (skill: CustomSkill) => void;
  onToast?: (msg: string) => void;
}

function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = String(Math.floor(s / 3600)).padStart(2, "0");
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export default function CreatorShop({
  open,
  inline = false,
  onClose,
  published,
  publishedRules = [],
  savedSkills = [],
  onEquip,
  onRemix,
  onPlayRule,
  onRemixRule,
  onPlayPack,
  onRemixPack,
  onEquipSkill,
  onRemixSkill,
  onToast,
}: Props) {
  const [tab, setTab] = useState<"trending" | "rules" | "characters" | "skills" | "packs">("trending");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [votedIds, setVotedIds] = useState<Set<string>>(new Set());
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());
  const [following, setFollowing] = useState<string[]>(getGuestProfile().following);

  const [builds, setBuilds] = useState<BuildWithStat[]>([]);
  const [rules, setRules] = useState<RuleWithStat[]>([]);
  const [packs, setPacks] = useState<PackWithStat[]>([]);
  const [skills, setSkills] = useState<SkillWithStat[]>([]);
  const [modOfDay, setModOfDay] = useState<{ type: "rule" | "build"; item: RuleWithStat | BuildWithStat } | null>(null);
  const [daily, setDaily] = useState<DailyRulePayload | null>(null);
  const [countdownMs, setCountdownMs] = useState(0);

  useEffect(() => {
    if (!open && !inline) return;
    let active = true;
    setLoading(true);

    Promise.all([
      fetch("/api/shop/trending").then((r) => r.json()).catch(() => null),
      fetch("/api/daily-rule").then((r) => r.json()).catch(() => null),
    ]).then(([trendData, dailyData]) => {
      if (!active) return;
      if (trendData) {
        const srvBuilds: BuildWithStat[] = (trendData.trendingBuilds || []).map((b: CharacterSpec & { stats: ModStat; statsMeta?: ModStat }) => ({
          ...b,
          statsMeta: (b as unknown as { stats: ModStat }).stats,
        }));
        // Merge any local-only published items safely
        const mergedBuilds = [...srvBuilds];
        for (const localB of published) {
          if (!mergedBuilds.some((m) => m.id === localB.id)) {
            mergedBuilds.push(localB);
          }
        }
        setBuilds(mergedBuilds);

        const srvRules: RuleWithStat[] = trendData.trendingRules || [];
        const mergedRules = [...srvRules];
        for (const lr of publishedRules) {
          if (!mergedRules.some((r) => r.id === lr.id)) {
            mergedRules.push(lr);
          }
        }
        setRules(mergedRules);
        setPacks(trendData.trendingPacks || []);

        const srvSkills: SkillWithStat[] = trendData.trendingSkills || [];
        const mergedSkills = [...srvSkills];
        for (const ls of savedSkills) {
          if (!mergedSkills.some((sk) => sk.id === ls.id)) mergedSkills.push(ls);
        }
        setSkills(mergedSkills);

        setModOfDay(trendData.modOfTheDay || null);
      }
      if (dailyData) {
        setDaily(dailyData);
        setCountdownMs(dailyData.countdownMs || 0);
      }
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [open, inline, published, publishedRules, savedSkills]);

  useEffect(() => {
    if (!countdownMs) return;
    const iv = setInterval(() => {
      setCountdownMs((c) => Math.max(0, c - 1000));
    }, 1000);
    return () => clearInterval(iv);
  }, [countdownMs]);

  if (!open && !inline) return null;

  const copyLink = (id: string, param: "build" | "rule" | "pack" | "skill") => {
    sfx.uiClick();
    const url = `${window.location.origin}/?${param}=${id}`;
    navigator.clipboard.writeText(url).catch(() => {});
    setCopiedId(id);
    trackAnalyticsEvent("share", { targetId: id });
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleFollow = (creatorName: string) => {
    sfx.uiClick();
    const updated = toggleFollowCreator(creatorName);
    setFollowing(updated.following);
  };

  const handleReport = (targetType: "build" | "rule" | "pack" | "skill", targetId: string, targetName: string) => {
    sfx.uiClick();
    setReportedIds((prev) => new Set(prev).add(targetId));
    fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
      body: JSON.stringify({ targetType, targetId, targetName, reason: "Flagged by community player" }),
    }).catch(() => {});
    onToast?.(`Reported "${targetName}" for review.`);
  };

  const handleVoteSkill = (skillId: string) => {
    if (votedIds.has(skillId)) return;
    sfx.uiClick();
    setVotedIds((prev) => new Set(prev).add(skillId));
    fetch(`/api/skills/${encodeURIComponent(skillId)}/vote`, { method: "POST" }).catch(() => {});
    setSkills((prev) =>
      prev.map((sk) =>
        sk.id === skillId
          ? { ...sk, stats: { ...(sk.stats || { plays: 0, remixes: 0, votes: 0, createdAt: 0 }), votes: (sk.stats?.votes || 0) + 1 } }
          : sk,
      ),
    );
  };

  const handleVoteRule = (ruleId: string) => {
    if (votedIds.has(ruleId)) return;
    sfx.uiClick();
    setVotedIds((prev) => new Set(prev).add(ruleId));
    fetch(`/api/rules/${ruleId}/vote`, { method: "POST" }).catch(() => {});
    setRules((prev) =>
      prev.map((r) =>
        r.id === ruleId
          ? { ...r, stats: { ...(r.stats || { plays: 0, remixes: 0, votes: 0, createdAt: 0 }), votes: (r.stats?.votes || 0) + 1 } }
          : r,
      ),
    );
  };

  const handleVoteBuild = (buildId: string) => {
    if (votedIds.has(buildId)) return;
    sfx.uiClick();
    setVotedIds((prev) => new Set(prev).add(buildId));
    fetch("/api/builds/vote", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buildId }),
    }).catch(() => {});
  };

  const content = (
    <div className={inline ? "h-full w-full overflow-y-auto bg-[#05060a] text-slate-100 pb-24" : "w-full max-w-4xl max-h-[88vh] overflow-y-auto rounded-2xl border border-cyan-500/30 bg-[#0a0e16] shadow-2xl"} onClick={(e) => e.stopPropagation()}>
      <div className="sticky top-0 flex items-center justify-between p-4 border-b border-white/10 bg-[#0a0e16]/95 backdrop-blur z-10">
        <div>
          <h2 className="text-lg font-black tracking-tight text-cyan-300 font-orbitron">CREATOR SHOP & RULE MARKET</h2>
          <p className="text-xs text-slate-400">Sorted by real community plays · Zero pay-to-win</p>
        </div>
        {!inline && onClose && (
          <button onClick={onClose} className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-400">
            <X size={20} />
          </button>
        )}
      </div>

      <div className="p-4 max-w-5xl mx-auto space-y-4">
        {/* Daily Rule Spotlight & Leaderboard */}
        {daily?.rule && (
          <div className="rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-950/30 to-[#0a0e16] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 text-amber-300 text-xs font-black font-orbitron">
                <Trophy size={15} /> DAILY RULE CHALLENGE
              </div>
              <div className="text-xs font-mono text-amber-200 tabular-nums">
                Resets in {formatCountdown(countdownMs)}
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-lg font-black text-white font-orbitron">{daily.rule.name}</div>
                <div className="text-xs text-slate-300 mt-0.5">
                  by {daily.rule.creator} · Grav {daily.rule.gravity}x · Spd {daily.rule.speedMult}x · Dmg {daily.rule.damageMult}x
                </div>
                <div className="inline-flex items-center gap-1 text-[11px] text-emerald-300 mt-1">
                  <ShieldCheck size={12} /> Sandbox-Verified: cannot break the game
                </div>
              </div>
              {onPlayRule && (
                <button
                  onClick={() => { sfx.ruleActivate(); onPlayRule(daily.rule!); }}
                  className="min-h-[48px] px-4 rounded-xl bg-amber-500 text-black font-black text-xs font-orbitron hover:bg-amber-400 whitespace-nowrap"
                >
                  Play Daily Rule
                </button>
              )}
            </div>
            {daily.leaderboard && daily.leaderboard.length > 0 && (
              <div className="mt-3 pt-3 border-t border-amber-500/20 grid grid-cols-1 sm:grid-cols-3 gap-2">
                {daily.leaderboard.slice(0, 3).map((entry, idx) => (
                  <div key={entry.playerId} className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-black/40 text-xs">
                    <span className="truncate text-slate-200">
                      #{idx + 1} {entry.name}
                    </span>
                    <span className="font-mono text-amber-300 font-bold tabular-nums">{entry.kills} Kills</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Mod of the Day */}
        {modOfDay && (
          <div className="rounded-xl border border-cyan-500/35 bg-cyan-950/20 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-bold text-cyan-300 font-orbitron flex items-center gap-1.5">
                <Flame size={14} className="text-orange-400" /> MOD OF THE DAY
              </div>
              <div className="text-base font-black text-white font-orbitron mt-0.5">{modOfDay.item.name}</div>
              <div className="text-xs text-slate-400">
                by {modOfDay.item.creator} · {modOfDay.type === "rule" ? "World Rule Mod" : "Character Build"}
              </div>
            </div>
            {modOfDay.type === "rule" && onPlayRule ? (
              <button
                onClick={() => onPlayRule(modOfDay.item as RuleMod)}
                className="min-h-[44px] px-4 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron"
              >
                Drop In
              </button>
            ) : (
              <button
                onClick={() => onEquip(modOfDay.item as CharacterSpec)}
                className="min-h-[44px] px-4 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron"
              >
                Equip Build
              </button>
            )}
          </div>
        )}

        {/* Category Filter Tabs */}
        <div className="grid grid-cols-5 gap-1.5 bg-white/[0.03] p-1 rounded-xl border border-white/10">
          {(
            [
              { id: "trending", label: "Trending" },
              { id: "rules", label: "Rules" },
              { id: "characters", label: "Fighters" },
              { id: "skills", label: "Skills" },
              { id: "packs", label: "Packs" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => { sfx.uiClick(); setTab(t.id); }}
              className={`min-h-[44px] rounded-lg text-[11px] sm:text-xs font-bold font-orbitron transition whitespace-nowrap ${
                tab === t.id ? "bg-cyan-500/20 text-cyan-200 border border-cyan-500/40" : "text-slate-400"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Skeleton Loaders */}
        {loading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[0, 1, 2, 3].map((k) => (
              <div key={k} className="h-36 rounded-xl border border-white/10 bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        )}

        {/* Trending & Rules */}
        {!loading && (tab === "trending" || tab === "rules") && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {rules.map((r) => {
              const plays = r.stats?.plays || 0;
              const remixes = r.stats?.remixes || 0;
              const votes = r.stats?.votes || 0;
              const isFollowed = following.includes(r.creator);
              const preset = LIGHTING_PRESETS[r.lighting] || LIGHTING_PRESETS.neon;
              return (
                <div key={r.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-black text-white font-orbitron truncate">
                        <Sliders size={14} style={{ color: preset.accentHex }} /> {r.name}
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-2 mt-0.5">
                        <span>by {r.creator}</span>
                        <button
                          onClick={() => handleFollow(r.creator)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] ${
                            isFollowed ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-slate-300"
                          }`}
                        >
                          {isFollowed ? <UserCheck size={10} /> : <UserPlus size={10} />}
                          {isFollowed ? "Following" : "Follow"}
                        </button>
                      </div>
                    </div>
                    <button
                      onClick={() => handleReport("rule", r.id, r.name)}
                      disabled={reportedIds.has(r.id)}
                      aria-label={`Report ${r.name}`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:text-rose-400"
                    >
                      <Flag size={14} />
                    </button>
                  </div>

                  <div className="text-[11px] text-emerald-300 flex items-center gap-1">
                    <ShieldCheck size={12} /> Sandbox-Verified: cannot break the game
                  </div>

                  <div className="text-[11px] font-mono text-slate-300">
                    Grav {r.gravity}x · Spd {r.speedMult}x · Dmg {r.damageMult}x · Size {r.size}x · {r.lighting}
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400 tabular-nums">
                    <span className="text-cyan-300 flex items-center gap-1"><Activity size={11} /> {plays} Plays</span>
                    <span className="text-amber-300 flex items-center gap-1"><RefreshCw size={11} /> {remixes} Remixes</span>
                    <span className="text-emerald-300 flex items-center gap-1"><ThumbsUp size={11} /> {votes}</span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {onPlayRule && (
                      <button
                        onClick={() => { sfx.ruleActivate(); onPlayRule(r); }}
                        className="min-h-[44px] rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-orbitron flex items-center justify-center gap-1"
                      >
                        <Zap size={12} /> Play
                      </button>
                    )}
                    {onRemixRule && (
                      <button
                        onClick={() => {
                          sfx.uiClick();
                          fetch(`/api/rules/${r.id}/remix`, { method: "POST" }).catch(() => {});
                          trackAnalyticsEvent("remix", { targetId: r.id });
                          onRemixRule(r);
                        }}
                        className="min-h-[44px] rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-bold font-orbitron flex items-center justify-center gap-1"
                      >
                        <Sparkles size={12} /> Remix
                      </button>
                    )}
                    <button
                      onClick={() => handleVoteRule(r.id)}
                      className="min-h-[44px] rounded-lg bg-white/5 border border-white/10 text-slate-200 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <ThumbsUp size={12} /> Vote
                    </button>
                    <button
                      onClick={() => copyLink(r.id, "rule")}
                      className="min-h-[44px] rounded-lg bg-white/5 border border-white/10 text-slate-200 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      {copiedId === r.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Characters */}
        {!loading && (tab === "trending" || tab === "characters") && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {builds.map((c, i) => {
              const plays = c.statsMeta?.plays || 0;
              const remixes = c.statsMeta?.remixes || 0;
              const isFollowed = following.includes(c.creator);
              const arch = statArchetype(c.stats);
              return (
                <div key={c.id || i} className="rounded-xl border border-white/10 bg-white/[0.02] p-3.5 space-y-2.5">
                  <div className="flex items-start gap-3">
                    <div
                      className="w-11 h-11 rounded-lg flex-shrink-0 flex items-center justify-center"
                      style={{ background: `radial-gradient(circle, ${c.auraColor}40, transparent)`, border: `1px solid ${c.auraColor}50` }}
                    >
                      <div className="w-5 h-5 rounded" style={{ background: c.primaryColor }} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className="font-bold text-sm text-slate-100 truncate font-orbitron">{c.name}</div>
                        <button
                          onClick={() => handleReport("build", c.id, c.name)}
                          disabled={reportedIds.has(c.id)}
                          aria-label={`Report ${c.name}`}
                          className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-rose-400"
                        >
                          <Flag size={13} />
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center gap-2">
                        <span>by {c.creator}</span>
                        <button
                          onClick={() => handleFollow(c.creator)}
                          className={`px-1.5 py-0.5 rounded text-[10px] ${
                            isFollowed ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-slate-300"
                          }`}
                        >
                          {isFollowed ? "Following" : "Follow"}
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1 font-mono">
                        {HEAD_GEAR_LABELS[c.headGear]} · {BODY_ARMOR_LABELS[c.bodyArmor]} · {arch} · {ELEMENT_LABELS[c.power.element].split(" — ")[0]}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                    <span className="text-cyan-300 flex items-center gap-1"><Activity size={11} /> {plays} Plays</span>
                    <span className="text-amber-300 flex items-center gap-1"><RefreshCw size={11} /> {remixes} Remixes</span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    <button
                      onClick={() => { sfx.ruleActivate(); onEquip(c); }}
                      className="min-h-[44px] text-xs font-bold rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 flex items-center justify-center gap-1 font-orbitron"
                    >
                      <Zap size={12} /> Equip
                    </button>
                    <button
                      onClick={() => {
                        sfx.uiClick();
                        fetch("/api/builds/remix", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ buildId: c.id }),
                        }).catch(() => {});
                        trackAnalyticsEvent("remix", { targetId: c.id });
                        onRemix(c);
                      }}
                      className="min-h-[44px] text-xs font-bold rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/40 flex items-center justify-center gap-1 font-orbitron"
                    >
                      <Sparkles size={12} /> Remix
                    </button>
                    <button
                      onClick={() => handleVoteBuild(c.id)}
                      className="min-h-[44px] text-xs font-bold rounded-lg bg-white/5 text-slate-300 border border-white/10 flex items-center justify-center gap-1"
                    >
                      <ThumbsUp size={12} />
                    </button>
                    <button
                      onClick={() => copyLink(c.id, "build")}
                      className="min-h-[44px] text-xs font-bold rounded-lg bg-white/5 text-slate-300 border border-white/10 flex items-center justify-center gap-1"
                    >
                      {copiedId === c.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Custom Skills */}
        {!loading && (tab === "trending" || tab === "skills") && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {skills.map((sk) => {
              const budget = computeSkillBudget(sk);
              const col = sk.color || SKILL_ELEMENT_COLORS[sk.element];
              const plays = sk.stats?.plays || 0;
              const remixes = sk.stats?.remixes || 0;
              const votes = sk.stats?.votes || 0;
              return (
                <div key={sk.id} className="rounded-xl border border-white/10 bg-white/[0.02] p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center border shrink-0"
                        style={{ borderColor: `${col}88`, background: `${col}20` }}
                      >
                        <SkillIcon name={sk.icon} size={18} style={{ color: col }} />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-white font-orbitron truncate">{sk.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          by {sk.creator || "Runner"} · {sk.shape} · {sk.element}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => handleReport("skill", sk.id, sk.name)}
                      disabled={reportedIds.has(sk.id)}
                      aria-label={`Report ${sk.name}`}
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-rose-400"
                    >
                      <Flag size={13} />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-300">
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-200">{budget.total}/{SKILL_BUDGET_MAX} PT</span>
                    <span>PWR {sk.power} · RNG {sk.range} · SPD {sk.speed}</span>
                    <span>CD {sk.cooldown}s · {sk.cost}E</span>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400 tabular-nums">
                    <span className="text-cyan-300 flex items-center gap-1"><Activity size={11} /> {plays}</span>
                    <span className="text-amber-300 flex items-center gap-1"><RefreshCw size={11} /> {remixes}</span>
                    <span className="text-emerald-300 flex items-center gap-1"><ThumbsUp size={11} /> {votes}</span>
                  </div>

                  <div className="grid grid-cols-4 gap-1.5">
                    {onEquipSkill && (
                      <button
                        onClick={() => { sfx.ruleActivate(); onEquipSkill(sk); }}
                        className="min-h-[44px] rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs font-bold font-orbitron flex items-center justify-center gap-1"
                      >
                        <Zap size={12} /> Equip
                      </button>
                    )}
                    {onRemixSkill && (
                      <button
                        onClick={() => {
                          sfx.uiClick();
                          fetch(`/api/skills/${encodeURIComponent(sk.id)}/remix`, { method: "POST" }).catch(() => {});
                          onRemixSkill(sk);
                        }}
                        className="min-h-[44px] rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-bold font-orbitron flex items-center justify-center gap-1"
                      >
                        <Sparkles size={12} /> Remix
                      </button>
                    )}
                    <button
                      onClick={() => handleVoteSkill(sk.id)}
                      className="min-h-[44px] rounded-lg bg-white/5 border border-white/10 text-slate-300 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      <ThumbsUp size={12} />
                    </button>
                    <button
                      onClick={() => copyLink(sk.id, "skill")}
                      className="min-h-[44px] rounded-lg bg-white/5 border border-white/10 text-slate-300 text-xs font-bold flex items-center justify-center gap-1"
                    >
                      {copiedId === sk.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Mod Packs */}
        {!loading && tab === "packs" && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {packs.length === 0 && (
              <div className="col-span-full text-center py-8 text-slate-500 text-sm">
                No Mod Packs published yet. Bundle your Fighter + Rule inside the Workshop!
              </div>
            )}
            {packs.map((p) => (
              <div key={p.id} className="rounded-xl border border-purple-500/30 bg-purple-950/15 p-3.5 space-y-2.5">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="text-sm font-black text-purple-200 font-orbitron flex items-center gap-1.5">
                      <Package size={15} /> {p.name}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      by {p.creator} · Fighter: {p.character.name} + Rule: {p.rule.name}
                    </div>
                  </div>
                  <button
                    onClick={() => handleReport("pack", p.id, p.name)}
                    disabled={reportedIds.has(p.id)}
                    aria-label={`Report ${p.name}`}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-rose-400"
                  >
                    <Flag size={13} />
                  </button>
                </div>

                <div className="text-[11px] text-emerald-300 flex items-center gap-1">
                  <ShieldCheck size={12} /> Sandbox-Verified: cannot break the game
                </div>

                <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
                  <span className="text-cyan-300">{p.stats?.plays || 0} Plays</span>
                  <span className="text-amber-300">{p.stats?.remixes || 0} Remixes</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {onPlayPack && (
                    <button
                      onClick={() => { sfx.ruleActivate(); onPlayPack(p); }}
                      className="min-h-[44px] rounded-lg bg-purple-500/25 border border-purple-500/50 text-purple-100 text-xs font-bold font-orbitron"
                    >
                      Play Pack
                    </button>
                  )}
                  {onRemixPack && (
                    <button
                      onClick={() => {
                        sfx.uiClick();
                        fetch(`/api/packs/${p.id}/remix`, { method: "POST" }).catch(() => {});
                        trackAnalyticsEvent("remix", { targetId: p.id });
                        onRemixPack(p);
                      }}
                      className="min-h-[44px] rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-200 text-xs font-bold font-orbitron"
                    >
                      Remix Pack
                    </button>
                  )}
                  <button
                    onClick={() => copyLink(p.id, "pack")}
                    className="min-h-[44px] rounded-lg bg-white/5 border border-white/10 text-slate-200 text-xs font-bold flex items-center justify-center gap-1"
                  >
                    {copiedId === p.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />} Link
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  if (inline) return content;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={onClose}>
      {content}
    </div>
  );
}
