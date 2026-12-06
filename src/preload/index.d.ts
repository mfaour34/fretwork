import type { FretworkApi } from '../shared/ipc';

declare global {
  interface Window {
    /** Exposed by the preload (src/preload/index.ts). */
    fretwork: FretworkApi;
  }
}

export {};
