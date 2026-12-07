// Electron main process: window, permissions, store and IPC.

import { join } from 'node:path';
import { BrowserWindow, app, dialog, session, shell } from 'electron';
import { registerIpc } from './ipc';
import { type AppLocation, installPermissionHandlers, isAppUrl } from './permissions';
import { NewerSchemaError } from './store/schema';
import { Store } from './store/store';

// Tests (and anyone who wants a scratch profile) can point the app at another data folder.
// This must happen before the app is ready.
if (process.env.FRETWORK_USER_DATA) {
  app.setPath('userData', process.env.FRETWORK_USER_DATA);
}

const location: AppLocation = {
  devServerUrl: !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined,
  rendererDir: join(__dirname, '../renderer'),
};

/** A plain-language explanation for the start-up error box. */
function startupMessage(error: unknown): string {
  const folder = app.getPath('userData');
  if (error instanceof NewerSchemaError) {
    return (
      'Your practice data was saved by a newer version of Fretwork. ' +
      `Install that version (or a newer one) to open it.\n\nData folder: ${folder}`
    );
  }
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  if (code === 'EACCES' || code === 'EPERM') {
    return (
      'Fretwork is not allowed to read or write its data folder. Check that the folder ' +
      `exists and is not read-only, then start Fretwork again.\n\nData folder: ${folder}`
    );
  }
  const detail = error instanceof Error ? error.message : String(error);
  return (
    'Something went wrong while opening your practice data. Start Fretwork again; if it ' +
    'keeps happening, keep a copy of the data folder and ask for help.\n\n' +
    `Data folder: ${folder}\nDetails: ${detail}`
  );
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Fretwork',
    backgroundColor: '#101217',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Links to the web open in the normal browser; the app never opens its own popups.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Ctrl+Shift+R opens the hidden "Record test takes" screen (M3). It would otherwise be
  // Chromium's hard reload, which the players never need.
  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      input.control &&
      input.shift &&
      !input.alt &&
      input.key.toLowerCase() === 'r'
    ) {
      event.preventDefault();
      void win.webContents.executeJavaScript("window.location.hash = '#/record-takes'");
    }
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url, location)) event.preventDefault();
  });

  if (location.devServerUrl) {
    void win.loadURL(location.devServerUrl);
  } else {
    void win.loadFile(join(location.rendererDir, 'index.html'));
  }
  return win;
}

if (!app.requestSingleInstanceLock()) {
  // Two copies writing the same profile files would trip over each other.
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app
    .whenReady()
    .then(async () => {
      const store = new Store(app.getPath('userData'));
      await store.ensureProfiles();

      installPermissionHandlers(session.defaultSession, location);
      registerIpc(store, location);
      createWindow();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    })
    .catch((error: unknown) => {
      // Without this, a failed start leaves no window and the single-instance lock held.
      console.error('[main] start-up failed', error);
      dialog.showErrorBox('Fretwork could not start', startupMessage(error));
      app.quit();
    });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
