// Note and strum attacks, found while the audio streams in (plan section 2: spectral flux
// with an adaptive threshold). M2 validation showed that comparing levels alone misses a
// strum or pluck over strings that still ring, and turns tremolo into a row of onsets.
//
// - Spectra of 1024-sample frames every 256 samples (5.3 ms at 48 kHz), 60 Hz to 5 kHz.
// - Flux: the sum of each bin's rise, in dB above the noise floor (20·log10(1 + |X| / N)),
//   against the spectrum two frames back after a 3-bin maximum filter over frequency (as
//   in SuperFlux, Böck & Widmer 2013). Measuring in dB above the floor makes the numbers
//   mean the same on a -90 dB amp input and a -50 dB webcam mic. The floor (level.ts) is
//   learned only while nobody plays; until it is known, the hiss in the 3-5 kHz band (where
//   ringing strings hardly reach) stands in for it. Comparing with a frequency-smeared,
//   slightly older spectrum keeps vibrato and tremolo on a held note (energy moving
//   smoothly between neighbouring bins and frames) from looking like new attacks, while a
//   strum over ringing strings raises many bins at once.
// - Candidates: a local maximum of the flux that stands clearly above its recent average
//   (the adaptive threshold), or a quick 6 dB jump in energy (a soft pluck that changes the
//   spectrum little) if the bins that carry sound also rose by 2.3 dB on average (the
//   stability check: tremolo raises them less than that per frame).
// - A candidate counts if it is far enough after the previous onset (ONSET_PROFILES:
//   220 ms for chords, 90 ms for notes), its attack is 12 dB above the noise floor, it is
//   not quieter afterwards than before (a palm stop), and it still sounds 100-150 ms later
//   (a knock or brush has died away by then; very short notes, fading within about 100 ms,
//   are dropped too).
// - Its time is refined as in spike 3: the first sample above a quarter of the attack's peak
//   (or, over a string that is still ringing, clearly above what rang before).
// Each onset carries its exact frame number on the capture clock. Onsets come out about
// 160 ms after the attack, once the sustain check has seen enough.

import { Fft } from './fft';
import { NoiseFloor } from './level';
import { percentile, toDb } from './stats';

export interface Onset {
  /** Frame on the capture AudioContext clock (seconds = frame / sampleRate). */
  frame: number;
  /** Peak of the attack (about the first 35 ms), dBFS. */
  peakDb: number;
}

/**
 * How close together two onsets may be, by use (M3 and M4 pick one):
 * - chords (M2 Setup, M3 chord drill and one-minute changes): 220 ms. A beginner's slow
 *   strum spreads the six strings over up to about 200 ms (about 40 ms per string) and must
 *   count once, while strumming every 250 ms (eighth notes at 120 bpm) must still count every
 *   strum. Slower strums than that split in two; M3 can merge onsets of the same chord.
 * - notes (M4 songs): 90 ms, so single notes up to about 10 a second are all heard.
 * M2 validation tried telling "the next string of the same strum" from "a new strum"
 * inside a longer window (a level dip, or new partials versus partials already sounding);
 * with the strings still ringing that lost strums at 250 ms, so the rule is time only.
 */
export const ONSET_PROFILES = {
  chords: { minGapMs: 220 },
  notes: { minGapMs: 90 },
} as const;
export type OnsetProfile = keyof typeof ONSET_PROFILES;

export interface OnsetOptions {
  /** How far above the noise floor the attack's 1 ms energy must reach. */
  aboveFloorDb?: number;
  /** Gap and merge rules (default: chords). */
  profile?: OnsetProfile;
  /** For tuning: each frame's flux, centre (samples since the start) and mean bin rise. */
  onFrame?: (flux: number, centre: number, meanRise: number) => void;
  /** For tuning: the spectral crest (dB) of the first quarter second. */
  onStart?: (crestDb: number) => void;
}

