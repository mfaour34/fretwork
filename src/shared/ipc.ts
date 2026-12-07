// IPC channel names and the API the preload exposes to the renderer as `window.fretwork`.

import type { InputProfile } from './model';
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
}
