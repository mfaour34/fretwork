import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type * as FsPromises from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DevicesDoc, SCHEMA_VERSION } from '../../shared/store-types';
import { writeJsonAtomic } from './atomic';
import { NewerSchemaError } from './schema';
import { Store, StoreError } from './store';

// Lets a test make the temp-file write or the rename fail, as a full disk or a locked file would.
const fsFaults = vi.hoisted(() => ({
  /** Fail this many renames of a temp file with this code. */
  rename: { code: '', times: 0 },
  /** Write half the data to the temp file, then fail. */
  write: false,
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>();
  const fail = (code: string) => Object.assign(new Error(`mock ${code}`), { code });
  return {
    ...real,
    rename: async (from: string, to: string) => {
      if (fsFaults.rename.times > 0 && from.endsWith('.tmp')) {
        fsFaults.rename.times--;
        throw fail(fsFaults.rename.code);
      }
      return real.rename(from, to);
    },
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args);
      if (!fsFaults.write) return handle;
      return {
        writeFile: async (data: string) => {
          await handle.writeFile(data.slice(0, Math.floor(data.length / 2)));
          throw fail('ENOSPC');
        },
        sync: () => handle.sync(),
        close: () => handle.close(),
      };
    },
  };
});

const NOW = new Date('2026-12-06T12:00:00.000Z');

let root: string;
let warnings: string[];

function makeStore(): Store {
  return new Store(root, { onWarning: (m) => warnings.push(m), now: () => NOW });
}

async function readRaw(...parts: string[]): Promise<unknown> {
  return JSON.parse(await readFile(join(root, ...parts), 'utf8'));
}

const device: DevicesDoc['inputs'][number] = {
  deviceId: 'abc',
  label: 'Internal AUX Jack (Mustang LT 25)',
  kind: 'usb-amp',
  sampleRate: 48000,
  channels: 1,
  latencyMs: 12,
  jitterMs: 3,
  noiseFloorDb: -80,
  clarityGate: 0.9,
  timingWindowMs: 80,
  output: 'headphones',
};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fretwork-store-'));
  warnings = [];
  fsFaults.rename = { code: '', times: 0 };
  fsFaults.write = false;
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Store defaults', () => {
  it('returns defaults when nothing is on disk, without writing', async () => {
    const store = makeStore();
    expect(await store.readGlobal('settings')).toEqual({
      schemaVersion: SCHEMA_VERSION,
      activeProfileId: 'p1',
    });
    expect(await store.readGlobal('devices')).toEqual({
      schemaVersion: SCHEMA_VERSION,
      selectedDeviceId: null,
      inputs: [],
    });
    expect(await readdir(root)).toEqual([]);
  });

  it('creates one folder per player on first run', async () => {
    const store = makeStore();
    const profiles = await store.ensureProfiles();
    expect(profiles.map((p) => p.name)).toEqual(['Player 1', 'Player 2']);
    expect(await readRaw('profiles', 'p1', 'profile.json')).toEqual({
      schemaVersion: SCHEMA_VERSION,
      id: 'p1',
      name: 'Player 1',
      createdAt: NOW.toISOString(),
    });
    expect(await readRaw('profiles', 'p2', 'profile.json')).toMatchObject({ id: 'p2' });
  });

  it('does not overwrite existing profiles', async () => {
    const store = makeStore();
    await store.ensureProfiles();
    await store.writeProfile('p1', 'profile', {
      schemaVersion: SCHEMA_VERSION,
      id: 'p1',
      name: 'Sam',
      createdAt: NOW.toISOString(),
    });
    await makeStore().ensureProfiles();
    expect((await makeStore().readProfile('p1', 'profile')).name).toBe('Sam');
  });

  it('re-creates a profile.json that is valid JSON but the wrong shape, straight away', async () => {
    await mkdir(join(root, 'profiles', 'p2'), { recursive: true });
    await writeFile(
      join(root, 'profiles', 'p2', 'profile.json'),
      JSON.stringify({ schemaVersion: 1, name: 42 }),
    );
    await makeStore().ensureProfiles();
    expect(await readRaw('profiles', 'p2', 'profile.json')).toMatchObject({
      id: 'p2',
      name: 'Player 2',
    });
    const files = await readdir(join(root, 'profiles', 'p2'));
    expect(files.some((f) => f.startsWith('profile.json.corrupt-'))).toBe(true);
    expect(warnings).toHaveLength(1);
  });

  it('re-creates a profile.json that is not valid JSON', async () => {
    await mkdir(join(root, 'profiles', 'p1'), { recursive: true });
    await writeFile(join(root, 'profiles', 'p1', 'profile.json'), '{"id": "p1", "na');
    await makeStore().ensureProfiles();
    expect(await readRaw('profiles', 'p1', 'profile.json')).toMatchObject({ id: 'p1' });
  });
});

