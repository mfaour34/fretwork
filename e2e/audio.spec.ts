// Audio pipeline check with Chromium's fake audio input (a beep about once a second):
// device list, getUserMedia with speech processing off, the capture worklet and the
// detection worker in the built app, the level card and the Ready pill.
//
// Opt-in, because CI runners have no audio devices: FRETWORK_E2E_FAKE_AUDIO=1 npm run test:e2e

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test';
import { type StrumSpec, asInput, renderStrums } from '../src/test-utils/guitar-synth';

test.skip(!process.env.FRETWORK_E2E_FAKE_AUDIO, 'set FRETWORK_E2E_FAKE_AUDIO=1 to run');

const appDir = resolve(__dirname, '..');
let userData: string;

async function launch(captureFile?: string): Promise<ElectronApplication> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  return electron.launch({
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      ...(captureFile ? [`--use-file-for-fake-audio-capture=${captureFile}`] : []),
      appDir,
    ],
    env,
  });
}

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-e2e-audio-'));
});

test.afterEach(async () => {
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => undefined,
  );
});

test('the microphone path hears the fake input', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));

  await page.evaluate(() => (window.location.hash = '#/setup'));
  await page.getByRole('button', { name: /Microphone/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Strum all six strings');
  await expect(page.getByLabel('Step 2 of 3')).toBeVisible();
  // The fake input beeps: the worklet → worker → level path is alive.
  await expect(page.locator('.level-card__state')).toHaveText('Hearing your guitar', {
    timeout: 15_000,
  });
  await expect(page.getByText('Will you wear headphones?')).toBeVisible();

  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Play the thickest string on each click',
  );
  await expect(page.getByTestId('click-dots').locator('.click-dot')).toHaveCount(8);

  // A full run of clicks on the capture clock finishes with a result (the fake beeps are
  // not on the click, so usually a kind retry message).
  await page.getByRole('button', { name: 'Start the clicks' }).click();
  await expect(page.getByText('Listen: four clicks, then play')).toBeVisible();
  await expect(page.getByRole('button', { name: /Try again|Save and start/ })).toBeVisible({
    timeout: 20_000,
  });

  expect(errors).toEqual([]);
  await app.close();
});

test('a saved microphone opens at start and the pill says Ready', async () => {
  // Saved by name only: fake device ids differ per run, so the label fallback is used.
  await writeFile(
    join(userData, 'devices.json'),
    JSON.stringify({
      schemaVersion: 1,
      selectedDeviceId: 'old-id',
      inputs: [
        {
          deviceId: 'old-id',
          label: 'Fake Audio Input 1',
          kind: 'mic',
          sampleRate: 48000,
          channels: 1,
          latencyMs: 80,
          jitterMs: 10,
          noiseFloorDb: -70,
          clarityGate: 0.9,
          timingWindowMs: 120,
          output: 'headphones',
        },
      ],
    }),
  );
  const app = await launch();
  const page = await app.firstWindow();
  await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Mic', { timeout: 15_000 });
  await expect(page.getByTestId('ready-pill')).toHaveAttribute('data-hearing', 'true', {
    timeout: 15_000,
  });
  await app.close();
});

async function saveFakeMic(): Promise<void> {
  await writeFile(
    join(userData, 'devices.json'),
    JSON.stringify({
      schemaVersion: 1,
      selectedDeviceId: 'old-id',
      inputs: [
        {
          deviceId: 'old-id',
          label: 'Fake Audio Input 1',
          kind: 'mic',
          sampleRate: 48000,
          channels: 1,
          latencyMs: 80,
          jitterMs: 10,
          noiseFloorDb: -70,
          clarityGate: 0.9,
          timingWindowMs: 120,
          output: 'headphones',
        },
      ],
    }),
  );
}

