import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  BODY_ARMOR_LABELS,
  ELEMENT_LABELS,
  HEAD_GEAR_LABELS,
  STAT_MAX,
  STAT_MIN,
  STAT_TOTAL,
  TRIGGER_LABELS,
  WEAPON_DESCRIPTIONS,
  WEAPON_LABELS,
  statArchetype,
  type BodyArmor,
  type CharacterSpec,
  type ElementType,
  type HeadGear,
  type TriggerType,
  type WeaponType,
} from "@/types/character";
import { buildCharacter, type BuiltCharacter } from "@/game/characterBuilder";
import { initAudio, sfx } from "@/game/audio";
import { Sparkles, Copy, Check, Share2, Activity, Image as ImageIcon, Swords } from "lucide-react";
import { getGuestProfile, getRank, getSessionId, saveGuestProfile, trackAnalyticsEvent } from "@/utils/guest";
import { containsProfanity, sanitizeText } from "@/utils/profanity";
import { isLowDataMode } from "@/utils/lowData";
import { AURA_REWARD_CATALOG, loadProgression, saveProgression } from "@/utils/progression";
import { AWAKENED_CLASSES, formatWeaponTraitLabel, type ServerPlayerProfile } from "@/types/loot";
import ShareCardModal from "./ShareCardModal";

interface Props {
  initial: CharacterSpec;
  playerProfile?: ServerPlayerProfile | null;
  onOpenInventory?: () => void;
  onTestRoom: (spec: CharacterSpec) => void;
  onEnterColony: (spec: CharacterSpec) => void;
  onPublish: (spec: CharacterSpec) => void;
  onBack: () => void;
  onErrorToast?: (msg: string) => void;
}

const HEAD_OPTIONS: HeadGear[] = ["standard", "visor", "crown", "hood"];
const BODY_OPTIONS: BodyArmor[] = ["slim", "mech", "rogue"];
const WEAPON_OPTIONS: WeaponType[] = ["blade", "bow", "gauntlet", "staff"];
const ELEMENTS: ElementType[] = ["fire", "ice", "gravity"];
const TRIGGERS: TriggerType[] = ["ON_DASH", "ON_JUMP", "ON_ATTACK"];

const SWATCHES = ["#22d3ee", "#ff5a2c", "#4cd2ff", "#b86bff", "#3cff8a", "#ffe14c", "#ff3c8a", "#e2e8f0"];

