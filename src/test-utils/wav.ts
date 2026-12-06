// Test helper: reads the spike recordings (WAV, 32-bit float or 16-bit PCM) as mono.
// Node only; used by the Vitest tests, never by the app.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Wav {
  sampleRate: number;
  channels: number;
  /** The first channel (the spike's inputs send the same signal on both). */
  samples: Float32Array;
}

export function readWav(path: string): Wav {
  const b = readFileSync(path);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`${path} is not a WAV file`);
  }
  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let o = 12;
  while (o + 8 <= b.length) {
    const id = b.toString('ascii', o, o + 4);
    const size = b.readUInt32LE(o + 4);
    if (id === 'fmt ') {
      format = b.readUInt16LE(o + 8);
      channels = b.readUInt16LE(o + 10);
      sampleRate = b.readUInt32LE(o + 12);
      bits = b.readUInt16LE(o + 22);
    } else if (id === 'data') {
      const bytes = bits / 8;
      const n = Math.floor(Math.min(size, b.length - o - 8) / bytes / channels);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const at = o + 8 + i * channels * bytes;
        if (format === 3 && bits === 32) samples[i] = b.readFloatLE(at);
        else if (format === 1 && bits === 16) samples[i] = b.readInt16LE(at) / 32768;
        else throw new Error(`Unsupported WAV format ${format}/${bits}-bit in ${path}`);
      }
      return { sampleRate, channels, samples };
    }
    o += 8 + size + (size % 2);
  }
  throw new Error(`No data chunk in ${path}`);
}

/** A recording from spikes/01-capture/recordings, e.g. "amp-clean--amp.wav". */
export function readRecording(name: string): Wav {
  const url = new URL(`../../spikes/01-capture/recordings/${name}`, import.meta.url);
  return readWav(fileURLToPath(url));
}
