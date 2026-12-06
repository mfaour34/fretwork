// "Not sure? Just strum": opens every input at once, measures each one's noise floor while
// the player keeps still, then listens while they strum, and picks the input whose signal
// rose most above its floor (dsp/devices.ts pickStrummedInput).

import { type InputCandidate, type ListenResult, pickStrummedInput } from './dsp/devices';
import { type InputPipeline, openInput } from './engine';
import { median } from './dsp/stats';

export type AutoDetectPhase = 'opening' | 'still' | 'strum';

const STILL_MS = 1200;
const STRUM_MS = 5000;
/** Stop listening this long after a clear strum. */
const AFTER_STRUM_MS = 1200;

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });
}

/** Returns the strummed input, or null if no input heard a strum. */
export async function autoDetect(
  candidates: readonly InputCandidate[],
  onPhase: (phase: AutoDetectPhase) => void,
  signal: AbortSignal,
): Promise<InputCandidate | null> {
  onPhase('opening');
  const open: {
    candidate: InputCandidate;
    pipeline: InputPipeline;
    still: number[];
    play: number;
    clarity: number;
  }[] = [];
  try {
    for (const candidate of candidates) {
      if (signal.aborted) return null;
      try {
        const pipeline = await openInput(candidate.deviceId);
        const entry = { candidate, pipeline, still: [] as number[], play: -Infinity, clarity: 0 };
        open.push(entry);
      } catch {
        // An input that can't open (busy, disabled) simply isn't a candidate.
      }
    }
    if (!open.length || signal.aborted) return null;

    let phase: 'still' | 'strum' = 'still';
    let heardAt = 0;
    for (const entry of open) {
      entry.pipeline.listen((events) => {
        for (const e of events) {
          if (e.type !== 'level') continue;
          if (phase === 'still') entry.still.push(e.rmsDb);
          else {
            entry.play = Math.max(entry.play, e.rmsDb);
            if (e.pitch) entry.clarity = Math.max(entry.clarity, e.pitch.clarity);
            const floor = median(entry.still);
            if (!heardAt && e.rmsDb - floor > 25) heardAt = performance.now();
          }
        }
      });
    }

    onPhase('still');
    await sleep(STILL_MS, signal);
    if (signal.aborted) return null;
    phase = 'strum';
    onPhase('strum');
    const until = performance.now() + STRUM_MS;
    while (performance.now() < until && !signal.aborted) {
      if (heardAt && performance.now() - heardAt > AFTER_STRUM_MS) break;
      await sleep(100, signal);
    }
    if (signal.aborted) return null;

    const results: (ListenResult & { candidate: InputCandidate })[] = open.map((o) => ({
      candidate: o.candidate,
      deviceId: o.candidate.deviceId,
      label: o.candidate.label,
      floorDb: o.still.length ? median(o.still) : -Infinity,
      playDb: o.play,
      clarity: o.clarity,
    }));
    const best = pickStrummedInput(results);
    return best ? (results.find((r) => r.deviceId === best.deviceId)?.candidate ?? null) : null;
  } finally {
    for (const o of open) o.pipeline.close();
  }
}
