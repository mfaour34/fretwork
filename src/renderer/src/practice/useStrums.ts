// Listen for a chord: sets the detection worker's target while the screen is open, and
// passes every judged strum to `onStrum`.

import { useEffect, useRef } from 'react';
import type { ChordTarget, StrumResult } from '../audio/dsp/chord-tracker';
import { inputManager } from '../audio/input-manager';

export function useStrums(target: ChordTarget | null, onStrum: (strum: StrumResult) => void): void {
  const handler = useRef(onStrum);
  useEffect(() => {
    handler.current = onStrum;
  });

  useEffect(() => {
    inputManager.setChordTarget(target);
  }, [target]);

  useEffect(() => {
    const off = inputManager.listen((events) => {
      for (const e of events) if (e.type === 'strum') handler.current(e.strum);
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
