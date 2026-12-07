// Test helper: non-guitar sounds from the round-2 validator's probe: a formant voice
// (speech, humming, singing), a whistle, and a low thump; and talking in syllable trains
// (round 3: a glottal pulse through formant filters). Node only.

import { gauss, rng } from './additive-synth';

const FORMANTS: Record<string, [number, number, number]> = {
  a: [800, 1200, 2500],
  i: [300, 2300, 3000],
  u: [320, 800, 2300],
  e: [500, 1800, 2500],
  o: [500, 900, 2400],
};

/** Adds a voiced sound (a harmonic series through three formants) into `x`. */
export function addVoiced(
  x: Float32Array,
  sr: number,
  t0: number,
  dur: number,
  f0: (t: number) => number,
  vowel: string,
  amp: number,
  random: () => number,
): void {
  const [F1, F2, F3] = FORMANTS[vowel]!;
  const env = (f: number) =>
    1 / (1 + ((f - F1) / 90) ** 2) +
    0.6 / (1 + ((f - F2) / 120) ** 2) +
    0.3 / (1 + ((f - F3) / 160) ** 2) +
    0.02;
  const s0 = Math.floor(t0 * sr);
  const n = Math.floor(dur * sr);
  const ph = new Float64Array(40);
  let jit = 1;
  for (let i = 0; i < n && s0 + i < x.length; i++) {
    const t = i / sr;
    if (i % 480 === 0) jit = 0.995 + 0.01 * random();
    const f = f0(t) * jit;
    const a = amp * Math.min(1, t / 0.02, (dur - t) / 0.03);
    let v = 0;
    for (let h = 1; h < 40; h++) {
      const fh = f * h;
      if (fh > 5000) break;
      ph[h] = ph[h]! + (2 * Math.PI * fh) / sr;
      v += (env(fh) / h ** 0.7) * Math.sin(ph[h]!);
    }
    x[s0 + i] = x[s0 + i]! + a * v * 0.3;
  }
}

function addNoiseBurst(
  x: Float32Array,
  sr: number,
  t0: number,
  dur: number,
  amp: number,
  tau: number,
  random: () => number,
): void {
  const s0 = Math.floor(t0 * sr);
  let lp = 0;
  for (let i = 0; i < dur * sr && s0 + i < x.length; i++) {
    lp = 0.1 * lp + 0.9 * gauss(random);
    x[s0 + i] = x[s0 + i]! + amp * lp * Math.exp(-i / (tau * sr));
  }
}

/** A spoken phrase: eight syllables about 5 a second, pitch moving around 115 Hz. */
export function addSpeech(x: Float32Array, sr: number, t: number, amp: number, seed: number): void {
  const random = rng(seed);
  const vowels = 'aeiou';
  let tt = t;
  for (let k = 0; k < 8; k++) {
    const base = 115 * 2 ** ((-k * 30 + (random() * 2 - 1) * 120) / 1200);
    const glide = (random() * 2 - 1) * 60;
    const d = 0.12 + 0.1 * random();
    if (random() < 0.4) addNoiseBurst(x, sr, tt, 0.04, amp / 8, 0.02, random);
    addVoiced(
      x,
      sr,
      tt + 0.03,
      d,
      (u) => base * 2 ** ((glide * u) / d / 1200),
      vowels[Math.floor(random() * 5)]!,
      amp,
      random,
    );
    tt += d + 0.06 + 0.05 * random();
  }
}

/** RBJ biquad in place: band-pass (constant 0 dB peak) or high-pass. */
function biquad(x: Float64Array, sr: number, kind: 'band' | 'high', hz: number, q: number): void {
  const w = (2 * Math.PI * hz) / sr;
  const alpha = Math.sin(w) / (2 * q);
  const cw = Math.cos(w);
  const a0 = 1 + alpha;
  const [b0, b1, b2] =
    kind === 'band' ? [alpha, 0, -alpha] : [(1 + cw) / 2, -(1 + cw), (1 + cw) / 2];
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = (b0 * v + b1 * x1 + b2 * x2 + 2 * cw * y1 - (1 - alpha) * y2) / a0;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
}

/**
 * Talking (M3 validation round 3's speech model, written afresh): words of one to three
 * syllables with short pauses, from `fromS` to `toS`. Each syllable: an optional consonant
 * (high-passed noise), then a vowel from a glottal pulse train whose pitch glides (around
 * `f0`, falling or rising up to a few semitones), shaped by three formant band-passes that
 * move to a second vowel halfway. Unlike addSpeech, consecutive syllables run into each
 * other, so the onset detector sees a syllable train. Scaled so its peak is `peak`.
 */
