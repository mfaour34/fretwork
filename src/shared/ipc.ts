// IPC channel names and the API the preload exposes to the renderer as `window.fretwork`.

import type {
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
} as const;

export type IpcChannel = (typeof IPC)[keyof typeof IPC];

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
}
