// React hooks onto the input manager.

import { useEffect, useSyncExternalStore } from 'react';
import type { DetectorEvent } from './dsp/detector';
import { inputManager, type LiveLevel } from './input-manager';
import type { InputStatus } from './status';

/** The input's state (phase, device, warnings). Changes rarely. */
export function useInputStatus(): InputStatus {
  return useSyncExternalStore(inputManager.subscribeStatus, inputManager.getStatus);
}

/** The live level, about 23 times a second while an input is open. */
export function useInputLevel(): LiveLevel {
  return useSyncExternalStore(inputManager.subscribeLevel, inputManager.getLevel);
}

/** Calls `fn` with every batch of detector events while the component is mounted. */
export function useDetectorEvents(fn: (events: DetectorEvent[]) => void): void {
  useEffect(() => inputManager.listen(fn), [fn]);
}
