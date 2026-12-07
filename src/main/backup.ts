// Profile backups (M5): one player's folder, <userData>/profiles/<id>/, saved as a .zip
// and restored from one. No Electron imports: the file dialogs come in through
// BackupDialogs (backup-dialogs.ts in the app, fakes in tests).
//
// Why one player, not both: each player has their own PC, so a backup moves one person's
// progress (to a new PC, or back after a mistake). Settings and devices.json stay out:
// they describe this PC's inputs and calibration, which don't carry over.
//
// The archive:
//   fretwork-backup.json    manifest: format, formatVersion, schemaVersion, app version,
//                           createdAt, the player's id and name, and every file with its size
//   profile/profile.json    the player's folder, as it is on disk
//   profile/progress/chords.json, profile/songs/..., and anything else in the folder
//
// Restoring checks everything before it changes anything: the zip's structure (backup-zip.ts),
// size limits, that every name is a safe relative path inside profile/ (no "..", absolute
// paths, drive letters, backslashes, reserved Windows names or case-only duplicates), that the
// manifest lists exactly the files present, and that the store's documents parse at a schema
// this app knows. The files are unpacked into a staging folder next to the store; then the
// current folder is moved to <userData>/backups/replaced/<id>-<time>/ (never deleted) and the
// staging folder is renamed into its place. If that last rename fails, the old folder is
// moved back.

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { BackupExportResult, BackupImportResult } from '../shared/backup';
import {
  type ProfileDocKey,
  type ProfileId,
  SCHEMA_VERSION,
  isProfileId,
} from '../shared/store-types';
import {
  type ZipEntry,
  type ZipLimits,
  ZipError,
  extractEntry,
  readZipEntries,
  writeZip,
} from './backup-zip';
import { isNotFound, tempPathFor } from './store/atomic';
import { NewerSchemaError, checkProfile, parseDoc } from './store/schema';

export const BACKUP_FORMAT = 'fretwork-profile-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const MANIFEST_NAME = 'fretwork-backup.json';
const PROFILE_PREFIX = 'profile/';
/** <userData>/backups/: staging folders and the folders replaced by a restore. */
export const BACKUPS_DIR = 'backups';
export const REPLACED_DIR = 'replaced';

export interface BackupLimits extends ZipLimits {
  maxArchiveBytes: number;
}

export const DEFAULT_LIMITS: BackupLimits = {
  maxArchiveBytes: 256 * 1024 * 1024,
  maxEntries: 5000,
  maxEntryBytes: 64 * 1024 * 1024,
  maxTotalBytes: 512 * 1024 * 1024,
};

/** The store documents inside a player's folder, by path (see PROFILE_FILES in store.ts). */
const KNOWN_DOCS: Record<string, ProfileDocKey> = {
  'profile.json': 'profile',
  'progress/chords.json': 'chordProgress',
};

const MAX_PATH_LENGTH = 200;
const MAX_DEPTH = 8;
const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
// eslint-disable-next-line no-control-regex -- control characters are what this refuses
const BAD_CHARS = /[<>:"\\|?*\u0000-\u001f\u007f]/;
/** Leftovers of an interrupted atomic write (store/atomic.ts). */
const TEMP_FILE = /^\..+\.[0-9a-f]+\.tmp$/;

export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

const MESSAGES = {
  notBackup: 'This file is not a Fretwork backup, or it is damaged.',
  newer: 'This backup was made by a newer version of Fretwork. Install that version to restore it.',
  tooBig: 'This file is too big to be a Fretwork backup.',
  tooBigToSave: "This player's folder is too big to back up.",
  unsafe: 'This backup has a file in an unsafe place, so nothing was restored.',
  noProfile: "This backup is missing the player's details, so nothing was restored.",
  cantRead: 'Could not open that file. Check that it is still there and try again.',
  cantSave: 'Could not save the backup there. Try another folder.',
  cantSwap: "Could not replace the player's data. Close other programs using it and try again.",
  noSource: "Could not find this player's details to back up.",
} as const;

interface ManifestFile {
  path: string;
  size: number;
}

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  app: 'Fretwork';
  appVersion: string;
  createdAt: string;
  schemaVersion: number;
  profile: { id: ProfileId; name: string };
  files: ManifestFile[];
}

