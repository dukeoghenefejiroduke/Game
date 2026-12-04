import { useState } from "react";
import { FlaskConical, Package, Swords, Sparkles, X, Check, History, ShieldCheck } from "lucide-react";
import {
  BREW_ORDER,
  BREW_RECIPES,
  PART_LABELS,
  buildPlayerHeaders,
  canAffordParts,
  formatWeaponTraitLabel,
  type BrewId,
  type PartCounts,
  type ServerPlayerProfile,
} from "@/types/loot";
import { WEAPON_LABELS } from "@/types/character";
import { sfx } from "@/game/audio";

interface Props {
  open: boolean;
  profile: ServerPlayerProfile | null;
  onClose: () => void;
  onProfileUpdate: (next: ServerPlayerProfile) => void;
  onUseBrew?: (brewId: BrewId) => void;
  activeBrew?: { id: BrewId; name: string; color: string; remainingSec: number } | null;
  brewCooldownSec?: number;
  onToast: (msg: string) => void;
  onErrorToast?: (msg: string) => void;
}

function formatPartCost(cost: PartCounts): string {
  const parts: string[] = [];
  if (cost.shard > 0) parts.push(`${cost.shard} Shard`);
  if (cost.core > 0) parts.push(`${cost.core} Core`);
  if (cost.essence > 0) parts.push(`${cost.essence} Essence`);
  return parts.join(" · ");
}

