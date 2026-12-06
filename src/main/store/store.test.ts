import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DevicesDoc, SCHEMA_VERSION } from '../../shared/store-types';
import { writeJsonAtomic } from './atomic';
import { NewerSchemaError } from './schema';
import { Store, StoreError } from './store';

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

  it('keeps the old file when the new data cannot be written', async () => {
    const file = join(root, 'devices.json');
    await writeJsonAtomic(file, { schemaVersion: 1, selectedDeviceId: null, inputs: [] });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(writeJsonAtomic(file, circular)).rejects.toThrow();
    expect(await readRaw('devices.json')).toEqual({
      schemaVersion: 1,
      selectedDeviceId: null,
      inputs: [],
    });
    expect((await readdir(root)).filter((f) => f.endsWith('.tmp'))).toEqual([]);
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

  it('creates missing folders when writing', async () => {
    await mkdir(join(root, 'profiles'), { recursive: true });
    await makeStore().writeProfile('p2', 'chordProgress', { schemaVersion: 1, chords: [] });
    expect(await readRaw('profiles', 'p2', 'progress', 'chords.json')).toEqual({
      schemaVersion: 1,
      chords: [],
    });
  });
});
