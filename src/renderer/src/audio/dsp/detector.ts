// The detection pipeline for one input. The detection worker runs it on the frames the
// capture worklet sends; the tests run the same code on the spike recordings.
// Pure: no DOM, no Web Audio.

import { measureHop, NoiseFloor } from './level';
import { type Onset, OnsetDetector, type OnsetProfile } from './onsets';
import { FRAME_SIZE, type PitchReading, PitchTracker } from './pitch';
import { type StopTail, StopTailDetector } from './stop-tail';
import { TransientDetector } from './transients';
import { HumComb, HumWatch } from './hum';
import { BackgroundModel } from './background';
import { type ChordTarget, ChordTracker, type StrumResult } from './chord-tracker';
import { type NoteResult, type NoteTargetSet, NoteTracker } from './note-tracker';

/** Analysis hop: 512 samples (plan 2: 2048-sample frames, hop 512). */
export const HOP = 512;

export interface LevelEvent {
  type: 'level';
  /** Frame just after the last sample covered. */
  frame: number;
  /** Highest sample since the last level event, dBFS. */
  peakDb: number;
  /** RMS since the last level event, dBFS. */
  rmsDb: number;
  /** Running noise floor (hop RMS), dBFS. */
  floorDb: number;
  /** Samples at full scale since the last level event. */
  clipped: number;
  /** The latest clear pitch since the last level event, if any. */
  pitch: PitchReading | null;
}

export interface OnsetEvent extends Onset {
  type: 'onset';
}

export interface TailEvent {
  type: 'tail';
  tail: StopTail;
}

/** A sharp, short sound (a calibration click heard through a mic). */
export interface TransientEvent {
  type: 'transient';
  frame: number;
}

/** A strum judged against the expected chord (M3; only while a chord target is set). */
export interface StrumEvent {
  type: 'strum';
  strum: StrumResult;
}

/** A single note judged against the expected notes (M4 songs; only while note targets are set). */
export interface NoteEvent {
  type: 'note';
  note: NoteResult;
}

export type DetectorEvent =
  LevelEvent | OnsetEvent | TailEvent | TransientEvent | StrumEvent | NoteEvent;

/** What the chord tracker listens for, and on which kind of input. */
export interface ChordTargetOptions extends ChordTarget {
  kind?: 'usb-amp' | 'mic';
}

export interface DetectorOptions {
  sampleRate: number;
  /** pitchy clarity needed for a pitch (InputProfile.clarityGate). */
  clarityGate?: number;
  /** Onset gap and merge rules: 'chords' (default; M2, M3) or 'notes' (M4 songs). */
  onsetProfile?: OnsetProfile;
  /** A level event every this many hops (4 hops is about 43 ms at 48 kHz). */
  levelEveryHops?: number;
}

/** Gaps longer than this restart the detector rather than filling them with silence. */
const MAX_GAP_S = 1;

export class Detector {
  private readonly sampleRate: number;
  private readonly clarityGate: number | undefined;
  private readonly levelEveryHops: number;
  private readonly onsetProfile: OnsetProfile;
  private onsets!: OnsetDetector;
  private transients!: TransientDetector;
  private pitch!: PitchTracker;
  private tails!: StopTailDetector;
  private floor!: NoiseFloor;
  private chordTarget: ChordTargetOptions | null = null;
  private chords: ChordTracker | null = null;
  private noteSet: NoteTargetSet | null = null;
  private notes: NoteTracker | null = null;
  private hum!: HumWatch;
  private background!: BackgroundModel;
  private humComb: { hz: number; comb: HumComb } | null = null;
  private readonly hop = new Float32Array(HOP);
  private hopFill = 0;
  private readonly frameRing = new Float32Array(FRAME_SIZE);
  private readonly frame = new Float32Array(FRAME_SIZE);
  private ringFill = 0;
  private nextFrame: number | null = null;
  // Level event accumulators
  private hopsInEvent = 0;
  private eventPeak = -Infinity;
  private eventEnergy = 0;
  private eventSamples = 0;
  private eventClipped = 0;
  private eventPitch: PitchReading | null = null;

