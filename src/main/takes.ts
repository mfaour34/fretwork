// The hidden "Record test takes" screen saves labelled WAVs and a manifest here:
// <userData>/test-takes/<session>/ . The chord detection harness reads these folders
// (FRETWORK_FIXTURES_DIR). No Electron imports, so it is unit-tested in Node.

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './store/atomic';

export const TAKES_DIR = 'test-takes';
const SESSION = /^[0-9A-Za-z_-]{1,64}$/;
const WAV_FILE = /^[0-9A-Za-z_.-]{1,96}\.wav$/;
/** A take is at most a couple of minutes of 48 kHz float audio. */
const MAX_WAV_BYTES = 64 * 1024 * 1024;

export class TakesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TakesError';
  }
}

function sessionDir(root: string, session: unknown): string {
  if (typeof session !== 'string' || !SESSION.test(session))
    throw new TakesError(`Bad session name: ${JSON.stringify(session)}`);
  return join(root, TAKES_DIR, session);
}

/** The folder for a session (created), as a path to show the player. */
export async function takesFolder(root: string, session: unknown): Promise<string> {
  const dir = sessionDir(root, session);
  await mkdir(dir, { recursive: true });
  return dir;
}

export async function saveTakeWav(
  root: string,
  session: unknown,
  file: unknown,
  data: unknown,
): Promise<string> {
  const dir = sessionDir(root, session);
  if (typeof file !== 'string' || !WAV_FILE.test(file) || file.includes('..'))
    throw new TakesError(`Bad file name: ${JSON.stringify(file)}`);
  if (!(data instanceof Uint8Array) || data.byteLength < 44 || data.byteLength > MAX_WAV_BYTES)
    throw new TakesError('Bad WAV data');
  const head = Buffer.from(data.buffer, data.byteOffset, 12).toString('ascii');
  if (!head.startsWith('RIFF') || !head.endsWith('WAVE')) throw new TakesError('Not a WAV file');
  await mkdir(dir, { recursive: true });
  const path = join(dir, file);
  await writeFile(path, data);
  return path;
}

export async function saveTakesManifest(
  root: string,
  session: unknown,
  manifest: unknown,
): Promise<string> {
  const dir = sessionDir(root, session);
  if (
    typeof manifest !== 'object' ||
    manifest === null ||
    !Array.isArray((manifest as { takes?: unknown }).takes)
  )
    throw new TakesError('Bad manifest');
  await mkdir(dir, { recursive: true });
  const path = join(dir, 'manifest.json');
  await writeJsonAtomic(path, manifest);
  return path;
}
