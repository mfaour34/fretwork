// Defaults, shape checks and migrations for every store document.
// The checks are deliberately light: enough to catch a corrupt or foreign file,
// not a full schema language.

import type { InputProfile } from '../../shared/model';
import {
  type GlobalDocKey,
  type GlobalDocs,
  type ProfileDocKey,
  type ProfileDocs,
  type ProfileId,
  SCHEMA_VERSION,
  isProfileId,
  profileName,
} from '../../shared/store-types';

type Check = (doc: Record<string, unknown>) => boolean;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const INPUT_KINDS = ['usb-amp', 'mic'];
const OUTPUTS = ['headphones', 'speakers'];
const INPUT_NUMBERS = [
  'sampleRate',
  'channels',
  'latencyMs',
  'jitterMs',
  'noiseFloorDb',
  'clarityGate',
  'timingWindowMs',
] as const;

export function isInputProfile(value: unknown): value is InputProfile {
  return (
    isRecord(value) &&
    typeof value.deviceId === 'string' &&
    typeof value.label === 'string' &&
    INPUT_KINDS.includes(value.kind as string) &&
    OUTPUTS.includes(value.output as string) &&
    INPUT_NUMBERS.every((k) => typeof value[k] === 'number' && Number.isFinite(value[k]))
  );
}

const globalChecks: Record<GlobalDocKey, Check> = {
  settings: (d) => isProfileId(d.activeProfileId),
  devices: (d) =>
    (d.selectedDeviceId === null || typeof d.selectedDeviceId === 'string') &&
    Array.isArray(d.inputs) &&
    d.inputs.every(isInputProfile),
};

const profileChecks: Record<ProfileDocKey, Check> = {
  profile: (d) =>
    isProfileId(d.id) && typeof d.name === 'string' && typeof d.createdAt === 'string',
  chordProgress: (d) =>
    Array.isArray(d.chords) &&
    d.chords.every(
      (c) =>
        isRecord(c) &&
        typeof c.name === 'string' &&
        typeof c.bestPerMinute === 'number' &&
        typeof c.cleanRate === 'number',
    ) &&
    (d.pairs === undefined ||
      (Array.isArray(d.pairs) &&
        d.pairs.every(
          (p) =>
            isRecord(p) &&
            typeof p.a === 'string' &&
            typeof p.b === 'string' &&
            typeof p.best === 'number' &&
            Array.isArray(p.tries) &&
            p.tries.every((t) => typeof t === 'number'),
        ))) &&
    (d.songs === undefined ||
      (Array.isArray(d.songs) &&
        d.songs.every(
          (s) =>
            isRecord(s) &&
            typeof s.id === 'string' &&
            typeof s.lastPlayedAt === 'string' &&
            (s.bestScore === undefined || typeof s.bestScore === 'number'),
        ))) &&
    // M5: practice minutes per day and chord bests per day (both optional).
    (d.practice === undefined ||
      (Array.isArray(d.practice) &&
        d.practice.every(
          (p) =>
            isRecord(p) &&
            typeof p.day === 'string' &&
            isRecord(p.seconds) &&
            Object.values(p.seconds).every((v) => typeof v === 'number' && Number.isFinite(v)),
        ))) &&
    (d.chordBests === undefined ||
      (Array.isArray(d.chordBests) &&
        d.chordBests.every(
          (b) =>
            isRecord(b) &&
            typeof b.day === 'string' &&
            typeof b.chord === 'string' &&
            typeof b.best === 'number',
        ))),
};

export function defaultGlobalDoc<K extends GlobalDocKey>(key: K): GlobalDocs[K] {
  const defaults: GlobalDocs = {
    settings: { schemaVersion: SCHEMA_VERSION, activeProfileId: 'p1' },
    devices: { schemaVersion: SCHEMA_VERSION, selectedDeviceId: null, inputs: [] },
  };
  return defaults[key];
}

export function defaultProfileDoc<K extends ProfileDocKey>(
  profileId: ProfileId,
  key: K,
  now: Date = new Date(),
): ProfileDocs[K] {
  const defaults: ProfileDocs = {
    profile: {
      schemaVersion: SCHEMA_VERSION,
      id: profileId,
      name: profileName(profileId),
      createdAt: now.toISOString(),
    },
    chordProgress: { schemaVersion: SCHEMA_VERSION, chords: [] },
  };
  return defaults[key];
}

/**
 * Migrations from version n to n + 1, by document key. Version 1 is the first, so the
 * table is empty. When a document's shape changes, bump SCHEMA_VERSION and add a step.
 */
type Migration = (doc: Record<string, unknown>) => Record<string, unknown>;
const migrations: Partial<Record<GlobalDocKey | ProfileDocKey, Record<number, Migration>>> = {};

export class NewerSchemaError extends Error {
  constructor(file: string, version: number) {
    super(
      `${file} was written by a newer version of Fretwork (schema ${version}, this app knows ${SCHEMA_VERSION}). Update the app to open it.`,
    );
    this.name = 'NewerSchemaError';
  }
}

export type Parsed<T> = { ok: true; doc: T } | { ok: false; reason: string };

/** Checks a raw JSON value, migrating older versions up to SCHEMA_VERSION. */
export function parseDoc<T>(
  key: GlobalDocKey | ProfileDocKey,
  raw: unknown,
  file: string,
  check: Check,
): Parsed<T> {
  if (!isRecord(raw)) return { ok: false, reason: 'not a JSON object' };
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, reason: 'missing or bad schemaVersion' };
  }
  if (version > SCHEMA_VERSION) throw new NewerSchemaError(file, version);

  let doc = raw;
  for (let v = version; v < SCHEMA_VERSION; v++) {
    const step = migrations[key]?.[v];
    if (!step) return { ok: false, reason: `no migration from schema ${v}` };
    doc = { ...step(doc), schemaVersion: v + 1 };
  }
  if (!check(doc)) return { ok: false, reason: 'unexpected shape' };
  return { ok: true, doc: doc as T };
}

export function checkGlobal(key: GlobalDocKey): Check {
  return globalChecks[key];
}

export function checkProfile(key: ProfileDocKey): Check {
  return profileChecks[key];
}

/** A document sent in for writing must already be at the current version and well formed. */
export function isWritable(doc: unknown, check: Check): doc is Record<string, unknown> {
  return isRecord(doc) && doc.schemaVersion === SCHEMA_VERSION && check(doc);
}
