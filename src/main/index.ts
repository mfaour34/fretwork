// Electron main process: window, permissions, store and IPC.

import { join } from 'node:path';
import { BrowserWindow, app, session, shell } from 'electron';
import { registerIpc } from './ipc';
import { type AppLocation, installPermissionHandlers, isAppUrl } from './permissions';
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

  void app.whenReady().then(async () => {
    const store = new Store(app.getPath('userData'));
    await store.ensureProfiles();

    installPermissionHandlers(session.defaultSession, location);
    registerIpc(store, location);
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
