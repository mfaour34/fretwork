import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IPC } from '../shared/ipc';
import { PROFILE_IDS, SCHEMA_VERSION } from '../shared/store-types';
import {
  BACKUPS_DIR,
  BACKUP_FORMAT,
  BackupError,
  type BackupDialogs,
  DEFAULT_LIMITS,
  MANIFEST_NAME,
  REPLACED_DIR,
  exportProfile,
  importProfile,
  runBackupExport,
  runBackupImport,
  safeRelativePath,
  suggestedBackupName,
} from './backup';
import { extractEntry, readZipEntries, writeZip } from './backup-zip';
import { type InvokeEvent, IpcError, createIpcHandlers } from './ipc-handlers';
import type { AppLocation } from './permissions';
import { Store } from './store/store';

const NOW = new Date('2026-12-07T10:00:00.000Z');
const SONG = Buffer.from([0x46, 0x49, 0x43, 0x48, 0x00, 0xff, 0x10, 0x80, 0x7f]);

let work: string;

async function makeStore(name: string): Promise<Store> {
  const store = new Store(join(work, name), { onWarning: () => undefined, now: () => NOW });
  await store.ensureProfiles();
  return store;
}

/** A player with a name, some chord progress and an imported song. */
async function fillPlayer(store: Store, playerName = 'Sam'): Promise<void> {
  await store.updateProfile('p1', 'profile', (p) => ({ ...p, name: playerName }));
  await store.writeProfile('p1', 'chordProgress', {
    schemaVersion: SCHEMA_VERSION,
    chords: [{ name: 'C', bestPerMinute: 21, cleanRate: 0.8 } as never],
  });
  const songs = join(store.profileDir('p1'), 'songs');
  await mkdir(songs, { recursive: true });
  await writeFile(join(songs, 'abc123.gp'), SONG);
}

/** Every file in a folder, path -> contents. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(current: string, prefix: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full, `${prefix}${entry.name}/`);
      else out[prefix + entry.name] = (await readFile(full)).toString('base64');
    }
  }
  await walk(dir, '');
  return out;
}

/** Builds a backup by hand. The manifest lists `files` unless `manifest` overrides it. */
function craft(
  files: Record<string, string | Buffer>,
  manifest: Record<string, unknown> = {},
  extra: { name: string; data: Buffer }[] = [],
): Buffer {
  const entries = Object.entries(files).map(([path, data]) => ({
    name: `profile/${path}`,
    data: Buffer.isBuffer(data) ? data : Buffer.from(data),
  }));
  const doc = {
    format: BACKUP_FORMAT,
    formatVersion: 1,
    app: 'Fretwork',
    appVersion: '0.1.0',
    createdAt: NOW.toISOString(),
    schemaVersion: SCHEMA_VERSION,
    profile: { id: 'p1', name: 'Sam' },
    files: entries.map((e) => ({ path: e.name.slice('profile/'.length), size: e.data.length })),
    ...manifest,
  };
  return writeZip([
    { name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(doc)) },
    ...entries,
    ...extra,
  ]);
}

const PROFILE_JSON = JSON.stringify({
  schemaVersion: SCHEMA_VERSION,
  id: 'p1',
  name: 'Sam',
  createdAt: NOW.toISOString(),
});

/** Replaces every occurrence of `from` with `to` (same length) in the raw bytes. */
function patch(zip: Buffer, from: string, to: string): Buffer {
  expect(to.length).toBe(from.length);
  const out = Buffer.from(zip);
  for (let at = out.indexOf(from); at !== -1; at = out.indexOf(from, at + 1)) {
    out.write(to, at, 'latin1');
  }
  return out;
}

async function writeArchive(name: string, data: Buffer): Promise<string> {
  const path = join(work, name);
  await writeFile(path, data);
  return path;
}

async function expectRefused(store: Store, archive: Buffer, message: RegExp): Promise<void> {
  const before = await snapshot(store.root);
  const path = await writeArchive('bad.zip', archive);
  await expect(importProfile(store.root, path, 'p1', { now: () => NOW })).rejects.toThrow(message);
  // Nothing changed: no restored files, no staging folder left behind.
  expect(await snapshot(store.root)).toEqual(before);
}

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'fretwork-backup-'));
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

