// Registers the IPC handlers (ipc-handlers.ts) with Electron.

import { app, ipcMain } from 'electron';
import { createIpcHandlers } from './ipc-handlers';
import type { AppLocation } from './permissions';
import type { Store } from './store/store';

export function registerIpc(store: Store, location: AppLocation): void {
  const handlers = createIpcHandlers(store, location, () => app.getVersion());
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handler(event, ...args));
  }
}
