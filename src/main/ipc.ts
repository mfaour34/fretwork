// IPC handlers. Every argument from the renderer is checked before it reaches the store,
// and only the app's own pages may call in.

import { app, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { IPC } from '../shared/ipc';
import { isGlobalDocKey, isProfileDocKey, isProfileId } from '../shared/store-types';
import { type AppLocation, isAppUrl } from './permissions';
import type { Store } from './store/store';

function assertTrusted(event: IpcMainInvokeEvent, location: AppLocation): void {
  const url = event.senderFrame?.url;
  if (!isAppUrl(url, location)) throw new Error(`IPC from an untrusted page: ${url ?? 'unknown'}`);
}

function checked<T>(value: unknown, guard: (v: unknown) => v is T, what: string): T {
  if (!guard(value)) throw new Error(`Bad ${what}: ${JSON.stringify(value)}`);
  return value;
}

export function registerIpc(store: Store, location: AppLocation): void {
  const handle = (
    channel: string,
    fn: (...args: unknown[]) => Promise<unknown> | unknown,
  ): void => {
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      assertTrusted(event, location);
      return fn(...args);
    });
  };

  handle(IPC.appVersion, () => app.getVersion());

  handle(IPC.storeReadGlobal, (key) =>
    store.readGlobal(checked(key, isGlobalDocKey, 'document key')),
  );
  handle(IPC.storeWriteGlobal, (key, doc) =>
    // The store checks the document's shape before writing.
    store.writeGlobal(checked(key, isGlobalDocKey, 'document key'), doc as never),
  );
  handle(IPC.storeReadProfile, (profileId, key) =>
    store.readProfile(
      checked(profileId, isProfileId, 'player'),
      checked(key, isProfileDocKey, 'document key'),
    ),
  );
  handle(IPC.storeWriteProfile, (profileId, key, doc) =>
    store.writeProfile(
      checked(profileId, isProfileId, 'player'),
      checked(key, isProfileDocKey, 'document key'),
      doc as never,
    ),
  );

  handle(IPC.profilesList, () => store.listProfiles());
  handle(IPC.profilesGetActive, () => store.getActiveProfile());
  handle(IPC.profilesSetActive, (profileId) =>
    store.setActiveProfile(checked(profileId, isProfileId, 'player')),
  );
}
