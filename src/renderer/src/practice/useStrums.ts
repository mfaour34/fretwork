// Listen for a chord: sets the detection worker's target while the screen is open, and
// passes every judged strum to `onStrum`.

import { useEffect, useRef } from 'react';
import type { ChordTarget, StrumResult } from '../audio/dsp/chord-tracker';
import { inputManager } from '../audio/input-manager';

export function useStrums(
  target: ChordTarget | null,
  onStrum: (strum: StrumResult) => void,
  /** Every onset (capture-clock frame), judged or not. */
  onOnset?: (frame: number) => void,
): void {
  const handler = useRef(onStrum);
  const onsetHandler = useRef(onOnset);
  useEffect(() => {
    handler.current = onStrum;
    onsetHandler.current = onOnset;
  });

  useEffect(() => {
    inputManager.setChordTarget(target);
  }, [target]);

  useEffect(() => {
    const off = inputManager.listen((events) => {
      for (const e of events) {
        if (e.type === 'strum') handler.current(e.strum);
        else if (e.type === 'onset') onsetHandler.current?.(e.frame);
      }
    });
    return () => {
      off();
      inputManager.setChordTarget(null);
    };
  }, []);
}

/** The open input's sample rate (strum frames → capture-clock seconds). */
export function inputSampleRate(): number {
  return inputManager.openInfo?.sampleRate ?? 48000;
}