  constructor({
    sampleRate,
    clarityGate,
    levelEveryHops = 4,
    onsetProfile = 'chords',
  }: DetectorOptions) {
    this.onsetProfile = onsetProfile;
    this.sampleRate = sampleRate;
    this.clarityGate = clarityGate;
    this.levelEveryHops = levelEveryHops;
    this.reset();
  }

  private reset(): void {
    this.hum = new HumWatch(this.sampleRate);
    this.background = new BackgroundModel(this.sampleRate);
    this.humComb = null;
    const hopsPerSecond = this.sampleRate / HOP;
    this.onsets = new OnsetDetector(this.sampleRate, { profile: this.onsetProfile });
    this.transients = new TransientDetector(this.sampleRate);
    this.pitch = new PitchTracker(this.sampleRate, this.clarityGate);
    this.tails = new StopTailDetector((HOP / this.sampleRate) * 1000);
    this.floor = new NoiseFloor(hopsPerSecond, 10, 0.05, 8);
    this.chords = this.chordTarget ? this.newTracker(this.chordTarget) : null;
    this.notes = this.noteSet ? this.newNoteTracker(this.noteSet) : null;
    this.hopFill = 0;
    this.ringFill = 0;
    this.nextFrame = null;
  }

  /**
   * Listen for a chord (M3): strums are then judged and reported as 'strum' events.
   * null stops it. Changing the chord keeps the audio already heard.
   */
  setChordTarget(target: ChordTargetOptions | null): void {
    const kindChanged = (target?.kind ?? 'usb-amp') !== (this.chordTarget?.kind ?? 'usb-amp');
    this.chordTarget = target;
    if (!target) this.chords = null;
    else if (this.chords && !kindChanged) this.chords.setTarget(target);
    else this.chords = this.newTracker(target);
  }

  /**
   * Listen for single notes (M4 songs, plan 5.1): onsets and pitch are checked against these
   * targets and reported as 'note' events. null stops it.
   */
  setNoteTargets(set: NoteTargetSet | null): void {
    this.noteSet = set;
    if (!set) this.notes = null;
    else if (this.notes) this.notes.setTargets(set);
    else this.notes = this.newNoteTracker(set);
  }

  private newNoteTracker(set: NoteTargetSet): NoteTracker {
    const t = new NoteTracker(this.sampleRate, set);
    t.setFloor(this.floor.db);
    return t;
  }

  private newTracker(target: ChordTargetOptions): ChordTracker {
    const t = new ChordTracker(this.sampleRate, target, target.kind);
    t.setBackground(this.background);
    return t;
  }

  /** Background frames learned so far (tests). */
  get backgroundFrames(): number {
    return this.background.learned;
  }

  /** The running noise floor (hop RMS, dBFS); -100 until it has learned something. */
  get floorDb(): number {
    return this.floor.db;
  }

  /**
   * Feed consecutive samples; `startFrame` is the capture-clock frame of x[0].
   * Short gaps (dropped blocks) are filled with silence so frame numbers stay exact.
   */
  push(x: Float32Array, startFrame: number): DetectorEvent[] {
    const events: DetectorEvent[] = [];
    if (this.nextFrame !== null && startFrame !== this.nextFrame) {
      const gap = startFrame - this.nextFrame;
      if (gap < 0) {
        // Overlap: skip what was already seen.
        if (-gap >= x.length) return events;
        x = x.subarray(-gap);
        startFrame = this.nextFrame;
      } else if (gap > MAX_GAP_S * this.sampleRate) {
        this.reset();
      } else {
        this.feed(new Float32Array(gap), this.nextFrame, events);
      }
    }
    this.feed(x, startFrame, events);
    if (this.chords) for (const strum of this.chords.poll()) events.push({ type: 'strum', strum });
    if (this.notes) for (const note of this.notes.poll()) events.push({ type: 'note', note });
    return events;
  }

