import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { ShieldCheck, Sparkles, Play, Package, Upload, Sliders, Wand2, Gamepad2 } from "lucide-react";
import type { CharacterSpec } from "@/types/character";
import {
  LIGHTING_PRESETS,
  RULE_BOUNDS,
  clampRuleMod,
  type ModPack,
  type RuleLighting,
  type RuleMod,
} from "@/types/mods";
import type { CustomSkill, EquippedSkillSlots } from "@/types/skills";
import type { CustomControlLayout } from "@/types/controls";
import type { ServerPlayerProfile } from "@/types/loot";
import { buildCharacter, type BuiltCharacter } from "@/game/characterBuilder";
import { initAudio, sfx } from "@/game/audio";
import { getGuestProfile, getSessionId, saveGuestProfile, trackAnalyticsEvent } from "@/utils/guest";
import { containsProfanity, sanitizeText } from "@/utils/profanity";
import { isLowDataMode } from "@/utils/lowData";
import ShareCardModal from "./ShareCardModal";
import SkillForge from "./SkillForge";
import ButtonLayoutEditor from "./ButtonLayoutEditor";

export type WorkshopTab = "rules" | "skills" | "buttons";

interface Props {
  character: CharacterSpec;
  initialRule: RuleMod;
  initialTab?: WorkshopTab;
  savedSkills: CustomSkill[];
  equippedSkills: EquippedSkillSlots;
  playerProfile?: ServerPlayerProfile | null;
  initialSkillDraft?: CustomSkill | null;
  controlLayout: CustomControlLayout;
  onRuleChange: (rule: RuleMod) => void;
  onPlayWithRule: (rule: RuleMod) => void;
  onPlayWithSkill?: () => void;
  onPublishRule: (rule: RuleMod) => void;
  onPublishPack: (pack: ModPack) => void;
  onSaveSkill: (skill: CustomSkill) => void;
  onEquipSkill: (slotIndex: 0 | 1 | 2 | 3, skill: CustomSkill) => void;
  onControlLayoutChange: (layout: CustomControlLayout) => void;
  onProfileUpdate?: (next: ServerPlayerProfile) => void;
  onErrorToast: (msg: string) => void;
  onToast?: (msg: string) => void;
  onOpenLab: () => void;
}

const LIGHTINGS: RuleLighting[] = ["neon", "dusk", "void", "glitch"];

