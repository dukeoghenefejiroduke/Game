import { useEffect, useState } from "react";
import { Sparkles, ArrowUpCircle, ArrowDownCircle, Clock } from "lucide-react";
import type { CardRarity, CardStat, RuleCard } from "@/types/mods";
import { t, type LangCode } from "@/i18n/translations";

interface Props {
  cards: RuleCard[];
  waveNumber: number;
  lang: LangCode;
  colorblindSafe?: boolean;
  onPick: (card: RuleCard) => void;
}

const STAT_LABELS: Record<CardStat, string> = {
  damage: "Attack Damage",
  speed: "Move Speed",
  jump: "Jump Height",
  cooldown: "Ability Speed",
  health: "Max Health",
  projSpeed: "Projectile Speed",
  domeCharge: "Dome Charge Rate",
};

const RARITY_STYLES: Record<CardRarity, { border: string; bg: string; text: string }> = {
  common: { border: "border-slate-400/50", bg: "bg-slate-900/90", text: "text-slate-200" },
  rare: { border: "border-sky-400/70", bg: "bg-sky-950/85", text: "text-sky-300" },
  epic: { border: "border-fuchsia-400/75", bg: "bg-fuchsia-950/85", text: "text-fuchsia-300" },
  legendary: { border: "border-amber-400/85", bg: "bg-amber-950/85", text: "text-amber-300" },
};

const COLORBLIND_RARITY_BORDER: Record<CardRarity, string> = {
  common: "border-slate-300/60",
  rare: "border-[#56B4E9]",
  epic: "border-[#CC79A7]",
  legendary: "border-[#E69F00]",
};

export default function RuleCardsOverlay({ cards, waveNumber, lang, colorblindSafe = false, onPick }: Props) {
  const [secondsLeft, setSecondsLeft] = useState(8);

  useEffect(() => {
    setSecondsLeft(8);
  }, [cards]);

  useEffect(() => {
    if (cards.length === 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          const randomCard = cards[Math.floor(Math.random() * cards.length)];
          if (randomCard) onPick(randomCard);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cards, onPick]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "1" && cards[0]) onPick(cards[0]);
      else if (e.key === "2" && cards[1]) onPick(cards[1]);
      else if (e.key === "3" && cards[2]) onPick(cards[2]);
      else if (e.key === "4" && cards[3]) onPick(cards[3]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cards, onPick]);

  if (cards.length === 0) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("waveComplete", lang)}
      className="absolute inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-5 overflow-y-auto"
    >
      <div className={`w-full ${cards.length >= 4 ? "max-w-4xl" : "max-w-3xl"} space-y-4 my-auto`}>
        <div className="text-center space-y-1">
          <div className="text-xs font-orbitron uppercase tracking-widest text-cyan-300 flex items-center justify-center gap-2">
            <Sparkles size={14} /> WAVE {waveNumber}
            {cards.length >= 4 && (
              <span className="text-amber-300 font-bold">· ARCHITECT +1 CARD</span>
            )}
          </div>
          <h2 className="text-lg sm:text-2xl font-black font-orbitron text-white">
            {t("waveComplete", lang)}
          </h2>
          <div className="inline-flex items-center gap-1.5 text-xs font-mono text-amber-300">
            <Clock size={13} /> {t("autoPickIn", lang)} {secondsLeft}s
          </div>
        </div>

        <div className={`grid grid-cols-1 ${cards.length >= 4 ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-3"} gap-3`}>
          {cards.map((card, idx) => {
            const st = RARITY_STYLES[card.rarity] || RARITY_STYLES.common;
            const borderCls = colorblindSafe ? COLORBLIND_RARITY_BORDER[card.rarity] : st.border;
            return (
              <button
                key={card.id}
                onClick={() => onPick(card)}
                className={`min-h-[150px] text-start p-4 rounded-2xl border-2 ${borderCls} ${st.bg} hover:scale-[1.02] active:scale-[0.98] transition flex flex-col justify-between gap-3 shadow-xl`}
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-[11px] font-black font-orbitron uppercase tracking-wider ${st.text}`}>
                      {t(card.rarity, lang)}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">[{idx + 1}]</span>
                  </div>
                  <div className="text-base font-black text-white font-orbitron leading-snug">{card.name}</div>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center gap-2 text-emerald-300 font-bold">
                    <ArrowUpCircle size={15} className="shrink-0" />
                    <span>
                      +{card.buff.pct}% {STAT_LABELS[card.buff.stat] || card.buff.stat}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-rose-300 font-bold">
                    <ArrowDownCircle size={15} className="shrink-0" />
                    <span>
                      -{card.drawback.pct}% {STAT_LABELS[card.drawback.stat] || card.drawback.stat}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