export interface ExportOptions {
  appVersion: string;
  now?: () => Date;
  limits?: BackupLimits;
}

export interface ImportOptions {
  now?: () => Date;
  limits?: BackupLimits;
}

export interface ImportSummary {
  profileId: ProfileId;
  profileName: string;
  backupCreatedAt: string;
  previousFolder: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string {
  return isRecord(error) && 'code' in error ? String(error.code) : '';
}

function stampOf(now: Date): string {
  return `${now.toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}`;
}

function profileDir(root: string, profileId: ProfileId): string {
  return join(root, 'profiles', profileId);
}

/**
 * Checks a path inside the player's folder ('/' separated) and returns its parts.
 * Refuses anything that could land outside the folder or alias another file on Windows.
 */
export function safeRelativePath(path: string): string[] {
  const parts = path.split('/');
  if (
    path.length === 0 ||
    path.length > MAX_PATH_LENGTH ||
    parts.length > MAX_DEPTH ||
    BAD_CHARS.test(path) ||
    parts.some(
      (part) =>
        part === '' ||
        part === '.' ||
        part === '..' ||
        part.endsWith('.') ||
        part.endsWith(' ') ||
        RESERVED_NAME.test(part),
    )
  ) {
    throw new BackupError(MESSAGES.unsafe);
  }
  return parts;
}

/** Resolves a checked relative path under `base`, and makes sure it stays there. */
function inside(base: string, parts: string[]): string {
  const target = resolve(base, ...parts);
  if (!target.startsWith(resolve(base) + sep)) throw new BackupError(MESSAGES.unsafe);
  return target;
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  // Windows can lock a folder for a moment (antivirus, indexer, Explorer window).
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      if (attempt >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(errorCode(error))) throw error;
      await new Promise((r) => setTimeout(r, 25 * attempt));
    }
  }
}

async function writeFileSynced(file: string, data: Uint8Array): Promise<void> {
  const handle = await open(file, 'wx');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** Every regular file in the folder, as '/' separated relative paths, sorted. */
async function listFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(current: string): Promise<void> {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && !TEMP_FILE.test(entry.name)) {
        found.push(relative(dir, full).split(sep).join('/'));
      }
      // Symlinks and other special files are skipped: the app never makes them.
    }
  }
  await walk(dir);
  return found.sort();
}

function parseKnownDoc(key: ProfileDocKey, raw: unknown, path: string): Record<string, unknown> {
  try {
    const parsed = parseDoc<Record<string, unknown>>(key, raw, path, checkProfile(key));
    if (!parsed.ok) throw new BackupError(MESSAGES.notBackup);
    return parsed.doc;
  } catch (error) {
    if (error instanceof NewerSchemaError) throw new BackupError(MESSAGES.newer);
    throw error;
  }
}

function parseJson(data: Buffer): unknown {
  try {
    return JSON.parse(data.toString('utf8')) as unknown;
  } catch {
    throw new BackupError(MESSAGES.notBackup);
  }
}

