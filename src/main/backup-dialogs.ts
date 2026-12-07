// The real file dialogs for backups (backup.ts takes them as BackupDialogs).

import { join } from 'node:path';
import { BrowserWindow, app, dialog } from 'electron';
import type { BackupDialogs } from './backup';

const FILTERS = [{ name: 'Fretwork backup', extensions: ['zip'] }];

export const electronBackupDialogs: BackupDialogs = {
  async chooseExportPath(suggestedName) {
    const options: Electron.SaveDialogOptions = {
      title: 'Save a backup',
      buttonLabel: 'Save backup',
      defaultPath: join(app.getPath('documents'), suggestedName),
      filters: FILTERS,
      properties: ['showOverwriteConfirmation'],
    };
    const win = BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
  },

  async chooseImportPath() {
    const options: Electron.OpenDialogOptions = {
      title: 'Restore a backup',
      buttonLabel: 'Restore',
      defaultPath: app.getPath('documents'),
      filters: FILTERS,
      properties: ['openFile'],
    };
    const win = BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
};