describe('exportProfile', () => {
  it('saves the whole player folder with a manifest, and skips temp files', async () => {
    const store = await makeStore('pc1');
    await fillPlayer(store);
    await writeFile(join(store.profileDir('p1'), 'progress', '.chords.json.0a1b2c.tmp'), '{');
    const out = join(work, 'out', 'backup.zip');

    const manifest = await exportProfile(store.root, 'p1', out, {
      appVersion: '0.1.0',
      now: () => NOW,
    });

    expect(manifest).toMatchObject({
      format: BACKUP_FORMAT,
      formatVersion: 1,
      schemaVersion: SCHEMA_VERSION,
      appVersion: '0.1.0',
      createdAt: NOW.toISOString(),
      profile: { id: 'p1', name: 'Sam' },
    });
    const zip = await readFile(out);
    const names = readZipEntries(zip, DEFAULT_LIMITS).map((e) => e.name);
    expect(names.sort()).toEqual(
      [
        MANIFEST_NAME,
        'profile/profile.json',
        'profile/progress/chords.json',
        'profile/songs/abc123.gp',
      ].sort(),
    );
    expect(await readdir(join(work, 'out'))).toEqual(['backup.zip']); // no temp file left
  });

  it('refuses a player with no folder', async () => {
    await expect(
      exportProfile(join(work, 'empty'), 'p2', join(work, 'x.zip'), { appVersion: '0' }),
    ).rejects.toThrow(BackupError);
  });

  it('refuses a player folder over the limits', async () => {
    const store = await makeStore('pc1');
    await fillPlayer(store);
    await expect(
      exportProfile(store.root, 'p1', join(work, 'x.zip'), {
        appVersion: '0',
        limits: { ...DEFAULT_LIMITS, maxEntryBytes: 5 },
      }),
    ).rejects.toThrow(/too big/);
  });
});