const FFT_SIZE = 1024;
const FLUX_HOP = 256;
const LAG = 2; // frames back for the comparison spectrum
const MAX_LOOK_BACK = 3; // frames: a peak must be the largest of these before it...
const MAX_LOOK_AHEAD = 2; // ...and after it
const AVG_FRAMES = 24; // frames of recent flux for the adaptive threshold (about 130 ms)
/** A peak must exceed the recent average flux × FLUX_RATIO + FLUX_ADD (summed dB). */
const FLUX_RATIO = 1.6;
const FLUX_ADD = 60;
/** The flux's noise reference is never below 16-bit dither (spike 1's amp silence). */
const FLUX_MIN_FLOOR_DB = -90;
/** Energy path: the next 10 ms this far above the 35 ms before (dB)... */
const ENERGY_RISE_DB = 6;
/** ...with the active bins rising this much on average (dB): the stability check. */
const STEADY_RISE_DB = 2.3;
/** 100-150 ms after the attack the sound must still be within this of the attack (dB). */
const SUSTAIN_DROP_DB = 18;
const NOISE_HEADROOM = 4; // noise maps to about 20·log10(1 + 1/4) ≈ 2 dB per bin
const RING = 1 << 15; // samples kept (about 680 ms at 48 kHz)
const ENV_RING = 1 << 12; // 1 ms energies kept (about 4 s)
const FRAME_RING = 256;
/** Frames of the 3-5 kHz band kept for the hiss estimate (about 2 s). */
const HF_FRAMES = 376;
/** Spectral crest (loudest bin over the median bin, dB) above which the start is tonal. */
const TONAL_CREST_DB = 30;
/** The start is judged over this long (s), just before the noise floor's first estimate. */
const START_S = 0.24;
/** Frames of crest kept (about a quarter second). */
const CREST_FRAMES = 48;
/** Normalised autocorrelation at the mains period (20 or 16.7 ms) above this is a hum. */
const HUM_CORRELATION = 0.95;

export class OnsetDetector {
  private readonly sampleRate: number;
  private readonly h: number;
  private readonly aboveFloorDb: number;
  private readonly minGap: number;
  private readonly onFrame: OnsetOptions['onFrame'];
  private readonly onStart: OnsetOptions['onStart'];
  private readonly ring = new Float32Array(RING);
  private readonly power = new Float64Array(ENV_RING);
  /** 20th percentile of the 1 ms levels over the last 5 s while nobody plays (level.ts). */
  private readonly floor = new NoiseFloor(1000, 5, 0.2, 100);
  private readonly fft = new Fft(FFT_SIZE);
  private readonly window = new Float64Array(FFT_SIZE);
  private readonly loBin: number;
  private readonly hiBin: number;
  /** Magnitude spectra of the last LAG + 1 frames. */
  private readonly mags: Float64Array[];
  /** Noise magnitude per bin for 0 dBFS RMS noise (Hann window). */
  private readonly noiseScale: number;
  private readonly flux = new Float64Array(FRAME_RING);
  /** Average rise of the bins that carry sound (dB): small for vibrato and tremolo. */
  private readonly meanRise = new Float64Array(FRAME_RING);
  private readonly centres = new Float64Array(FRAME_RING);
  private frames = 0;
  private nextCandidate = AVG_FRAMES;
  private origin: number | null = null;
  private written = 0;
  private envCount = 0;
  private blockSum = 0;
  private blockN = 0;
  private lastOnset = -Infinity; // sample index since origin
  /** Mean 3-5 kHz magnitude per frame: hiss shows there, ringing strings hardly do. */
  private readonly hf = new Float64Array(HF_FRAMES);
  private hfNoise = 0;
  private readonly hfLo: number;
  /** Spectral crest of recent frames (dB). */
  private readonly crests = new Float64Array(CREST_FRAMES);
  private background = false;
  private startJudged = false;
  private tonalStart = false;

