import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SOUND_FONT_FILE, soundFontLoader, soundFontPath } from './sound-font';

let dir: string | null = null;
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = null;
});

describe('the SoundFont', () => {
  it('lives in the resources when packaged, in the repo otherwise', () => {
    expect(soundFontPath(true, '/app/resources', '/app/resources/app.asar')).toBe(
      join('/app/resources', 'soundfont', SOUND_FONT_FILE),
    );
    expect(soundFontPath(false, '/x', '/repo')).toBe(
      join('/repo', 'resources', 'soundfont', SOUND_FONT_FILE),
    );
  });

  it('is in the repo, where dev runs and electron-builder find it', () => {
    const path = soundFontPath(false, '', resolve(__dirname, '../..'));
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).size).toBeGreaterThan(1_000_000);
  });

  it('reads the file once and hands back its bytes', async () => {
    dir = await mkdtemp(join(tmpdir(), 'fretwork-sf-'));
    const path = join(dir, SOUND_FONT_FILE);
    await writeFile(path, new Uint8Array([1, 2, 3]));
    const load = soundFontLoader(path);
    const a = await load();
    expect([...a!]).toEqual([1, 2, 3]);
    expect(load()).toBe(load());
  });

  it('a missing file gives null (the renderer then uses the bundled SoundFont)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await soundFontLoader('/no/such/file.sf2')()).toBeNull();
    warn.mockRestore();
  });
});
