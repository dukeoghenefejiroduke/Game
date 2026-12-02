import { useState } from "react";
import { X, ShieldAlert, CheckCircle2, FileText, Lock, Scale } from "lucide-react";
import { t, type LangCode } from "@/i18n/translations";
import { getSessionId } from "@/utils/guest";

export type LegalTab = "terms" | "privacy" | "content" | "report";

interface Props {
  open: boolean;
  initialTab?: LegalTab;
  lang: LangCode;
  onClose: () => void;
}

export default function LegalModal({ open, initialTab = "terms", lang, onClose }: Props) {
  const [tab, setTab] = useState<LegalTab>(initialTab);
  const [targetType, setTargetType] = useState<"build" | "rule" | "pack">("rule");
  const [targetId, setTargetId] = useState("");
  const [targetName, setTargetName] = useState("");
  const [reason, setReason] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const submitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmittedMsg(null);
    if (!targetId.trim() || !reason.trim()) {
      setErrorMsg("Please enter the Mod ID or link and a brief reason.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-id": getSessionId() },
        body: JSON.stringify({
          targetType,
          targetId: targetId.trim(),
          targetName: targetName.trim() || targetId.trim(),
          reason: reason.trim(),
          contactEmail: contactEmail.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErrorMsg(d?.error || "Unable to submit report right now.");
      } else {
        setSubmittedMsg(t("reportSuccess", lang));
        setTargetId("");
        setTargetName("");
        setReason("");
      }
    } catch {
      setErrorMsg("Network error submitting report.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Legal and Safety Information"
        className="w-full max-w-2xl max-h-[88vh] rounded-2xl border border-white/15 bg-[#0a0f1b] text-slate-100 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="text-sm font-black font-orbitron tracking-wide text-cyan-300">
            CHARAVERSE · TRUST & LEGAL
          </div>
          <button
            onClick={onClose}
            aria-label={t("legalClose", lang)}
            className="min-w-[44px] min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 flex items-center justify-center text-slate-300"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 px-5 py-3 border-b border-white/10 bg-black/30">
          {(
            [
              { id: "terms", label: t("terms", lang), icon: Scale },
              { id: "privacy", label: t("privacy", lang), icon: Lock },
              { id: "content", label: t("contentPolicy", lang), icon: FileText },
              { id: "report", label: t("reportTakedown", lang), icon: ShieldAlert },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`min-h-[44px] px-3 rounded-xl text-xs font-bold font-orbitron flex items-center gap-1.5 border transition ${
                  active
                    ? "bg-cyan-500/20 border-cyan-400/60 text-cyan-200"
                    : "bg-white/[0.03] border-white/10 text-slate-300 hover:bg-white/10"
                }`}
              >
                <Icon size={14} /> {item.label}
              </button>
            );
          })}
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-sm text-slate-300 leading-relaxed">
          {tab === "terms" && (
            <>
              <h2 className="text-base font-bold font-orbitron text-white">{t("terms", lang)}</h2>
              <p className="text-xs text-amber-300">
                Operator Notice: Replace bracketed placeholders with your legal entity details prior to commercial launch.
              </p>
              <p>
                Welcome to CHARAVERSE, operated by [Operator / Studio Name], located at [Business Address / Jurisdiction].
                By accessing or playing CHARAVERSE, you agree to use the service lawfully and follow our community rules.
              </p>
              <p>
                <strong>Virtual Creations & Fair Play:</strong> User-created fighters and Rule Mods are strictly bounded
                JSON configurations validated on the server. Attempting to bypass arena bounds, automate abuse, or disrupt
                multiplayer rooms is prohibited.
              </p>
              <p>
                <strong>Availability:</strong> The service is provided on an &ldquo;as is&rdquo; basis. Contact{" "}
                <span className="text-cyan-300">[legal@charaverse.example]</span> for formal inquiries.
              </p>
            </>
          )}

          {tab === "privacy" && (
            <>
              <h2 className="text-base font-bold font-orbitron text-white">{t("privacy", lang)}</h2>
              <p className="text-xs text-amber-300">
                Operator Notice: Update contact & data controller details for your jurisdiction (GDPR / UK GDPR / CCPA).
              </p>
              <p>
                <strong>Zero-Signup Architecture:</strong> CHARAVERSE does not require accounts, passwords, or email
                addresses to play. Your guest display name, accessibility preferences, and saved builds remain in your
                browser&apos;s localStorage.
              </p>
              <p>
                <strong>Server Data & Optional Analytics:</strong> Published builds, rule mods, and leaderboard entries
                store only your chosen display name, anonymous session ID, and mod parameters. Anonymous gameplay metrics
                are sent only if you opt in via the privacy notice or Profile settings.
              </p>
              <p>
                <strong>Data Requests:</strong> To request deletion of a published mod or report data, email{" "}
                <span className="text-cyan-300">[privacy@charaverse.example]</span>.
              </p>
            </>
          )}

          {tab === "content" && (
            <>
              <h2 className="text-base font-bold font-orbitron text-white">{t("contentPolicy", lang)}</h2>
              <p>
                Creators keep responsibility for the names and prompts they publish. Hate speech, harassment, sexually
                explicit content, personal information (doxxing), or infringing third-party IP are strictly forbidden.
              </p>
              <p>
                <strong>Automated & Community Safeguards:</strong> Published mods pass automated word filtering and strict
                numeric clamping (&ldquo;Sandbox-Verified&rdquo;). Mods flagged by 3 unique player sessions are
                automatically hidden from public listings pending moderator review.
              </p>
            </>
          )}

          {tab === "report" && (
            <form onSubmit={submitReport} className="space-y-3">
              <h2 className="text-base font-bold font-orbitron text-white">{t("reportTakedown", lang)}</h2>
              <p className="text-xs text-slate-400">
                Report abusive names, harmful content, or copyright takedowns. Content flagged by 3 unique sessions is
                automatically hidden from public discovery.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1 font-semibold">Content Type</label>
                  <select
                    value={targetType}
                    onChange={(e) => setTargetType(e.target.value as "build" | "rule" | "pack")}
                    className="w-full min-h-[44px] rounded-xl bg-black/70 border border-white/20 px-3 text-sm text-white"
                  >
                    <option value="rule">Rule Mod</option>
                    <option value="build">Character Build</option>
                    <option value="pack">Mod Pack</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1 font-semibold">Mod ID or Share Code *</label>
                  <input
                    type="text"
                    value={targetId}
                    onChange={(e) => setTargetId(e.target.value)}
                    placeholder="e.g. rule-17392..."
                    maxLength={80}
                    className="w-full min-h-[44px] rounded-xl bg-black/70 border border-white/20 px-3 text-sm text-white"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1 font-semibold">Mod Name (optional)</label>
                  <input
                    type="text"
                    value={targetName}
                    onChange={(e) => setTargetName(e.target.value)}
                    placeholder="Display title"
                    maxLength={48}
                    className="w-full min-h-[44px] rounded-xl bg-black/70 border border-white/20 px-3 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1 font-semibold">Contact Email (for takedowns)</label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="you@example.com (optional)"
                    maxLength={100}
                    className="w-full min-h-[44px] rounded-xl bg-black/70 border border-white/20 px-3 text-sm text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-300 mb-1 font-semibold">Reason *</label>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  maxLength={240}
                  placeholder="Describe why this mod violates policy or requires takedown..."
                  className="w-full rounded-xl bg-black/70 border border-white/20 p-3 text-sm text-white"
                  required
                />
              </div>

              {errorMsg && <div className="text-xs text-rose-300 font-semibold">{errorMsg}</div>}
              {submittedMsg && (
                <div className="flex items-center gap-2 text-xs text-emerald-300 font-semibold bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3">
                  <CheckCircle2 size={16} /> {submittedMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] px-5 rounded-xl bg-cyan-500 text-black font-black text-xs font-orbitron hover:bg-cyan-400 disabled:opacity-60"
              >
                {submitting ? "..." : t("submitReport", lang)}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
