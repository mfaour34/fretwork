import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IPC } from '../shared/ipc';
import type { InputProfile } from '../shared/model';
import { SCHEMA_VERSION } from '../shared/store-types';
import { type Handler, type InvokeEvent, IpcError, createIpcHandlers } from './ipc-handlers';
import type { AppLocation } from './permissions';
import { Store, StoreError } from './store/store';

const location: AppLocation = { rendererDir: '/app/out/renderer', platform: 'linux' };
const appPage: InvokeEvent = {
  senderFrame: { url: 'file:///app/out/renderer/index.html#/chords' },
};

const input: InputProfile = {
  deviceId: 'amp-1',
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

let root: string;
let store: Store;
let handlers: Record<string, Handler>;

function call(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = handlers[channel];
  if (!handler) throw new Error(`No handler for ${channel}`);
  return handler(appPage, ...args);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'fretwork-ipc-'));
  store = new Store(root, { onWarning: () => undefined });
  await store.ensureProfiles();
  handlers = createIpcHandlers(store, location, () => '1.2.3');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('IPC handler table', () => {
  it('has a handler for every channel, and no others', () => {
    expect(Object.keys(handlers).sort()).toEqual(Object.values(IPC).sort());
  });

  it('answers the app version', async () => {
    expect(await call(IPC.appVersion)).toBe('1.2.3');
  });

  it('hands over the SoundFont, or null without one (the renderer falls back)', async () => {
    expect(await call(IPC.audioSoundFont)).toBeNull();
    const bytes = new Uint8Array([1, 2, 3]);
    const withFont = createIpcHandlers(
      store,
      location,
      () => '1',
      undefined,
      undefined,
      () => Promise.resolve(bytes),
    );
    expect(await withFont[IPC.audioSoundFont]?.(appPage)).toBe(bytes);
  });
});

describe('IPC sender check', () => {
  const strangers: [string, InvokeEvent][] = [
    ['a web page', { senderFrame: { url: 'https://example.com/' } }],
    ['another local file', { senderFrame: { url: 'file:///home/x/evil.html' } }],
    ['a frame that has gone', { senderFrame: null }],
    ['no frame at all', {}],
  ];

  for (const [who, event] of strangers) {
    it(`refuses every channel from ${who}`, async () => {
      for (const handler of Object.values(handlers)) {
        await expect(handler(event, 'settings')).rejects.toThrow(IpcError);
      }
      expect((await store.getActiveProfile()).id).toBe('p1');
    });
  }

  it('refuses a stranger switching player, and leaves the store alone', async () => {
    const stranger: InvokeEvent = { senderFrame: { url: 'https://example.com/' } };
    await expect(handlers[IPC.profilesSetActive]?.(stranger, 'p2')).rejects.toThrow(IpcError);
    expect((await store.getActiveProfile()).id).toBe('p1');
  });
});

describe('IPC argument checks', () => {
  it('rejects bad player ids', async () => {
    for (const bad of ['p3', '../p1', '', null, 1, { id: 'p1' }]) {
      await expect(call(IPC.profilesSetActive, bad)).rejects.toThrow(IpcError);
      await expect(call(IPC.storeReadProfile, bad, 'profile')).rejects.toThrow(IpcError);
      await expect(
        call(IPC.storeWriteProfile, bad, 'chordProgress', { schemaVersion: 1, chords: [] }),
      ).rejects.toThrow(IpcError);
    }
    expect((await store.getActiveProfile()).id).toBe('p1');
    expect((await readdir(join(root, 'profiles'))).sort()).toEqual(['p1', 'p2']);
  });

  it('rejects unknown document keys', async () => {
    for (const bad of ['secrets', '../settings', 'toString', '', undefined, 7]) {
      await expect(call(IPC.storeReadGlobal, bad)).rejects.toThrow(IpcError);
      await expect(call(IPC.storeWriteGlobal, bad, { schemaVersion: 1 })).rejects.toThrow(IpcError);
      await expect(call(IPC.storeReadProfile, 'p1', bad)).rejects.toThrow(IpcError);
      await expect(call(IPC.storeWriteProfile, 'p1', bad, { schemaVersion: 1 })).rejects.toThrow(
        IpcError,
      );
    }
  });

  it('passes malformed documents to the store, which refuses them', async () => {
    await expect(
      call(IPC.storeWriteGlobal, 'settings', { schemaVersion: 1, activeProfileId: 'x' }),
    ).rejects.toThrow(StoreError);
    await expect(call(IPC.devicesSaveInput, { ...input, kind: 'guitar' })).rejects.toThrow(
      StoreError,
    );
  });

  it('rejects a device choice that is not a string or null', async () => {
    await expect(call(IPC.devicesSelect, 42)).rejects.toThrow(IpcError);
    await expect(call(IPC.devicesSelect, undefined)).rejects.toThrow(IpcError);
  });

  it('serves good requests', async () => {
    expect(await call(IPC.profilesSetActive, 'p2')).toMatchObject({ id: 'p2' });
    expect(await call(IPC.profilesGetActive)).toMatchObject({ id: 'p2' });
    expect(await call(IPC.storeReadGlobal, 'settings')).toEqual({
      schemaVersion: SCHEMA_VERSION,
      activeProfileId: 'p2',
    });
    expect(await call(IPC.devicesSaveInput, input)).toMatchObject({ inputs: [input] });
    expect(await call(IPC.devicesSelect, 'amp-1')).toMatchObject({ selectedDeviceId: 'amp-1' });
  });

  it('saves test takes under the data folder, and refuses bad names', async () => {
    const folder = await call(IPC.takesFolder, 'session-1');
    expect(folder).toBe(join(root, 'test-takes', 'session-1'));
    const bytes = new Uint8Array(48);
    bytes.set([82, 73, 70, 70], 0); // RIFF
    bytes.set([87, 65, 86, 69], 8); // WAVE
    expect(await call(IPC.takesSaveWav, 'session-1', 'A-clean.wav', bytes)).toBe(
      join(root, 'test-takes', 'session-1', 'A-clean.wav'),
    );
    expect(await call(IPC.takesSaveManifest, 'session-1', { takes: [] })).toBe(
      join(root, 'test-takes', 'session-1', 'manifest.json'),
    );
    await expect(call(IPC.takesSaveWav, '..', 'A.wav', bytes)).rejects.toThrow();
    await expect(call(IPC.takesSaveWav, 'session-1', '../../A.wav', bytes)).rejects.toThrow();
    expect(await readdir(join(root, 'test-takes', 'session-1'))).toEqual([
      'A-clean.wav',
      'manifest.json',
    ]);
  });
});
