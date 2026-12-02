import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { detectLanguage, t } from "@/i18n/translations";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep error output minimal and non-sensitive
    if (import.meta.env.DEV) {
      console.error("CHARAVERSE boundary caught error:", error, info.componentStack);
    }
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const lang = detectLanguage();
    return (
      <div className="fixed inset-0 z-[200] flex items-center justify-center bg-[#05060a] text-slate-100 p-5">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-[#0b101b] p-6 text-center shadow-2xl space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex items-center justify-center text-rose-400">
            <AlertTriangle size={24} />
          </div>
          <h1 className="text-xl font-black font-orbitron text-slate-100">{t("errorTitle", lang)}</h1>
          <p className="text-sm text-slate-300 leading-relaxed">{t("errorBody", lang)}</p>
          <button
            onClick={this.handleReload}
            className="w-full min-h-[48px] px-5 rounded-xl bg-cyan-500 text-black font-black text-sm font-orbitron hover:bg-cyan-400 flex items-center justify-center gap-2"
          >
            <RotateCcw size={16} /> {t("reloadApp", lang)}
          </button>
        </div>
      </div>
    );
  }
}
