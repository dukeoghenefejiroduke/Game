// Procedural sound effects via Web Audio API. No external assets.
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
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, glideTo), t0 + dur);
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
  const len = Math.floor(c.sampleRate * dur);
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
    noise(0.25, 0.4, 800);
    tone(420, 0.25, "sawtooth", 0.12, 180);
  },
  laser() {
    tone(1200, 0.18, "square", 0.18, 280);
    noise(0.12, 0.3, 1800);
  },
  fireBurst() {
    noise(0.35, 0.5, 500);
    tone(180, 0.35, "sawtooth", 0.2, 60);
  },
  iceBurst() {
    tone(900, 0.4, "triangle", 0.18, 1400);
    noise(0.3, 0.25, 4000);
  },
  gravityBurst() {
    tone(80, 0.5, "sine", 0.4, 40);
    noise(0.4, 0.4, 200);
  },
  awakening() {
    const c = ensure();
    if (!c || !masterGain || muted) return;
    [392, 523.25, 659.25, 783.99].forEach((f, i) => tone(f, 1.6, "triangle", 0.16, undefined, i * 0.09));
    tone(1046.5, 1.8, "sine", 0.1, undefined, 0.36);
  },
  alarm() {
    tone(880, 0.18, "square", 0.22, 660);
    tone(660, 0.18, "square", 0.22, 880, 0.2);
  },
  hit() {
    noise(0.08, 0.5, 1200);
    tone(200, 0.08, "square", 0.18, 120);
  },
  jump() {
    tone(320, 0.18, "triangle", 0.16, 540);
  },
  ruleActivate() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.5, "sawtooth", 0.16, undefined, i * 0.07));
    noise(0.6, 0.3, 300);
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
  uiClick() {
    tone(600, 0.05, "sine", 0.12, 300);
  },
};
