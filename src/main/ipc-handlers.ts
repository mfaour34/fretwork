// The IPC handler table. Kept free of Electron imports so it can be unit-tested in Node;
// ipc.ts registers it with ipcMain. Every argument from the renderer is checked before it
// reaches the store, and only the app's own pages may call in.

import { IPC } from '../shared/ipc';
import { isGlobalDocKey, isProfileDocKey, isProfileId } from '../shared/store-types';
import { type BackupDialogs, NO_BACKUP_DIALOGS, runBackupExport, runBackupImport } from './backup';
import { type AppLocation, isAppUrl } from './permissions';
import { type PickSongFile, deleteSong, importSong, listSongs, readSong } from './songs';
import type { Store } from './store/store';
import { saveTakeWav, saveTakesManifest, takesFolder } from './takes';

/** The part of IpcMainInvokeEvent the handlers use. */
export interface InvokeEvent {
  senderFrame?: { url: string } | null;
}

export type Handler = (event: InvokeEvent, ...args: unknown[]) => Promise<unknown>;

export class IpcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IpcError';
  }
}

function checked<T>(value: unknown, guard: (v: unknown) => v is T, what: string): T {
  if (!guard(value)) throw new IpcError(`Bad ${what}: ${JSON.stringify(value)}`);
  return value;
}

function isDeviceChoice(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

export function createIpcHandlers(
  store: Store,
  location: AppLocation,
  appVersion: () => string,
  /** Opens the song file dialog (M4); ipc.ts passes Electron's dialog. */
  pickSongFile: PickSongFile = () => Promise.resolve(null),
  /** The backup save/open dialogs (M5); ipc.ts passes Electron's dialog. */
  backupDialogs: BackupDialogs = NO_BACKUP_DIALOGS,
  /** The SoundFont's bytes (M6, sound-font.ts); ipc.ts reads GeneralUser GS. */
  soundFont: () => Promise<Uint8Array | null> = () => Promise.resolve(null),
): Record<string, Handler> {
  const table: Record<string, (...args: unknown[]) => unknown> = {
    [IPC.appVersion]: () => appVersion(),
    [IPC.audioSoundFont]: () => soundFont(),

    [IPC.storeReadGlobal]: (key) => store.readGlobal(checked(key, isGlobalDocKey, 'document key')),
    // The store checks the document's shape before writing.
    [IPC.storeWriteGlobal]: (key, doc) =>
      store.writeGlobal(checked(key, isGlobalDocKey, 'document key'), doc as never),
    [IPC.storeReadProfile]: (profileId, key) =>
      store.readProfile(
        checked(profileId, isProfileId, 'player'),
        checked(key, isProfileDocKey, 'document key'),
      ),
    [IPC.storeWriteProfile]: (profileId, key, doc) =>
      store.writeProfile(
        checked(profileId, isProfileId, 'player'),
        checked(key, isProfileDocKey, 'document key'),
        doc as never,
      ),

    [IPC.profilesList]: () => store.listProfiles(),
    [IPC.profilesGetActive]: () => store.getActiveProfile(),
    [IPC.profilesSetActive]: (profileId) =>
      store.setActiveProfile(checked(profileId, isProfileId, 'player')),

    // The store checks the input's shape.
    [IPC.devicesSaveInput]: (input) => store.saveInput(input as never),
    [IPC.devicesSelect]: (deviceId) =>
      store.selectInput(checked(deviceId, isDeviceChoice, 'device id')),

    // takes.ts checks the session and file names and the data.
    [IPC.takesFolder]: (session) => takesFolder(store.root, session),
    [IPC.takesSaveWav]: (session, file, data) => saveTakeWav(store.root, session, file, data),
    [IPC.takesSaveManifest]: (session, manifest) =>
      saveTakesManifest(store.root, session, manifest),

    // songs.ts checks the player and the song id.
    [IPC.songsImport]: (profileId) => importSong(store.root, profileId, pickSongFile),
    [IPC.songsList]: (profileId) => listSongs(store.root, profileId),
    [IPC.songsRead]: (profileId, id) => readSong(store.root, profileId, id),
    [IPC.songsDelete]: (profileId, id) => deleteSong(store.root, profileId, id),

    // backup.ts checks the chosen file before anything on disk changes.
    [IPC.backupExport]: (profileId) =>
      runBackupExport(store.root, checked(profileId, isProfileId, 'player'), backupDialogs, {
        appVersion: appVersion(),
      }),
    [IPC.backupImport]: (profileId) =>
      runBackupImport(store.root, checked(profileId, isProfileId, 'player'), backupDialogs),
  };

  const handlers: Record<string, Handler> = {};
  for (const [channel, fn] of Object.entries(table)) {
    handlers[channel] = async (event, ...args) => {
      const url = event.senderFrame?.url;
      if (!isAppUrl(url, location)) {
        throw new IpcError(`IPC from an untrusted page: ${url ?? 'unknown'}`);
      }
      return fn(...args);
    };
  }
  return handlers;
}
