// Audio pipeline check with Chromium's fake audio input (a beep about once a second):
// device list, getUserMedia with speech processing off, the capture worklet and the
// detection worker in the built app, the level card and the Ready pill.
//
// Opt-in, because CI runners have no audio devices: FRETWORK_E2E_FAKE_AUDIO=1 npm run test:e2e

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type ElectronApplication, _electron as electron, expect, test } from '@playwright/test';

test.skip(!process.env.FRETWORK_E2E_FAKE_AUDIO, 'set FRETWORK_E2E_FAKE_AUDIO=1 to run');

const appDir = resolve(__dirname, '..');
let userData: string;

async function launch(): Promise<ElectronApplication> {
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
