// IPC channel names and the API the preload exposes to the renderer as `window.fretwork`.

import type { BackupExportResult, BackupImportResult } from './backup';
import type { InputProfile } from './model';
import type { ImportSongResult, ImportedSongMeta } from './songs';
import type {
  DevicesDoc,
  GlobalDocKey,
  GlobalDocs,
  ProfileDoc,
  ProfileDocKey,
  ProfileDocs,
  ProfileId,
} from './store-types';

export const IPC = {
  appVersion: 'app:version',
  storeReadGlobal: 'store:read-global',
  storeWriteGlobal: 'store:write-global',
  storeReadProfile: 'store:read-profile',
  storeWriteProfile: 'store:write-profile',
  profilesList: 'profiles:list',
  profilesGetActive: 'profiles:get-active',
  profilesSetActive: 'profiles:set-active',
  devicesSaveInput: 'devices:save-input',
  devicesSelect: 'devices:select',
  takesFolder: 'takes:folder',
  takesSaveWav: 'takes:save-wav',
  takesSaveManifest: 'takes:save-manifest',
  songsImport: 'songs:import',
  songsList: 'songs:list',
  songsRead: 'songs:read',
  songsDelete: 'songs:delete',
  backupExport: 'backup:export',
  backupImport: 'backup:import',
  audioSoundFont: 'audio:sound-font',
} as const;

export interface FretworkApi {
  app: {
    version(): Promise<string>;
  };
  store: {
    readGlobal<K extends GlobalDocKey>(key: K): Promise<GlobalDocs[K]>;
    writeGlobal<K extends GlobalDocKey>(key: K, doc: GlobalDocs[K]): Promise<void>;
    readProfile<K extends ProfileDocKey>(profileId: ProfileId, key: K): Promise<ProfileDocs[K]>;
    writeProfile<K extends ProfileDocKey>(
      profileId: ProfileId,
      key: K,
      doc: ProfileDocs[K],
    ): Promise<void>;
  };
  profiles: {
    list(): Promise<ProfileDoc[]>;
    getActive(): Promise<ProfileDoc>;
    setActive(id: ProfileId): Promise<ProfileDoc>;
  };
  /**
   * devices.json changes as single read-modify-write steps in the main process, so a
   * calibration result and a device choice saved at the same moment both land.
   */
  devices: {
    /** Adds the input, or replaces the one with the same deviceId and output. */
    saveInput(input: InputProfile): Promise<DevicesDoc>;
    /** Chooses the input to use on this PC; null clears the choice. */
    select(deviceId: string | null): Promise<DevicesDoc>;
  };
  /**
   * The hidden "Record test takes" screen (M3): labelled WAVs and a manifest in
   * <userData>/test-takes/<session>/. Each call returns the path written.
   */
  takes: {
    folder(session: string): Promise<string>;
    saveWav(session: string, file: string, data: Uint8Array): Promise<string>;
    saveManifest(session: string, manifest: object): Promise<string>;
  };
  /**
   * Imported Guitar Pro files (M4) in <userData>/profiles/<player>/songs/. import() opens
   * the file dialog and copies the file; a cancel or a bad file comes back as a result
   * with one plain sentence, not an error.
   */
  songs: {
    import(profileId: ProfileId): Promise<ImportSongResult>;
    list(profileId: ProfileId): Promise<ImportedSongMeta[]>;
    read(profileId: ProfileId, id: string): Promise<Uint8Array>;
    delete(profileId: ProfileId, id: string): Promise<void>;
  };
  /**
   * Backups (M5): one player's folder as a .zip (src/main/backup.ts). Each call opens a
   * file dialog; a cancel or a bad file comes back as a result with one plain sentence.
   * After a 'restored' import, reload the page so screens pick up the restored data.
   */
  backup: {
    export(profileId: ProfileId): Promise<BackupExportResult>;
    import(profileId: ProfileId): Promise<BackupImportResult>;
  };
  /**
   * Audio resources (M6): the SoundFont for alphaTab's synths (GeneralUser GS, read by the
   * main process: too big for the page's bundle). null if it can't be read; the renderer
   * then uses the small bundled one.
   */
  audio: {
    soundFont(): Promise<Uint8Array | null>;
  };
}
