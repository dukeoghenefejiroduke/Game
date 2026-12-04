// Procedural layered sound effects via Web Audio API. No external assets.
let ctx: AudioContext | null = null;
let muted = false;
let masterGain: GainNode | null = null;

function ensure(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.35;
    masterGain.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function initAudio() {
  ensure();
}

export function setMuted(m: boolean) {
  muted = m;
  if (masterGain) masterGain.gain.value = m ? 0 : 0.35;
}

export function isMuted() {
  return muted;
}

function tone(
  freq: number,
  dur: number,
  type: OscillatorType,
  vol: number,
  glideTo?: number,
  delay = 0,
) {
  const c = ensure();
  if (!c || !masterGain || muted) return;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), t0);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, glideTo), t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(masterGain);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(dur: number, vol: number, filterFreq: number, delay = 0) {
  const c = ensure();
  if (!c || !masterGain || muted) return;
  const t0 = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = filterFreq;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(masterGain);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

export const sfx = {
  whoosh() {
    noise(0.22, 0.36, 900);
    tone(420, 0.22, "sawtooth", 0.11, 180);
  },
  laser() {
    tone(1200, 0.18, "square", 0.16, 280);
    noise(0.12, 0.26, 1800);
  },
  fireBurst() {
    noise(0.32, 0.45, 520);
    tone(190, 0.32, "sawtooth", 0.18, 65);
  },
  iceBurst() {
    tone(920, 0.36, "triangle", 0.16, 1450);
    noise(0.28, 0.24, 4000);
  },
  gravityBurst() {
    tone(85, 0.48, "sine", 0.38, 42);
    noise(0.36, 0.36, 220);
  },
  lightning() {
    tone(1450, 0.12, "sawtooth", 0.18, 480);
    tone(980, 0.16, "square", 0.14, 1800, 0.04);
    noise(0.14, 0.38, 3200);
  },
  voidBurst() {
    tone(260, 0.42, "sine", 0.24, 90);
    tone(520, 0.35, "triangle", 0.14, 160, 0.05);
    noise(0.3, 0.25, 340);
  },
  shield() {
    tone(480, 0.25, "triangle", 0.18, 820);
    tone(720, 0.32, "sine", 0.14, 960, 0.06);
  },
  awakening() {
    [392, 523.25, 659.25, 783.99].forEach((f, i) => tone(f, 1.5, "triangle", 0.15, undefined, i * 0.09));
    tone(1046.5, 1.7, "sine", 0.1, undefined, 0.36);
  },
  alarm() {
    tone(880, 0.18, "square", 0.22, 660);
    tone(660, 0.18, "square", 0.22, 880, 0.2);
  },
  telegraph() {
    tone(740, 0.12, "triangle", 0.12, 980);
  },
  hit(intensity = 1, pitchJitter = 1) {
    const jitter = (0.9 + Math.random() * 0.22) * pitchJitter;
    const bodyFreq = Math.round(175 * jitter);
    noise(0.08 + intensity * 0.03, Math.min(0.6, 0.42 * intensity), 1150 * jitter);
    tone(bodyFreq, 0.09, "square", Math.min(0.24, 0.15 * intensity), Math.max(50, bodyFreq * 0.55));
    if (intensity >= 1.25) {
      tone(bodyFreq * 2.2, 0.11, "triangle", 0.14, bodyFreq * 3.1, 0.015);
    }
  },
  combo(streak: number) {
    const base = 440 * Math.pow(1.122, Math.min(8, Math.max(0, streak)));
    tone(base, 0.14, "triangle", 0.16, base * 1.25);
    tone(base * 1.5, 0.18, "sine", 0.14, base * 1.85, 0.05);
  },
  levelUp() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => tone(f, 0.35, "triangle", 0.18, f * 1.02, i * 0.065));
    tone(1046.5, 0.6, "sine", 0.14, undefined, 0.3);
  },
  heal() {
    tone(523.25, 0.22, "sine", 0.16, 659.25);
    tone(783.99, 0.28, "triangle", 0.14, 1046.5, 0.08);
  },
  emote() {
    tone(660, 0.1, "triangle", 0.14, 880);
    tone(880, 0.14, "sine", 0.14, 1175, 0.09);
  },
  glitch() {
    tone(1120, 0.07, "square", 0.15, 290);
    tone(320, 0.09, "sawtooth", 0.15, 1400, 0.05);
    noise(0.16, 0.3, 2800, 0.02);
  },
  jump() {
    tone(320, 0.16, "triangle", 0.15, 540);
  },
  ruleActivate() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.5, "sawtooth", 0.16, undefined, i * 0.07));
    noise(0.55, 0.28, 300);
  },
  domeActivate() {
    tone(110, 0.65, "sine", 0.32, 220);
    tone(440, 0.45, "triangle", 0.16, 880, 0.06);
    tone(660, 0.5, "sine", 0.12, 990, 0.14);
    noise(0.35, 0.22, 600, 0.05);
  },
  cardPick() {
    tone(520, 0.12, "triangle", 0.16, 780);
    tone(780, 0.16, "sine", 0.14, 1040, 0.08);
  },
  defeat() {
    tone(440, 0.4, "square", 0.2, 110);
    noise(0.3, 0.3, 400);
  },
  lootDrop(rarity: "common" | "rare" | "epic" = "common") {
    if (rarity === "epic") {
      [587.33, 783.99, 1046.5, 1396.91].forEach((f, i) => tone(f, 0.28, "triangle", 0.16, f * 1.03, i * 0.055));
      tone(1567.98, 0.45, "sine", 0.14, undefined, 0.22);
    } else if (rarity === "rare") {
      [523.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.22, "triangle", 0.15, f * 1.02, i * 0.06));
    } else {
      tone(660, 0.12, "triangle", 0.14, 880);
      tone(990, 0.16, "sine", 0.12, 1180, 0.05);
    }
  },
  brewDrink() {
    tone(330, 0.14, "sine", 0.16, 660);
    tone(520, 0.18, "triangle", 0.14, 920, 0.07);
    noise(0.16, 0.18, 1600, 0.04);
  },
  uiClick() {
    tone(600, 0.05, "sine", 0.12, 300);
  },
};
