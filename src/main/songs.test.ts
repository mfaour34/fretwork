import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IPC } from '../shared/ipc';
import { isImportedSongId } from '../shared/songs';
import { type InvokeEvent, createIpcHandlers } from './ipc-handlers';
import type { AppLocation } from './permissions';
import {
  SONG_MESSAGES,
  SongsError,
  deleteSong,
  importSong,
  importSongFile,
  listSongs,
  looksLikeGuitarPro,
  readSong,
  songsDir,
} from './songs';
import { Store } from './store/store';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../fixtures/gp/alphatab-test-data/${name}`, import.meta.url));

let root: string;
let scratch: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fretwork-songs-'));
  scratch = await mkdtemp(join(tmpdir(), 'fretwork-songs-src-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(scratch, { recursive: true, force: true });
});

describe('Guitar Pro sniffing', () => {
  it.each([
    'notes.gp3',
    'repeat-close-alternate-endings.gp5',
    'tuning-alteration.gpx',
    'beat-tempo-change.gp',
    'full-song.gp5',
  ])('recognises %s', async (name) => {
    const bytes = new Uint8Array(await readFile(fixture(name)));
    expect(looksLikeGuitarPro(bytes.subarray(0, 64))).toBe(true);
  });

  it('rejects text and images', () => {
    expect(looksLikeGuitarPro(new TextEncoder().encode('\\title "x"\n.'))).toBe(false);
    expect(looksLikeGuitarPro(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe(
      false,
    );
  });
});

describe('importing a song', () => {
  it('copies the file into the player songs folder with a unique id', async () => {
    const a = await importSongFile(root, 'p1', fixture('full-song.gp5'));
    const b = await importSongFile(root, 'p1', fixture('full-song.gp5'));
    if (!a.ok || !b.ok) throw new Error('import failed');
    expect(isImportedSongId(a.song.id)).toBe(true);
    expect(a.song.id).not.toBe(b.song.id);
    expect(a.song).toMatchObject({ fileName: 'full-song.gp5', ext: 'gp5', size: 62543 });

    const dir = songsDir(root, 'p1');
    expect(dir).toBe(join(root, 'profiles', 'p1', 'songs'));
    const files = (await readdir(dir)).sort();
    expect(files).toHaveLength(4); // two songs, each a file and a meta, no temp files
    expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);

    const original = await readFile(fixture('full-song.gp5'));
    const copy = await readSong(root, 'p1', a.song.id);
    expect(Buffer.from(copy).equals(original)).toBe(true);
  });

  it('lists songs per player, newest first, and skips broken entries', async () => {
    await importSongFile(root, 'p1', fixture('notes.gp3'), new Date('2026-12-01T10:00:00Z'));
    await importSongFile(root, 'p1', fixture('bends.gp3'), new Date('2026-12-02T10:00:00Z'));
    await importSongFile(root, 'p2', fixture('hammer.gp3'));
    const dir = songsDir(root, 'p1');
    await writeFile(join(dir, 'imp-zzzz-00000000.json'), '{ not json');
    await writeFile(join(dir, 'notes.txt'), 'hello');

    const list = await listSongs(root, 'p1');
    expect(list.map((s) => s.fileName)).toEqual(['bends.gp3', 'notes.gp3']);
    expect((await listSongs(root, 'p2')).map((s) => s.fileName)).toEqual(['hammer.gp3']);
  });

  it('lists nothing before the first import', async () => {
    expect(await listSongs(root, 'p2')).toEqual([]);
  });

  it('deletes a song (file and meta), and a second delete is fine', async () => {
    const r = await importSongFile(root, 'p1', fixture('notes.gp3'));
    if (!r.ok) throw new Error('import failed');
    await deleteSong(root, 'p1', r.song.id);
    await deleteSong(root, 'p1', r.song.id);
    expect(await listSongs(root, 'p1')).toEqual([]);
    expect(await readdir(songsDir(root, 'p1'))).toEqual([]);
    await expect(readSong(root, 'p1', r.song.id)).rejects.toThrow(SongsError);
  });

  it('turns bad files into one plain sentence', async () => {
    const txt = join(scratch, 'song.txt');
    await writeFile(txt, 'hello');
    expect(await importSongFile(root, 'p1', txt)).toEqual({
      ok: false,
      error: SONG_MESSAGES.wrongType,
    });

    const fake = join(scratch, 'fake.gp5');
    await writeFile(fake, 'this is not a guitar pro file at all');
    expect(await importSongFile(root, 'p1', fake)).toEqual({
      ok: false,
      error: SONG_MESSAGES.notGuitarPro,
    });

    const empty = join(scratch, 'empty.gp');
    await writeFile(empty, '');
    expect(await importSongFile(root, 'p1', empty)).toEqual({
      ok: false,
      error: SONG_MESSAGES.empty,
    });

    expect(await importSongFile(root, 'p1', join(scratch, 'gone.gp5'))).toEqual({
      ok: false,
      error: SONG_MESSAGES.notFound,
    });
    for (const r of Object.values(SONG_MESSAGES)) expect(r.split('. ').length).toBeLessThan(3);
    expect(await listSongs(root, 'p1')).toEqual([]);
  });

  it('accepts upper-case extensions', async () => {
    const upper = join(scratch, 'LOUD.GP3');
    await writeFile(upper, await readFile(fixture('notes.gp3')));
    const r = await importSongFile(root, 'p1', upper);
    expect(r).toMatchObject({ ok: true, song: { ext: 'gp3', fileName: 'LOUD.GP3' } });
  });

  it('runs the dialog; a cancel is not an error', async () => {
    expect(await importSong(root, 'p1', () => Promise.resolve(null))).toEqual({
      ok: false,
      canceled: true,
    });
    const r = await importSong(root, 'p1', () => Promise.resolve(fixture('notes.gp3')));
    expect(r.ok).toBe(true);
  });

  it('refuses bad players and ids (no path tricks)', async () => {
    await expect(listSongs(root, '../x')).rejects.toThrow(SongsError);
    await expect(readSong(root, 'p1', '../../settings')).rejects.toThrow(SongsError);
    await expect(deleteSong(root, 'p1', 'imp-../x')).rejects.toThrow(SongsError);
    let picked = false;
    await expect(
      importSong(root, 'p9', () => {
        picked = true;
        return Promise.resolve(null);
      }),
    ).rejects.toThrow(SongsError);
    expect(picked).toBe(false);
  });
});

describe('songs over IPC', () => {
  const location: AppLocation = { rendererDir: '/app/out/renderer', platform: 'linux' };
  const appPage: InvokeEvent = { senderFrame: { url: 'file:///app/out/renderer/index.html' } };

  it('imports, lists, reads and deletes through the handler table', async () => {
    const store = new Store(root, { onWarning: () => undefined });
    await store.ensureProfiles();
    const handlers = createIpcHandlers(
      store,
      location,
      () => '1',
      () => Promise.resolve(fixture('hammer.gp3')),
    );
    const call = (channel: string, ...args: unknown[]) => handlers[channel]!(appPage, ...args);

    const r = (await call(IPC.songsImport, 'p1')) as { ok: boolean; song: { id: string } };
    expect(r.ok).toBe(true);
    const list = (await call(IPC.songsList, 'p1')) as { id: string }[];
    expect(list.map((s) => s.id)).toEqual([r.song.id]);
    const bytes = (await call(IPC.songsRead, 'p1', r.song.id)) as Uint8Array;
    expect(bytes.byteLength).toBe(1071);
    await call(IPC.songsDelete, 'p1', r.song.id);
    expect(await call(IPC.songsList, 'p1')).toEqual([]);

    const untrusted: InvokeEvent = { senderFrame: { url: 'https://example.com/' } };
    await expect(handlers[IPC.songsList]!(untrusted, 'p1')).rejects.toThrow(/untrusted/);
  });
});