describe('Store reads and writes', () => {
  it('round-trips devices.json with its schema version', async () => {
    const store = makeStore();
    const doc: DevicesDoc = {
      schemaVersion: SCHEMA_VERSION,
      selectedDeviceId: 'abc',
      inputs: [device],
    };
    await store.writeGlobal('devices', doc);
    expect(await store.readGlobal('devices')).toEqual(doc);
    expect(await readRaw('devices.json')).toMatchObject({
      schemaVersion: 1,
      selectedDeviceId: 'abc',
    });
  });

  it('keeps each player in their own folder', async () => {
    const store = makeStore();
    await store.writeProfile('p1', 'chordProgress', {
      schemaVersion: SCHEMA_VERSION,
      chords: [{ name: 'A', bestPerMinute: 31, cleanRate: 0.9, state: 'mastered' }],
    });
    expect((await store.readProfile('p1', 'chordProgress')).chords).toHaveLength(1);
    expect((await store.readProfile('p2', 'chordProgress')).chords).toHaveLength(0);
    expect(await readRaw('profiles', 'p1', 'progress', 'chords.json')).toMatchObject({
      chords: [{ name: 'A' }],
    });
  });

  it('keeps song results (M4) and still reads progress files written before them', async () => {
    const store = makeStore();
    // An M3 file: no songs list.
    await mkdir(join(root, 'profiles', 'p1', 'progress'), { recursive: true });
    await writeFile(
      join(root, 'profiles', 'p1', 'progress', 'chords.json'),
      JSON.stringify({ schemaVersion: 1, chords: [], pairs: [] }),
    );
    expect((await store.readProfile('p1', 'chordProgress')).songs).toBeUndefined();
    const songs = [
      {
        id: 'ode-to-joy',
        lastPlayedAt: NOW.toISOString(),
        completed: true,
        bestScore: 80,
        lastScore: 70,
        plays: 2,
        title: 'Ode to Joy',
      },
    ];
    await store.writeProfile('p1', 'chordProgress', { schemaVersion: 1, chords: [], songs });
    expect((await makeStore().readProfile('p1', 'chordProgress')).songs).toEqual(songs);
    // A malformed songs list is refused, not written.
    await expect(
      store.writeProfile('p1', 'chordProgress', {
        schemaVersion: 1,
        chords: [],
        songs: [{ id: 3 }] as never,
      }),
    ).rejects.toThrow(StoreError);
    expect((await makeStore().readProfile('p1', 'chordProgress')).songs).toEqual(songs);
  });

  it('keeps practice minutes and chord bests (M5); older files still load', async () => {
    const store = makeStore();
    await mkdir(join(root, 'profiles', 'p1', 'progress'), { recursive: true });
    await writeFile(
      join(root, 'profiles', 'p1', 'progress', 'chords.json'),
      JSON.stringify({ schemaVersion: 1, chords: [], pairs: [], songs: [] }),
    );
    expect((await store.readProfile('p1', 'chordProgress')).practice).toBeUndefined();
    const practice = [{ day: '2026-12-07', seconds: { drill: 300, song: 120 } }];
    const chordBests = [{ day: '2026-12-07', chord: 'A', best: 18 }];
    await store.writeProfile('p1', 'chordProgress', {
      schemaVersion: 1,
      chords: [],
      practice,
      chordBests,
    });
    const back = await makeStore().readProfile('p1', 'chordProgress');
    expect(back.practice).toEqual(practice);
    expect(back.chordBests).toEqual(chordBests);
    // Malformed lists are refused, not written.
    await expect(
      store.writeProfile('p1', 'chordProgress', {
        schemaVersion: 1,
        chords: [],
        practice: [{ day: '2026-12-07', seconds: { drill: 'lots' } }] as never,
      }),
    ).rejects.toThrow(StoreError);
    await expect(
      store.writeProfile('p1', 'chordProgress', {
        schemaVersion: 1,
        chords: [],
        chordBests: [{ day: '2026-12-07', chord: 'A' }] as never,
      }),
    ).rejects.toThrow(StoreError);
    expect((await makeStore().readProfile('p1', 'chordProgress')).practice).toEqual(practice);
  });

  it('remembers the active player across restarts', async () => {
    await makeStore().ensureProfiles();
    expect((await makeStore().getActiveProfile()).id).toBe('p1');
    const switched = await makeStore().setActiveProfile('p2');
    expect(switched).toMatchObject({ id: 'p2', name: 'Player 2' });
    expect((await makeStore().getActiveProfile()).id).toBe('p2');
    expect(await readRaw('settings.json')).toEqual({ schemaVersion: 1, activeProfileId: 'p2' });
  });

  it('lists both players', async () => {
    const store = makeStore();
    await store.ensureProfiles();
    expect((await store.listProfiles()).map((p) => p.id)).toEqual(['p1', 'p2']);
  });
});

