// Runs the streaming detector over a whole recording, as the worklet would feed it
// (128-sample render quanta). Used by the tests on the spike recordings.

import { Detector } from './detector';
import type { OnsetProfile } from './onsets';
import type { PitchReading } from './pitch';
import { hzToNote, median } from './stats';
import { type ReverbVerdict, type StopTail, reverbVerdict } from './stop-tail';

export interface NotePitch {
  /** Onset time, seconds from the start. */
  timeS: number;
  /** Median clear pitch 100-500 ms after the onset; null if no frame was clear. */
  hz: number | null;
  midi: number | null;
  cents: number | null;
  /** Clear frames used. */
  frames: number;
}

export interface RecordingAnalysis {
  /** Loudest sample, dBFS. */
  peakDb: number;
  /** Noise floor at the end (hop RMS, 10th percentile over the last 5 s), dBFS. */
  floorDb: number;
  clippedSamples: number;
  onsets: { timeS: number; peakDb: number }[];
  pitches: { timeS: number; reading: PitchReading }[];
  tails: StopTail[];
  /** Sharp, short sounds (clicks), seconds. */
  transients: number[];
  reverb: ReverbVerdict;
  notes: NotePitch[];
}

/** The pitch of each note: the median clear pitch 100-500 ms after its onset. */
export function notePitches(
  onsetTimes: readonly number[],
  pitches: readonly { timeS: number; reading: PitchReading }[],
): NotePitch[] {
  return onsetTimes.map((t, k) => {
    const end = Math.min(t + 0.5, onsetTimes[k + 1] ?? Infinity);
    const hzs = pitches.filter((p) => p.timeS >= t + 0.1 && p.timeS < end).map((p) => p.reading.hz);
    if (!hzs.length) return { timeS: t, hz: null, midi: null, cents: null, frames: 0 };
    const hz = median(hzs);
    const { midi, cents } = hzToNote(hz);
    return { timeS: t, hz, midi, cents, frames: hzs.length };
  });
}

export function analyseRecording(
  samples: Float32Array,
  sampleRate: number,
  {
    clarityGate,
    blockSize = 128,
    onsetProfile,
  }: { clarityGate?: number; blockSize?: number; onsetProfile?: OnsetProfile } = {},
): RecordingAnalysis {
  const detector = new Detector({ sampleRate, clarityGate, levelEveryHops: 1, onsetProfile });
  const result: RecordingAnalysis = {
    peakDb: -Infinity,
    floorDb: NaN,
    clippedSamples: 0,
    onsets: [],
    pitches: [],
    tails: [],
    transients: [],
    reverb: 'unknown',
    notes: [],
  };
  for (let s = 0; s < samples.length; s += blockSize) {
    const block = samples.subarray(s, Math.min(samples.length, s + blockSize));
    for (const e of detector.push(block, s)) {
      if (e.type === 'onset') {
        result.onsets.push({ timeS: e.frame / sampleRate, peakDb: e.peakDb });
      } else if (e.type === 'tail') {
        result.tails.push(e.tail);
      } else if (e.type === 'transient') {
        result.transients.push(e.frame / sampleRate);
      } else if (e.type === 'level') {
        result.peakDb = Math.max(result.peakDb, e.peakDb);
        result.clippedSamples += e.clipped;
        result.floorDb = e.floorDb;
        // A level event covers one hop here; its pitch frame ends at e.frame.
        if (e.pitch) result.pitches.push({ timeS: e.frame / sampleRate, reading: e.pitch });
      }
    }
  }
  result.reverb = reverbVerdict(result.tails);
  result.notes = notePitches(
    result.onsets.map((o) => o.timeS),
    result.pitches,
  );
  return result;
}
