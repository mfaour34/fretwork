// Registers the IPC handlers (ipc-handlers.ts) with Electron.

import { BrowserWindow, app, dialog, ipcMain } from 'electron';
import { electronBackupDialogs } from './backup-dialogs';
import { createIpcHandlers } from './ipc-handlers';
import type { AppLocation } from './permissions';
import { soundFontLoader, soundFontPath } from './sound-font';
import { SONG_DIALOG_FILTERS } from './songs';
import type { Store } from './store/store';

/** The "Add a song" file dialog (M4): one Guitar Pro file, or null when cancelled. */
async function pickSongFile(): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Add a song',
    buttonLabel: 'Add song',
    filters: SONG_DIALOG_FILTERS,
    properties: ['openFile'],
  };
  const win = BrowserWindow.getFocusedWindow();
  const result = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

export function registerIpc(store: Store, location: AppLocation): void {
  const handlers = createIpcHandlers(
    store,
    location,
    () => app.getVersion(),
    pickSongFile,
    electronBackupDialogs,
    soundFontLoader(soundFontPath(app.isPackaged, process.resourcesPath, app.getAppPath())),
  );
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (event, ...args: unknown[]) => handler(event, ...args));
  }
}
