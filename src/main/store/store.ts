// The store: JSON documents under one root folder (Electron's userData in the app,
// a temp folder in tests). No Electron imports here, so it runs in plain Node.
//
// <root>/settings.json                         app-wide settings (active player)
// <root>/devices.json                          inputs set up on this PC
// <root>/profiles/<id>/profile.json            the player's name
// <root>/profiles/<id>/progress/chords.json    chord progress (M3)

import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import type { InputProfile } from '../../shared/model';
import {
  type DevicesDoc,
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
  isInputProfile,
  isWritable,
  parseDoc,
} from './schema';

interface Loaded<T> {
  doc: T;
  /** True when the file was missing or unreadable and the default was used. */
  fromDefault: boolean;
}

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
    return this.serial(file, async () => (await this.loadGlobal(file, key)).doc);
  }

  async writeGlobal<K extends GlobalDocKey>(key: K, doc: GlobalDocs[K]): Promise<void> {
    const file = this.globalPath(key);
    this.assertWritableGlobal(key, doc);
    await this.serial(file, () => writeJsonAtomic(file, doc));
  }

  /**
   * Read, change and write a document as one step: no other read or write of the same
   * file can run in between, so concurrent updates never lose each other's changes.
   * `change` gets the current document (or its default) and returns the new one.
   */
  async updateGlobal<K extends GlobalDocKey>(
    key: K,
    change: (doc: GlobalDocs[K]) => GlobalDocs[K],
  ): Promise<GlobalDocs[K]> {
    const file = this.globalPath(key);
    return this.serial(file, async () => {
      const next = change((await this.loadGlobal(file, key)).doc);
      this.assertWritableGlobal(key, next);
      await writeJsonAtomic(file, next);
      return next;
    });
  }

  async readProfile<K extends ProfileDocKey>(
    profileId: ProfileId,
    key: K,
  ): Promise<ProfileDocs[K]> {
    const file = this.profilePath(profileId, key);
    return this.serial(file, async () => (await this.loadProfile(file, profileId, key)).doc);
  }

  async writeProfile<K extends ProfileDocKey>(
    profileId: ProfileId,
    key: K,
    doc: ProfileDocs[K],
  ): Promise<void> {
    const file = this.profilePath(profileId, key);
    this.assertWritableProfile(profileId, key, doc);
    await this.serial(file, () => writeJsonAtomic(file, doc));
  }

  /** Like updateGlobal, for one player's document. */
  async updateProfile<K extends ProfileDocKey>(
    profileId: ProfileId,
    key: K,
    change: (doc: ProfileDocs[K]) => ProfileDocs[K],
  ): Promise<ProfileDocs[K]> {
    const file = this.profilePath(profileId, key);
    return this.serial(file, async () => {
      const next = change((await this.loadProfile(file, profileId, key)).doc);
      this.assertWritableProfile(profileId, key, next);
      await writeJsonAtomic(file, next);
      return next;
    });
  }

  /**
   * Creates both players' folders and profile.json files. Runs at every start, so a
   * missing or unreadable profile.json (moved aside by the read) is written again at once.
   */
  async ensureProfiles(): Promise<ProfileDoc[]> {
    const profiles: ProfileDoc[] = [];
    for (const id of PROFILE_IDS) {
      const file = this.profilePath(id, 'profile');
      const profile = await this.serial(file, async () => {
        const loaded = await this.loadProfile(file, id, 'profile');
        if (loaded.fromDefault) await writeJsonAtomic(file, loaded.doc);
        return loaded.doc;
      });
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
    await this.updateGlobal('settings', (settings) => ({
      ...settings,
      activeProfileId: profileId,
    }));
    return this.readProfile(profileId, 'profile');
  }

  /**
   * Adds an input set up on this PC, or replaces the one for the same device and output.
   * Calibration belongs to an input and output pair (headphones and speakers differ), so a
   * device can have one profile per output; the one saved last is the one in use (M2).
   */
  async saveInput(input: InputProfile): Promise<DevicesDoc> {
    if (!isInputProfile(input)) throw new StoreError('Refusing to save a malformed input');
    return this.updateGlobal('devices', (devices) => ({
      ...devices,
      inputs: [
        ...devices.inputs.filter(
          (i) => !(i.deviceId === input.deviceId && i.output === input.output),
        ),
        input,
      ],
    }));
  }

  /** Chooses the input to use on this PC; null clears the choice (M2). */
  async selectInput(deviceId: string | null): Promise<DevicesDoc> {
    if (deviceId !== null && typeof deviceId !== 'string') {
      throw new StoreError('Device id must be a string or null');
    }
    return this.updateGlobal('devices', (devices) => ({ ...devices, selectedDeviceId: deviceId }));
  }

  private assertWritableGlobal(key: GlobalDocKey, doc: unknown): void {
    if (!isWritable(doc, checkGlobal(key))) {
      throw new StoreError(`Refusing to write a malformed ${key} document`);
    }
  }

  private assertWritableProfile(profileId: ProfileId, key: ProfileDocKey, doc: unknown): void {
    if (!isWritable(doc, checkProfile(key))) {
      throw new StoreError(`Refusing to write a malformed ${key} document`);
    }
    if (key === 'profile' && doc.id !== profileId) {
      throw new StoreError(`Profile document id does not match ${profileId}`);
    }
  }

  private loadGlobal<K extends GlobalDocKey>(file: string, key: K): Promise<Loaded<GlobalDocs[K]>> {
    return this.loadDoc(file, key, checkGlobal(key), () => defaultGlobalDoc(key));
  }

  private loadProfile<K extends ProfileDocKey>(
    file: string,
    profileId: ProfileId,
    key: K,
  ): Promise<Loaded<ProfileDocs[K]>> {
    return this.loadDoc(file, key, checkProfile(key), () =>
      defaultProfileDoc(profileId, key, this.now()),
    );
  }

  /**
   * Reads a document, falling back to its default. A broken file is moved aside, not lost.
   * Call only inside serial() for that file.
   */
  private async loadDoc<T>(
    file: string,
    key: GlobalDocKey | ProfileDocKey,
    check: (doc: Record<string, unknown>) => boolean,
    fallback: () => T,
  ): Promise<Loaded<T>> {
    const useDefault = (): Loaded<T> => ({ doc: fallback(), fromDefault: true });
    let raw: unknown;
    try {
      raw = await readJson(file);
    } catch (error) {
      if (error instanceof SyntaxError) {
        await this.quarantine(file, 'it is not valid JSON');
        return useDefault();
      }
      throw error;
    }
    if (raw === undefined) return useDefault();

    const parsed = parseDoc<T>(key, raw, file, check);
    if (parsed.ok) return { doc: parsed.doc, fromDefault: false };
    await this.quarantine(file, parsed.reason);
    return useDefault();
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