/** Strummed A chords every 1.5 s (synthetic, amp-like), as a 16-bit WAV for the fake mic. */
async function strummedChordsWav(): Promise<string> {
  const sr = 48000;
  const strums: StrumSpec[] = [];
  for (let k = 0; k < 14; k++)
    strums.push({ atS: 0.8 + k * 1.5, frets: [null, 0, 2, 2, 2, 0], spreadMs: 12, seed: k + 1 });
  const x = asInput(renderStrums(22, sr, strums), sr, 'amp');
  const bytes = Buffer.alloc(44 + x.length * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + x.length * 2, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sr, 24);
  bytes.writeUInt32LE(sr * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(x.length * 2, 40);
  // Louder than the USB level, so the fake mic path keeps it well above any floor.
  for (let i = 0; i < x.length; i++)
    bytes.writeInt16LE(
      Math.max(-32768, Math.min(32767, Math.round(x[i]! * 8 * 32767))),
      44 + i * 2,
    );
  const file = join(userData, 'strums.wav');
  await writeFile(file, bytes);
  return file;
}

test('the chord drill hears strummed chords from the fake input, with the metronome on', async () => {
  await saveFakeMic();
  const app = await launch(await strummedChordsWav());
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Mic', { timeout: 15_000 });

  await page.evaluate(() => (window.location.hash = '#/chord-drill?set=A,D'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 1 of 4 · String check');
  await expect(page.getByText("The app can't hear your guitar yet.")).toHaveCount(0);
  await page.getByRole('button', { name: 'Skip to strumming A' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 2 of 4 · Hold');
  // The whole chain in the app: worklet → worker (onsets, chord tracker) → the drill.
  await expect(page.getByTestId('feedback')).toContainText('Clean A', { timeout: 20_000 });
  await expect(page.locator('.streak strong')).not.toHaveText('0 / 10', { timeout: 10_000 });
  await page.getByRole('link', { name: "I'm done" }).click();
  await expect(page).toHaveTitle('Chords · Fretwork');
  // The session is saved to the player's progress on leaving the drill.
  await expect
    .poll(async () => {
      const file = join(userData, 'profiles', 'p1', 'progress', 'chords.json');
      const doc = JSON.parse(await readFile(file, 'utf8').catch(() => '{}'));
      return doc.chords?.find((c: { name: string }) => c.name === 'A')?.strums ?? 0;
    })
    .toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await app.close();
});

test('the hidden test-takes screen saves a labelled WAV and a manifest', async () => {
  await saveFakeMic();
  const app = await launch();
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(page.getByTestId('ready-pill')).toHaveText('Ready · Mic', { timeout: 15_000 });

  // Hidden: only Ctrl+Shift+R opens it.
  await page.evaluate(() => (window.location.hash = '#/results'));
  await expect(page.getByRole('link', { name: /Record test takes/ })).toHaveCount(0);
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Record test takes');
  await page.getByRole('button', { name: 'Start a set of takes' }).click();
  await expect(page.getByText('Take 1 of 33')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Play A as cleanly as you can.');
  await page.getByRole('button', { name: 'Record' }).click();
  await expect(page.getByText(/Recording… \d+ s left/)).toBeVisible();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Stop now' }).click();
  await expect(page.getByText('Take 2 of 33')).toBeVisible();
  const folder = (await page.getByTestId('takes-folder').textContent())!;
  expect(folder.startsWith(join(userData, 'test-takes'))).toBe(true);

  const manifest = JSON.parse(await readFile(join(folder, 'manifest.json'), 'utf8'));
  expect(manifest).toMatchObject({
    input: { kind: 'mic' },
    takes: [{ file: 'A-clean.wav', chord: 'A', fault: 'clean' }],
  });
  const wav = await readFile(join(folder, 'A-clean.wav'));
  expect(wav.subarray(0, 4).toString()).toBe('RIFF');
  expect(wav.readUInt16LE(20)).toBe(3); // 32-bit float
  expect(wav.readUInt16LE(22)).toBe(1); // mono
  expect(wav.length).toBeGreaterThan(44 + 4 * 48000);
  expect(errors).toEqual([]);
  await app.close();
});
