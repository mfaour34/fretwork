import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readWav } from '../../../test-utils/wav';
import { encodeWavFloat32 } from './wav';

describe('test-take WAVs', () => {
  it('32-bit float mono, read back exactly', async () => {
    const x = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 7) * 0.3);
    const dir = await mkdtemp(join(tmpdir(), 'fretwork-wav-'));
    const file = join(dir, 'take.wav');
    await writeFile(file, encodeWavFloat32(x, 48000));
    const w = readWav(file);
    expect(w).toMatchObject({ sampleRate: 48000, channels: 1 });
    expect(Array.from(w.samples)).toEqual(Array.from(x));
    await rm(dir, { recursive: true, force: true });
  });
});
