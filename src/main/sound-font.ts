// The SoundFont for alphaTab's synths (the backing band and the Listen guitar): GeneralUser
// GS 2.0.3 (resources/soundfont/, 32 MB). It is too big to inline into the page's bundle,
// and the page's content security policy allows no fetch, so the main process reads it and
// hands the bytes over IPC (audio.soundFont()). Packaged, electron-builder puts it in
// <resources>/soundfont/ (extraResources); in dev and the e2e runs it is read from the repo.
// If it can't be read, the renderer falls back to the small bundled sonivox.sf2.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const SOUND_FONT_FILE = 'GeneralUser-GS.sf2';

/** Where the SoundFont is: in the app's resources when packaged, else in the repo. */
export function soundFontPath(packaged: boolean, resourcesPath: string, appPath: string): string {
  return packaged
    ? join(resourcesPath, 'soundfont', SOUND_FONT_FILE)
    : join(appPath, 'resources', 'soundfont', SOUND_FONT_FILE);
}

/** A loader that reads the file once; null (and a warning) if it can't be read. */
export function soundFontLoader(path: string): () => Promise<Uint8Array | null> {
  let bytes: Promise<Uint8Array | null> | null = null;
  return () => {
    bytes ??= readFile(path).then(
      (b) => new Uint8Array(b.buffer, b.byteOffset, b.byteLength),
      (e: unknown) => {
        console.warn(`[sound-font] could not read ${path}; using the bundled one`, e);
        bytes = null; // try again next time
        return null;
      },
    );
    return bytes;
  };
}