describe('Store input checks', () => {
  it('rejects unknown players, including path tricks', async () => {
    const store = makeStore();
    await expect(store.readProfile('../evil' as never, 'profile')).rejects.toThrow(StoreError);
    await expect(store.setActiveProfile('p3' as never)).rejects.toThrow(StoreError);
  });

  it('rejects unknown documents', async () => {
    const store = makeStore();
    await expect(store.readGlobal('../../x' as never)).rejects.toThrow(StoreError);
    await expect(store.readProfile('p1', 'secrets' as never)).rejects.toThrow(StoreError);
  });

  it('refuses malformed documents and leaves the file alone', async () => {
    const store = makeStore();
    await store.setActiveProfile('p2');
    await expect(
      store.writeGlobal('settings', {
        schemaVersion: SCHEMA_VERSION,
        activeProfileId: 'nobody',
      } as never),
    ).rejects.toThrow(StoreError);
    await expect(
      store.writeGlobal('settings', { schemaVersion: 99, activeProfileId: 'p1' }),
    ).rejects.toThrow(StoreError);
    expect((await store.readGlobal('settings')).activeProfileId).toBe('p2');
  });

  it("refuses a profile document with another player's id", async () => {
    const store = makeStore();
    await expect(
      store.writeProfile('p1', 'profile', {
        schemaVersion: SCHEMA_VERSION,
        id: 'p2',
        name: 'x',
        createdAt: NOW.toISOString(),
      }),
    ).rejects.toThrow(StoreError);
  });
});

