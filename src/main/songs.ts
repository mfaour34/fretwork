// Imported songs (M4): the player picks a Guitar Pro file; it is copied into
//   <userData>/profiles/<player>/songs/<id>.<ext>   (the file, byte for byte)
//   <userData>/profiles/<player>/songs/<id>.json    (ImportedSongMeta)
// The copy is atomic (temp file, flush, rename), so a crash never leaves half a song.
// No Electron imports: the file dialog is passed in, so this is unit-tested in Node.
// The renderer parses the bytes with alphaTab; this side only checks the file looks like a
// Guitar Pro file. Mistakes come back as one plain sentence, never a crash.

import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import {
  type ImportSongResult,
  type ImportedSongMeta,
  SONG_EXTENSIONS,
  type SongExtension,
  isImportedSongId,
  isSongExtension,
} from '../shared/songs';
import { isProfileId } from '../shared/store-types';
import { isNotFound, readJson, tempPathFor, writeJsonAtomic } from './store/atomic';

export const SONGS_DIR = 'songs';
/** Guitar Pro files are small; a real song is well under 1 MB. */
export const MAX_SONG_BYTES = 20 * 1024 * 1024;

export const SONG_MESSAGES = {
  notFound: "That file couldn't be opened: it may have been moved or deleted.",
  wrongType: 'That isn’t a Guitar Pro file: pick one ending in .gp, .gp5, .gpx, .gp4 or .gp3.',
  empty: 'That file is empty.',
  tooBig: 'That file is too big to be a Guitar Pro song.',
  // The same sentence as the renderer's bad file (songs/convert.ts 'bad-file').
  notGuitarPro: "This file couldn't be read: it may be damaged, or not a Guitar Pro file.",
  cantSave: "The song couldn't be saved, so check there is free space on the disk and try again.",
} as const;

export class SongsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SongsError';
  }
}

/** Opens the file dialog; resolves with the chosen path, or null when cancelled. */
export type PickSongFile = () => Promise<string | null>;

/** Filters for Electron's showOpenDialog. */
export const SONG_DIALOG_FILTERS = [{ name: 'Guitar Pro files', extensions: [...SONG_EXTENSIONS] }];

export function songsDir(root: string, profileId: unknown): string {
  if (!isProfileId(profileId)) throw new SongsError(`Bad player: ${JSON.stringify(profileId)}`);
  return join(root, 'profiles', profileId, SONGS_DIR);
}

function checkId(id: unknown): string {
  if (!isImportedSongId(id)) throw new SongsError(`Bad song id: ${JSON.stringify(id)}`);
  return id;
}

export function newSongId(now: number = Date.now()): string {
  return `imp-${now.toString(36)}-${randomBytes(4).toString('hex')}`;
}

/**
 * A quick look at the first bytes. GP3-GP5 start with a length byte and
 * "FICHIER GUITAR PRO"; GPX (GP6) with "BCFS" or "BCFZ"; .gp (GP7+) is a zip ("PK").
 * The extension isn't trusted: some sites save GP5 files as .gp.
 */
export function looksLikeGuitarPro(head: Uint8Array): boolean {
  const ascii = Buffer.from(head.buffer, head.byteOffset, Math.min(head.byteLength, 40)).toString(
    'latin1',
  );
  if (ascii.startsWith('PK\u0003\u0004')) return true;
  if (ascii.startsWith('BCFS') || ascii.startsWith('BCFZ')) return true;
  return ascii.slice(1).startsWith('FICHIER GUITAR PRO') || ascii.includes('FICHIER GUITAR');
}

function isMeta(value: unknown): value is ImportedSongMeta {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    isImportedSongId(v.id) &&
    typeof v.fileName === 'string' &&
    isSongExtension(v.ext) &&
    typeof v.importedAt === 'string' &&
    typeof v.size === 'number'
  );
}

