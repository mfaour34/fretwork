import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TAKES_DIR, saveTakeWav, saveTakesManifest, takesFolder } from './takes';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fretwork-takes-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function wav(): Uint8Array {
  const b = new Uint8Array(48);
  b.set(
    [...'RIFF'].map((c) => c.charCodeAt(0)),
    0,
  );
  b.set(
    [...'WAVE'].map((c) => c.charCodeAt(0)),
    8,
  );
  return b;
}

describe('test takes on disk', () => {
  it('saves WAVs and the manifest in <userData>/test-takes/<session>/', async () => {
    const folder = await takesFolder(root, '20261207-101500-amp-clean');
    expect(folder).toBe(join(root, TAKES_DIR, '20261207-101500-amp-clean'));
    const path = await saveTakeWav(root, '20261207-101500-amp-clean', 'A-missing-s5.wav', wav());
    expect(path).toBe(join(folder, 'A-missing-s5.wav'));
    expect((await readFile(path)).subarray(0, 4).toString()).toBe('RIFF');
    await saveTakesManifest(root, '20261207-101500-amp-clean', {
      version: 1,
      takes: [{ file: 'A-missing-s5.wav' }],
    });
    const m = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
    expect(m.takes).toHaveLength(1);
  });

  it('refuses path tricks, odd names and data that is not a WAV', async () => {
    await expect(takesFolder(root, '../evil')).rejects.toThrow(/session/);
    await expect(saveTakeWav(root, 's1', '../x.wav', wav())).rejects.toThrow(/file name/);
    await expect(saveTakeWav(root, 's1', 'a.txt', wav())).rejects.toThrow(/file name/);
    await expect(saveTakeWav(root, 's1', 'a.wav', new Uint8Array(48))).rejects.toThrow(/WAV/);
    await expect(saveTakeWav(root, 's1', 'a.wav', 'RIFF')).rejects.toThrow(/WAV/);
    await expect(saveTakesManifest(root, 's1', { takes: 'no' })).rejects.toThrow(/manifest/);
  });
});