describe('Store robustness', () => {
  it('moves a corrupt file aside and falls back to defaults', async () => {
    await writeFile(join(root, 'settings.json'), '{ "schemaVersion": 1, "activ');
    const store = makeStore();
    expect((await store.readGlobal('settings')).activeProfileId).toBe('p1');
    const files = await readdir(root);
    expect(files.some((f) => f.startsWith('settings.json.corrupt-'))).toBe(true);
    expect(files).not.toContain('settings.json');
    expect(warnings).toHaveLength(1);
  });

  it('moves aside a file with the wrong shape', async () => {
    await writeFile(join(root, 'devices.json'), JSON.stringify({ schemaVersion: 1, inputs: 'no' }));
    expect((await makeStore().readGlobal('devices')).inputs).toEqual([]);
    expect(warnings[0]).toMatch(/unexpected shape/);
  });

  it('moves aside a file without a schema version', async () => {
    await writeFile(join(root, 'settings.json'), JSON.stringify({ activeProfileId: 'p2' }));
    expect((await makeStore().readGlobal('settings')).activeProfileId).toBe('p1');
    expect(warnings[0]).toMatch(/schemaVersion/);
  });

  it('refuses to read (and so to overwrite) a file from a newer app version', async () => {
    const newer = { schemaVersion: SCHEMA_VERSION + 1, activeProfileId: 'p2' };
    await writeFile(join(root, 'settings.json'), JSON.stringify(newer));
    await expect(makeStore().readGlobal('settings')).rejects.toThrow(NewerSchemaError);
    expect(await readRaw('settings.json')).toEqual(newer);
  });

  it('ignores a temp file left behind by a crash', async () => {
    const store = makeStore();
    await store.setActiveProfile('p2');
    await writeFile(join(root, '.settings.json.deadbeef.tmp'), '{"half":');
    expect((await store.readGlobal('settings')).activeProfileId).toBe('p2');
  });

  it('leaves no temp files after writing', async () => {
    const store = makeStore();
    await store.ensureProfiles();
    await store.setActiveProfile('p2');
    const all = [
      ...(await readdir(root)),
      ...(await readdir(join(root, 'profiles', 'p1'))),
      ...(await readdir(join(root, 'profiles', 'p2'))),
    ];
    expect(all.filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  describe('keeps the old file when the new data cannot be written', () => {
    const original = { schemaVersion: 1, selectedDeviceId: null, inputs: [] };
    const update = { schemaVersion: 1, selectedDeviceId: 'abc', inputs: [device] };
    const file = (): string => join(root, 'devices.json');

    async function expectOriginalKept(): Promise<void> {
      expect(await readRaw('devices.json')).toEqual(original);
      expect((await readdir(root)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
    }

    beforeEach(async () => {
      await writeJsonAtomic(file(), original);
    });

    it('when the data cannot be turned into JSON', async () => {
      const circular: Record<string, unknown> = {};
      circular.self = circular;
      await expect(writeJsonAtomic(file(), circular)).rejects.toThrow();
      await expectOriginalKept();
    });

    it('when writing the temp file fails half-way (disk full)', async () => {
      fsFaults.write = true;
      await expect(makeStore().writeGlobal('devices', update)).rejects.toMatchObject({
        code: 'ENOSPC',
      });
      await expectOriginalKept();
    });

    it('when the rename fails', async () => {
      fsFaults.rename = { code: 'EXDEV', times: 1 };
      await expect(makeStore().writeGlobal('devices', update)).rejects.toMatchObject({
        code: 'EXDEV',
      });
      await expectOriginalKept();
    });

    it('when Windows keeps the file locked through every retry', async () => {
      fsFaults.rename = { code: 'EPERM', times: 100 };
      await expect(makeStore().updateGlobal('devices', () => update)).rejects.toMatchObject({
        code: 'EPERM',
      });
      await expectOriginalKept();
    });

    it('but retries a briefly locked file and then succeeds', async () => {
      fsFaults.rename = { code: 'EBUSY', times: 2 };
      await makeStore().writeGlobal('devices', update);
      expect(fsFaults.rename.times).toBe(0);
      expect(await readRaw('devices.json')).toEqual(update);
    });
  });

  it('keeps working after a failed write', async () => {
    const store = makeStore();
    fsFaults.write = true;
    await expect(store.setActiveProfile('p2')).rejects.toThrow();
    fsFaults.write = false;
    expect((await store.setActiveProfile('p2')).id).toBe('p2');
  });

  it('serialises concurrent writes to the same file', async () => {
    const store = makeStore();
    const writes = Array.from({ length: 20 }, (_, i) =>
      store.writeGlobal('devices', {
        schemaVersion: SCHEMA_VERSION,
        selectedDeviceId: `device-${i}`,
        inputs: [],
      }),
    );
    await Promise.all(writes);
    expect((await store.readGlobal('devices')).selectedDeviceId).toBe('device-19');
    expect((await readdir(root)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });
});

describe('Store updates', () => {
  it('lands two concurrent updates of devices.json', async () => {
    const store = makeStore();
    await Promise.all([
      store.saveInput(device),
      store.selectInput('abc'),
      store.saveInput({ ...device, deviceId: 'mic', kind: 'mic', timingWindowMs: 120 }),
    ]);
    const devices = await makeStore().readGlobal('devices');
    expect(devices.selectedDeviceId).toBe('abc');
    expect(devices.inputs.map((i) => i.deviceId).sort()).toEqual(['abc', 'mic']);
  });

  it('lands every one of many concurrent read-modify-write updates', async () => {
    const store = makeStore();
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        store.updateProfile('p1', 'chordProgress', (doc) => ({
          ...doc,
          chords: [...doc.chords, { name: `C${i}`, bestPerMinute: i, cleanRate: 0, state: 'new' }],
        })),
      ),
    );
    expect((await store.readProfile('p1', 'chordProgress')).chords).toHaveLength(10);
  });

  it('switching player concurrently with a device change keeps both', async () => {
    const store = makeStore();
    await Promise.all([store.setActiveProfile('p2'), store.saveInput(device)]);
    expect((await store.getActiveProfile()).id).toBe('p2');
    expect((await store.readGlobal('devices')).inputs).toHaveLength(1);
  });

  it('replaces an input with the same device id and output', async () => {
    const store = makeStore();
    await store.saveInput(device);
    const devices = await store.saveInput({ ...device, latencyMs: 20 });
    expect(devices.inputs).toEqual([{ ...device, latencyMs: 20 }]);
  });

  it('keeps one calibration per output for the same device, the newest last', async () => {
    const store = makeStore();
    const other = device.output === 'headphones' ? 'speakers' : 'headphones';
    await store.saveInput(device);
    await store.saveInput({ ...device, output: other, latencyMs: 90 });
    const devices = await store.saveInput({ ...device, latencyMs: 25 });
    expect(devices.inputs).toEqual([
      { ...device, output: other, latencyMs: 90 },
      { ...device, latencyMs: 25 },
    ]);
  });

  it('refuses an update that produces a malformed document', async () => {
    const store = makeStore();
    await store.selectInput('abc');
    await expect(
      store.updateGlobal('devices', (d) => ({ ...d, inputs: 'none' }) as never),
    ).rejects.toThrow(StoreError);
    await expect(store.saveInput({ ...device, sampleRate: Number.NaN })).rejects.toThrow(
      StoreError,
    );
    expect((await store.readGlobal('devices')).selectedDeviceId).toBe('abc');
  });

  it('creates missing folders when writing', async () => {
    await mkdir(join(root, 'profiles'), { recursive: true });
    await makeStore().writeProfile('p2', 'chordProgress', { schemaVersion: 1, chords: [] });
    expect(await readRaw('profiles', 'p2', 'progress', 'chords.json')).toEqual({
      schemaVersion: 1,
      chords: [],
    });
  });
});