export default function InventoryScreen({
  open,
  profile,
  onClose,
  onProfileUpdate,
  onUseBrew,
  activeBrew = null,
  brewCooldownSec = 0,
  onToast,
  onErrorToast,
}: Props) {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  if (!open) return null;

  const parts: PartCounts = profile?.parts || { shard: 0, core: 0, essence: 0 };
  const brews = profile?.brews || {
    haste: 0,
    shield: 0,
    focus: 0,
    "echo-call": 0,
    "glitch-step": 0,
  };
  const weapons = profile?.weapons || [];
  const recentDrops = profile?.recentDrops || [];

  const handleCraftBrew = async (brewId: BrewId) => {
    if (busyKey) return;
    setBusyKey(`craft-${brewId}`);
    try {
      const res = await fetch("/api/brews/craft", {
        method: "POST",
        headers: buildPlayerHeaders(),
        body: JSON.stringify({ brewId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast?.(data.error || "Could not craft brew.");
        return;
      }
      if (data.profile) {
        onProfileUpdate(data.profile);
      }
      sfx.lootDrop("rare");
      onToast(`Crafted ${BREW_RECIPES[brewId].name}!`);
    } catch {
      onErrorToast?.("Server unreachable — connect to craft brews.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleEquipWeapon = async (weaponId: string | null) => {
    if (busyKey) return;
    setBusyKey(`eq-${weaponId || "none"}`);
    try {
      const res = await fetch("/api/weapons/equip", {
        method: "POST",
        headers: buildPlayerHeaders(),
        body: JSON.stringify({ weaponId }),
      });
      const data = await res.json();
      if (!res.ok) {
        onErrorToast?.(data.error || "Could not switch weapon.");
        return;
      }
      if (data.profile) {
        onProfileUpdate(data.profile);
      }
      sfx.uiClick();
      onToast(weaponId ? "Equipped dropped weapon trait!" : "Unequipped custom weapon drop.");
    } catch {
      onErrorToast?.("Server unreachable — weapon equip failed.");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Mod Parts & Inventory"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-cyan-500/35 bg-[#070b14] text-slate-100 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3.5 border-b border-white/10 bg-[#0b1120] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[10px] font-black font-orbitron tracking-widest text-cyan-300 uppercase">
              MOD PARTS VAULT · SERVER VALIDATED
            </div>
            <h2 className="text-lg font-black font-orbitron text-white flex items-center gap-2">
              <Package size={18} className="text-cyan-400 shrink-0" /> Inventory, Weapons & Brews
            </h2>
          </div>
          <button
            onClick={() => {
              sfx.uiClick();
              onClose();
            }}
            aria-label="Close inventory"
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-slate-200 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-5">
          {/* Mod Parts Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            {(["shard", "core", "essence"] as const).map((kind) => {
              const info = PART_LABELS[kind];
              return (
                <div
                  key={kind}
                  className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[10px] font-orbitron uppercase tracking-wider text-slate-400 truncate">
                      {info.rarity}
                    </div>
                    <div className="text-xs font-bold text-slate-100 truncate flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: info.color }} />
                      {info.name}
                    </div>
                  </div>
                  <div className="text-lg font-black font-mono tabular-nums" style={{ color: info.color }}>
                    {parts[kind]}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Active Brew Banner (if in Arena) */}
          {(activeBrew || brewCooldownSec > 0) && (
            <div className="rounded-xl border border-cyan-500/40 bg-cyan-950/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              {activeBrew ? (
                <span className="font-bold font-orbitron" style={{ color: activeBrew.color }}>
                  ACTIVE BREW: {activeBrew.name} ({activeBrew.remainingSec}s remaining)
                </span>
              ) : (
                <span className="text-slate-300 font-orbitron">No active brew</span>
              )}
              {brewCooldownSec > 0 && (
                <span className="font-mono text-amber-300 tabular-nums">Global Brew Cooldown: {brewCooldownSec}s</span>
              )}
            </div>
          )}

          {/* 5 Brew Recipes */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black font-orbitron uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                <FlaskConical size={15} /> Tactical Brews (1 Active · 60s Global CD)
              </h3>
              <span className="text-[11px] text-slate-400">Crafted from Mod Parts</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {BREW_ORDER.map((id) => {
                const r = BREW_RECIPES[id];
                const stock = brews[id] || 0;
                const affordable = canAffordParts(parts, r.cost);
                const crafting = busyKey === `craft-${id}`;
                return (
                  <div
                    key={id}
                    className="rounded-xl border border-white/10 bg-black/45 p-3 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-black font-orbitron" style={{ color: r.color }}>
                          {r.name}
                        </span>
                        <span className="text-xs font-mono font-bold text-slate-200 tabular-nums">
                          Owned: {stock}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 mt-0.5 leading-snug">{r.effectSummary}</p>
                      <div className="text-[11px] text-slate-400 mt-1 font-mono">Cost: {formatPartCost(r.cost)}</div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleCraftBrew(id)}
                        disabled={!affordable || Boolean(busyKey)}
                        className="flex-1 min-h-[44px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-bold font-orbitron text-white disabled:opacity-35 whitespace-nowrap shrink-0"
                      >
                        {crafting ? "Crafting..." : "Craft (+1)"}
                      </button>
                      {onUseBrew && (
                        <button
                          onClick={() => {
                            onUseBrew(id);
                            onClose();
                          }}
                          disabled={stock <= 0 || brewCooldownSec > 0}
                          className="min-h-[44px] px-3.5 rounded-xl bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-xs font-bold font-orbitron hover:bg-emerald-500/30 disabled:opacity-35 whitespace-nowrap shrink-0"
                        >
                          Drink
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Dropped Weapons Vault */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black font-orbitron uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                <Swords size={15} /> Weapon Drops ({weapons.length})
              </h3>
              <span className="text-[11px] text-emerald-300 inline-flex items-center gap-1">
                <ShieldCheck size={12} /> 1 bounded trait (+5% Range OR Speed · 10% cap intact)
              </span>
            </div>

            {weapons.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-black/30 p-4 text-xs text-slate-400">
                Defeat Colony fighters, finish Daily Quests, or clear Arena Waves for rare Weapon Drops.
              </div>
            ) : (
              <div className="space-y-2">
                {weapons.map((w) => {
                  const isEquipped = profile?.equippedWeaponId === w.id;
                  return (
                    <div
                      key={w.id}
                      className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
                        isEquipped ? "border-cyan-400 bg-cyan-950/25" : "border-white/10 bg-black/40"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-black font-orbitron text-white flex items-center gap-2">
                          <span>{w.name}</span>
                          <span className="text-[11px] font-mono text-purple-300">{WEAPON_LABELS[w.weapon]}</span>
                        </div>
                        <div className="text-xs text-cyan-300 mt-0.5 flex items-center gap-1.5">
                          <Sparkles size={12} />
                          <span>{formatWeaponTraitLabel(w.trait)}</span>
                          <span className="text-slate-500">·</span>
                          <span className="text-slate-400">{w.source}</span>
                        </div>
                      </div>
                      <button
                        onClick={() => handleEquipWeapon(isEquipped ? null : w.id)}
                        disabled={Boolean(busyKey)}
                        className={`min-h-[44px] px-4 rounded-xl text-xs font-bold font-orbitron flex items-center gap-1.5 whitespace-nowrap shrink-0 border ${
                          isEquipped
                            ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
                            : "bg-cyan-500/20 border-cyan-400/50 text-cyan-200 hover:bg-cyan-500/30"
                        }`}
                      >
                        {isEquipped ? (
                          <>
                            <Check size={14} /> Equipped (Unequip)
                          </>
                        ) : (
                          "Equip Weapon"
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recent Drops Log */}
          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black font-orbitron uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <History size={15} /> Recent Server Drops
              </h3>
              <span className="text-[11px] text-slate-400">120s victim CD · Diminishes after 5/min</span>
            </div>

            {recentDrops.length === 0 ? (
              <div className="rounded-xl border border-white/10 bg-black/30 p-3 text-xs text-slate-400">
                No drops recorded yet this profile. Score eliminations, waves, or quest claims!
              </div>
            ) : (
              <div className="space-y-1.5">
                {recentDrops.slice(0, 12).map((d) => {
                  const gain = formatPartCost(d.parts);
                  return (
                    <div
                      key={d.id}
                      className="rounded-lg border border-white/10 bg-black/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-200">{d.source}</span>
                        {d.weapon && (
                          <span className="ml-2 text-purple-300 font-bold">+ Drop: {d.weapon.name}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px] shrink-0">
                        <span className="text-cyan-300">{gain || "0 Parts (DR)"}</span>
                        <span className="text-slate-500 tabular-nums">
                          {new Date(d.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