/** Saves one player's folder as a zip at `destination` (written atomically). */
export async function exportProfile(
  root: string,
  profileId: ProfileId,
  destination: string,
  options: ExportOptions,
): Promise<BackupManifest> {
  if (!isProfileId(profileId)) throw new BackupError(MESSAGES.noSource);
  const limits = options.limits ?? DEFAULT_LIMITS;
  const now = (options.now ?? (() => new Date()))();
  const dir = profileDir(root, profileId);

  let paths: string[];
  try {
    paths = await listFiles(dir);
  } catch (error) {
    if (isNotFound(error)) throw new BackupError(MESSAGES.noSource);
    throw error;
  }
  if (!paths.includes('profile.json')) throw new BackupError(MESSAGES.noSource);
  if (paths.length + 1 > limits.maxEntries) throw new BackupError(MESSAGES.tooBigToSave);

  const files: { path: string; data: Buffer; modified: Date }[] = [];
  let total = 0;
  for (const path of paths) {
    safeRelativePath(path);
    const full = join(dir, ...path.split('/'));
    const info = await stat(full);
    if (info.size > limits.maxEntryBytes) throw new BackupError(MESSAGES.tooBigToSave);
    total += info.size;
    if (total > limits.maxTotalBytes) throw new BackupError(MESSAGES.tooBigToSave);
    files.push({ path, data: await readFile(full), modified: info.mtime });
  }

  const profileFile = files.find((f) => f.path === 'profile.json');
  let profile: Record<string, unknown>;
  try {
    profile = parseKnownDoc('profile', parseJson(profileFile!.data), 'profile.json');
  } catch {
    throw new BackupError(MESSAGES.noSource);
  }

  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    app: 'Fretwork',
    appVersion: options.appVersion,
    createdAt: now.toISOString(),
    schemaVersion: SCHEMA_VERSION,
    profile: { id: profileId, name: String(profile.name) },
    files: files.map((f) => ({ path: f.path, size: f.data.length })),
  };
  const zip = writeZip(
    [
      { name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8') },
      ...files.map((f) => ({ name: PROFILE_PREFIX + f.path, data: f.data, modified: f.modified })),
    ],
    now,
  );
  if (zip.length > limits.maxArchiveBytes) throw new BackupError(MESSAGES.tooBigToSave);

  const temp = tempPathFor(destination);
  try {
    await mkdir(dirname(destination), { recursive: true });
    await writeFileSynced(temp, zip);
    await renameWithRetry(temp, destination);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    if (error instanceof BackupError) throw error;
    throw new BackupError(MESSAGES.cantSave);
  }
  return manifest;
}

function checkManifest(raw: unknown): BackupManifest {
  if (!isRecord(raw) || raw.format !== BACKUP_FORMAT) throw new BackupError(MESSAGES.notBackup);
  const { formatVersion, schemaVersion, profile, files, createdAt } = raw;
  if (
    typeof formatVersion !== 'number' ||
    !Number.isInteger(formatVersion) ||
    formatVersion < 1 ||
    typeof schemaVersion !== 'number' ||
    !Number.isInteger(schemaVersion) ||
    schemaVersion < 1
  ) {
    throw new BackupError(MESSAGES.notBackup);
  }
  if (formatVersion > BACKUP_FORMAT_VERSION || schemaVersion > SCHEMA_VERSION) {
    throw new BackupError(MESSAGES.newer);
  }
  if (
    typeof createdAt !== 'string' ||
    !isRecord(profile) ||
    !isProfileId(profile.id) ||
    typeof profile.name !== 'string' ||
    !Array.isArray(files) ||
    !files.every(
      (f) =>
        isRecord(f) &&
        typeof f.path === 'string' &&
        typeof f.size === 'number' &&
        Number.isInteger(f.size) &&
        f.size >= 0,
    )
  ) {
    throw new BackupError(MESSAGES.notBackup);
  }
  return raw as unknown as BackupManifest;
}

/**
 * Restores a backup into player `targetId`'s folder. The backup may come from either
 * player; profile.json's id is set to the target. Nothing changes unless every check passes.
 */
