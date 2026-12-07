// Single notes for songs (plan 5.1): "is the expected note there?", not "what note is this?".
// Runs inside the Detector (and so in the detection worker) while note targets are set.
//
// - Onsets: a second onset detector with the 'notes' profile (90 ms apart, so quick melodies
//   are heard), fed the same hum-cancelled input as the chord onsets.
// - After each onset, windows from 15 ms to about 350 ms after it are checked for each
//   target whose time window holds the onset. A note is there when its partials stand out:
//   harmonics 1-4 (up to 1.4 kHz; the metronome clicks are higher) are peaks within ±40
//   cents, 12 dB over the noise at their own frequency and within 30 dB of the loudest
//   partial. It needs an odd partial (the fundamental or the 3rd harmonic): the note an
//   octave up has only the even ones. Two windows in a row must agree.
// - Octave check for the low strings (plan 5.1): a note heard together with a fresh, strong
//   note an octave below (its fundamental or 3rd harmonic, rising at this onset) was the
//   lower note: the octave-up pitch is only that note's 2nd harmonic.
// - Picked again: an attack target needs its partials to rise at the onset (3 dB), so a note
//   still ringing while another string is picked doesn't count.
// - Notes with no attack (hammer-ons, pull-offs, legato slides) only need the pitch to be
//   there for two windows in a row, onset or not. Dead notes (no pitch) need only an onset.
// Pure: no DOM, no Web Audio.

import type { Background } from './chord-analysis';
import { Spectrum } from './chord-analysis';
import { OnsetDetector } from './onsets';
import type { PitchReading } from './pitch';
import { median, midiToHz } from './stats';

export interface NoteTarget {
  /** Echoed back in results (the song event's id). */
  id: string;
  /** Expected MIDI notes (sounding pitch). Empty: any picked sound counts (dead notes). */
  notes: number[];
  /** true: a fresh pick is needed. false: the pitch arriving is enough (hammer-on, slide). */
  attack: boolean;
  /** Capture frames the onset (or the pitch, without attack) may fall in. */
  fromFrame: number;
  toFrame?: number;
  /** Palm-muted or a harmonic: lower thresholds. */
  lenient?: boolean;
}

export interface NoteTargetSet {
  targets: NoteTarget[];
  /** Report onsets that matched no target ("not heard"): wait mode. */
  reportMisses?: boolean;
  kind?: 'usb-amp' | 'mic';
}

export interface NoteResult {
  /** The target heard, or null for a miss. */
  id: string | null;
  heard: boolean;
  /** The onset (capture frame); for a note without attack, where its pitch was found. */
  frame: number;
  /** The clearest pitch heard after the onset (pitchy), for feedback: "sounded like …". */
  played: { midi: number; cents: number } | null;
  /** Measured offset of the expected note (cents), when heard. */
  cents: number | null;
  /** The octave check said the note below was played. */
  octaveLow?: boolean;
}

/** Pitch tolerance (plan 5.1: ±40 cents). */
export const NOTE_TOLERANCE_CENTS = 40;
/** Partials above this are not used (the metronome clicks are at 1.5 and 2 kHz). */
const MAX_PARTIAL_HZ = 1400;
const HARMONICS = 4;
const ABOVE_NOISE_DB = 12;
const BELOW_TOP_DB = 30;
const LENIENT_ABOVE_NOISE_DB = 8;
const LENIENT_BELOW_TOP_DB = 38;
/** Picked again: the note's partials rise at least this much at the onset (dB). */
const ATTACK_RISE_DB = 3;
/** The octave below "was played" if it rose this much at the onset (dB)... */
const OCTAVE_RISE_DB = 6;
/** ...and is at most this much weaker than the expected note's partials (dB). */
const OCTAVE_WITHIN_DB = 10;
/** The octave check applies when the note an octave down is a guitar note (≥ E2). */
const OCTAVE_CHECK_MAX_HZ = 340;
/** Windows checked from this long after the onset... */
const LOOK_FROM_S = 0.015;
/** ...until their start passes this. */
const LOOK_TO_S = 0.33;
/** Analysis window: short for clarity in time, longer for the low strings. */
const WINDOW_SHORT = 4096;
const WINDOW_LONG = 8192;
/** Below this fundamental the long window is used (Hz). */
const LONG_BELOW_HZ = 160;
/** Windows checked every this many samples. */
const STEP = 1024;
const RING = 1 << 17; // about 2.7 s at 48 kHz