export function addTalking(
  x: Float32Array,
  sr: number,
  fromS: number,
  toS: number,
  { f0, peak, seed }: { f0: number; peak: number; seed: number },
): void {
  const random = rng(seed);
  const vowels = Object.values(FORMANTS);
  const y = new Float64Array(x.length);
  let t = fromS;
  while (t < toS) {
    const syllables = 1 + Math.floor(random() * 3);
    for (let k = 0; k < syllables && t < toS; k++) {
      const len = 0.11 + 0.17 * random();
      const start = Math.floor(t * sr);
      if (random() < 0.6) {
        const n = Math.floor((0.03 + 0.05 * random()) * sr);
        const burst = new Float64Array(n);
        for (let i = 0; i < n; i++) burst[i] = gauss(random) * Math.sin((Math.PI * i) / n);
        biquad(burst, sr, 'high', random() < 0.5 ? 3500 : 1800, Math.SQRT1_2);
        for (let i = 0; i < n && start + i < y.length; i++) y[start + i]! += 0.25 * burst[i]!;
      }
      const from = vowels[Math.floor(random() * vowels.length)]!;
      const to = vowels[Math.floor(random() * vowels.length)]!;
      const fa = f0 * (0.9 + 0.3 * random());
      const fb = fa * (0.82 + 0.25 * random());
      const n = Math.floor(len * sr);
      const source = new Float64Array(n);
      let phase = 0;
      for (let i = 0; i < n; i++) {
        const f = (fa + ((fb - fa) * i) / n) * (1 + 0.01 * Math.sin((2 * Math.PI * 5.5 * i) / sr));
        phase = (phase + f / sr) % 1;
        source[i] = phase < 0.6 ? Math.sin((Math.PI * phase) / 0.6) ** 2 : 0;
      }
      const vowel = new Float64Array(n);
      [1, 0.5, 0.25].forEach((gain, fi) => {
        const a = Float64Array.from(source);
        const b = Float64Array.from(source);
        biquad(a, sr, 'band', from[fi]!, 8);
        biquad(b, sr, 'band', to[fi]!, 8);
        for (let i = 0; i < n; i++) vowel[i]! += gain * ((1 - i / n) * a[i]! + (i / n) * b[i]!);
      });
      const at = start + Math.floor(0.02 * sr);
      for (let i = 0; i < n && at + i < y.length; i++)
        y[at + i]! += vowel[i]! * Math.min(1, i / (0.025 * sr), (n - i) / (0.05 * sr));
      t += len + 0.02 + 0.04 * random();
    }
    t += 0.08 + 0.35 * random();
  }
  let top = 1e-12;
  for (const v of y) top = Math.max(top, Math.abs(v));
  for (let i = 0; i < x.length; i++) x[i] = x[i]! + (y[i]! * peak) / top;
}

/** Humming a note (default D3) with a slow vibrato, 1.5 s. */
export function addHum(
  x: Float32Array,
  sr: number,
  t: number,
  amp: number,
  seed: number,
  hz = 147,
): void {
  addVoiced(
    x,
    sr,
    t,
    1.5,
    (u) => hz * 2 ** ((15 * Math.sin(2 * Math.PI * 4 * u)) / 1200),
    'u',
    amp,
    rng(seed),
  );
}

/** A whistle around 1.3 kHz, 0.8 s. */
export function addWhistle(x: Float32Array, sr: number, t: number, amp: number): void {
  const s0 = Math.floor(t * sr);
  let ph = 0;
  const n = Math.floor(0.8 * sr);
  for (let i = 0; i < n && s0 + i < x.length; i++) {
    ph += (2 * Math.PI * (1300 + 200 * Math.sin((2 * Math.PI * i) / sr))) / sr;
    x[s0 + i] = x[s0 + i]! + amp * Math.sin(ph) * Math.min(1, i / 500, (n - i) / 500);
  }
}

/** A heavy low thump (120 Hz, 40 ms decay) with its octave. */
export function addThump(x: Float32Array, sr: number, t: number, amp: number): void {
  const s0 = Math.floor(t * sr);
  for (const [f, a, tau] of [
    [120, 1, 0.04],
    [240, 0.3, 0.02],
  ] as const)
    for (let i = 0; i < 0.25 * sr && s0 + i < x.length; i++)
      x[s0 + i] =
        x[s0 + i]! +
        amp *
          a *
          Math.exp(-i / (tau * sr)) *
          Math.sin((2 * Math.PI * f * i) / sr) *
          Math.min(1, i / 20);
}
