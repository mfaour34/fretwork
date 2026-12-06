// The store: JSON documents under one root folder (Electron's userData in the app,
// a temp folder in tests). No Electron imports here, so it runs in plain Node.
//
// <root>/settings.json                         app-wide settings (active player)
// <root>/devices.json                          inputs set up on this PC
// <root>/profiles/<id>/profile.json            the player's name
// <root>/profiles/<id>/progress/chords.json    chord progress (M3)

import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type GlobalDocKey,
  type GlobalDocs,
  PROFILE_IDS,
  type ProfileDoc,
  type ProfileDocKey,
  type ProfileDocs,
  type ProfileId,
  isGlobalDocKey,
  isProfileDocKey,
  isProfileId,
} from '../../shared/store-types';
import { isNotFound, readJson, writeJsonAtomic } from './atomic';
import {
  checkGlobal,
  checkProfile,
  defaultGlobalDoc,
  defaultProfileDoc,
  isWritable,
  parseDoc,
} from './schema';

const GLOBAL_FILES: Record<GlobalDocKey, string> = {
  settings: 'settings.json',
  devices: 'devices.json',
};

const PROFILE_FILES: Record<ProfileDocKey, string[]> = {
  profile: ['profile.json'],
  chordProgress: ['progress', 'chords.json'],
};

export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreError';
  }
}

export interface StoreOptions {
  /** Called when a file can't be read and is moved aside. Defaults to console.warn. */
  onWarning?: (message: string) => void;
  now?: () => Date;
}

export class Store {
  readonly root: string;
  private readonly warn: (message: string) => void;
  private readonly now: () => Date;
  /** One queue per file, so two writes to the same file never race. */
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(root: string, options: StoreOptions = {}) {
    this.root = root;
    this.warn = options.onWarning ?? ((message) => console.warn(`[store] ${message}`));
    this.now = options.now ?? (() => new Date());
  }

  globalPath(key: GlobalDocKey): string {
    if (!isGlobalDocKey(key)) throw new StoreError(`Unknown document: ${String(key)}`);
    return join(this.root, GLOBAL_FILES[key]);
  }

  profileDir(profileId: ProfileId): string {
    if (!isProfileId(profileId)) throw new StoreError(`Unknown player: ${String(profileId)}`);
    return join(this.root, 'profiles', profileId);
  }

  profilePath(profileId: ProfileId, key: ProfileDocKey): string {
    if (!isProfileDocKey(key)) throw new StoreError(`Unknown document: ${String(key)}`);
    return join(this.profileDir(profileId), ...PROFILE_FILES[key]);
  }

  async readGlobal<K extends GlobalDocKey>(key: K): Promise<GlobalDocs[K]> {
    const file = this.globalPath(key);
    return this.serial(file, () =>
      this.readDoc(file, key, checkGlobal(key), () => defaultGlobalDoc(key)),
    );
  }

  async writeGlobal<K extends GlobalDocKey>(key: K, doc: GlobalDocs[K]): Promise<void> {
    const file = this.globalPath(key);
    if (!isWritable(doc, checkGlobal(key))) {
      throw new StoreError(`Refusing to write a malformed ${key} document`);
    }
    await this.serial(file, () => writeJsonAtomic(file, doc));
  }

  async readProfile<K extends ProfileDocKey>(
    profileId: ProfileId,
    key: K,
  ): Promise<ProfileDocs[K]> {
    const file = this.profilePath(profileId, key);
    return this.serial(file, () =>
      this.readDoc(file, key, checkProfile(key), () =>
        defaultProfileDoc(profileId, key, this.now()),
      ),
    );
  }

  async writeProfile<K extends ProfileDocKey>(
    profileId: ProfileId,
    key: K,
    doc: ProfileDocs[K],
  ): Promise<void> {
    const file = this.profilePath(profileId, key);
    if (!isWritable(doc, checkProfile(key))) {
      throw new StoreError(`Refusing to write a malformed ${key} document`);
    }
    if (key === 'profile' && (doc as ProfileDoc).id !== profileId) {
      throw new StoreError(`Profile document id does not match ${profileId}`);
    }
    await this.serial(file, () => writeJsonAtomic(file, doc));
  }

  /** Creates both players' folders and profile.json files on first run. */
  async ensureProfiles(): Promise<ProfileDoc[]> {
    const profiles: ProfileDoc[] = [];
    for (const id of PROFILE_IDS) {
      const file = this.profilePath(id, 'profile');
      const existing = await this.serial(file, () => readJson(file).catch(() => undefined));
      const profile = await this.readProfile(id, 'profile');
      if (existing === undefined) await this.writeProfile(id, 'profile', profile);
      profiles.push(profile);
    }
    return profiles;
  }

  async listProfiles(): Promise<ProfileDoc[]> {
    return Promise.all(PROFILE_IDS.map((id) => this.readProfile(id, 'profile')));
  }

  async getActiveProfile(): Promise<ProfileDoc> {
    const settings = await this.readGlobal('settings');
    return this.readProfile(settings.activeProfileId, 'profile');
  }

  async setActiveProfile(profileId: ProfileId): Promise<ProfileDoc> {
    if (!isProfileId(profileId)) throw new StoreError(`Unknown player: ${String(profileId)}`);
    const settings = await this.readGlobal('settings');
    await this.writeGlobal('settings', { ...settings, activeProfileId: profileId });
    return this.readProfile(profileId, 'profile');
  }

  /** Reads a document, falling back to its default. A broken file is moved aside, not lost. */
  private async readDoc<T>(
    file: string,
    key: GlobalDocKey | ProfileDocKey,
    check: (doc: Record<string, unknown>) => boolean,
    fallback: () => T,
  ): Promise<T> {
    let raw: unknown;
    try {
      raw = await readJson(file);
    } catch (error) {
      if (error instanceof SyntaxError) {
        await this.quarantine(file, 'it is not valid JSON');
        return fallback();
      }
      throw error;
    }
    if (raw === undefined) return fallback();

    const parsed = parseDoc<T>(key, raw, file, check);
    if (parsed.ok) return parsed.doc;
    await this.quarantine(file, parsed.reason);
    return fallback();
  }

  private async quarantine(file: string, reason: string): Promise<void> {
    const stamp = this.now().toISOString().replace(/[:.]/g, '-');
    const aside = `${file}.corrupt-${stamp}`;
    try {
      await rename(file, aside);
      this.warn(`${file} could not be read (${reason}); moved it to ${aside} and used defaults.`);
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }
  }

  private serial<T>(file: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(file) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.queues.set(file, settled);
    void settled.then(() => {
      if (this.queues.get(file) === settled) this.queues.delete(file);
    });
    return next;
  }
}