interface OpenOnset {
  frame: number;
  /** Next window start to check. */
  next: number;
  /** Consecutive "heard" windows per target id. */
  streak: Map<string, number>;
  /** Partial levels before the onset per target id (dB), for the attack check. */
  before: Map<string, PartialLevels | null>;
  done: Set<string>;
  anyHit: boolean;
  octaveLow: boolean;
}

interface PartialLevels {
  /** Level of each of the note's partials (dB). */
  partials: number[];
  /** Level at the octave below: its fundamental and 3rd harmonic (dB). */
  below: number;
}

export class NoteTracker {
  private readonly sampleRate: number;
  private readonly ring = new Float32Array(RING);
  private end: number | null = null;
  private start = 0;
  private readonly onsetDetector: OnsetDetector;
  private set: NoteTargetSet = { targets: [] };
  private open: OpenOnset[] = [];
  private floorDb = -100;
  private background: Background | null = null;
  private pitches: { frame: number; reading: PitchReading }[] = [];
  /** Presence streaks for targets without attack. */
  private legato = new Map<string, number>();
  private legatoNext = 0;
  private readonly hit = new Set<string>();
  private results: NoteResult[] = [];

  constructor(sampleRate: number, set: NoteTargetSet) {
    this.sampleRate = sampleRate;
    this.onsetDetector = new OnsetDetector(sampleRate, { profile: 'notes' });
    this.setTargets(set);
  }

  /** Replaces the targets. Targets already heard stay heard (by id). */
  setTargets(set: NoteTargetSet): void {
    this.set = set;
    const ids = new Set(set.targets.map((t) => t.id));
    for (const id of [...this.hit]) if (!ids.has(id)) this.hit.delete(id);
    for (const id of [...this.legato.keys()]) if (!ids.has(id)) this.legato.delete(id);
  }

  setFloor(db: number): void {
    this.floorDb = db;
  }

  setBackground(bg: Background | null): void {
    this.background = bg;
  }

  pitch(frame: number, reading: PitchReading): void {
    this.pitches.push({ frame, reading });
    if (this.pitches.length > 200) this.pitches.splice(0, this.pitches.length - 200);
  }

  /** The hum hint for the onset detector (see OnsetDetector.noteHum). */
  noteHum(): void {
    this.onsetDetector.noteHum();
  }

  /**
   * Samples in, in order: `x` raw (for the spectra), `onsetInput` the same samples with any
   * hum cancelled (for the onsets). `frame` is the capture frame of x[0].
   */
  push(x: ArrayLike<number>, onsetInput: ArrayLike<number>, frame: number): void {
    if (this.end === null || frame !== this.end) {
      this.end = frame;
      this.start = frame;
    }
    for (let i = 0; i < x.length; i++) this.ring[(this.end + i) & (RING - 1)] = x[i]!;
    this.end += x.length;
    this.start = Math.max(this.start, this.end - RING);
    for (const o of this.onsetDetector.push(onsetInput, frame)) this.addOnset(o.frame);
    this.step();
  }

  /** Results found since the last poll. */
  poll(): NoteResult[] {
    const out = this.results;
    this.results = [];
    return out;
  }

  private s(seconds: number): number {
    return Math.round(seconds * this.sampleRate);
  }

  private targetsAt(frame: number): NoteTarget[] {
    return this.set.targets.filter(
      (t) =>
        !this.hit.has(t.id) &&
        frame >= t.fromFrame &&
        (t.toFrame === undefined || frame <= t.toFrame),
    );
  }

  private addOnset(frame: number): void {
    const o: OpenOnset = {
      frame,
      next: frame + this.s(LOOK_FROM_S),
      streak: new Map(),
      before: new Map(),
      done: new Set(),
      anyHit: false,
      octaveLow: false,
    };
    for (const t of this.targetsAt(frame)) {
      if (!t.notes.length) {
        // A dead note: the pick is all there is to hear.
        this.emitHit(t, frame, null);
        o.anyHit = true;
        continue;
      }
      if (!t.attack) continue;
      const w = this.windowFor(t);
      const pre = this.stretch(frame - w - this.s(0.01), w);
      o.before.set(t.id, pre ? this.levels(this.spectrum(pre), t) : null);
    }
    this.open.push(o);
  }

