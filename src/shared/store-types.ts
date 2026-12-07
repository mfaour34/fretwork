// The documents the store keeps on disk, and their defaults.
// Every document carries `schemaVersion` so later milestones can migrate old files.

import type { ChordProgress, InputProfile, PairProgress } from './model';

export const SCHEMA_VERSION = 1;

/** Two fixed players. Each has a folder: <userData>/profiles/<id>/. */
export const PROFILE_IDS = ['p1', 'p2'] as const;
export type ProfileId = (typeof PROFILE_IDS)[number];

export function isProfileId(value: unknown): value is ProfileId {
  return typeof value === 'string' && (PROFILE_IDS as readonly string[]).includes(value);
}

export interface Versioned {
  schemaVersion: number;
}

/** <userData>/settings.json: app-wide settings for this PC. */
export interface SettingsDoc extends Versioned {
  activeProfileId: ProfileId;
}

/** <userData>/devices.json: inputs set up on this PC (filled in by M2). */
export interface DevicesDoc extends Versioned {
  selectedDeviceId: string | null;
  inputs: InputProfile[];
}

/** <userData>/profiles/<id>/profile.json */
export interface ProfileDoc extends Versioned {
  id: ProfileId;
  name: string;
  createdAt: string;
}

/** <userData>/profiles/<id>/progress/chords.json (filled in by M3). */
export interface ChordProgressDoc extends Versioned {
  chords: ChordProgress[];
  /** One-minute changes per pair. Missing in files written before M3. */
  pairs?: PairProgress[];
  /** Songs played (written from M4 on): today's plan rotates past them. */
  songs?: SongPlay[];
}

/** A song the player has played. */
export interface SongPlay {
  id: string;
  /** ISO time. */
  lastPlayedAt: string;
  /** Played to the end. */
  completed?: boolean;
  /** Best score (0-100, notes played right) in any practice of it (M4). */
  bestScore?: number;
  /** The latest score (M4). */
  lastScore?: number;
  /** Times practised (M4). */
  plays?: number;
  /** The song's title when it was last played, for lists (M4). */
  title?: string;
}

/** Documents shared by both players on this PC. */
export interface GlobalDocs {
  settings: SettingsDoc;
  devices: DevicesDoc;
}

/** Documents kept per player. */
export interface ProfileDocs {
  profile: ProfileDoc;
  chordProgress: ChordProgressDoc;
}

export type GlobalDocKey = keyof GlobalDocs;
export type ProfileDocKey = keyof ProfileDocs;

export const GLOBAL_DOC_KEYS: readonly GlobalDocKey[] = ['settings', 'devices'];
export const PROFILE_DOC_KEYS: readonly ProfileDocKey[] = ['profile', 'chordProgress'];

export function isGlobalDocKey(value: unknown): value is GlobalDocKey {
  return typeof value === 'string' && (GLOBAL_DOC_KEYS as readonly string[]).includes(value);
}

export function isProfileDocKey(value: unknown): value is ProfileDocKey {
  return typeof value === 'string' && (PROFILE_DOC_KEYS as readonly string[]).includes(value);
}

export function profileName(id: ProfileId): string {
  return id === 'p1' ? 'Player 1' : 'Player 2';
}

export function otherProfileId(id: ProfileId): ProfileId {
  return id === 'p1' ? 'p2' : 'p1';
}