export async function importProfile(
  root: string,
  archive: string,
  targetId: ProfileId,
  options: ImportOptions = {},
): Promise<ImportSummary> {
  if (!isProfileId(targetId)) throw new BackupError(MESSAGES.notBackup);
  const limits = options.limits ?? DEFAULT_LIMITS;
  const now = (options.now ?? (() => new Date()))();

  let zip: Buffer;
  try {
    const info = await stat(archive);
    if (!info.isFile()) throw new BackupError(MESSAGES.notBackup);
    if (info.size > limits.maxArchiveBytes) throw new BackupError(MESSAGES.tooBig);
    zip = await readFile(archive);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(MESSAGES.cantRead);
  }
  if (zip.length > limits.maxArchiveBytes) throw new BackupError(MESSAGES.tooBig);

  let entries: ZipEntry[];
  try {
    entries = readZipEntries(zip, limits);
  } catch (error) {
    if (error instanceof ZipError) {
      throw new BackupError(
        /too big|Too many/i.test(error.message) ? MESSAGES.tooBig : MESSAGES.notBackup,
      );
    }
    throw error;
  }

  // Names first: every entry is the manifest or a safe path under profile/.
  const seen = new Set<string>();
  const filePaths = new Set<string>();
  const folderPaths = new Set<string>();
  const files: { path: string; parts: string[]; entry: ZipEntry }[] = [];
  let manifestEntry: ZipEntry | undefined;
  for (const entry of entries) {
    const key = entry.name.toLowerCase();
    if (seen.has(key)) throw new BackupError(MESSAGES.unsafe);
    seen.add(key);
    if (entry.name === MANIFEST_NAME) {
      manifestEntry = entry;
      continue;
    }
    if (!entry.name.startsWith(PROFILE_PREFIX)) throw new BackupError(MESSAGES.unsafe);
    const rest = entry.name.slice(PROFILE_PREFIX.length);
    if (entry.isDirectory) {
      if (rest !== '') folderPaths.add(safeRelativePath(rest.slice(0, -1)).join('/').toLowerCase());
      continue;
    }
    const parts = safeRelativePath(rest);
    files.push({ path: rest, parts, entry });
    filePaths.add(rest.toLowerCase());
  }
  // A file can't also be a folder that holds other files.
  for (const { parts } of files) {
    for (let i = 1; i < parts.length; i++) {
      if (filePaths.has(parts.slice(0, i).join('/').toLowerCase())) {
        throw new BackupError(MESSAGES.unsafe);
      }
    }
  }
  for (const folder of folderPaths) {
    if (filePaths.has(folder)) throw new BackupError(MESSAGES.unsafe);
  }

  if (!manifestEntry) throw new BackupError(MESSAGES.notBackup);
  const manifest = checkManifest(parseJson(extractOrFail(zip, manifestEntry)));
  const listed = new Map(manifest.files.map((f) => [f.path, f.size]));
  if (listed.size !== manifest.files.length || listed.size !== files.length) {
    throw new BackupError(MESSAGES.notBackup);
  }
  for (const { path, entry } of files) {
    if (listed.get(path) !== entry.size) throw new BackupError(MESSAGES.notBackup);
  }
  if (!files.some((f) => f.path === 'profile.json')) throw new BackupError(MESSAGES.noProfile);

  // Unpack into a staging folder on the same drive, so the final step is a rename.
  const backups = join(root, BACKUPS_DIR);
  const stamp = stampOf(now);
  const staging = join(backups, `.restore-${targetId}-${stamp}`);
  let profileName = manifest.profile.name;
  try {
    await mkdir(staging, { recursive: true });
    for (const { path, parts, entry } of files) {
      let data = extractOrFail(zip, entry);
      const known = KNOWN_DOCS[path];
      if (known) {
        const doc = parseKnownDoc(known, parseJson(data), path);
        if (known === 'profile') {
          profileName = String(doc.name);
          const raw = parseJson(data) as Record<string, unknown>;
          if (raw.id !== targetId) {
            data = Buffer.from(JSON.stringify({ ...raw, id: targetId }, null, 2) + '\n', 'utf8');
          }
        }
      } else if (path.toLowerCase().endsWith('.json')) {
        parseJson(data);
      }
      const target = inside(staging, parts);
      await mkdir(dirname(target), { recursive: true });
      await writeFileSynced(target, data);
    }
  } catch (error) {
    // Only the staging folder this call made is removed; the player's data is untouched.
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }

  // Swap: move the current folder aside, then the restored one into place.
  const current = profileDir(root, targetId);
  let previousFolder: string | null = join(backups, REPLACED_DIR, `${targetId}-${stamp}`);
  try {
    await mkdir(dirname(previousFolder), { recursive: true });
    await mkdir(dirname(current), { recursive: true });
    try {
      await lstat(current);
    } catch (error) {
      if (!isNotFound(error)) throw error;
      previousFolder = null;
    }
    if (previousFolder) await renameWithRetry(current, previousFolder);
  } catch {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw new BackupError(MESSAGES.cantSwap);
  }
  try {
    await renameWithRetry(staging, current);
  } catch {
    if (previousFolder) await renameWithRetry(previousFolder, current).catch(() => undefined);
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw new BackupError(MESSAGES.cantSwap);
  }

  return {
    profileId: targetId,
    profileName,
    backupCreatedAt: manifest.createdAt,
    previousFolder,
  };
}