  private feed(x: Float32Array, startFrame: number, events: DetectorEvent[]): void {
    if (this.nextFrame === null) this.nextFrame = startFrame;
    this.chords?.pushSamples(x, startFrame);
    this.background.push(x, startFrame);
    // A mains hum is cancelled before onset detection, so plucks just above a loud hum are
    // still found (M2 carry-forward); the chord tracker masks its harmonics.
    this.hum.push(x);
    const humHz = this.hum.hz;
    this.chords?.setHum(humHz);
    if (humHz) {
      this.onsets.noteHum();
      this.notes?.noteHum();
    }
    if (humHz && this.humComb?.hz !== humHz) {
      this.humComb = { hz: humHz, comb: new HumComb(Math.round(this.sampleRate / humHz)) };
    }
    const onsetInput = humHz && this.humComb ? this.humComb.comb.run(x) : x;
    if (this.notes) {
      this.notes.setBackground(this.background.current);
      this.notes.push(x, onsetInput, startFrame);
    }
    for (const frame of this.transients.push(x, startFrame))
      events.push({ type: 'transient', frame });
    for (const onset of this.onsets.push(onsetInput, startFrame)) {
      events.push({ type: 'onset', ...onset });
      this.chords?.onset(onset.frame);
      this.background.onset(onset.frame);
      this.floor.noteAttack(onset.frame / this.sampleRate);
    }
    // Opened while strings ring: the first levels are the guitar, not the room.
    if (this.onsets.openedOnSound) this.floor.markSoundAtStart();
    this.floor.setBackgroundLike(this.onsets.backgroundLike);
    let i = 0;
    while (i < x.length) {
      const n = Math.min(HOP - this.hopFill, x.length - i);
      this.hop.set(x.subarray(i, i + n), this.hopFill);
      this.hopFill += n;
      i += n;
      if (this.hopFill === HOP) {
        this.hopFill = 0;
        this.onHop(startFrame + i - HOP, events);
      }
    }
    this.nextFrame = startFrame + x.length;
  }

  private onHop(hopFrame: number, events: DetectorEvent[]): void {
    const level = measureHop(this.hop);
    this.floor.push(level.rmsDb, hopFrame / this.sampleRate);
    const floorDb = this.floor.db;
    this.chords?.setFloor(floorDb);
    this.notes?.setFloor(floorDb);
    this.background.setFloor(floorDb);

    // Keep the last 2048 samples for pitch.
    this.frameRing.copyWithin(0, HOP);
    this.frameRing.set(this.hop, FRAME_SIZE - HOP);
    this.ringFill = Math.min(FRAME_SIZE, this.ringFill + HOP);
    if (this.ringFill === FRAME_SIZE) {
      this.frame.set(this.frameRing);
      let sum = 0;
      for (let k = 0; k < FRAME_SIZE; k++) sum += this.frame[k]! * this.frame[k]!;
      const frameRmsDb = 10 * Math.log10(sum / FRAME_SIZE + 1e-24);
      const reading = this.pitch.read(this.frame, frameRmsDb, floorDb);
      if (reading) {
        this.eventPitch = reading;
        this.chords?.pitch(hopFrame + HOP - FRAME_SIZE / 2, reading);
        this.notes?.pitch(hopFrame + HOP - FRAME_SIZE / 2, reading);
      }
    }

    const tail = this.tails.push(level.rmsDb, hopFrame, floorDb);
    if (tail) events.push({ type: 'tail', tail });

    this.eventPeak = Math.max(this.eventPeak, level.peakDb);
    this.eventEnergy += 10 ** (level.rmsDb / 10) * HOP;
    this.eventSamples += HOP;
    this.eventClipped += level.clipped;
    if (++this.hopsInEvent >= this.levelEveryHops) {
      events.push({
        type: 'level',
        frame: hopFrame + HOP,
        peakDb: this.eventPeak,
        rmsDb: 10 * Math.log10(this.eventEnergy / this.eventSamples + 1e-24),
        floorDb,
        clipped: this.eventClipped,
        pitch: this.eventPitch,
      });
      this.hopsInEvent = 0;
      this.eventPeak = -Infinity;
      this.eventEnergy = 0;
      this.eventSamples = 0;
      this.eventClipped = 0;
      this.eventPitch = null;
    }
  }
}
