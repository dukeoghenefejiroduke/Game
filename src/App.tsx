import { useCallback, useEffect, useState } from "react";
import RoutineCity from "@/components/RoutineCity";
import CharacterLab from "@/components/CharacterLab";
import ArenaStage from "@/components/ArenaStage";
import { newDefaultCharacter, type CharacterSpec } from "@/types/character";
import { initAudio, isMuted, setMuted } from "@/game/audio";
import { Volume2, VolumeX } from "lucide-react";

type Stage = "intro" | "lab" | "test" | "colony";

const PUBLISHED_KEY = "charaverse_published";

function loadPublished(): CharacterSpec[] {
  try {
    const raw = localStorage.getItem(PUBLISHED_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (Array.isArray(arr)) return arr as CharacterSpec[];
  } catch {
    /* ignore */
  }
  return [];
}

function savePublished(list: CharacterSpec[]) {
  try {
    localStorage.setItem(PUBLISHED_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

export default function App() {
  const [stage, setStage] = useState<Stage>("intro");
  const [spec, setSpec] = useState<CharacterSpec>(newDefaultCharacter());
  const [published, setPublished] = useState<CharacterSpec[]>([]);
  const [roomName, setRoomName] = useState("");
  const [muted, setMutedState] = useState(isMuted());

  useEffect(() => {
    setPublished(loadPublished());
  }, []);

  const handlePublish = useCallback((s: CharacterSpec) => {
    setPublished((prev) => {
      const id = s.id === "self" ? `pub-${Date.now()}` : s.id;
      const entry: CharacterSpec = { ...s, id, name: s.name || "Custom Build" };
      const next = [entry, ...prev.filter((p) => p.id !== id)];
      savePublished(next);
      return next;
    });
  }, []);

  const handleEquipLive = useCallback((s: CharacterSpec) => {
    setSpec({ ...s, id: "self", creator: "You" });
  }, []);

  const toggleMute = () => {
    initAudio();
    const m = !muted;
    setMuted(m);
    setMutedState(m);
  };

  return (
    <div className="fixed inset-0 bg-[#05060a] text-slate-100 overflow-hidden">
      {/* global mute (visible on intro/lab where stage doesn't show it) */}
      {(stage === "intro" || stage === "lab") && (
        <button
          onClick={toggleMute}
          className="fixed top-3 right-3 z-[60] p-2 rounded-lg bg-black/50 backdrop-blur border border-white/10 hover:bg-white/10"
        >
          {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
      )}

      {stage === "intro" && (
        <RoutineCity
          onAwakened={() => setStage("lab")}
          onSkip={() => { initAudio(); setStage("lab"); }}
        />
      )}

      {stage === "lab" && (
        <CharacterLab
          initial={spec}
          onBack={() => setStage("intro")}
          onTestRoom={(s) => { setSpec(s); setStage("test"); }}
          onEnterColony={(s) => { setSpec(s); setStage("colony"); setRoomName(""); }}
          onPublish={(s) => handlePublish(s)}
        />
      )}

      {stage === "test" && (
        <ArenaStage
          spec={spec}
          roomName="test"
          isColony={false}
          published={published}
          onBack={() => setStage("lab")}
          onPublishEquip={handleEquipLive}
        />
      )}

      {stage === "colony" && (
        <ArenaStage
          spec={spec}
          roomName={roomName}
          isColony={true}
          published={published}
          onBack={() => setStage("lab")}
          onPublishEquip={handleEquipLive}
        />
      )}

      {/* subtle vignette */}
      <div className="pointer-events-none fixed inset-0 z-10" style={{ boxShadow: "inset 0 0 180px rgba(0,0,0,0.6)" }} />
    </div>
  );
}