function extractOrFail(zip: Buffer, entry: ZipEntry): Buffer {
  try {
    return extractEntry(zip, entry);
  } catch (error) {
    if (error instanceof ZipError) throw new BackupError(MESSAGES.notBackup);
    throw error;
  }
}

/** The file dialogs, injected so the logic runs without Electron. null = cancelled. */
export interface BackupDialogs {
  chooseExportPath(suggestedName: string): Promise<string | null>;
  chooseImportPath(): Promise<string | null>;
}

/** A file name for the save dialog: "Fretwork backup - Sam - 2026-12-07.zip". */
export function suggestedBackupName(profileName: string, now: Date): string {
  const name = profileName
    // eslint-disable-next-line no-control-regex -- control characters are what this strips
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 40);
  const day = now.toISOString().slice(0, 10);
  return `Fretwork backup - ${name || 'player'} - ${day}.zip`;
}

async function readProfileName(root: string, profileId: ProfileId): Promise<string> {
  try {
    const raw = JSON.parse(
      await readFile(join(profileDir(root, profileId), 'profile.json'), 'utf8'),
    ) as unknown;
    return isRecord(raw) && typeof raw.name === 'string' ? raw.name : profileId;
  } catch {
    return profileId;
  }
}

/** backup.export: asks where to save, then saves. BackupErrors become a 'failed' result. */
export async function runBackupExport(
  root: string,
  profileId: ProfileId,
  dialogs: BackupDialogs,
  options: ExportOptions,
): Promise<BackupExportResult> {
  const now = (options.now ?? (() => new Date()))();
  const path = await dialogs.chooseExportPath(
    suggestedBackupName(await readProfileName(root, profileId), now),
  );
  if (!path) return { status: 'cancelled' };
  try {
    await exportProfile(root, profileId, path, { ...options, now: () => now });
    return { status: 'saved', path };
  } catch (error) {
    if (error instanceof BackupError) return { status: 'failed', message: error.message };
    throw error;
  }
}

/**
 * backup.import: asks for a file, then restores it over `profileId`. After 'restored' the
 * renderer should reload its data (simplest: window.location.reload()), because screens
 * hold the old progress in memory. Don't call this while a practice session is saving.
 */
export async function runBackupImport(
  root: string,
  profileId: ProfileId,
  dialogs: BackupDialogs,
  options: ImportOptions = {},
): Promise<BackupImportResult> {
  const path = await dialogs.chooseImportPath();
  if (!path) return { status: 'cancelled' };
  try {
    const summary = await importProfile(root, path, profileId, options);
    return { status: 'restored', ...summary };
  } catch (error) {
    if (error instanceof BackupError) return { status: 'failed', message: error.message };
    throw error;
  }
}

/** Used when no dialogs are wired in (unit tests of the IPC table). */
export const NO_BACKUP_DIALOGS: BackupDialogs = {
  chooseExportPath: () => Promise.resolve(null),
  chooseImportPath: () => Promise.resolve(null),
};
