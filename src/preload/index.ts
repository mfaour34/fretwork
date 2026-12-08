// Preload: the only bridge between the page and the main process.
// Runs sandboxed with context isolation, so it exposes a small typed API and nothing else.

import { contextBridge, ipcRenderer } from 'electron';
import { type FretworkApi, IPC } from '../shared/ipc';

const api: FretworkApi = {
  app: {
    version: () => ipcRenderer.invoke(IPC.appVersion),
  },
  store: {
    readGlobal: (key) => ipcRenderer.invoke(IPC.storeReadGlobal, key),
    writeGlobal: (key, doc) => ipcRenderer.invoke(IPC.storeWriteGlobal, key, doc),
    readProfile: (profileId, key) => ipcRenderer.invoke(IPC.storeReadProfile, profileId, key),
    writeProfile: (profileId, key, doc) =>
      ipcRenderer.invoke(IPC.storeWriteProfile, profileId, key, doc),
  },
  profiles: {
    list: () => ipcRenderer.invoke(IPC.profilesList),
    getActive: () => ipcRenderer.invoke(IPC.profilesGetActive),
    setActive: (id) => ipcRenderer.invoke(IPC.profilesSetActive, id),
  },
  devices: {
    saveInput: (input) => ipcRenderer.invoke(IPC.devicesSaveInput, input),
    select: (deviceId) => ipcRenderer.invoke(IPC.devicesSelect, deviceId),
  },
  takes: {
    folder: (session) => ipcRenderer.invoke(IPC.takesFolder, session),
    saveWav: (session, file, data) => ipcRenderer.invoke(IPC.takesSaveWav, session, file, data),
    saveManifest: (session, manifest) =>
      ipcRenderer.invoke(IPC.takesSaveManifest, session, manifest),
  },
  songs: {
    import: (profileId) => ipcRenderer.invoke(IPC.songsImport, profileId),
    list: (profileId) => ipcRenderer.invoke(IPC.songsList, profileId),
    read: (profileId, id) => ipcRenderer.invoke(IPC.songsRead, profileId, id),
    delete: (profileId, id) => ipcRenderer.invoke(IPC.songsDelete, profileId, id),
  },
  backup: {
    export: (profileId) => ipcRenderer.invoke(IPC.backupExport, profileId),
    import: (profileId) => ipcRenderer.invoke(IPC.backupImport, profileId),
  },
  audio: {
    soundFont: () => ipcRenderer.invoke(IPC.audioSoundFont),
  },
};

contextBridge.exposeInMainWorld('fretwork', api);
