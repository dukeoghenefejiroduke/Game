import { Play, Sliders, ShoppingBag, User } from "lucide-react";

export type NavTab = "play" | "workshop" | "shop" | "profile";

interface Props {
  active: NavTab;
  onSelect: (tab: NavTab) => void;
}

export default function BottomNav({ active, onSelect }: Props) {
  const items: { id: NavTab; label: string; icon: typeof Play }[] = [
    { id: "play", label: "Play", icon: Play },
    { id: "workshop", label: "Workshop", icon: Sliders },
    { id: "shop", label: "Shop", icon: ShoppingBag },
    { id: "profile", label: "Profile", icon: User },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 bg-[#070a12]/95 backdrop-blur-md border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
    >
      <div className="max-w-2xl mx-auto grid grid-cols-4 gap-1 px-2 py-1">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelect(item.id)}
              className={`min-h-[48px] flex flex-col items-center justify-center rounded-xl transition-colors whitespace-nowrap shrink-0 px-2 ${
                isActive
                  ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/40"
                  : "text-slate-400 active:bg-white/10 border border-transparent"
              }`}
            >
              <Icon size={20} className={isActive ? "text-cyan-300" : "text-slate-400"} />
              <span className="text-[11px] font-semibold mt-0.5 font-orbitron tracking-tight">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