describe('importProfile', () => {
  it('round-trips a player to another PC', async () => {
    const pc1 = await makeStore('pc1');
    await fillPlayer(pc1);
    const archive = join(work, 'backup.zip');
    await exportProfile(pc1.root, 'p1', archive, { appVersion: '0.1.0', now: () => NOW });

    const pc2 = await makeStore('pc2');
    const result = await importProfile(pc2.root, archive, 'p1', { now: () => NOW });

    expect(result).toMatchObject({
      profileId: 'p1',
      profileName: 'Sam',
      backupCreatedAt: NOW.toISOString(),
    });
    expect(await snapshot(pc2.profileDir('p1'))).toEqual(await snapshot(pc1.profileDir('p1')));
    // The store reads the restored files as usual.
    const fresh = new Store(pc2.root, { onWarning: () => undefined });
    expect((await fresh.readProfile('p1', 'profile')).name).toBe('Sam');
    expect((await fresh.readProfile('p1', 'chordProgress')).chords[0]?.name).toBe('C');
    // Player 2 is untouched.
    expect((await fresh.readProfile('p2', 'profile')).name).toBe('Player 2');
  });

  it("restores into the other player's slot, fixing the id", async () => {
    const pc1 = await makeStore('pc1');
    await fillPlayer(pc1);
    const archive = join(work, 'backup.zip');
    await exportProfile(pc1.root, 'p1', archive, { appVersion: '0.1.0' });

    const pc2 = await makeStore('pc2');
    await importProfile(pc2.root, archive, 'p2');
    const fresh = new Store(pc2.root, { onWarning: () => undefined });
    expect(await fresh.readProfile('p2', 'profile')).toMatchObject({ id: 'p2', name: 'Sam' });
    expect(await readFile(join(pc2.profileDir('p2'), 'songs', 'abc123.gp'))).toEqual(SONG);
  });

  it('keeps the old player folder aside, never deleting it', async () => {
    const pc1 = await makeStore('pc1');
    await fillPlayer(pc1, 'From backup');
    const archive = join(work, 'backup.zip');
    await exportProfile(pc1.root, 'p1', archive, { appVersion: '0.1.0' });

    const pc2 = await makeStore('pc2');
    await pc2.updateProfile('p1', 'profile', (p) => ({ ...p, name: 'Old data' }));
    await writeFile(join(pc2.profileDir('p1'), 'notes.txt'), 'keep me');
    const before = await snapshot(pc2.profileDir('p1'));

    const result = await importProfile(pc2.root, archive, 'p1', { now: () => NOW });

    expect(result.previousFolder).not.toBeNull();
    expect(
      result.previousFolder!.startsWith(join(pc2.root, BACKUPS_DIR, REPLACED_DIR, 'p1-')),
    ).toBe(true);
    expect(await snapshot(result.previousFolder!)).toEqual(before);
    expect((await new Store(pc2.root).readProfile('p1', 'profile')).name).toBe('From backup');
    // Only the replaced folder is in backups/: the staging folder is gone.
    expect(await readdir(join(pc2.root, BACKUPS_DIR))).toEqual([REPLACED_DIR]);

    // A second restore keeps both earlier folders.
    await importProfile(pc2.root, archive, 'p1', { now: () => NOW });
    expect(await readdir(join(pc2.root, BACKUPS_DIR, REPLACED_DIR))).toHaveLength(2);
  });

  it('restores when the player has no folder yet', async () => {
    const root = join(work, 'new-pc');
    const archive = await writeArchive('b.zip', craft({ 'profile.json': PROFILE_JSON }));
    const result = await importProfile(root, archive, 'p1');
    expect(result.previousFolder).toBeNull();
    expect(
      JSON.parse(await readFile(join(root, 'profiles', 'p1', 'profile.json'), 'utf8')),
    ).toMatchObject({
      name: 'Sam',
    });
  });

  describe('refuses, changing nothing', () => {
    let store: Store;
    beforeEach(async () => {
      store = await makeStore('pc');
      await fillPlayer(store);
    });

    it('a damaged or truncated zip', async () => {
      const pc1 = await makeStore('pc1');
      await fillPlayer(pc1);
      const archive = join(work, 'good.zip');
      await exportProfile(pc1.root, 'p1', archive, { appVersion: '0.1.0' });
      const good = await readFile(archive);

      await expectRefused(store, good.subarray(0, good.length - 10), /not a Fretwork backup/);
      await expectRefused(
        store,
        good.subarray(0, Math.floor(good.length / 2)),
        /not a Fretwork backup/,
      );
      const flipped = Buffer.from(good);
      const song = readZipEntries(good, DEFAULT_LIMITS).find((e) => e.name.endsWith('.gp'))!;
      flipped[song.dataOffset + 2] = flipped[song.dataOffset + 2]! ^ 0xff;
      await expectRefused(store, flipped, /not a Fretwork backup/);
      await expectRefused(store, Buffer.from('not a zip at all'), /not a Fretwork backup/);
    });

    it('a zip that is not a backup', async () => {
      await expectRefused(
        store,
        writeZip([{ name: 'photo.jpg', data: Buffer.from('x') }]),
        /unsafe place/,
      );
      await expectRefused(
        store,
        writeZip([{ name: 'profile/profile.json', data: Buffer.from(PROFILE_JSON) }]),
        /not a Fretwork backup/,
      );
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON }, { format: 'other' }),
        /not a Fretwork backup/,
      );
    });

    it('a backup from a newer app (manifest or document schema)', async () => {
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON }, { schemaVersion: 99 }),
        /newer version/,
      );
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON }, { formatVersion: 2 }),
        /newer version/,
      );
      const newer = JSON.stringify({ ...JSON.parse(PROFILE_JSON), schemaVersion: 99 });
      await expectRefused(store, craft({ 'profile.json': newer }), /newer version/);
    });

    it('documents with a wrong or missing schemaVersion, or the wrong shape', async () => {
      const noVersion = JSON.stringify({ id: 'p1', name: 'Sam', createdAt: NOW.toISOString() });
      await expectRefused(store, craft({ 'profile.json': noVersion }), /not a Fretwork backup/);
      await expectRefused(
        store,
        craft({
          'profile.json': PROFILE_JSON,
          'progress/chords.json': '{"schemaVersion":1,"chords":"no"}',
        }),
        /not a Fretwork backup/,
      );
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON, 'songs/index.json': '{broken' }),
        /not a Fretwork backup/,
      );
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON }, { schemaVersion: 0 }),
        /not a Fretwork backup/,
      );
    });

    it('a manifest that does not match the files', async () => {
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON }, {}, [
          { name: 'profile/extra.txt', data: Buffer.from('x') },
        ]),
        /not a Fretwork backup/,
      );
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON }, { files: [{ path: 'profile.json', size: 3 }] }),
        /not a Fretwork backup/,
      );
    });

    it("a backup without the player's details", async () => {
      await expectRefused(store, craft({ 'notes.txt': 'hi' }), /missing the player's details/);
    });

    it('zip-slip and other unsafe names', async () => {
      const unsafe = [
        'profile/../../evil.txt',
        'profile/songs/../../../evil.txt',
        '../evil.txt',
        'profile/C:/evil.txt',
        'profile/songs/CON',
        'profile/songs/nul.gp',
        'profile/songs/a.gp:stream',
        'profile/songs/trailing.',
        'profile//evil.txt',
        'profile/./evil.txt',
      ];
      for (const name of unsafe) {
        await expectRefused(
          store,
          craft({ 'profile.json': PROFILE_JSON }, {}, [{ name, data: Buffer.from('evil') }]),
          /unsafe place/,
        );
      }
      // Names writeZip won't produce: an absolute path and backslashes, patched in.
      const absolute = patch(
        craft({ 'profile.json': PROFILE_JSON }, {}, [
          { name: 'Xevil.txt', data: Buffer.from('e') },
        ]),
        'Xevil.txt',
        '/evil.txt',
      );
      await expectRefused(store, absolute, /unsafe place/);
      const backslash = patch(
        craft({ 'profile.json': PROFILE_JSON }, {}, [
          { name: 'profile/XX/evil.txt', data: Buffer.from('e') },
        ]),
        'profile/XX/evil.txt',
        'profile/..\\evil.txt',
      );
      await expectRefused(store, backslash, /unsafe place/);
      await expect(stat(join(work, 'evil.txt'))).rejects.toThrow();
    });

    it('names that differ only in case, or a file that is also a folder', async () => {
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON, 'songs/A.gp': 'a', 'songs/a.gp': 'b' }),
        /unsafe place/,
      );
      await expectRefused(
        store,
        craft({ 'profile.json': PROFILE_JSON, songs: 'a', 'songs/a.gp': 'b' }),
        /unsafe place/,
      );
    });

    it('archives over the size limits', async () => {
      const archive = await writeArchive(
        'big.zip',
        craft({ 'profile.json': PROFILE_JSON, 'songs/a.gp': SONG }),
      );
      for (const limits of [
        { ...DEFAULT_LIMITS, maxArchiveBytes: 100 },
        { ...DEFAULT_LIMITS, maxEntryBytes: 50 },
        { ...DEFAULT_LIMITS, maxTotalBytes: 100 },
        { ...DEFAULT_LIMITS, maxEntries: 2 },
      ]) {
        await expect(importProfile(store.root, archive, 'p1', { limits })).rejects.toThrow(
          /too big/,
        );
      }
      expect(await readdir(store.root)).not.toContain(BACKUPS_DIR);
    });
  });

  it('accepts folder entries made by other zip tools', async () => {
    const archive = craft({ 'profile.json': PROFILE_JSON }, {}, [
      { name: 'profile/', data: Buffer.alloc(0) },
      { name: 'profile/songs/', data: Buffer.alloc(0) },
    ]);
    const root = join(work, 'pc');
    await importProfile(root, await writeArchive('dirs.zip', archive), 'p1');
    expect(await readdir(join(root, 'profiles', 'p1'))).toEqual(['profile.json']);
  });
});

