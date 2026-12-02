import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { t, type LangCode } from "@/i18n/translations";
import { getAnalyticsConsent, setAnalyticsConsent } from "@/utils/accessibility";
import { trackAnalyticsEvent } from "@/utils/guest";

interface Props {
  lang: LangCode;
  onOpenPrivacy: () => void;
}

export default function CookieNotice({ lang, onOpenPrivacy }: Props) {
  const [visible, setVisible] = useState(() => getAnalyticsConsent() === "pending");

  if (!visible) return null;

  const choose = (choice: "accepted" | "declined") => {
    setAnalyticsConsent(choice);
    setVisible(false);
    if (choice === "accepted") {
      trackAnalyticsEvent("first_load");
    }
  };

  return (
    <aside
      role="dialog"
      aria-label={t("cookieTitle", lang)}
      className="fixed bottom-20 sm:bottom-5 inset-x-3 sm:inset-x-auto sm:end-5 sm:max-w-md z-[80] rounded-2xl border border-cyan-500/35 bg-[#0a0f1c]/95 backdrop-blur-md p-4 shadow-2xl text-slate-100"
    >
      <div className="flex items-start gap-2.5">
        <ShieldCheck size={18} className="text-cyan-400 shrink-0 mt-0.5" />
        <div className="space-y-2 flex-1">
          <div className="text-xs font-bold font-orbitron text-cyan-200">{t("cookieTitle", lang)}</div>
          <p className="text-xs text-slate-300 leading-relaxed">{t("cookieBody", lang)}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              onClick={() => choose("accepted")}
              className="min-h-[44px] px-3.5 rounded-xl bg-cyan-500 text-black font-bold text-xs font-orbitron hover:bg-cyan-400"
            >
              {t("cookieAccept", lang)}
            </button>
            <button
              onClick={() => choose("declined")}
              className="min-h-[44px] px-3.5 rounded-xl bg-white/10 border border-white/15 text-slate-200 font-semibold text-xs hover:bg-white/15"
            >
              {t("cookieEssential", lang)}
            </button>
            <button
              onClick={onOpenPrivacy}
              className="min-h-[44px] px-2 text-xs text-cyan-300 underline hover:text-cyan-200"
            >
              {t("privacy", lang)}
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
