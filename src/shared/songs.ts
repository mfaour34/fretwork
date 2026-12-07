// Imported songs (M4): Guitar Pro files the player picked, copied into their profile's
// songs folder. Shared by the main process (src/main/songs.ts), the preload and the
// renderer (src/renderer/src/songs/).

/** File types the import dialog offers. */
export const SONG_EXTENSIONS = ['gp3', 'gp4', 'gp5', 'gpx', 'gp'] as const;
export type SongExtension = (typeof SONG_EXTENSIONS)[number];

export function isSongExtension(value: unknown): value is SongExtension {
  return typeof value === 'string' && (SONG_EXTENSIONS as readonly string[]).includes(value);
}

/** "imp-<base36 time>-<8 hex>": safe as a file name and in a URL hash. */
export const IMPORTED_SONG_ID = /^imp-[0-9a-z]{4,12}-[0-9a-f]{8}$/;

export function isImportedSongId(value: unknown): value is string {
  return typeof value === 'string' && IMPORTED_SONG_ID.test(value);
}

/** An imported song in the player's songs folder. */
export interface ImportedSongMeta {
  id: string;
  /** The file name the player picked ("Wonderwall.gp5"). */
  fileName: string;
  /** Lower-case extension without the dot. */
  ext: SongExtension;
  /** ISO time of the import. */
  importedAt: string;
  /** Size in bytes. */
  size: number;
}

/**
 * The result of songs.import(). Never throws for the player's mistakes: a cancelled dialog
 * or a bad file comes back as one plain sentence.
 */
export type ImportSongResult =
  | { ok: true; song: ImportedSongMeta }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; error: string };