describe('safeRelativePath', () => {
  it('accepts ordinary paths and splits them', () => {
    expect(safeRelativePath('songs/Für Elise (v2).gp')).toEqual(['songs', 'Für Elise (v2).gp']);
    expect(safeRelativePath('.hidden')).toEqual(['.hidden']);
  });
  it('refuses tricks', () => {
    for (const bad of [
      '',
      'a/../b',
      '/a',
      'a\\b',
      'C:x',
      'a/ ',
      'aux.txt',
      'a\u0000b',
      'x/'.repeat(10) + 'y',
    ]) {
      expect(() => safeRelativePath(bad), bad).toThrow(BackupError);
    }
  });
});

describe('the backup IPC calls', () => {
  const location: AppLocation = { rendererDir: '/app/out/renderer', platform: 'linux' };
  const appPage: InvokeEvent = { senderFrame: { url: 'file:///app/out/renderer/index.html' } };

  function dialogs(
    exportPath: string | null,
    importPath: string | null,
  ): BackupDialogs & { suggested: string[] } {
    const suggested: string[] = [];
    return {
      suggested,
      chooseExportPath: (name) => {
        suggested.push(name);
        return Promise.resolve(exportPath);
      },
      chooseImportPath: () => Promise.resolve(importPath),
    };
  }

  it('export and import through the handler table', async () => {
    const store = await makeStore('pc1');
    await fillPlayer(store);
    const archive = join(work, 'via-ipc.zip');
    const fake = dialogs(archive, archive);
    const handlers = createIpcHandlers(store, location, () => '9.9.9', undefined, fake);

    expect(await handlers[IPC.backupExport]!(appPage, 'p1')).toEqual({
      status: 'saved',
      path: archive,
    });
    expect(fake.suggested[0]).toMatch(/^Fretwork backup - Sam - \d{4}-\d{2}-\d{2}\.zip$/);
    const manifest = JSON.parse(
      extractEntry(
        await readFile(archive),
        readZipEntries(await readFile(archive), DEFAULT_LIMITS).find(
          (e) => e.name === MANIFEST_NAME,
        )!,
      ).toString('utf8'),
    );
    expect(manifest.appVersion).toBe('9.9.9');

    const result = await handlers[IPC.backupImport]!(appPage, 'p2');
    expect(result).toMatchObject({ status: 'restored', profileId: 'p2', profileName: 'Sam' });

    await expect(handlers[IPC.backupExport]!(appPage, '../p1')).rejects.toThrow(IpcError);
    await expect(handlers[IPC.backupImport]!(appPage, 'p3')).rejects.toThrow(IpcError);
  });

  it('turns cancels and bad files into results, not errors', async () => {
    const store = await makeStore('pc1');
    expect(
      await runBackupExport(store.root, 'p1', dialogs(null, null), { appVersion: '0' }),
    ).toEqual({
      status: 'cancelled',
    });
    expect(await runBackupImport(store.root, 'p1', dialogs(null, null))).toEqual({
      status: 'cancelled',
    });

    const junk = await writeArchive('junk.zip', Buffer.from('junk'));
    expect(await runBackupImport(store.root, 'p1', dialogs(null, junk))).toEqual({
      status: 'failed',
      message: 'This file is not a Fretwork backup, or it is damaged.',
    });
    expect(
      await runBackupImport(store.root, 'p1', dialogs(null, join(work, 'missing.zip'))),
    ).toMatchObject({
      status: 'failed',
    });
  });

  it('without dialogs wired in, both calls just cancel', async () => {
    const store = await makeStore('pc1');
    const handlers = createIpcHandlers(store, location, () => '0');
    for (const id of PROFILE_IDS) {
      expect(await handlers[IPC.backupExport]!(appPage, id)).toEqual({ status: 'cancelled' });
      expect(await handlers[IPC.backupImport]!(appPage, id)).toEqual({ status: 'cancelled' });
    }
  });
});

describe('suggestedBackupName', () => {
  it('makes a safe file name', () => {
    expect(suggestedBackupName('Sam', NOW)).toBe('Fretwork backup - Sam - 2026-12-07.zip');
    expect(suggestedBackupName('a/b:c*?', NOW)).toBe('Fretwork backup - abc - 2026-12-07.zip');
    expect(suggestedBackupName('  ', NOW)).toBe('Fretwork backup - player - 2026-12-07.zip');
  });
});
