import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  Check,
  Copy,
  Play,
  Share2,
  ShieldCheck,
  Sparkles,
  Upload,
  AlertTriangle,
  Lock,
  Plus,
  Zap,
} from "lucide-react";
import type { CharacterSpec } from "@/types/character";
import {
  BONUS_SKILL_ICON_NAMES,
  SKILL_ELEMENTS,
  SKILL_ELEMENT_COLORS,
  SKILL_ELEMENT_LABELS,
  SKILL_ICON_NAMES,
  SKILL_SHAPES,
  SKILL_SHAPE_LABELS,
  STARTER_SKILL_ICON_NAMES,
  clampCustomSkill,
  computeSkillBudget,
  describeCustomSkill,
  type CustomSkill,
  type EquippedSkillSlots,
  type SkillElementVariant,
} from "@/types/skills";
import {
  ELEMENT_VARIANTS,
  EXTRA_ICON_COST,
  PART_LABELS,
  SKILL_BUDGET_BOOST_MAX,
  buildPlayerHeaders,
  canAffordParts,
  getSkillBudgetBoostCost,
  type ElementVariantId,
  type PartCounts,
  type ServerPlayerProfile,
} from "@/types/loot";
import { buildCharacter, type BuiltCharacter } from "@/game/characterBuilder";
import { initAudio, sfx } from "@/game/audio";
import { getGuestProfile, getSessionId, saveGuestProfile, trackAnalyticsEvent } from "@/utils/guest";
import { containsProfanity, sanitizeText } from "@/utils/profanity";
import { isLowDataMode } from "@/utils/lowData";
import SkillIcon from "./SkillIcon";

interface Props {
  character: CharacterSpec;
  savedSkills: CustomSkill[];
  equippedSkills: EquippedSkillSlots;
  playerProfile?: ServerPlayerProfile | null;
  initialDraft?: CustomSkill | null;
  initialSkill?: CustomSkill | null;
  onSaveSkill: (skill: CustomSkill) => void;
  onEquipSkill: (slotIndex: 0 | 1 | 2 | 3, skill: CustomSkill) => void;
  onPlayWithSkill?: () => void;
  onProfileUpdate?: (next: ServerPlayerProfile) => void;
  onErrorToast: (msg: string) => void;
  onToast?: (msg: string) => void;
}

const COLOR_SWATCHES = [
  "#ff5a2c",
  "#4cd2ff",
  "#b86bff",
  "#facc15",
  "#e879f9",
  "#22d3ee",
  "#34d399",
  "#fb7185",
];

function fmtParts(cost: PartCounts): string {
  const arr: string[] = [];
  if (cost.shard > 0) arr.push(`${cost.shard}S`);
  if (cost.core > 0) arr.push(`${cost.core}C`);
  if (cost.essence > 0) arr.push(`${cost.essence}E`);
  return arr.join(" ");
}