  constructor(
    sampleRate: number,
    { aboveFloorDb = 12, profile = 'chords', onFrame, onStart }: OnsetOptions = {},
  ) {
    this.sampleRate = sampleRate;
    this.h = Math.max(1, Math.round(sampleRate / 1000));
    this.aboveFloorDb = aboveFloorDb;
    this.minGap = (ONSET_PROFILES[profile].minGapMs / 1000) * sampleRate;
    this.onFrame = onFrame;
    this.onStart = onStart;
    let sumW2 = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE);
      this.window[i] = w;
      sumW2 += w * w;
    }
    this.noiseScale = Math.sqrt(sumW2);
    this.loBin = Math.max(1, Math.floor((60 * FFT_SIZE) / sampleRate));
    this.hiBin = Math.min(FFT_SIZE / 2 - 2, Math.ceil((5000 * FFT_SIZE) / sampleRate));
    this.hfLo = Math.floor((3000 * FFT_SIZE) / sampleRate);
    this.mags = Array.from({ length: LAG + 1 }, () => new Float64Array(FFT_SIZE / 2));
  }

  /** The noise floor of the 1 ms levels (dBFS, at least -100). */
  get floorDb(): number {
    return this.floor.db;
  }

  /** The input opened on a tonal sound: strings already ringing (or a hum). */
  get openedOnSound(): boolean {
    return this.tonalStart;
  }

  /** Feed consecutive samples; `startFrame` is the frame of x[0]. Returns new onsets. */
  push(x: ArrayLike<number>, startFrame: number): Onset[] {
    if (this.origin === null) this.origin = startFrame;
    const out: Onset[] = [];
    // Evaluate a candidate once there is enough audio after it to refine its time.
    // (160 ms: the sustain check looks 150 ms past the attack.)
    const ahead = Math.max(MAX_LOOK_AHEAD, Math.ceil((0.16 * this.sampleRate) / FLUX_HOP));
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!;
      this.ring[this.written & (RING - 1)] = v;
      this.written++;
      this.blockSum += v * v;
      if (++this.blockN === this.h) {
        const p = this.blockSum / this.h;
        this.power[this.envCount & (ENV_RING - 1)] = p;
        this.envCount++;
        this.floor.push(10 * Math.log10(p + 1e-24), this.written / this.sampleRate);
        this.blockSum = 0;
        this.blockN = 0;
      }
      if (this.written >= FFT_SIZE && this.written % FLUX_HOP === 0) {
        this.spectrumFrame();
        if (!this.startJudged && this.written >= START_S * this.sampleRate) this.judgeStart();
        if (this.frames % CREST_FRAMES === 0) this.judgeBackground();
        while (this.nextCandidate + ahead < this.frames) {
          const onset = this.evaluate(this.nextCandidate++);
          if (onset) out.push(onset);
        }
      }
    }
    return out;
  }

  private sample(s: number): number {
    return this.ring[s & (RING - 1)]!;
  }

  private spectrumFrame(): void {
    const { fft, window } = this;
    const start = this.written - FFT_SIZE;
    for (let i = 0; i < FFT_SIZE; i++) {
      fft.re[i] = this.sample(start + i) * window[i]!;
      fft.im[i] = 0;
    }
    fft.run();
    const n = this.frames;
    const mag = this.mags[n % (LAG + 1)]!;
    for (let k = this.loBin - 1; k <= this.hiBin + 1; k++) {
      mag[k] = Math.hypot(fft.re[k]!, fft.im[k]!);
    }

    let flux = 0;
    let active = 0;
    let activeRise = 0;
    if (n >= LAG) {
      const floorDb = Math.max(FLUX_MIN_FLOOR_DB, this.floorDb);
      // The noise reference: the learned floor, or the hiss in the 3-5 kHz band if that is
      // higher (the floor may not have been learned yet: an input that opened while strings
      // rang starts at -100 dB).
      const noise = Math.max(10 ** (floorDb / 20) * this.noiseScale, this.hfNoise) * NOISE_HEADROOM;
      const prev = this.mags[(n - LAG) % (LAG + 1)]!;
      for (let k = this.loBin; k <= this.hiBin; k++) {
        const before = Math.max(prev[k - 1]!, prev[k]!, prev[k + 1]!);
        const rise = Math.log10((noise + mag[k]!) / (noise + before));
        if (rise > 0) flux += 20 * rise;
        if (mag[k]! > 3 * noise || before > 3 * noise) {
          active++;
          if (rise > 0) activeRise += 20 * rise;
        }
      }
    }
    {
      const band = Array.from(mag.subarray(this.loBin, this.hiBin + 1)).sort((a, b) => a - b);
      const med = band[band.length >> 1]!;
      this.crests[n % CREST_FRAMES] =
        20 * Math.log10((band[band.length - 1]! + 1e-20) / (med + 1e-20));
    }
    let hfSum = 0;
    for (let k = this.hfLo; k <= this.hiBin; k++) hfSum += mag[k]!;
    this.hf[n % HF_FRAMES] = hfSum / (this.hiBin - this.hfLo + 1);
    if (n % 16 === 0)
      this.hfNoise = percentile(this.hf.subarray(0, Math.min(n + 1, HF_FRAMES)), 0.1);
    const centre = start + FFT_SIZE / 2;
    const meanRise = activeRise / Math.max(active, 8);
    this.flux[n % FRAME_RING] = flux;
    this.meanRise[n % FRAME_RING] = meanRise;
    this.centres[n % FRAME_RING] = centre;
    this.onFrame?.(flux, centre, meanRise);
    this.frames++;
  }

  /**
   * Did the input open on the guitar? A ringing string has a few strong harmonics far above
   * the rest of the spectrum; room noise and amp hiss are spread out. If so, the first
   * levels are not the noise floor.
   */
  private judgeStart(): void {
    this.startJudged = true;
    const crest = this.recentCrest();
    this.onStart?.(crest);
    // Tonal, but a mains hum is the room, not the guitar.
    if (crest > TONAL_CREST_DB && !this.isHum()) {
      this.tonalStart = true;
      this.floor.markSoundAtStart();
    }
  }

  private recentCrest(): number {
    const n = Math.min(this.frames, CREST_FRAMES);
    if (!n) return 0;
    return percentile(this.crests.subarray(0, n), 0.5);
  }

  /**
   * A mains hum: the waveform repeats every 20 ms (50 Hz family) or 16.7 ms (60 Hz).
   * A guitar note near a hum harmonic (G2, D3, B3) does not repeat exactly at that period.
   */
  private isHum(): boolean {
    const n = 4096;
    if (this.written < n + this.sampleRate / 50) return false;
    for (const mains of [50, 60]) {
      const lag = Math.round(this.sampleRate / mains);
      let xy = 0;
      let xx = 0;
      let yy = 0;
      for (let i = this.written - n; i < this.written; i++) {
        const a = this.sample(i);
        const b = this.sample(i - lag);
        xy += a * b;
        xx += a * a;
        yy += b * b;
      }
      if (xy / Math.sqrt(xx * yy + 1e-30) >= HUM_CORRELATION) return true;
    }
    return false;
  }

  /**
   * Does the sound now seem to be the room rather than the guitar? No strong partials (hiss,
   * a fan), or a mains hum. The noise floor may then learn a steady level at once.
   */
  private judgeBackground(): void {
    this.background = this.recentCrest() <= TONAL_CREST_DB || this.isHum();
    this.floor.setBackgroundLike(this.background);
  }

  /** The sound now seems to be the room (hiss, a fan, a hum), not the guitar. */
  get backgroundLike(): boolean {
    return this.background;
  }

  /** True if frame c is a clear peak of the flux: the adaptive threshold. */
  private isPeak(c: number): boolean {
    const at = (j: number) => this.flux[j % FRAME_RING]!;
    const vc = at(c);
    for (let j = c - MAX_LOOK_BACK; j <= c + MAX_LOOK_AHEAD; j++) {
      if (j !== c && at(j) > vc) return false;
    }
    let sum = 0;
    for (let j = c - AVG_FRAMES; j < c; j++) sum += at(j);
    return vc >= (sum / AVG_FRAMES) * FLUX_RATIO + FLUX_ADD;
  }

  private meanDb(fromMs: number, toMs: number): number {
    let sum = 0;
    for (let j = fromMs; j < toMs; j++) sum += this.power[j & (ENV_RING - 1)]!;
    return 10 * Math.log10(sum / (toMs - fromMs) + 1e-24);
  }

  /**
   * The energy path (M2's first detector): a quick jump in energy, as from a soft pluck
   * that changes the spectrum little. Tremolo raises the energy too, but smoothly, so the
   * bins rise only a little from frame to frame: that is the stability check.
   */
  private isEnergyJump(c: number, centre: number): boolean {
    let steady = 0;
    for (let j = c - 3; j <= c + 2; j++) {
      steady = Math.max(steady, this.meanRise[j % FRAME_RING]!);
    }
    if (steady < STEADY_RISE_DB) return false;
    const ms = Math.floor(centre / this.h);
    for (let j = Math.max(40, ms - 3); j < ms + 3 && j + 10 <= this.envCount; j++) {
      if (this.meanDb(j, j + 10) - this.meanDb(j - 40, j - 6) >= ENERGY_RISE_DB) return true;
    }
    return false;
  }

  private evaluate(c: number): Onset | null {
    const centre = this.centres[c % FRAME_RING]!;
    if (!this.isPeak(c) && !this.isEnergyJump(c, centre)) return null;
    if (centre - this.lastOnset < this.minGap) return null;

    // Loud enough: the strongest 1 ms of the attack (a mic hears a slow rise), against
    // the floor.
    const ms = Math.floor(centre / this.h);
    let best = 0;
    for (let j = Math.max(0, ms - 8); j <= ms + 35 && j < this.envCount; j++) {
      best = Math.max(best, this.power[j & (ENV_RING - 1)]!);
    }
    const attackDb = 10 * Math.log10(best + 1e-24);
    if (attackDb < this.floorDb + this.aboveFloorDb) return null;
    // A palm stop can click, but afterwards it is quieter than before: not an attack.
    if (this.meanDb(ms + 5, ms + 60) < this.meanDb(Math.max(0, ms - 60), ms - 5) - 2) return null;
    // A note or strum still sounds 100-150 ms later; a brush or knock has died away
    // (spike 1: a 95 ms blip before the first reverb note).
    const sustainDb = this.meanDb(ms + 100, ms + 150);
    if (sustainDb < attackDb - SUSTAIN_DROP_DB || sustainDb < this.floorDb + this.aboveFloorDb)
      return null;

    const s = this.refine(centre);
    if (s.at - this.lastOnset < this.minGap) return null;
    this.lastOnset = s.at;
    this.floor.noteAttack(s.at / this.sampleRate);
    return { frame: this.origin! + s.at, peakDb: toDb(s.peak) };
  }

  /**
   * The attack's first sample near a flux peak centred on sample `centre`.
   * A mic in the room can hear the guitar's own faint sound well before the amp's speaker
   * (spike 1's amp+mic take). When the sound around the flux peak is far quieter (15 dB) than
   * what follows within 80 ms, the attack that counts is the loud arrival.
   */
  private refine(centre: number): { at: number; peak: number } {
    const ms = this.sampleRate / 1000;
    const c = Math.floor(centre / this.h);
    const p = (j: number) => this.power[j & (ENV_RING - 1)]!;
    const to = Math.min(c + 80, this.envCount - 1);
    let maxPower = 0;
    for (let j = Math.max(0, c - 6); j <= to; j++) maxPower = Math.max(maxPower, p(j));
    let near = 0;
    for (let j = Math.max(0, c - 6); j <= c + 6; j++) near = Math.max(near, p(j));
    let anchor = c;
    if (near < maxPower / 31.6) {
      for (let j = c; j <= to; j++) {
        if (p(j) >= maxPower / 16) {
          anchor = j;
          break;
        }
      }
    }
    const at = anchor * this.h;
    // The flux peaks when the attack is near the frame centre (a few ms after it).
    const start = Math.max(0, Math.round(at - 6 * ms));
    const end = Math.round(at + 15 * ms);
    let peak = 0;
    for (let s = start; s < at + 35 * ms && s < this.written; s++) {
      peak = Math.max(peak, Math.abs(this.sample(s)));
    }
    // What rang before: over 25 ms, so at least two cycles of the thickest string.
    let before = 0;
    for (let s = Math.max(0, start - Math.round(25 * ms)); s < start; s++) {
      before = Math.max(before, Math.abs(this.sample(s)));
    }
    // From silence, a quarter of the peak (spike 3). Over a ringing string, clearly above
    // what rang before.
    const threshold = Math.max(0.25 * peak, Math.min(0.9 * peak, 1.5 * before));
    for (let s = start; s <= end; s++) {
      if (Math.abs(this.sample(s)) >= threshold) return { at: s, peak };
    }
    return { at: Math.round(at), peak };
  }
}