export default function RuleWorkshop({
  character,
  initialRule,
  initialTab = "rules",
  savedSkills,
  equippedSkills,
  playerProfile = null,
  initialSkillDraft = null,
  controlLayout,
  onRuleChange,
  onPlayWithRule,
  onPlayWithSkill,
  onPublishRule,
  onPublishPack,
  onSaveSkill,
  onEquipSkill,
  onControlLayoutChange,
  onProfileUpdate,
  onErrorToast,
  onToast,
  onOpenLab,
}: Props) {
  const [workshopTab, setWorkshopTab] = useState<WorkshopTab>(initialTab);
  const [rule, setRule] = useState<RuleMod>(initialRule);
  const [prompt, setPrompt] = useState("");
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState("");
  const [shareTitle, setShareTitle] = useState("");
  const [shareTargetId, setShareTargetId] = useState("");

  const viewRef = useRef<HTMLDivElement>(null);
  const ruleRef = useRef<RuleMod>(rule);
  ruleRef.current = rule;

  useEffect(() => {
    setRule(initialRule);
  }, [initialRule]);

  useEffect(() => {
    setWorkshopTab(initialTab);
  }, [initialTab]);

  const updateField = <K extends keyof RuleMod>(key: K, val: RuleMod[K]) => {
    const next = clampRuleMod({ ...ruleRef.current, [key]: val }, ruleRef.current.name);
    ruleRef.current = next;
    setRule(next);
    onRuleChange(next);
  };

  // Live 3D Preview reacting to Gravity, Speed, Jump, Size, ProjectileSpeed, Chaos, and Lighting
  useEffect(() => {
    if (workshopTab !== "rules") return;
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
    scene.fog = new THREE.FogExp2(0x050814, 0.03);
    const camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 80);
    camera.position.set(0, 2.2, 5.2);
    camera.lookAt(0, 0.9, 0);

    const hemi = new THREE.HemisphereLight(0x7dd3fc, 0x1e1b4b, 1.4);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.3);
    dir.position.set(3, 6, 4);
    scene.add(dir);
    const rim = new THREE.DirectionalLight(0x22d3ee, 1.2);
    rim.position.set(-4, 3, -3);
    scene.add(rim);

    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(3.2, 32),
      new THREE.MeshStandardMaterial({ color: 0x0b1120, metalness: 0.5, roughness: 0.4 }),
    );
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const grid = new THREE.GridHelper(6, 12, 0x22d3ee, 0x1e293b);
    grid.position.y = 0.01;
    scene.add(grid);

    const built: BuiltCharacter = buildCharacter(character);
    scene.add(built.group);

    // Orbiting projectile orb demonstrating projectileSpeed & damage size
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 12),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b }),
    );
    scene.add(orb);

    let raf = 0;
    let y = 0;
    let vy = 0;
    let orbAngle = 0;
    const clock = new THREE.Clock();

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(clock.getDelta(), 0.05);
      const t = clock.elapsedTime;
      const r = ruleRef.current;
      const lp = LIGHTING_PRESETS[r.lighting] || LIGHTING_PRESETS.neon;

      (scene.fog as THREE.FogExp2).color.setHex(lp.fogColor);
      hemi.color.setHex(lp.hemiSky);
      hemi.groundColor.setHex(lp.hemiGround);
      dir.color.setHex(lp.dirColor);
      rim.color.setHex(lp.rimColor);
      (floor.material as THREE.MeshStandardMaterial).color.setHex(lp.floorColor);

      // Simulate physics jump bounce cleanly
      vy -= 14 * r.gravity * dt;
      y += vy * dt;
      if (y <= 0) {
        y = 0;
        vy = 3.8 * r.jumpMult;
      }

      built.group.scale.setScalar(r.size * 0.9);
      built.group.position.y = y;
      built.group.rotation.y += dt * 1.1 * r.speedMult;
      built.update(dt, t, { speed: 2.5 * r.speedMult, isAir: y > 0.15, attacking: false, dashing: false });

      orbAngle += dt * 2.5 * r.projectileSpeed;
      orb.position.set(Math.cos(orbAngle) * 1.9, 1.0 + Math.sin(orbAngle * 2) * 0.25, Math.sin(orbAngle) * 1.9);
      const orbScale = 0.8 + (r.damageMult - 0.5) * 0.35;
      orb.scale.setScalar(orbScale);
      (orb.material as THREE.MeshBasicMaterial).color.set(lp.accentHex);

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
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      orb.geometry.dispose();
      (orb.material as THREE.Material).dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement);
    };
  }, [character, workshopTab]);

  const handleGenerate = async () => {
    if (!prompt.trim() || generating) return;
    if (containsProfanity(prompt)) {
      onErrorToast("Please remove restricted words from your rule prompt.");
      return;
    }
    setGenerating(true);
    initAudio();
    sfx.whoosh();
    try {
      const res = await fetch("/api/generate-rule", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify({ prompt }),
      });
      const data = await res.json();
      if (res.status === 429 && data.fallback) {
        onErrorToast(data.error || "Rate limit reached (5/min). Applied preset fallback.");
        const clamped = clampRuleMod(data.fallback);
        setRule(clamped);
        onRuleChange(clamped);
        return;
      }
      if (!res.ok) {
        onErrorToast(data.error || "Could not generate rule.");
        return;
      }
      if (data.rule) {
        const clamped = clampRuleMod(data.rule);
        setRule(clamped);
        onRuleChange(clamped);
        sfx.ruleActivate();
      }
    } catch {
      onErrorToast("Offline — using local preset adjustment.");
    } finally {
      setGenerating(false);
    }
  };

  const handlePublishRule = async () => {
    if (containsProfanity(rule.name)) {
      onErrorToast("Rule name contains restricted words.");
      return;
    }
    setPublishing(true);
    initAudio();
    sfx.ruleActivate();
    const guest = getGuestProfile();
    const cleanRule = clampRuleMod({ ...rule, creator: guest.name, creatorId: guest.id });
    try {
      const res = await fetch("/api/rules/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify(cleanRule),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast(data.error || "Failed to publish rule.");
        return;
      }
      const saved: RuleMod = data.rule || cleanRule;
      setRule(saved);
      onPublishRule(saved);
      guest.modsPublished += 1;
      saveGuestProfile(guest);
      trackAnalyticsEvent("publish", { timeToPublishMs: Date.now() - guest.createdAt, targetId: saved.id });

      const url = `${window.location.origin}/?rule=${saved.id}`;
      setShareTitle(saved.name);
      setShareUrl(url);
      setShareTargetId(saved.id);
      setShareOpen(true);
    } catch {
      onErrorToast("Saved locally. Connect to internet to sync publicly.");
      onPublishRule(cleanRule);
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishPack = async () => {
    if (containsProfanity(rule.name) || containsProfanity(character.name)) {
      onErrorToast("Pack names contain restricted words.");
      return;
    }
    setPublishing(true);
    initAudio();
    sfx.ruleActivate();
    const guest = getGuestProfile();
    const packPayload = {
      name: sanitizeText(`${character.name} x ${rule.name}`, 36),
      creator: guest.name,
      creatorId: guest.id,
      character: { ...character, creator: guest.name },
      rule: clampRuleMod({ ...rule, creator: guest.name, creatorId: guest.id }),
    };

    try {
      const res = await fetch("/api/packs/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify(packPayload),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast(data.error || "Failed to publish Mod Pack.");
        return;
      }
      const pack: ModPack = data.pack;
      onPublishPack(pack);
      guest.modsPublished += 1;
      saveGuestProfile(guest);
      trackAnalyticsEvent("publish", { timeToPublishMs: Date.now() - guest.createdAt, targetId: pack.id });

      const url = `${window.location.origin}/?pack=${pack.id}`;
      setShareTitle(pack.name);
      setShareUrl(url);
      setShareTargetId(pack.id);
      setShareOpen(true);
    } catch {
      onErrorToast("Network unavailable for Mod Pack publish.");
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="h-full w-full flex flex-col bg-[#05060a] text-slate-100 pb-20 lg:pb-16 overflow-hidden">
      {/* Top 3-Tab Switcher */}
      <div className="shrink-0 flex items-center gap-2 px-3 pt-3 pb-2 border-b border-white/10 bg-[#080c16] pr-16">
        {(
          [
            { id: "rules", label: "World Rules", icon: Sliders },
            { id: "skills", label: "Skill Forge", icon: Wand2 },
            { id: "buttons", label: "My Buttons", icon: Gamepad2 },
          ] as const
        ).map((tabItem) => {
          const Icon = tabItem.icon;
          const active = workshopTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              onClick={() => {
                sfx.uiClick();
                setWorkshopTab(tabItem.id);
              }}
              className={`min-h-[42px] px-3 sm:px-4 rounded-xl border text-xs font-bold font-orbitron flex items-center gap-1.5 transition ${
                active
                  ? "bg-cyan-500/20 border-cyan-400 text-cyan-200 shadow-lg shadow-cyan-500/15"
                  : "bg-white/[0.03] border-white/10 text-slate-400 hover:text-slate-200"
              }`}
            >
              <Icon size={14} /> {tabItem.label}
            </button>
          );
        })}
      </div>

      {workshopTab === "skills" && (
        <div className="flex-1 min-h-0 overflow-hidden">
          <SkillForge
            character={character}
            initialDraft={initialSkillDraft}
            savedSkills={savedSkills}
            equippedSkills={equippedSkills}
            playerProfile={playerProfile}
            onSaveSkill={onSaveSkill}
            onEquipSkill={onEquipSkill}
            onPlayWithSkill={onPlayWithSkill ?? (() => onPlayWithRule(rule))}
            onProfileUpdate={onProfileUpdate}
            onErrorToast={onErrorToast}
            onToast={onToast}
          />
        </div>
      )}

      {workshopTab === "buttons" && (
        <div className="flex-1 min-h-0 overflow-hidden">
          <ButtonLayoutEditor
            layout={controlLayout}
            equippedSkills={equippedSkills}
            awakened={Boolean(playerProfile?.awakenedClass)}
            onChange={onControlLayoutChange}
            onToast={onToast}
          />
        </div>
      )}

      {workshopTab === "rules" && (
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
      {/* Left 3D Rule Live Preview */}
      <div className="relative lg:w-[48%] h-[34vh] min-h-[220px] lg:h-full border-b lg:border-b-0 lg:border-r border-cyan-500/20 shrink-0">
        <div ref={viewRef} className="absolute inset-0" />
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2 z-10">
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-950/85 border border-emerald-500/50 text-emerald-300 text-[11px] font-bold font-orbitron">
            <ShieldCheck size={14} /> Sandbox-Verified: cannot break the game
          </div>
        </div>
        <button
          onClick={onOpenLab}
          className="absolute top-3 right-3 min-h-[44px] px-3 py-1.5 rounded-lg bg-black/70 border border-white/15 hover:bg-white/10 text-xs font-bold font-orbitron text-cyan-300 z-10"
        >
          Edit Fighter
        </button>
        <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2 pointer-events-none">
          <div>
            <div className="text-xl font-black font-orbitron text-white drop-shadow">{rule.name}</div>
            <div className="text-xs text-slate-300">
              {LIGHTING_PRESETS[rule.lighting].label} · Chaos {rule.chaos}%
            </div>
          </div>
        </div>
      </div>

      {/* Right Sliders + AI Rule Forge */}
      <div className="lg:w-[52%] flex-1 flex flex-col min-h-0 overflow-y-auto p-4 space-y-4">
        {/* AI Rule Generator */}
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-3">
          <div className="text-xs font-bold text-cyan-300 font-orbitron flex items-center gap-1.5 mb-2">
            <Sparkles size={14} /> AI Rule Generator (Bounded JSON)
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") handleGenerate(); }}
              placeholder="e.g. Tiny fast fighters on the moon, one-shot chaos..."
              className="flex-1 min-h-[48px] bg-black/70 border border-white/20 rounded-xl px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
            />
            <button
              onClick={handleGenerate}
              disabled={generating}
              className="min-h-[48px] px-4 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron hover:bg-cyan-400 disabled:opacity-50 whitespace-nowrap"
            >
              {generating ? "Forging..." : "Generate"}
            </button>
          </div>
          {generating && (
            <div className="mt-2 h-8 rounded-lg bg-white/10 animate-pulse" />
          )}
        </div>

        {/* Rule Name */}
        <div>
          <label className="block text-xs text-slate-400 uppercase tracking-wider mb-1 font-orbitron">Rule Name</label>
          <input
            type="text"
            value={rule.name}
            maxLength={32}
            onChange={(e) => setRule((prev) => ({ ...prev, name: e.target.value }))}
            className="w-full min-h-[44px] bg-black/60 border border-white/15 rounded-xl px-3 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
          />
        </div>

        {/* Lighting Preset */}
        <div>
          <div className="text-xs text-slate-400 uppercase tracking-wider mb-2 font-orbitron flex items-center gap-1.5">
            <Sliders size={13} /> Lighting Identity
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {LIGHTINGS.map((l) => (
              <button
                key={l}
                onClick={() => updateField("lighting", l)}
                className={`min-h-[44px] rounded-xl border text-xs font-bold font-orbitron capitalize transition ${
                  rule.lighting === l
                    ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                    : "border-white/10 bg-white/[0.02] text-slate-400"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
        </div>

        {/* Bounded Physics Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <RuleSlider
            label="Gravity"
            value={rule.gravity}
            unit="x"
            min={RULE_BOUNDS.gravity.min}
            max={RULE_BOUNDS.gravity.max}
            step={RULE_BOUNDS.gravity.step}
            onChange={(v) => updateField("gravity", v)}
          />
          <RuleSlider
            label="Speed Mult"
            value={rule.speedMult}
            unit="x"
            min={RULE_BOUNDS.speedMult.min}
            max={RULE_BOUNDS.speedMult.max}
            step={RULE_BOUNDS.speedMult.step}
            onChange={(v) => updateField("speedMult", v)}
          />
          <RuleSlider
            label="Damage Mult"
            value={rule.damageMult}
            unit="x"
            min={RULE_BOUNDS.damageMult.min}
            max={RULE_BOUNDS.damageMult.max}
            step={RULE_BOUNDS.damageMult.step}
            onChange={(v) => updateField("damageMult", v)}
          />
          <RuleSlider
            label="Jump Mult"
            value={rule.jumpMult}
            unit="x"
            min={RULE_BOUNDS.jumpMult.min}
            max={RULE_BOUNDS.jumpMult.max}
            step={RULE_BOUNDS.jumpMult.step}
            onChange={(v) => updateField("jumpMult", v)}
          />
          <RuleSlider
            label="Fighter Size"
            value={rule.size}
            unit="x"
            min={RULE_BOUNDS.size.min}
            max={RULE_BOUNDS.size.max}
            step={RULE_BOUNDS.size.step}
            onChange={(v) => updateField("size", v)}
          />
          <RuleSlider
            label="Projectile Speed"
            value={rule.projectileSpeed}
            unit="x"
            min={RULE_BOUNDS.projectileSpeed.min}
            max={RULE_BOUNDS.projectileSpeed.max}
            step={RULE_BOUNDS.projectileSpeed.step}
            onChange={(v) => updateField("projectileSpeed", v)}
          />
          <div className="sm:col-span-2">
            <RuleSlider
              label="Chaos Level"
              value={rule.chaos}
              unit="%"
              min={RULE_BOUNDS.chaos.min}
              max={RULE_BOUNDS.chaos.max}
              step={RULE_BOUNDS.chaos.step}
              onChange={(v) => updateField("chaos", v)}
            />
          </div>
        </div>

        {/* One-Thumb Primary Action Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
          <button
            onClick={() => { initAudio(); sfx.whoosh(); onPlayWithRule(rule); }}
            className="min-h-[48px] px-4 rounded-xl bg-cyan-500 text-black font-black text-xs font-orbitron hover:bg-cyan-400 flex items-center justify-center gap-1.5"
          >
            <Play size={15} /> Play Rule Now
          </button>
          <button
            onClick={handlePublishRule}
            disabled={publishing}
            className="min-h-[48px] px-4 rounded-xl bg-amber-500/20 border border-amber-500/50 text-amber-300 font-bold text-xs font-orbitron hover:bg-amber-500/30 flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Upload size={15} /> Publish Rule
          </button>
          <button
            onClick={handlePublishPack}
            disabled={publishing}
            className="min-h-[48px] px-4 rounded-xl bg-purple-500/20 border border-purple-500/50 text-purple-200 font-bold text-xs font-orbitron hover:bg-purple-500/30 flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Package size={15} /> Bundle Mod Pack
          </button>
        </div>
      </div>

      <ShareCardModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        title={shareTitle}
        character={character}
        rule={rule}
        shareUrl={shareUrl}
        targetId={shareTargetId}
      />
      </div>
      )}
    </div>
  );
}

function RuleSlider({
  label,
  value,
  unit,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs text-slate-300 font-orbitron">{label}</span>
        <span className="text-xs font-mono text-cyan-300 tabular-nums">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-3 accent-cyan-400 cursor-pointer"
      />
    </div>
  );
}