export default function SkillForge({
  character,
  savedSkills,
  equippedSkills,
  playerProfile = null,
  initialDraft,
  initialSkill,
  onSaveSkill,
  onEquipSkill,
  onPlayWithSkill,
  onProfileUpdate,
  onErrorToast,
  onToast,
}: Props) {
  const seedSkill = initialDraft || initialSkill || equippedSkills[0] || savedSkills[0];
  const [skill, setSkill] = useState<CustomSkill>(() => seedSkill);
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState<string | null>(null);
  const [sharedId, setSharedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showIconGrid, setShowIconGrid] = useState(false);
  const [equipSlot, setEquipSlot] = useState<0 | 1 | 2 | 3>(0);

  const viewRef = useRef<HTMLDivElement>(null);
  const skillRef = useRef<CustomSkill>(skill);
  skillRef.current = skill;

  useEffect(() => {
    const nextSeed = initialDraft || initialSkill;
    if (nextSeed) setSkill(nextSeed);
  }, [initialDraft, initialSkill]);

  const unlockedIcons = playerProfile?.unlockedIcons || [];
  const unlockedVariants = playerProfile?.unlockedVariants || ["standard"];
  const partsHave: PartCounts = playerProfile?.parts || { shard: 0, core: 0, essence: 0 };
  const hasAwakenedSlot = Boolean(playerProfile?.awakenedClass);
  const activeBoost = Math.min(
    SKILL_BUDGET_BOOST_MAX,
    Math.max(0, playerProfile?.skillBudgetBoosts?.[skill.id] ?? skill.budgetBonus ?? 0),
  );
  const budget = computeSkillBudget({ ...skill, budgetBonus: activeBoost }, 20 + activeBoost);
  const liveDescription = describeCustomSkill({ ...skill, budgetBonus: activeBoost });

  // Live 3D Skill Effect Preview on Character
  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const w = el.clientWidth || 400;
    const h = el.clientHeight || 240;
    const low = isLowDataMode();

    const renderer = new THREE.WebGLRenderer({ antialias: !low, alpha: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x050814, 0.035);
    const camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 80);
    camera.position.set(0, 2.8, 6.2);
    camera.lookAt(0, 0.9, 0);

    scene.add(new THREE.HemisphereLight(0x7dd3fc, 0x1e1b4b, 1.35));
    const dir = new THREE.DirectionalLight(0xffffff, 1.3);
    dir.position.set(4, 7, 5);
    scene.add(dir);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(4.2, 32),
      new THREE.MeshStandardMaterial({ color: 0x0b1120, roughness: 0.55, metalness: 0.4 }),
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const grid = new THREE.GridHelper(8, 14, 0x22d3ee, 0x1e293b);
    grid.position.y = 0.01;
    scene.add(grid);

    const built: BuiltCharacter = buildCharacter(character, { outlines: !low });
    built.group.position.set(0, 0, -0.4);
    scene.add(built.group);

    // Reusable preview meshes
    const projMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    scene.add(projMesh);

    const ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.72, 32),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
    );
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.position.set(0, 0.08, -0.4);
    scene.add(ringMesh);

    const coneMesh = new THREE.Mesh(
      new THREE.ConeGeometry(1.1, 2.4, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
    );
    coneMesh.rotation.x = Math.PI / 2;
    scene.add(coneMesh);

    const shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee, transparent: true, opacity: 0.3, wireframe: true }),
    );
    shieldMesh.position.set(0, 0.9, -0.4);
    scene.add(shieldMesh);

    const orbMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.28, 0),
      new THREE.MeshBasicMaterial({ color: 0x22d3ee }),
    );
    scene.add(orbMesh);

    let raf = 0;
    const clock = new THREE.Clock();

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const sk = skillRef.current;
      const col = sk.color || SKILL_ELEMENT_COLORS[sk.element] || "#22d3ee";

      (projMesh.material as THREE.MeshBasicMaterial).color.set(col);
      (ringMesh.material as THREE.MeshBasicMaterial).color.set(col);
      (coneMesh.material as THREE.MeshBasicMaterial).color.set(col);
      (shieldMesh.material as THREE.MeshBasicMaterial).color.set(col);
      (orbMesh.material as THREE.MeshBasicMaterial).color.set(col);

      const cycle = (t * (0.65 + sk.speed * 0.1)) % 1.4;
      const reach = 1.4 + sk.range * 0.25;

      projMesh.visible = sk.shape === "projectile";
      ringMesh.visible = sk.shape === "ring" || sk.shape === "pull";
      coneMesh.visible = sk.shape === "cone";
      shieldMesh.visible = sk.shape === "shield";
      orbMesh.visible = sk.shape === "summon-orb";

      if (sk.shape === "dash") {
        built.group.position.z = -1.2 + Math.min(2.6, cycle * 2.4);
        built.update(dt, t, { speed: 6, isAir: false, attacking: false, dashing: true });
      } else {
        built.group.position.z = -0.4;
        built.group.rotation.y = Math.sin(t * 0.6) * 0.35;
        built.update(dt, t, {
          speed: 0,
          isAir: false,
          attacking: false,
          dashing: false,
          casting: cycle < 0.45,
        });
      }

      if (projMesh.visible) {
        projMesh.position.set(0, 0.9, -0.2 + (cycle / 1.4) * reach);
        projMesh.scale.setScalar(0.75 + sk.power * 0.07);
      }
      if (ringMesh.visible) {
        const frac = cycle / 1.4;
        const sc = sk.shape === "pull" ? (1.1 - frac * 0.8) * reach : (0.3 + frac) * reach;
        ringMesh.scale.setScalar(Math.max(0.25, sc));
        (ringMesh.material as THREE.MeshBasicMaterial).opacity = sk.shape === "pull" ? 0.85 * frac : Math.max(0.1, 0.9 - frac * 0.8);
      }
      if (coneMesh.visible) {
        coneMesh.position.set(0, 0.9, 0.8 + sk.range * 0.08);
        coneMesh.scale.set(0.6 + sk.range * 0.1, 0.8 + sk.range * 0.12, 0.6 + sk.range * 0.1);
        (coneMesh.material as THREE.MeshBasicMaterial).opacity = 0.25 + Math.abs(Math.sin(t * 4)) * 0.4;
      }
      if (shieldMesh.visible) {
        shieldMesh.rotation.y += dt * 1.8;
        shieldMesh.scale.setScalar(0.9 + Math.sin(t * 3) * 0.06);
      }
      if (orbMesh.visible) {
        const ang = t * (1.5 + sk.speed * 0.2);
        orbMesh.position.set(Math.cos(ang) * 1.4, 1.3 + Math.sin(t * 4) * 0.15, -0.4 + Math.sin(ang) * 1.4);
        orbMesh.rotation.y += dt * 3;
      }

      renderer.render(scene, camera);
    };
    loop();

    const onResize = () => {
      const nw = el.clientWidth;
      const nh = el.clientHeight;
      if (!nw || !nh) return;
      renderer.setSize(nw, nh);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      built.dispose();
      [floor, grid, projMesh, ringMesh, coneMesh, shieldMesh, orbMesh].forEach((m) => {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement);
    };
  }, [character]);

  const updateField = <K extends keyof CustomSkill>(key: K, val: CustomSkill[K]) => {
    setSkill((prev) => {
      const next = { ...prev, [key]: val };
      if (key === "element") {
        next.color = SKILL_ELEMENT_COLORS[val as CustomSkill["element"]] || prev.color;
      }
      return next;
    });
  };

  const handleGenerateAI = async () => {
    if (!prompt.trim() || generating) return;
    if (containsProfanity(prompt)) {
      onErrorToast("Please remove restricted words from your skill description.");
      return;
    }
    setGenerating(true);
    initAudio();
    sfx.whoosh();
    try {
      const res = await fetch("/api/generate-skill", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json();
      if (res.status === 429 && data.fallback) {
        onErrorToast(data.error || "Rate limit reached (5/min). Applied preset match.");
        setSkill(clampCustomSkill(data.fallback));
        return;
      }
      if (!res.ok) {
        onErrorToast(data.error || "Could not generate skill.");
        return;
      }
      if (data.skill) {
        setSkill(clampCustomSkill(data.skill));
        sfx.cardPick();
      }
    } catch {
      onErrorToast("Offline — refine stats manually below.");
    } finally {
      setGenerating(false);
    }
  };

  const ensureStableSkillId = () => {
    if (!skill.id.startsWith("draft-")) return skill.id;
    const nextId = `skill-${Date.now().toString(36)}`;
    setSkill((prev) => ({ ...prev, id: nextId }));
    return nextId;
  };

  const handleUnlockForge = async (type: "icon" | "variant" | "budget", targetId: string) => {
    if (unlockBusy) return;
    setUnlockBusy(`${type}:${targetId}`);
    initAudio();
    try {
      const res = await fetch("/api/forge/unlock", {
        method: "POST",
        headers: buildPlayerHeaders(),
        body: JSON.stringify({ type, targetId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast(data.error || "Not enough Mod Parts.");
        return;
      }
      if (data.profile) onProfileUpdate?.(data.profile);
      sfx.lootDrop("rare");
      if (type === "icon") {
        updateField("icon", targetId as CustomSkill["icon"]);
        setShowIconGrid(false);
        onToast?.(`Unlocked Forge Icon: ${targetId}`);
      } else if (type === "variant") {
        updateField("elementVariant", targetId as SkillElementVariant);
        onToast?.(`Unlocked Variant: ${ELEMENT_VARIANTS[targetId as ElementVariantId]?.name || targetId}`);
      } else if (type === "budget") {
        const nb = Math.min(SKILL_BUDGET_BOOST_MAX, Number(data.newBonus) || activeBoost + 1);
        updateField("budgetBonus", nb);
        onToast?.(`Skill Budget Expanded to ${20 + nb} pts!`);
      }
    } catch {
      onErrorToast("Network unavailable — Mod Parts unlock requires connection.");
    } finally {
      setUnlockBusy(null);
    }
  };

  const handleSaveAndEquip = () => {
    if (budget.overBudget) {
      onErrorToast(`Over Skill Budget (${budget.used}/${budget.max}). Lower stats or raise cooldown!`);
      return;
    }
    if (containsProfanity(skill.name)) {
      onErrorToast("Skill name contains restricted words.");
      return;
    }
    initAudio();
    sfx.cardPick();
    const clean = clampCustomSkill(
      {
        ...skill,
        id: skill.id.startsWith("draft-") ? `skill-${Date.now().toString(36)}` : skill.id,
        name: sanitizeText(skill.name, 28) || "Custom Skill",
        creator: getGuestProfile().name,
        budgetBonus: activeBoost,
      },
      getGuestProfile().name,
      20 + activeBoost,
    );
    setSkill(clean);
    onSaveSkill(clean);
    onEquipSkill(equipSlot, clean);
    onToast?.(`Equipped "${clean.name}" in Slot ${equipSlot + 1}`);
  };

  const handlePublish = async () => {
    if (budget.overBudget) {
      onErrorToast(`Cannot publish over-budget skill (${budget.used}/${budget.max}).`);
      return;
    }
    if (containsProfanity(skill.name)) {
      onErrorToast("Skill name contains restricted words.");
      return;
    }
    setPublishing(true);
    initAudio();
    sfx.ruleActivate();
    const guest = getGuestProfile();
    const clean = clampCustomSkill(
      {
        ...skill,
        id: skill.id.startsWith("draft-") ? `skill-${Date.now().toString(36)}` : skill.id,
        creator: guest.name,
        creatorId: guest.id,
        budgetBonus: activeBoost,
      },
      guest.name,
      20 + activeBoost,
    );
    try {
      const res = await fetch("/api/skills/publish", {
        method: "POST",
        headers: buildPlayerHeaders(),
        body: JSON.stringify(clean),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast(data.error || "Failed to publish skill.");
        return;
      }
      const saved = clampCustomSkill(data.skill || clean, guest.name, 20 + activeBoost);
      setSkill(saved);
      setSharedId(saved.id);
      onSaveSkill(saved);
      onEquipSkill(equipSlot, saved);
      guest.modsPublished += 1;
      saveGuestProfile(guest);
      trackAnalyticsEvent("skill_published", { targetId: saved.id });
      onToast?.(`Published skill "${saved.name}"!`);
    } catch {
      onErrorToast("Network unavailable for skill publishing.");
    } finally {
      setPublishing(false);
    }
  };

  const shareUrl = sharedId ? `${window.location.origin}/?skill=${sharedId}` : "";

  return (
    <div className="flex-1 w-full flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
      {/* Left 3D Skill Effect Preview */}
      <div className="relative lg:w-[44%] h-[32vh] min-h-[210px] lg:h-full border-b lg:border-b-0 lg:border-r border-cyan-500/20 shrink-0 bg-[#05060a]">
        <div ref={viewRef} className="absolute inset-0" />
        <div className="absolute top-3 left-3 z-10 flex flex-wrap gap-1.5">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/85 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold font-orbitron">
            <ShieldCheck size={13} /> 10% Max-HP Hit Cap Enforced
          </div>
        </div>
        <div className="absolute bottom-3 left-3 right-3 rounded-xl bg-black/75 border border-white/15 backdrop-blur px-3 py-2.5 pointer-events-none">
          <div className="flex items-center gap-2">
            <div
              className="w-8 h-8 rounded-lg flex items-center justify-center border border-white/20 shrink-0"
              style={{ background: `${skill.color}25`, borderColor: skill.color }}
            >
              <SkillIcon name={skill.icon} size={18} color={skill.color} />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black font-orbitron text-white truncate">{skill.name}</div>
              <div className="text-[11px] text-slate-300 leading-snug">{liveDescription}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Skill Forge Controls */}
      <div className="lg:w-[56%] flex-1 overflow-y-auto p-4 space-y-4">
        {/* AI Text-to-Skill Box */}
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3">
          <div className="text-xs font-bold text-cyan-300 font-orbitron flex items-center gap-1.5 mb-2">
            <Sparkles size={14} /> Describe Your Skill (AI Schema Mapping)
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleGenerateAI(); }}
              placeholder="e.g. Lightning dash that shocks enemies or Void gravity pull..."
              className="flex-1 min-h-[44px] bg-black/70 border border-white/20 rounded-xl px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
            />
            <button
              onClick={handleGenerateAI}
              disabled={generating}
              className="min-h-[44px] px-4 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron hover:bg-cyan-400 disabled:opacity-50 whitespace-nowrap"
            >
              {generating ? "Forging..." : "Forge AI"}
            </button>
          </div>
        </div>

        {/* Live 20-Point (+Mod Parts Expansion) Skill Budget Bar */}
        <div
          className={`rounded-xl border p-3 transition ${
            budget.overBudget
              ? "border-red-500/60 bg-red-950/35"
              : "border-white/15 bg-white/[0.03]"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-orbitron mb-1.5">
            <span className="text-slate-200 font-bold flex items-center gap-1.5">
              {budget.overBudget && <AlertTriangle size={14} className="text-red-400" />}
              Skill Budget (Power + Range + Speed + CD Cost)
            </span>
            <span className={`font-mono font-bold tabular-nums ${budget.overBudget ? "text-red-400" : "text-cyan-300"}`}>
              {budget.used} / {budget.max} pts {activeBoost > 0 ? `(+${activeBoost} Mod)` : ""}
            </span>
          </div>
          <div className="h-2.5 rounded-full bg-black/70 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                budget.overBudget
                  ? "bg-red-500"
                  : budget.used >= budget.max - 1
                    ? "bg-amber-400"
                    : "bg-gradient-to-r from-cyan-400 to-emerald-400"
              }`}
              style={{ width: `${Math.min(100, (budget.used / budget.max) * 100)}%` }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>Shorter cooldown penalty: +{budget.cdCost} pts</span>
            {activeBoost < SKILL_BUDGET_BOOST_MAX ? (
              (() => {
                const nextLvl = (activeBoost + 1) as 1 | 2 | 3;
                const boostCost = getSkillBudgetBoostCost(nextLvl);
                const canBuy = canAffordParts(partsHave, boostCost);
                return (
                  <button
                    onClick={() => {
                      const stableId = ensureStableSkillId();
                      void handleUnlockForge("budget", stableId);
                    }}
                    disabled={!canBuy || Boolean(unlockBusy)}
                    className="px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[10px] font-orbitron font-bold flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Plus size={11} /> Expand Budget (+1, max +3) · {fmtParts(boostCost)}
                  </button>
                );
              })()
            ) : (
              <span className="text-emerald-300 font-orbitron text-[10px] font-bold">MAX +3 BUDGET UNLOCKED</span>
            )}
          </div>
          {budget.overBudget && (
            <div className="mt-1 text-[11px] text-red-400 font-bold">
              Over budget! Reduce stats, raise cooldown, or spend Mod Parts for +1 budget.
            </div>
          )}
        </div>

        {/* Mod Parts Balance Strip */}
        <div className="rounded-xl border border-white/10 bg-black/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-300 font-orbitron font-bold flex items-center gap-1.5">
            <Zap size={13} className="text-amber-300" /> Mod Parts
          </span>
          <div className="flex items-center gap-3 font-mono tabular-nums">
            <span style={{ color: PART_LABELS.shard.color }}>Shards: {partsHave.shard}</span>
            <span style={{ color: PART_LABELS.core.color }}>Cores: {partsHave.core}</span>
            <span style={{ color: PART_LABELS.essence.color }}>Essence: {partsHave.essence}</span>
          </div>
        </div>

        {/* Name + Icon + Color */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 uppercase font-orbitron mb-1">Skill Name</label>
            <input
              type="text"
              maxLength={28}
              value={skill.name}
              onChange={(e) => updateField("name", e.target.value)}
              className="w-full min-h-[42px] bg-black/60 border border-white/15 rounded-xl px-3 text-sm text-white focus:outline-none focus:border-cyan-400"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 uppercase font-orbitron mb-1">Icon & Color</label>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowIconGrid((v) => !v)}
                className="min-h-[42px] px-3 rounded-xl border border-white/20 bg-white/5 hover:bg-white/10 flex items-center gap-2 text-xs font-orbitron"
              >
                <SkillIcon name={skill.icon} size={18} color={skill.color} />
                <span>Pick Icon ({SKILL_ICON_NAMES.length})</span>
              </button>
              <input
                type="color"
                value={skill.color}
                onChange={(e) => updateField("color", e.target.value)}
                className="w-10 h-10 rounded-lg bg-transparent border border-white/20 cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* 40 Starter + 8 Mod-Part Bonus Icons */}
        {showIconGrid && (
          <div className="rounded-xl border border-white/15 bg-black/75 p-3 space-y-2.5">
            <div className="text-[10px] font-orbitron text-slate-400 uppercase">Starter Icons (40 Free)</div>
            <div className="grid grid-cols-8 sm:grid-cols-10 gap-1.5">
              {STARTER_SKILL_ICON_NAMES.map((ic) => (
                <button
                  key={ic}
                  title={ic}
                  onClick={() => {
                    updateField("icon", ic);
                    setShowIconGrid(false);
                  }}
                  className={`h-9 rounded-lg flex items-center justify-center border transition ${
                    skill.icon === ic
                      ? "border-cyan-400 bg-cyan-500/20"
                      : "border-white/10 bg-white/[0.02] hover:bg-white/10"
                  }`}
                >
                  <SkillIcon name={ic} size={16} color={skill.icon === ic ? skill.color : "#cbd5e1"} />
                </button>
              ))}
            </div>
            <div className="pt-2 border-t border-white/10 flex items-center justify-between text-[10px] font-orbitron text-amber-300">
              <span>Bonus Forge Icons (Unlock: {fmtParts(EXTRA_ICON_COST)})</span>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5">
              {BONUS_SKILL_ICON_NAMES.map((ic) => {
                const isUnlocked = unlockedIcons.includes(ic);
                const canBuy = canAffordParts(partsHave, EXTRA_ICON_COST);
                return (
                  <button
                    key={ic}
                    title={isUnlocked ? ic : `Unlock ${ic} (${fmtParts(EXTRA_ICON_COST)})`}
                    disabled={!isUnlocked && (!canBuy || Boolean(unlockBusy))}
                    onClick={() => {
                      if (isUnlocked) {
                        updateField("icon", ic);
                        setShowIconGrid(false);
                      } else {
                        void handleUnlockForge("icon", ic);
                      }
                    }}
                    className={`relative h-10 rounded-lg flex items-center justify-center border transition ${
                      skill.icon === ic
                        ? "border-amber-400 bg-amber-500/20"
                        : isUnlocked
                          ? "border-emerald-500/40 bg-emerald-950/20 hover:bg-emerald-500/15"
                          : "border-white/10 bg-black/60 opacity-65 disabled:opacity-35"
                    }`}
                  >
                    <SkillIcon name={ic} size={16} color={skill.icon === ic ? skill.color : isUnlocked ? "#fde68a" : "#94a3b8"} />
                    {!isUnlocked && <Lock size={10} className="absolute bottom-0.5 right-0.5 text-amber-300" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Color Swatches */}
        <div className="flex flex-wrap gap-2 items-center">
          {COLOR_SWATCHES.map((c) => (
            <button
              key={c}
              onClick={() => updateField("color", c)}
              className={`w-6 h-6 rounded-full border-2 transition ${
                skill.color.toLowerCase() === c.toLowerCase() ? "border-white scale-110" : "border-white/20"
              }`}
              style={{ background: c }}
            />
          ))}
        </div>

        {/* Shape Picker (7) */}
        <div>
          <div className="text-[11px] text-slate-400 uppercase font-orbitron mb-1.5">Skill Shape</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {SKILL_SHAPES.map((sh) => (
              <button
                key={sh}
                onClick={() => updateField("shape", sh)}
                className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-bold font-orbitron transition ${
                  skill.shape === sh
                    ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                    : "border-white/10 bg-white/[0.02] text-slate-400 hover:border-white/25"
                }`}
              >
                {SKILL_SHAPE_LABELS[sh]}
              </button>
            ))}
          </div>
        </div>

        {/* Element Picker (5) */}
        <div>
          <div className="text-[11px] text-slate-400 uppercase font-orbitron mb-1.5">Element</div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
            {SKILL_ELEMENTS.map((el) => (
              <button
                key={el}
                onClick={() => updateField("element", el)}
                title={SKILL_ELEMENT_LABELS[el]}
                className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-bold font-orbitron capitalize transition ${
                  skill.element === el
                    ? "border-white bg-white/15 text-white"
                    : "border-white/10 bg-white/[0.02] text-slate-400"
                }`}
                style={skill.element === el ? { borderColor: SKILL_ELEMENT_COLORS[el], color: SKILL_ELEMENT_COLORS[el] } : undefined}
              >
                {el}
              </button>
            ))}
          </div>
        </div>

        {/* Element Variants (Mod Parts Unlock) */}
        <div>
          <div className="text-[11px] text-slate-400 uppercase font-orbitron mb-1.5">
            Element Variant FX (Spend Mod Parts)
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(["standard", "crimson", "prismatic", "abyssal"] as ElementVariantId[]).map((vid) => {
              const vdef = ELEMENT_VARIANTS[vid];
              const isUnlocked = vid === "standard" || unlockedVariants.includes(vid);
              const active = (skill.elementVariant || "standard") === vid;
              const canBuy = canAffordParts(partsHave, vdef.cost);
              return (
                <button
                  key={vid}
                  disabled={!isUnlocked && (!canBuy || Boolean(unlockBusy))}
                  onClick={() => {
                    if (isUnlocked) {
                      updateField("elementVariant", vid);
                    } else {
                      void handleUnlockForge("variant", vid);
                    }
                  }}
                  className={`min-h-[42px] px-2.5 py-1.5 rounded-xl border text-left transition flex items-center justify-between gap-2 ${
                    active
                      ? "border-cyan-400 bg-cyan-500/15 text-white"
                      : isUnlocked
                        ? "border-white/15 bg-white/[0.03] text-slate-200 hover:border-white/30"
                        : "border-white/10 bg-black/50 text-slate-400 disabled:opacity-45"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold font-orbitron truncate" style={{ color: vdef.accentHex }}>
                      {vdef.name}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{vdef.summary}</div>
                  </div>
                  {!isUnlocked && (
                    <span className="text-[10px] font-mono text-amber-300 shrink-0 flex items-center gap-1">
                      <Lock size={10} /> {fmtParts(vdef.cost)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Stat & Cooldown Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ForgeSlider label="Power" value={skill.power} min={1} max={10} onChange={(v) => updateField("power", v)} />
          <ForgeSlider label="Range" value={skill.range} min={1} max={10} onChange={(v) => updateField("range", v)} />
          <ForgeSlider label="Speed" value={skill.speed} min={1} max={10} onChange={(v) => updateField("speed", v)} />
          <ForgeSlider
            label={`Cooldown (+${budget.cdCost} pt)`}
            value={skill.cooldown}
            unit="s"
            min={2}
            max={20}
            onChange={(v) => updateField("cooldown", v)}
          />
          <div className="sm:col-span-2">
            <ForgeSlider label="Energy Cost" value={skill.cost} unit=" EN" min={10} max={45} onChange={(v) => updateField("cost", v)} />
          </div>
        </div>

        {/* Equip Target Slot + Actions */}
        <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-orbitron text-slate-300">Assign to Action Slot:</span>
            <div className="flex flex-wrap gap-1.5">
              {([0, 1, 2, 3] as const).map((idx) => {
                const lockedSlot = idx === 3 && !hasAwakenedSlot;
                return (
                  <button
                    key={idx}
                    disabled={lockedSlot}
                    title={lockedSlot ? "Awaken a Class at Level 10 to unlock Slot 4" : undefined}
                    onClick={() => setEquipSlot(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-orbitron font-bold border flex items-center gap-1 ${
                      equipSlot === idx
                        ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                        : "border-white/10 text-slate-400 disabled:opacity-35"
                    }`}
                  >
                    {lockedSlot && <Lock size={10} />}
                    Slot {idx + 1}
                    {idx === 3 ? " [5]" : ""}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              onClick={handleSaveAndEquip}
              disabled={budget.overBudget}
              className="min-h-[44px] px-3 rounded-xl bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-bold text-xs font-orbitron hover:bg-emerald-500/30 disabled:opacity-40"
            >
              Save & Equip [{equipSlot === 3 ? "5" : equipSlot + 1}]
            </button>
            <button
              onClick={handlePublish}
              disabled={budget.overBudget || publishing}
              className="min-h-[44px] px-3 rounded-xl bg-amber-500/20 border border-amber-500/50 text-amber-300 font-bold text-xs font-orbitron hover:bg-amber-500/30 flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Upload size={14} /> {publishing ? "Publishing..." : "Publish & Share"}
            </button>
            <button
              onClick={() => {
                if (budget.overBudget) {
                  onErrorToast("Fix over-budget skill before entering arena.");
                  return;
                }
                handleSaveAndEquip();
                onPlayWithSkill?.();
              }}
              className="min-h-[44px] px-3 rounded-xl bg-cyan-500 text-black font-black text-xs font-orbitron hover:bg-cyan-400 flex items-center justify-center gap-1.5"
            >
              <Play size={14} /> Test in Arena
            </button>
          </div>

          {sharedId && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
              <span className="text-emerald-300 font-orbitron">Shared ID: {sharedId}</span>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(shareUrl).catch(() => {});
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }}
                  className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-white flex items-center gap-1"
                >
                  {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />} {copied ? "Copied" : "Copy ?skill= Link"}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(`Try my custom skill "${skill.name}" in CHARAVERSE: ${shareUrl}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 rounded bg-emerald-600 text-white flex items-center gap-1"
                >
                  <Share2 size={12} /> WhatsApp
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Saved / Remix Library */}
        <div>
          <div className="text-[11px] text-slate-400 uppercase font-orbitron mb-2">Your Forged & Remix Skills</div>
          <div className="flex flex-wrap gap-2">
            {savedSkills.map((s) => (
              <button
                key={s.id}
                onClick={() => setSkill(clampCustomSkill(s))}
                className={`px-3 py-1.5 rounded-xl border text-xs flex items-center gap-1.5 transition ${
                  skill.id === s.id
                    ? "border-cyan-400 bg-cyan-500/15 text-white"
                    : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/10"
                }`}
              >
                <SkillIcon name={s.icon} size={13} color={s.color} />
                <span className="font-bold">{s.name}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ForgeSlider({
  label,
  value,
  unit = "",
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  unit?: string;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-2.5">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-slate-300 font-orbitron">{label}</span>
        <span className="text-xs font-mono text-cyan-300">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className="w-full h-2.5 accent-cyan-400 cursor-pointer"
      />
    </div>
  );
}