  private windowFor(t: NoteTarget): number {
    const low = Math.min(...t.notes.map(midiToHz));
    const n = low < LONG_BELOW_HZ ? WINDOW_LONG : WINDOW_SHORT;
    return Math.round((n * this.sampleRate) / 48000);
  }

  private stretch(from: number, n: number): Float32Array | null {
    if (this.end === null || from < this.start || from + n > this.end) return null;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i++) x[i] = this.ring[(from + i) & (RING - 1)]!;
    return x;
  }

  private spectrum(x: Float32Array): Spectrum {
    return new Spectrum(x, this.sampleRate, this.floorDb, this.background);
  }

  private step(): void {
    const end = this.end!;
    // Onsets: windows after each.
    for (const o of [...this.open]) {
      const targets = this.targetsAt(o.frame).filter((t) => t.attack && t.notes.length);
      while (targets.length) {
        const longest = Math.max(...targets.map((t) => this.windowFor(t)));
        if (o.next + longest > end) break;
        for (const t of targets) {
          if (o.done.has(t.id) || this.hit.has(t.id)) continue;
          const x = this.stretch(o.next, this.windowFor(t));
          if (!x) continue;
          const verdict = this.judge(this.spectrum(x), t, o.before.get(t.id) ?? null, o.frame);
          if (verdict === 'octave-low') o.octaveLow = true;
          const n = verdict === 'heard' ? (o.streak.get(t.id) ?? 0) + 1 : 0;
          o.streak.set(t.id, n);
          if (n >= 2) {
            o.done.add(t.id);
            o.anyHit = true;
            this.emitHit(t, o.frame, this.centsOf(this.spectrum(x), t));
          }
        }
        o.next += STEP;
        if (o.next - o.frame > this.s(LOOK_TO_S)) break;
      }
      const finished =
        o.next - o.frame > this.s(LOOK_TO_S) ||
        !targets.length ||
        targets.every((t) => o.done.has(t.id) || this.hit.has(t.id));
      if (finished) {
        this.open.splice(this.open.indexOf(o), 1);
        if (!o.anyHit && this.set.reportMisses) {
          this.results.push({
            id: null,
            heard: false,
            frame: o.frame,
            played: this.playedAfter(o.frame),
            cents: null,
            ...(o.octaveLow ? { octaveLow: true } : {}),
          });
        }
      }
    }
    // Notes without attack: the pitch arriving is enough.
    const legato = this.set.targets.filter(
      (t) => !t.attack && t.notes.length && !this.hit.has(t.id),
    );
    if (legato.length && end - this.legatoNext >= STEP) {
      this.legatoNext = end;
      for (const t of legato) {
        const n = this.windowFor(t);
        const from = end - n;
        if (from < t.fromFrame - this.s(0.05) || (t.toFrame !== undefined && from > t.toFrame))
          continue;
        const x = this.stretch(from, n);
        if (!x) continue;
        const spec = this.spectrum(x);
        const streak = this.judge(spec, t, null) === 'heard' ? (this.legato.get(t.id) ?? 0) + 1 : 0;
        this.legato.set(t.id, streak);
        if (streak >= 2) this.emitHit(t, from + (n >> 1), this.centsOf(spec, t));
      }
    }
  }

  private emitHit(t: NoteTarget, frame: number, cents: number | null): void {
    this.hit.add(t.id);
    this.results.push({ id: t.id, heard: true, frame, played: this.playedAfter(frame), cents });
  }

  /** Median clear pitch 30-300 ms after `frame`. */
  private playedAfter(frame: number): NoteResult['played'] {
    const r = this.pitches.filter(
      (p) => p.frame >= frame + this.s(0.03) && p.frame <= frame + this.s(0.3),
    );
    if (!r.length) return null;
    const hz = median(r.map((p) => p.reading.hz));
    const exact = 69 + 12 * Math.log2(hz / 440);
    return { midi: Math.round(exact), cents: (exact - Math.round(exact)) * 100 };
  }

  /** The partials of the target's notes that are in range. */
  private partials(midi: number): { hz: number; order: number }[] {
    const f0 = midiToHz(midi);
    const out: { hz: number; order: number }[] = [{ hz: f0, order: 1 }];
    for (let h = 2; h <= HARMONICS && f0 * h <= MAX_PARTIAL_HZ; h++)
      out.push({ hz: f0 * h, order: h });
    return out;
  }

  private levels(spec: Spectrum, t: NoteTarget): PartialLevels {
    const m = t.notes[0]!;
    const f0 = midiToHz(m);
    return {
      partials: this.partials(m).map((p) => spec.peakNear(p.hz, NOTE_TOLERANCE_CENTS).db),
      below: Math.max(
        spec.peakNear(f0 / 2, NOTE_TOLERANCE_CENTS).db,
        spec.peakNear(f0 * 1.5, NOTE_TOLERANCE_CENTS).db,
      ),
    };
  }

  /** The loudest local peak between 70 Hz and the partial limit (dB). */
  private top(spec: Spectrum, highest: number): number {
    const lo = Math.ceil(70 / spec.binHz);
    const hi = Math.min(
      spec.db.length - 2,
      Math.floor(Math.max(MAX_PARTIAL_HZ, highest) / spec.binHz),
    );
    let top = -Infinity;
    for (let k = lo; k <= hi; k++) top = Math.max(top, spec.db[k]!);
    return top;
  }

  /** One window: is every expected note there? */
  private judge(
    spec: Spectrum,
    t: NoteTarget,
    before: PartialLevels | null,
    onsetFrame: number | null = null,
  ): 'heard' | 'absent' | 'octave-low' {
    const aboveNoise = t.lenient ? LENIENT_ABOVE_NOISE_DB : ABOVE_NOISE_DB;
    const belowTop = t.lenient ? LENIENT_BELOW_TOP_DB : BELOW_TOP_DB;
    const top = this.top(spec, Math.max(...t.notes.map(midiToHz)));
    for (const m of t.notes) {
      const ps = this.partials(m);
      const present = ps.map((p) => {
        const near = spec.peakNear(p.hz, NOTE_TOLERANCE_CENTS);
        return near.peak && near.db >= spec.noiseAt(p.hz) + aboveNoise && near.db >= top - belowTop
          ? near.db
          : null;
      });
      const odd = present[0] !== null || (present[2] ?? null) !== null;
      const count = present.filter((p) => p !== null).length;
      if (!odd || count < Math.min(2, ps.length)) return 'absent';
      if (m !== t.notes[0]) continue;
      // Picked again: the note rose at the onset (a note left ringing doesn't). Its
      // fundamental must rise when it sounds; otherwise half its partials. (Another note's
      // pick can raise a shared partial: F3's 3rd harmonic is C4's 2nd.)
      if (before && t.attack) {
        const rose = present.map((db, i) => {
          if (db === null) return false;
          const was = before.partials[i]!;
          return was < spec.noiseAt(ps[i]!.hz) + aboveNoise || db - was >= ATTACK_RISE_DB;
        });
        const ok = present[0] !== null ? rose[0] : rose.filter(Boolean).length * 2 >= count;
        // A note picked again soon after itself hasn't faded much: the clear pitch after the
        // onset being this very note says it was picked.
        const played = onsetFrame === null ? null : this.playedAfter(onsetFrame);
        if (!ok && played?.midi !== m) return 'absent';
      }
      // Octave check: a fresh, strong note an octave down means it was that note.
      const f0 = midiToHz(m);
      if (f0 <= OCTAVE_CHECK_MAX_HZ && f0 / 2 >= 75) {
        const below = Math.max(
          ...[f0 / 2, f0 * 1.5].map((hz) => {
            const p = spec.peakNear(hz, NOTE_TOLERANCE_CENTS);
            return p.peak && p.db >= spec.noiseAt(hz) + ABOVE_NOISE_DB ? p.db : -Infinity;
          }),
        );
        const own = Math.max(...present.filter((p): p is number => p !== null));
        const fresh = !before || below - before.below >= OCTAVE_RISE_DB;
        if (Number.isFinite(below) && below >= own - OCTAVE_WITHIN_DB && fresh) return 'octave-low';
      }
    }
    return 'heard';
  }

  private centsOf(spec: Spectrum, t: NoteTarget): number | null {
    const m = t.notes[0];
    if (m === undefined) return null;
    const p = spec.peakNear(midiToHz(m), NOTE_TOLERANCE_CENTS);
    return p.peak ? p.cents : null;
  }
}