export default function CharacterLab({
  initial,
  playerProfile = null,
  onOpenInventory,
  onTestRoom,
  onEnterColony,
  onPublish,
  onBack,
  onErrorToast,
}: Props) {
  const [spec, setSpec] = useState<CharacterSpec>(initial);
  const [aiPrompt, setAiPrompt] = useState("");
  const [generatingAI, setGeneratingAI] = useState(false);
  const [publishedId, setPublishedId] = useState<string | null>(null);
  const [buildPlays, setBuildPlays] = useState<number>(0);
  const [copied, setCopied] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [progression, setProgression] = useState(() => loadProgression());

  useEffect(() => {
    setSpec((prev) => ({
      ...prev,
      weaponTrait: initial.weaponTrait ?? null,
      awakenedClass: initial.awakenedClass ?? null,
    }));
  }, [initial.weaponTrait, initial.awakenedClass]);

  const viewRef = useRef<HTMLDivElement>(null);
  const builtRef = useRef<BuiltCharacter | null>(null);
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    raf: number;
    group: THREE.Group;
    clock: THREE.Clock;
    drag: boolean;
    lastX: number;
    lastY: number;
    yaw: number;
    targetYaw: number;
  } | null>(null);

  const activeCosmeticAura = AURA_REWARD_CATALOG.find((a) => a.id === progression.equippedCosmeticAura)?.color || null;

  useEffect(() => {
    if (!builtRef.current || !sceneRef.current) return;
    sceneRef.current.scene.remove(builtRef.current.group);
    builtRef.current.dispose();
    const b = buildCharacter(spec, { cosmeticAuraColor: activeCosmeticAura });
    b.group.rotation.y = sceneRef.current.yaw;
    sceneRef.current.group = b.group;
    sceneRef.current.scene.add(b.group);
    builtRef.current = b;
  }, [spec, activeCosmeticAura]);

  useEffect(() => {
    if (!viewRef.current) return;
    const el = viewRef.current;
    const w = el.clientWidth || 400;
    const h = el.clientHeight || 400;
    const low = isLowDataMode();
    const renderer = new THREE.WebGLRenderer({ antialias: !low, alpha: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x05060a, 0.05);
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100);
    camera.position.set(0, 1.8, 4.2);
    camera.lookAt(0, 0.8, 0);

    scene.add(new THREE.AmbientLight(0x334455, 0.8));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(3, 6, 4);
    scene.add(key);
    const rim = new THREE.PointLight(0x22d3ee, 1.5, 12);
    rim.position.set(-2, 2, -2);
    scene.add(rim);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(2.4, 48),
      new THREE.MeshStandardMaterial({ color: 0x0a0e16, metalness: 0.6, roughness: 0.4 }),
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);
    const grid = new THREE.GridHelper(5, 12, 0x22d3ee, 0x16323f);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.3;
    scene.add(grid);

    const b = buildCharacter(spec, { cosmeticAuraColor: activeCosmeticAura });
    scene.add(b.group);
    builtRef.current = b;

    const clock = new THREE.Clock();
    let raf = 0;
    let yaw = 0;
    let targetYaw = 0;
    let drag = false;
    let lastX = 0;

    const onDown = (e: MouseEvent | TouchEvent) => {
      drag = true;
      const p = "touches" in e ? e.touches[0] : (e as MouseEvent);
      lastX = p.clientX;
    };
    const onMove = (e: MouseEvent | TouchEvent) => {
      if (!drag) return;
      const p = "touches" in e ? e.touches[0] : (e as MouseEvent);
      targetYaw -= (p.clientX - lastX) * 0.01;
      lastX = p.clientX;
    };
    const onUp = () => { drag = false; };
    el.addEventListener("mousedown", onDown);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    el.addEventListener("touchstart", onDown, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onUp);

    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();
      if (!drag) targetYaw += 0.004;
      yaw += (targetYaw - yaw) * 0.1;
      b.group.rotation.y = yaw;
      b.update(0.016, t);
      renderer.render(scene, camera);
    };
    loop();

    const onResize = () => {
      const nw = el.clientWidth, nh = el.clientHeight;
      if (!nw || !nh) return;
      renderer.setSize(nw, nh);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
    };
    window.addEventListener("resize", onResize);

    sceneRef.current = { renderer, scene, camera, raf, group: b.group, clock, drag, lastX, lastY: 0, yaw, targetYaw };

    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      el.removeEventListener("touchstart", onDown);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onUp);
      window.removeEventListener("resize", onResize);
      b.dispose();
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === el) el.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [tab, setTab] = useState<"appearance" | "stats" | "script">("appearance");

  const handleGenerateAI = async () => {
    if (!aiPrompt.trim() || generatingAI) return;
    if (containsProfanity(aiPrompt)) {
      onErrorToast?.("Please avoid restricted words in your prompt.");
      return;
    }
    setGeneratingAI(true);
    initAudio();
    sfx.whoosh();
    try {
      const res = await fetch("/api/generate-character", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify({ prompt: aiPrompt }),
      });
      const data = await res.json();
      if (res.status === 429 && data.fallback) {
        onErrorToast?.(data.error || "Rate limit (5/min). Applied preset fallback.");
        const fb = data.fallback;
        setSpec((s) => ({
          ...s,
          name: fb.name,
          headGear: fb.headGear || s.headGear,
          bodyArmor: fb.bodyArmor || s.bodyArmor,
          primaryColor: fb.primaryColor || s.primaryColor,
          auraColor: fb.aura || s.auraColor,
          stats: fb.stats || s.stats,
          power: fb.power || s.power,
        }));
        return;
      }
      if (!res.ok) {
        onErrorToast?.(data.error || "Failed to generate fighter.");
        return;
      }
      if (data && data.name) {
        setSpec((s) => ({
          ...s,
          name: data.name,
          headGear: data.headGear || s.headGear,
          bodyArmor: data.bodyArmor || s.bodyArmor,
          primaryColor: data.primaryColor || s.primaryColor,
          auraColor: data.aura || s.auraColor,
          stats: data.stats || s.stats,
          power: data.power || s.power,
        }));
        sfx.ruleActivate();
      }
    } catch {
      onErrorToast?.("Offline — using current fighter configuration.");
    } finally {
      setGeneratingAI(false);
    }
  };

  const handlePublishClick = () => {
    if (containsProfanity(spec.name)) {
      onErrorToast?.("Character name contains restricted words.");
      return;
    }
    initAudio();
    sfx.ruleActivate();
    const guest = getGuestProfile();
    const pubId = spec.id === "self" ? `pub-${Date.now()}` : spec.id;
    const finalSpec: CharacterSpec = {
      ...spec,
      id: pubId,
      name: sanitizeText(spec.name, 28) || "Custom Fighter",
      creator: guest.name,
    };
    setPublishedId(pubId);
    onPublish(finalSpec);
    guest.modsPublished += 1;
    saveGuestProfile(guest);
    trackAnalyticsEvent("publish", { timeToPublishMs: Date.now() - guest.createdAt, targetId: pubId });

    fetch("/api/builds/publish", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
      body: JSON.stringify({ buildId: pubId, spec: finalSpec }),
    })
      .then((res) => res.json())
      .then((st) => setBuildPlays(st.plays || 0))
      .catch(() => {});
  };

  const handleCopyLink = () => {
    if (!publishedId) return;
    sfx.uiClick();
    const url = `${window.location.origin}/?build=${publishedId}`;
    navigator.clipboard.writeText(url).catch(() => {});
    trackAnalyticsEvent("share", { targetId: publishedId });
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleWhatsAppShare = () => {
    if (!publishedId) return;
    sfx.uiClick();
    const url = `${window.location.origin}/?build=${publishedId}`;
    trackAnalyticsEvent("share", { targetId: publishedId });
    const text = encodeURIComponent(`Check out my custom CHARAVERSE fighter "${spec.name}" and play with me! ${url}`);
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  };

  const setStat = (key: "speed" | "health" | "power", val: number) => {
    setSpec((s) => {
      const others = STAT_TOTAL - val;
      const rest = s.stats;
      const otherKeys = (["speed", "health", "power"] as const).filter((k) => k !== key) as ("speed" | "health" | "power")[];
      const sumOthers = rest[otherKeys[0]] + rest[otherKeys[1]];
      const next = { ...s.stats, [key]: val };
      if (sumOthers > 0) {
        const ratio = others / sumOthers;
        next[otherKeys[0]] = Math.max(STAT_MIN, Math.round(rest[otherKeys[0]] * ratio));
        next[otherKeys[1]] = Math.max(STAT_MIN, Math.round(rest[otherKeys[1]] * ratio));
      } else {
        next[otherKeys[0]] = Math.floor(others / 2);
        next[otherKeys[1]] = Math.ceil(others / 2);
      }
      let total = next.speed + next.health + next.power;
      while (total > STAT_TOTAL) {
        if (next[otherKeys[0]] > STAT_MIN) next[otherKeys[0]]--;
        else if (next[otherKeys[1]] > STAT_MIN) next[otherKeys[1]]--;
        else if (next[key] > STAT_MIN) next[key]--;
        total = next.speed + next.health + next.power;
      }
      return { ...s, stats: next };
    });
  };

  const total = spec.stats.speed + spec.stats.health + spec.stats.power;
  const arch = statArchetype(spec.stats);

  const activeWeapon: WeaponType = spec.weapon || "blade";

  const json = JSON.stringify(
    {
      name: spec.name,
      headGear: spec.headGear,
      bodyArmor: spec.bodyArmor,
      weapon: activeWeapon,
      colors: { primary: spec.primaryColor, aura: spec.auraColor },
      stats: spec.stats,
      power: spec.power,
    },
    null,
    2,
  );

  const gp = getGuestProfile();
  const rankLabel = getRank(gp.kills, gp.rulesEnacted);

  return (
    <div className="h-full w-full flex flex-col lg:flex-row bg-[#05060a] text-slate-100 pb-16">
      {/* Left 3D viewport */}
      <div className="relative lg:w-[55%] h-[36vh] lg:h-full border-b lg:border-b-0 lg:border-r border-cyan-500/20">
        <div ref={viewRef} className="absolute inset-0" />
        <div className="absolute top-3 left-3 flex items-center gap-2 text-xs text-cyan-300/80 bg-black/40 px-3 py-1.5 rounded-full backdrop-blur">
          DRAG TO ORBIT · AUTO-ROTATE
        </div>
        <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-3">
          <div>
            <div className="text-2xl font-black tracking-tight font-orbitron flex items-center gap-2" style={{ color: spec.auraColor }}>
              {(spec.awakenedClass || playerProfile?.awakenedClass) && (
                <span
                  className="text-sm font-black px-2 py-0.5 rounded-lg border"
                  style={{
                    color: AWAKENED_CLASSES[(spec.awakenedClass || playerProfile?.awakenedClass)!].color,
                    borderColor: AWAKENED_CLASSES[(spec.awakenedClass || playerProfile?.awakenedClass)!].color,
                  }}
                >
                  [{AWAKENED_CLASSES[(spec.awakenedClass || playerProfile?.awakenedClass)!].shortTag}]
                </span>
              )}
              <span>{spec.name}</span>
            </div>
            <div className="text-xs text-slate-400 flex items-center gap-1.5 mt-0.5">
              <span>by {spec.creator}</span>
              <span className="text-slate-600">·</span>
              <span className="text-amber-300 font-orbitron">Rank: {rankLabel}</span>
              {(spec.awakenedClass || playerProfile?.awakenedClass) && (
                <>
                  <span className="text-slate-600">·</span>
                  <span style={{ color: AWAKENED_CLASSES[(spec.awakenedClass || playerProfile?.awakenedClass)!].color }}>
                    {AWAKENED_CLASSES[(spec.awakenedClass || playerProfile?.awakenedClass)!].name}
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="px-2 py-0.5 text-[10px] rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">{HEAD_GEAR_LABELS[spec.headGear]}</span>
            <span className="px-2 py-0.5 text-[10px] rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">{BODY_ARMOR_LABELS[spec.bodyArmor]}</span>
            <span className="px-2 py-0.5 text-[10px] rounded bg-purple-500/15 text-purple-200 border border-purple-500/35">
              {WEAPON_LABELS[activeWeapon]}
              {spec.weaponTrait ? ` · ${formatWeaponTraitLabel(spec.weaponTrait)}` : ""}
            </span>
            <span className="px-2 py-0.5 text-[10px] rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">{arch}</span>
          </div>
        </div>
        <button
          onClick={onBack}
          className="absolute top-3 right-3 text-xs px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 font-orbitron"
        >
          Exit Lab
        </button>
      </div>

      {/* Right studio panel */}
      <div className="lg:w-[45%] flex-1 flex flex-col min-h-0">
        {/* AI Character Builder Input */}
        <div className="p-3 border-b border-white/10 bg-cyan-950/25">
          <div className="text-xs text-cyan-300 font-bold mb-1.5 font-orbitron flex items-center gap-1.5">
            <Sparkles size={14} /> AI CHARACTER BUILDER (English or Pidgin)
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="e.g. Cyber ninja wey dey use fire power..."
              className="flex-1 bg-black/70 border border-white/25 rounded-lg px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              onKeyDown={(e) => { if (e.key === "Enter") handleGenerateAI(); }}
            />
            <button
              onClick={handleGenerateAI}
              disabled={generatingAI}
              className="px-3.5 py-1.5 bg-cyan-500 text-black font-bold text-xs rounded-lg hover:bg-cyan-400 transition disabled:opacity-50 whitespace-nowrap font-orbitron"
            >
              {generatingAI ? "Generating..." : "Generate"}
            </button>
          </div>
        </div>

        {/* Publish Share Banner */}
        {publishedId && (
          <div className="p-3 bg-emerald-950/40 border-b border-emerald-500/30 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-emerald-300 font-bold font-orbitron flex items-center gap-1.5">
              <Activity size={14} /> Your build: {buildPlays} plays
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={handleCopyLink}
                className="min-h-[40px] px-2.5 py-1 bg-white/10 text-xs font-bold rounded text-slate-200 hover:bg-white/20 flex items-center gap-1"
              >
                {copied ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />} {copied ? "Copied" : "Copy Link"}
              </button>
              <button
                onClick={handleWhatsAppShare}
                className="min-h-[40px] px-2.5 py-1 bg-emerald-600 text-xs font-bold rounded text-white hover:bg-emerald-500 flex items-center gap-1"
              >
                <Share2 size={12} /> WhatsApp
              </button>
              <button
                onClick={() => setShareOpen(true)}
                className="min-h-[40px] px-2.5 py-1 bg-cyan-500/20 border border-cyan-500/40 text-xs font-bold rounded text-cyan-200 flex items-center gap-1"
              >
                <ImageIcon size={12} /> Card
              </button>
            </div>
          </div>
        )}

        <div className="flex gap-1 p-3 border-b border-white/5">
          {(["appearance", "stats", "script"] as const).map((t) => (
            <button
              key={t}
              onClick={() => { setTab(t); initAudio(); }}
              className={`flex-1 py-2 text-xs font-bold uppercase tracking-wider rounded-lg transition font-orbitron ${tab === t ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/40" : "text-slate-400 hover:text-slate-200 border border-transparent"}`}
            >
              {t === "appearance" ? "Appearance" : t === "stats" ? "Balanced Stats" : "Power Script"}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-5 min-h-0">
          {tab === "appearance" && (
            <>
              <Section title="Head Gear">
                <div className="grid grid-cols-2 gap-2">
                  {HEAD_OPTIONS.map((h) => (
                    <Pill key={h} active={spec.headGear === h} onClick={() => setSpec((s) => ({ ...s, headGear: h }))}>
                      {HEAD_GEAR_LABELS[h]}
                    </Pill>
                  ))}
                </div>
              </Section>
              <Section title="Body Armor">
                <div className="grid grid-cols-2 gap-2">
                  {BODY_OPTIONS.map((b) => (
                    <Pill key={b} active={spec.bodyArmor === b} onClick={() => setSpec((s) => ({ ...s, bodyArmor: b }))}>
                      {BODY_ARMOR_LABELS[b]}
                    </Pill>
                  ))}
                </div>
              </Section>
              <Section title="Weapon Style (Balanced Basic Attacks)">
                {onOpenInventory && (
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-purple-500/30 bg-purple-950/20 px-3 py-2 text-xs">
                    <div className="text-slate-200">
                      Trait:{" "}
                      <strong className="text-purple-200">
                        {spec.weaponTrait ? formatWeaponTraitLabel(spec.weaponTrait) : "Standard Issue"}
                      </strong>
                    </div>
                    <button
                      onClick={onOpenInventory}
                      className="px-2.5 py-1 rounded-lg bg-purple-500/25 border border-purple-400/50 text-purple-100 text-[11px] font-orbitron font-bold whitespace-nowrap"
                    >
                      Drops ({playerProfile?.weapons.length || 0})
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  {WEAPON_OPTIONS.map((w) => {
                    const selected = activeWeapon === w;
                    return (
                      <button
                        key={w}
                        onClick={() => {
                          sfx.uiClick();
                          setSpec((s) => ({ ...s, weapon: w }));
                        }}
                        className={`text-left px-3 py-2 rounded-lg border transition ${
                          selected
                            ? "border-purple-400/70 bg-purple-500/15 text-purple-100"
                            : "border-white/10 text-slate-300 hover:border-white/25"
                        }`}
                      >
                        <div className="text-xs font-bold font-orbitron flex items-center gap-1.5">
                          <Swords size={12} className={selected ? "text-purple-300" : "text-slate-400"} />
                          {WEAPON_LABELS[w]}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{WEAPON_DESCRIPTIONS[w]}</div>
                      </button>
                    );
                  })}
                </div>
              </Section>
              <Section title="Primary Color">
                <Swatches value={spec.primaryColor} onChange={(c) => setSpec((s) => ({ ...s, primaryColor: c }))} />
              </Section>
              <Section title="Glowing Aura">
                <Swatches value={spec.auraColor} onChange={(c) => setSpec((s) => ({ ...s, auraColor: c }))} />
              </Section>
              <Section title="Quest Cosmetic Auras">
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      const next = { ...progression, equippedCosmeticAura: null };
                      saveProgression(next);
                      setProgression(next);
                      sfx.uiClick();
                    }}
                    className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-orbitron ${
                      !progression.equippedCosmeticAura
                        ? "border-cyan-400 bg-cyan-500/15 text-cyan-200"
                        : "border-white/10 text-slate-400"
                    }`}
                  >
                    Default
                  </button>
                  {AURA_REWARD_CATALOG.map((aura) => {
                    const unlocked = progression.unlockedAuras.includes(aura.id);
                    const equipped = progression.equippedCosmeticAura === aura.id;
                    return (
                      <button
                        key={aura.id}
                        disabled={!unlocked}
                        onClick={() => {
                          const next = { ...progression, equippedCosmeticAura: aura.id };
                          saveProgression(next);
                          setProgression(next);
                          sfx.uiClick();
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-orbitron flex items-center gap-1.5 ${
                          equipped
                            ? "border-white bg-white/15 text-white"
                            : unlocked
                              ? "border-white/20 text-slate-200 hover:border-white/40"
                              : "border-white/5 text-slate-600 opacity-50 cursor-not-allowed"
                        }`}
                      >
                        <span className="w-2.5 h-2.5 rounded-full" style={{ background: aura.color }} />
                        {aura.name.replace(" Aura", "")}
                        {!unlocked ? " (Quest)" : ""}
                      </button>
                    );
                  })}
                </div>
              </Section>
            </>
          )}

          {tab === "stats" && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400 uppercase tracking-wider font-orbitron">Point Budget</span>
                <span className={`text-sm font-mono ${total > STAT_TOTAL ? "text-red-400" : "text-cyan-300"}`}>{total} / {STAT_TOTAL}</span>
              </div>
              <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                <div className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all" style={{ width: `${(total / STAT_TOTAL) * 100}%` }} />
              </div>
              <StatSlider label="Speed" icon="⚡" value={spec.stats.speed} onChange={(v) => setStat("speed", v)} />
              <StatSlider label="Health" icon="❤" value={spec.stats.health} onChange={(v) => setStat("health", v)} />
              <StatSlider label="Power" icon="✦" value={spec.stats.power} onChange={(v) => setStat("power", v)} />
              <div className="flex flex-wrap gap-2 pt-2">
                {["Glass Cannon", "Speedster", "Juggernaut", "Skirmisher", "Bruiser", "Balanced"].map((a) => (
                  <span key={a} className={`px-2 py-1 text-[10px] rounded-full border ${arch === a ? "bg-amber-500/20 text-amber-300 border-amber-500/40" : "text-slate-500 border-white/10"}`}>{a}</span>
                ))}
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Trade off speed, health, and power. The total can never exceed {STAT_TOTAL} — boosting one automatically scales the others down.
              </p>
            </>
          )}

          {tab === "script" && (
            <>
              <Section title="Trigger">
                <div className="grid grid-cols-3 gap-2">
                  {TRIGGERS.map((tr) => (
                    <Pill key={tr} active={spec.power.trigger === tr} onClick={() => setSpec((s) => ({ ...s, power: { ...s.power, trigger: tr } }))}>
                      {TRIGGER_LABELS[tr]}
                    </Pill>
                  ))}
                </div>
              </Section>
              <Section title="Element">
                <div className="grid grid-cols-1 gap-2">
                  {ELEMENTS.map((el) => (
                    <button
                      key={el}
                      onClick={() => setSpec((s) => ({ ...s, power: { ...s.power, element: el } }))}
                      className={`text-left px-3 py-2.5 rounded-lg border text-xs transition ${spec.power.element === el ? "border-cyan-500/50 bg-cyan-500/10 text-cyan-200" : "border-white/10 text-slate-400 hover:border-white/20"}`}
                    >
                      {ELEMENT_LABELS[el]}
                    </button>
                  ))}
                </div>
              </Section>
              <Section title="Live Script Preview">
                <pre className="text-[11px] leading-relaxed font-mono bg-black/60 border border-white/10 rounded-lg p-3 text-emerald-300 overflow-x-auto">
{json}
                </pre>
              </Section>
            </>
          )}
        </div>

        {/* Bottom actions */}
        <div className="grid grid-cols-3 gap-2 p-3 border-t border-white/5">
          <button
            onClick={() => { initAudio(); sfx.whoosh(); onTestRoom(spec); }}
            className="min-h-[48px] py-2.5 text-xs font-bold rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/25 font-orbitron"
          >
            Test Room
          </button>
          <button
            onClick={() => { initAudio(); sfx.whoosh(); onEnterColony(spec); }}
            className="min-h-[48px] py-2.5 text-xs font-bold rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/25 font-orbitron"
          >
            Colony Arena
          </button>
          <button
            onClick={handlePublishClick}
            className="min-h-[48px] py-2.5 text-xs font-bold rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 font-orbitron"
          >
            Publish
          </button>
        </div>
      </div>

      {publishedId && (
        <ShareCardModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          title={spec.name}
          character={spec}
          shareUrl={`${window.location.origin}/?build=${publishedId}`}
          targetId={publishedId}
        />
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs text-slate-400 uppercase tracking-wider mb-2 font-orbitron">{title}</div>
      {children}
    </div>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-2 text-xs rounded-lg border transition font-orbitron ${active ? "border-cyan-500/50 bg-cyan-500/10 text-cyan-200" : "border-white/10 text-slate-400 hover:border-white/20"}`}
    >
      {children}
    </button>
  );
}

function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2 items-center">
      {SWATCHES.map((c) => (
        <button
          key={c}
          onClick={() => onChange(c)}
          className={`w-7 h-7 rounded-full border-2 transition ${value.toLowerCase() === c.toLowerCase() ? "border-white scale-110" : "border-white/20"}`}
          style={{ background: c, boxShadow: `0 0 12px ${c}80` }}
        />
      ))}
      <label className="ml-1 cursor-pointer">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-7 h-7 rounded-full bg-transparent border border-white/20 cursor-pointer"
        />
      </label>
    </div>
  );
}

function StatSlider({ label, icon, value, onChange }: { label: string; icon: string; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-slate-300 flex items-center gap-1.5 font-orbitron"><span>{icon}</span>{label}</span>
        <span className="text-sm font-mono text-cyan-300">{value}</span>
      </div>
      <input
        type="range"
        min={STAT_MIN}
        max={STAT_MAX}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value, 10))}
        className="w-full accent-cyan-400"
      />
    </div>
  );
}
