// Test helper: a third synth family (validation round 2), ported from the round-2
// validator's own probe synth. An additive (modal) guitar: each string a sum of decaying
// partials with inharmonicity, two polarisations (beating), pick-position and
// pick-hardness shaping and frequency-dependent decay; then a strat or humbucker pickup
// chain (pickup comb, resonance, 16-bit), or an acoustic guitar through a mic in a room
// (body resonances, a high-pass, early reflections and a small reverb, pink noise).
// Node only. Used through chord-harness.ts (variant 'additive').

export const OPEN = [40, 45, 50, 55, 59, 64];
export const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

export function rng(seed: number) {
  let s = (seed * 2246822519 + 374761393) >>> 0 || 11;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const gauss = (r: () => number) => {
  const u = Math.max(1e-12, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
};

export type Tone = 'strat' | 'humbucker' | 'acoustic';

export interface Hit {
  at: number; // s
  frets: (number | null)[];
  muted?: number[]; // struck, fretting finger touching: dead plunk
  spreadMs?: number;
  up?: boolean;
  amp?: number;
  cents?: number[]; // fixed per-string detune
  levelDb?: number[]; // fixed per-string level offsets (imbalance)
  scatterDb?: number;
  pickNoiseDb?: number; // pick attack noise relative to string, dB (default -12)
  letRing?: boolean; // previous strings keep ringing (default: re-strum damps them)
}

interface Voice {
  start: number;
  stop: number; // sample index where it is damped
  f: number[];
  a: number[];
  tau: number[];
  beat: number[];
  phase: number[];
}

export function render(
  durS: number,
  sr: number,
  hits: Hit[],
  seed: number,
  tone: Tone,
): Float64Array {
  const N = Math.floor(durS * sr);
  const out = new Float64Array(N);
  const r = rng(seed);
  const strDetune = [0, 1, 2, 3, 4, 5].map(() => (r() * 2 - 1) * 4); // static tuning wobble ±4c
  const voices: Voice[][] = [[], [], [], [], [], []];
  const sorted = [...hits].sort((a, b) => a.at - b.at);
  for (const h of sorted) {
    const order = [0, 1, 2, 3, 4, 5];
    if (h.up) order.reverse();
    const spread = (h.spreadMs ?? 15) / 1000;
    let k = 0;
    for (const s of order) {
      const fret = h.frets[s];
      const muted = h.muted?.includes(s) ?? false;
      if ((fret === null || fret === undefined) && !muted) continue;
      const t0 = h.at + k * spread * (0.75 + 0.5 * r());
      k++;
      const start = Math.floor(t0 * sr);
      // damp the string's previous voice
      if (!h.letRing)
        for (const v of voices[s]!) if (v.stop > start) v.stop = start + Math.floor(0.008 * sr);
      const lvl =
        (h.amp ?? 0.2) * 10 ** (((h.levelDb?.[s] ?? 0) + gauss(r) * (h.scatterDb ?? 2)) / 20);
      const m = OPEN[s]! + (fret ?? 0);
      const f0 = hz(m) * 2 ** (((h.cents?.[s] ?? 0) + strDetune[s]! + (r() * 2 - 1) * 3) / 1200);
      const wound = s <= (tone === 'acoustic' ? 3 : 2);
      const B = wound ? 4e-5 + 4e-5 * r() : 1.2e-4 + 1e-4 * r();
      const beta = 0.1 + 0.12 * r(); // pick position (fraction of the vibrating length)
      const hard = tone === 'strat' ? 3500 : tone === 'humbucker' ? 1800 : 2600; // pick brightness, Hz
      const t60 =
        (tone === 'acoustic' ? 2.5 + 2 * (1 - s / 5) : 4 + 5 * (1 - s / 5)) * (0.8 + 0.4 * r());
      const damp = tone === 'humbucker' ? 2.2 : tone === 'strat' ? 0.8 : 1.4; // HF damping
      const v: Voice = { start, stop: N, f: [], a: [], tau: [], beat: [], phase: [] };
      for (let n = 1; n <= 40; n++) {
        const fn = n * f0 * Math.sqrt(1 + B * n * n);
        if (fn > 9000) break;
        let a = (Math.abs(Math.sin(n * Math.PI * beta)) / (n * n)) * n; // plucked: ~1/n with comb
        a *= 1 / Math.sqrt(1 + (fn / hard) ** 2);
        if (muted) a *= 0.7;
        v.f.push(fn);
        v.a.push(a * lvl);
        const tau = muted ? 0.012 + 0.01 * r() : t60 / 6.9 / (1 + damp * (fn / 1000) ** 1.5);
        v.tau.push(tau);
        v.beat.push((fn * (0.2 + 0.6 * r())) / 1731); // polarisation detune ~0.2-0.8 cents
        v.phase.push(r() * 2 * Math.PI);
      }
      voices[s]!.push(v);
      // pick noise burst
      const pn = 10 ** ((h.pickNoiseDb ?? -12) / 20) * lvl;
      const nl = Math.floor(0.004 * sr);
      let prev = 0;
      for (let i = 0; i < nl && start + i < N; i++) {
        const w = r() * 2 - 1;
        out[start + i]! += pn * (w - 0.7 * prev) * (1 - i / nl);
        prev = w;
      }
    }
  }
  for (const list of voices)
    for (const v of list) {
      const end = Math.min(N, v.stop + Math.floor(0.008 * sr));
      for (let p = 0; p < v.f.length; p++) {
        const w = (2 * Math.PI * v.f[p]!) / sr;
        const w2 = (2 * Math.PI * (v.f[p]! + v.beat[p]!)) / sr;
        const d = Math.exp(-1 / (v.tau[p]! * sr));
        let c1 = Math.cos(v.phase[p]!),
          s1 = Math.sin(v.phase[p]!);
        let c2 = c1,
          s2 = s1;
        const cw = Math.cos(w),
          sw = Math.sin(w),
          cw2 = Math.cos(w2),
          sw2 = Math.sin(w2);
        let env = v.a[p]!;
        const fadeLen = Math.floor(0.008 * sr);
        for (let i = v.start; i < end; i++) {
          let g = env;
          if (i >= v.stop) g *= 1 - (i - v.stop) / fadeLen;
          // short attack ramp (0.5 ms) to avoid clicks of pure sines
          const ai = i - v.start;
          if (ai < 24) g *= ai / 24;
          out[i]! += g * (0.7 * s1 + 0.3 * s2);
          const nc1 = c1 * cw - s1 * sw;
          s1 = s1 * cw + c1 * sw;
          c1 = nc1;
          const nc2 = c2 * cw2 - s2 * sw2;
          s2 = s2 * cw2 + c2 * sw2;
          c2 = nc2;
          env *= d;
          if (env < 1e-7) break;
        }
      }
    }
  return out;
}

// ---------------------------------------------------------------- filters

function biquad(x: Float64Array, b0: number, b1: number, b2: number, a1: number, a2: number) {
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
}
export function hpf(x: Float64Array, sr: number, fc: number, q = 0.707) {
  const w = (2 * Math.PI * fc) / sr,
    al = Math.sin(w) / (2 * q),
    cw = Math.cos(w),
    a0 = 1 + al;
  biquad(x, (1 + cw) / 2 / a0, -(1 + cw) / a0, (1 + cw) / 2 / a0, (-2 * cw) / a0, (1 - al) / a0);
}
export function lpf(x: Float64Array, sr: number, fc: number, q = 0.707) {
  const w = (2 * Math.PI * fc) / sr,
    al = Math.sin(w) / (2 * q),
    cw = Math.cos(w),
    a0 = 1 + al;
  biquad(x, (1 - cw) / 2 / a0, (1 - cw) / a0, (1 - cw) / 2 / a0, (-2 * cw) / a0, (1 - al) / a0);
}
export function peq(x: Float64Array, sr: number, fc: number, gainDb: number, q: number) {
  const A = 10 ** (gainDb / 40),
    w = (2 * Math.PI * fc) / sr,
    al = Math.sin(w) / (2 * q),
    cw = Math.cos(w),
    a0 = 1 + al / A;
  biquad(
    x,
    (1 + al * A) / a0,
    (-2 * cw) / a0,
    (1 - al * A) / a0,
    (-2 * cw) / a0,
    (1 - al / A) / a0,
  );
}

function pickupComb(x: Float64Array, sr: number, delayMs: number, g: number) {
  // A crude stand-in for pickup-position filtering on the summed signal: y = x - g x(t-d).
  const d = Math.max(1, Math.round((delayMs / 1000) * sr));
  const y = Float64Array.from(x);
  for (let i = d; i < x.length; i++) y[i] = x[i]! - g * x[i - d]!;
  x.set(y);
}

function room(x: Float64Array, sr: number, wet: number) {
  // early reflections (comb filtering) + a small FDN tail
  const taps: [number, number][] = [
    [2.9, 0.55],
    [5.3, -0.42],
    [8.7, 0.33],
    [11.2, 0.3],
    [17.5, -0.22],
    [23.0, 0.18],
  ];
  const y = Float64Array.from(x);
  for (const [ms, g] of taps) {
    const d = Math.round((ms / 1000) * sr);
    for (let i = d; i < x.length; i++) y[i]! += g * x[i - d]!;
  }
  const ds = [1031, 1327, 1523, 1871].map((v) => Math.round((v * sr) / 44100));
  const bufs = ds.map((d) => new Float64Array(d));
  const idx = [0, 0, 0, 0];
  const lp = [0, 0, 0, 0];
  for (let n = 0; n < x.length; n++) {
    const o = bufs.map((b, k) => b[idx[k]!]!);
    const s = (o[0]! + o[1]! + o[2]! + o[3]!) / 2;
    for (let k = 0; k < 4; k++) {
      lp[k] = 0.6 * lp[k]! + 0.4 * (s - o[k]!) * 0.82; // householder-ish, damped
      bufs[k]![idx[k]!] = x[n]! * 0.5 + lp[k]!;
      idx[k] = (idx[k]! + 1) % ds[k]!;
    }
    y[n]! += wet * (o[0]! + o[1]! + o[2]! + o[3]!) * 0.25;
  }
  x.set(y);
}

export interface Chain {
  tone: Tone;
  peakDb: number; // peak of the guitar signal, dBFS
  noiseDb: number; // added noise RMS, dBFS
  humDb?: number; // hum RMS dBFS
  humHz?: 50 | 60;
  pink?: boolean; // pink room noise instead of white
  seed: number;
}

export function chain(dry: Float64Array, sr: number, c: Chain): Float32Array {
  const x = Float64Array.from(dry);
  if (c.tone === 'strat') {
    pickupComb(x, sr, 0.35, 0.25);
    peq(x, sr, 4200, 6, 2);
    lpf(x, sr, 7000);
    peq(x, sr, 100, 2, 0.7);
  } else if (c.tone === 'humbucker') {
    pickupComb(x, sr, 0.9, 0.35);
    peq(x, sr, 2200, 3, 1.2);
    lpf(x, sr, 2800);
    lpf(x, sr, 3200);
    peq(x, sr, 180, 3, 0.8);
  } else {
    peq(x, sr, 98, 8, 3);
    peq(x, sr, 205, 6, 2.5);
    peq(x, sr, 410, 3, 2);
    peq(x, sr, 2500, -4, 1);
    hpf(x, sr, 140, 0.8);
    hpf(x, sr, 140, 0.8);
    room(x, sr, 0.35);
  }
  let pk = 0;
  for (const v of x) pk = Math.max(pk, Math.abs(v));
  const gain = pk > 0 ? 10 ** (c.peakDb / 20) / pk : 0;
  const r = rng(c.seed + 1234);
  const nAmp = 10 ** (c.noiseDb / 20);
  const hAmp = c.humDb !== undefined ? 10 ** (c.humDb / 20) * Math.SQRT2 : 0;
  const hf = c.humHz ?? 50;
  // pink: Paul Kellet's filter
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0;
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    const w = gauss(r);
    let n = w;
    if (c.pink) {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      n = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.2;
      b6 = w * 0.115926;
    }
    const t = i / sr;
    let v = x[i]! * gain + nAmp * n;
    if (hAmp)
      v +=
        (hAmp / 1.2) *
        (Math.sin(2 * Math.PI * hf * t) +
          0.45 * Math.sin(2 * Math.PI * 2 * hf * t + 0.7) +
          0.4 * Math.sin(2 * Math.PI * 3 * hf * t + 1.9) +
          0.15 * Math.sin(2 * Math.PI * 5 * hf * t + 0.3));
    if (c.tone !== 'acoustic') v = Math.round(v * 32767) / 32767;
    out[i] = v;
  }
  return out;
}