async function writeBytesAtomic(file: string, data: Uint8Array): Promise<void> {
  const temp = tempPathFor(file);
  try {
    const handle = await open(temp, 'w');
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/**
 * Copies the file at `sourcePath` into the player's songs folder. Returns the new song, or
 * one plain sentence about what is wrong with the file.
 */
export async function importSongFile(
  root: string,
  profileId: unknown,
  sourcePath: string,
  now: Date = new Date(),
): Promise<ImportSongResult> {
  const dir = songsDir(root, profileId);
  const ext = extname(sourcePath).slice(1).toLowerCase();
  if (!isSongExtension(ext)) return { ok: false, error: SONG_MESSAGES.wrongType };

  let bytes: Uint8Array;
  try {
    const info = await stat(sourcePath);
    if (!info.isFile()) return { ok: false, error: SONG_MESSAGES.notFound };
    if (info.size > MAX_SONG_BYTES) return { ok: false, error: SONG_MESSAGES.tooBig };
    bytes = new Uint8Array(await readFile(sourcePath));
  } catch {
    return { ok: false, error: SONG_MESSAGES.notFound };
  }
  if (bytes.byteLength === 0) return { ok: false, error: SONG_MESSAGES.empty };
  if (!looksLikeGuitarPro(bytes.subarray(0, 64)))
    return { ok: false, error: SONG_MESSAGES.notGuitarPro };

  const song: ImportedSongMeta = {
    id: newSongId(now.getTime()),
    fileName: basename(sourcePath).slice(0, 200),
    ext: ext as SongExtension,
    importedAt: now.toISOString(),
    size: bytes.byteLength,
  };
  try {
    await mkdir(dir, { recursive: true });
    await writeBytesAtomic(join(dir, `${song.id}.${song.ext}`), bytes);
    // The meta file is written last: a song is listed only once its bytes are in place.
    await writeJsonAtomic(join(dir, `${song.id}.json`), song);
  } catch {
    await unlink(join(dir, `${song.id}.${song.ext}`)).catch(() => undefined);
    return { ok: false, error: SONG_MESSAGES.cantSave };
  }
  return { ok: true, song };
}

/** Runs the dialog, then importSongFile. */
export async function importSong(
  root: string,
  profileId: unknown,
  pick: PickSongFile,
): Promise<ImportSongResult> {
  songsDir(root, profileId); // check the player before opening a dialog
  const path = await pick();
  if (!path) return { ok: false, canceled: true };
  return importSongFile(root, profileId, path);
}

/** The player's imported songs, newest first. Broken or half-written entries are skipped. */
export async function listSongs(root: string, profileId: unknown): Promise<ImportedSongMeta[]> {
  const dir = songsDir(root, profileId);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (isNotFound(error)) return [];
    throw error;
  }
  const songs: ImportedSongMeta[] = [];
  for (const name of names) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    try {
      const meta = await readJson(join(dir, name));
      if (isMeta(meta) && name === `${meta.id}.json`) songs.push(meta);
    } catch {
      // A damaged meta file hides that one song; the rest still list.
    }
  }
  return songs.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

async function findMeta(dir: string, id: string): Promise<ImportedSongMeta | null> {
  try {
    const meta = await readJson(join(dir, `${id}.json`));
    return isMeta(meta) && meta.id === id ? meta : null;
  } catch {
    return null;
  }
}

/** The song file's bytes. */
export async function readSong(root: string, profileId: unknown, id: unknown): Promise<Uint8Array> {
  const dir = songsDir(root, profileId);
  const songId = checkId(id);
  const meta = await findMeta(dir, songId);
  if (!meta) throw new SongsError('That song is no longer in your songs folder.');
  try {
    return new Uint8Array(await readFile(join(dir, `${songId}.${meta.ext}`)));
  } catch {
    throw new SongsError('That song is no longer in your songs folder.');
  }
}

/** Removes the song (its file and its meta). Removing a song that isn't there is fine. */
export async function deleteSong(root: string, profileId: unknown, id: unknown): Promise<void> {
  const dir = songsDir(root, profileId);
  const songId = checkId(id);
  // The meta goes first, so a half-finished delete never lists a song without a file.
  await unlink(join(dir, `${songId}.json`)).catch((e: unknown) => {
    if (!isNotFound(e)) throw e;
  });
  for (const ext of SONG_EXTENSIONS) {
    await unlink(join(dir, `${songId}.${ext}`)).catch((e: unknown) => {
      if (!isNotFound(e)) throw e;
    });
  }
}
