// Smoke test: launches the built app (out/), checks Home, visits every screen,
// goes to Chords and switches player. Run `npm run build` first.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  type ElectronApplication,
  type Page,
  _electron as electron,
  expect,
  test,
} from '@playwright/test';

const appDir = resolve(__dirname, '..');

async function launch(userData: string): Promise<ElectronApplication> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    // Without ELECTRON_RENDERER_URL the app loads the built page, not a dev server.
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  return electron.launch({
    // Linux runners (and WSL) lack the setuid sandbox helper; Windows doesn't need this.
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), appDir],
    env,
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

let userData: string;

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-e2e-'));
});

test.afterEach(async () => {
  // Windows may hold files for a moment after the app quits; cleanup must not fail the test.
  await rm(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
    () => undefined,
  );
});

test('opens Home, goes to Chords and switches player', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);

  // Home
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await expect(page).toHaveTitle('Fretwork');
  // No input set up on this PC yet: the pill asks for Setup (and nothing opens a device).
  await expect(page.getByTestId('ready-pill')).toHaveText('Set up your input');
  await expect(page.getByTestId('ready-pill')).toHaveAttribute('data-tone', 'attention');
  const profile = page.getByTestId('profile-button');
  await expect(profile).toHaveText('1');
  await expect(profile).toHaveAttribute('aria-label', 'Player 1. Switch player');

  // The page is isolated: no Node, only the preload's API.
  expect(
    await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require),
  ).toBe('undefined');
  expect(await page.evaluate(() => typeof window.fretwork.profiles.setActive)).toBe('function');

  // Fonts come from the app bundle.
  const fontFaces = await page.evaluate(async () => [
    (await document.fonts.load('600 36px "Space Grotesk"')).length,
    (await document.fonts.load('400 15px "Inter"')).length,
  ]);
  expect(fontFaces.every((n) => n > 0)).toBe(true);

  // Chords
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Chords' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Choose what to practise');
  await expect(page.getByRole('heading', { name: 'A to D' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Chords' })).toHaveAttribute('aria-current', 'page');

  // Switch to Player 2; it is saved in the store.
  await profile.click();
  await expect(profile).toHaveText('2');
  await expect(profile).toHaveAttribute('aria-label', 'Player 2. Switch player');
  const settings = JSON.parse(await readFile(join(userData, 'settings.json'), 'utf8'));
  expect(settings).toEqual({ schemaVersion: 1, activeProfileId: 'p2' });

  // Back to Home: still Player 2.
  await nav.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await expect(profile).toHaveText('2');

  expect(errors).toEqual([]);
  await app.close();

  // A restart keeps Player 2.
  const again = await launch(userData);
  const page2 = await again.firstWindow();
  await expect(page2.getByTestId('profile-button')).toHaveText('2');
  await again.close();
});

test('every screen opens with its title', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  // Songs (the list), Practice without a song (one plain sentence), Progress (no songs yet).
  const screens: [string, string, RegExp][] = [
    ['#/import', 'Songs', /^Add a Guitar Pro file$/],
    ['#/play', 'Practice', /^Choose a song on the Songs page first\.$/],
    ['#/results', 'Progress', /^No songs played yet\./],
  ];
  for (const [hash, title, text] of screens) {
    await page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(page.getByText(text)).toBeVisible();
  }

  // Back buttons lead somewhere sensible.
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  expect(errors).toEqual([]);
  await app.close();
});

test('Setup opens at step 1 without touching audio devices', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');

  await page.getByTestId('ready-pill').click();
  await expect(page).toHaveTitle('Input setup · Fretwork');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('How is your guitar connected?');
  await expect(page.getByLabel('Step 1 of 3')).toBeVisible();
  await expect(page.getByRole('button', { name: /Amp with a USB cable/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Microphone/ })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Not sure? Just strum and the app will find it' }),
  ).toBeVisible();

  // Back home; still nothing set up.
  await page.getByRole('link', { name: 'Home' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await expect(page.getByTestId('ready-pill')).toHaveText('Set up your input');

  expect(errors).toEqual([]);
  await app.close();
});

test('a saved amp that is not plugged in turns the pill into a warning', async () => {
  // devices.json from an earlier setup, for an amp this machine doesn't have.
  await writeFile(
    join(userData, 'devices.json'),
    JSON.stringify({
      schemaVersion: 1,
      selectedDeviceId: 'no-such-device',
      inputs: [
        {
          deviceId: 'no-such-device',
          label: 'Internal AUX Jack (Mustang LT 25) (1ed8:0037)',
          kind: 'usb-amp',
          sampleRate: 48000,
          channels: 1,
          latencyMs: 30,
          jitterMs: 4,
          noiseFloorDb: -90,
          clarityGate: 0.9,
          timingWindowMs: 80,
          output: 'headphones',
        },
      ],
    }),
  );
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);

  const pill = page.getByTestId('ready-pill');
  await expect(pill).toHaveText('Amp not found');
  await expect(pill).toHaveAttribute('data-tone', 'attention');
  const alert = page.getByTestId('input-alert');
  await expect(alert).toContainText("The amp isn't connected");
  await expect(alert.getByRole('button', { name: 'Use the microphone' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Amp or mic' })).toContainText(
    'Using the amp over USB',
  );

  // The pill links to Setup.
  await pill.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('How is your guitar connected?');

  expect(errors).toEqual([]);
  await app.close();
});

test('the Chords page: the path, one chord, a change, sets, picks and songs', async () => {
  // A player who has A to D at 60 a minute: both mastered, E unlocked, A-D-E songs open.
  // An old one-chord drill left a D|D "pair": it must not show up as "D to D".
  await mkdir(join(userData, 'profiles', 'p1', 'progress'), { recursive: true });
  await writeFile(
    join(userData, 'profiles', 'p1', 'progress', 'chords.json'),
    JSON.stringify({
      schemaVersion: 1,
      chords: [],
      pairs: [
        { a: 'A', b: 'D', best: 60, tries: [41, 60], changeMs: 900 },
        { a: 'D', b: 'D', best: 0, tries: [], changeMs: 4000 },
      ],
    }),
  );
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await page.evaluate(() => (window.location.hash = '#/chords'));

  await expect(page).toHaveTitle('Chords · Fretwork');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Choose what to practise');
  await expect(page.getByText('Suggested for today · 8 min')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'D to E' })).toBeVisible();
  await expect(page.getByText(/D to D/)).toHaveCount(0);

  // The path: Stage 1 is here, A and D mastered, E new, Em locked with its reason.
  const path = page.getByTestId('chord-path');
  await expect(path.locator('.stage[data-here="true"]')).toContainText('Stage 1');
  await expect(path.locator('.stage[data-here="true"]')).toContainText('You are here');
  await expect(
    path.getByRole('radio', { name: 'A, mastered. Best 60 changes a minute' }),
  ).toBeVisible();
  await expect(path.getByRole('radio', { name: /^E, new/ })).toBeVisible();
  await expect(
    path.getByRole('radio', {
      name: /^Em, locked\. Opens at 30 clean changes a minute between D and E/,
    }),
  ).toBeVisible();
  await expect(path.getByRole('radio', { name: /^F5, locked/ })).toBeVisible();
  await expect(page.getByTestId('path-next')).toContainText('Next to open: Em.');

  // Practise one chord: tap E on the path, see it, practise it.
  const one = page.getByTestId('one-chord');
  await path.getByRole('radio', { name: /^E, new/ }).click();
  await expect(one.getByTestId('chord-box')).toHaveAttribute(
    'aria-label',
    /^E major chord diagram/,
  );
  await expect(one.getByRole('link', { name: 'Practise E' })).toHaveAttribute(
    'href',
    '#/chord-drill?set=E',
  );
  // A locked chord says what opens it, and offers that change instead.
  await path.getByRole('radio', { name: /^Em, locked/ }).click();
  await expect(one).toContainText('Locked: it opens at 30 clean changes a minute between D and E.');
  await expect(one.getByRole('link', { name: 'Time D and E' })).toBeVisible();

  // Practise a change: today's pair, then change the first chord to A.
  const change = page.getByTestId('pair-picker');
  await expect(change.getByRole('button', { name: 'First chord: D. Change' })).toBeVisible();
  await expect(change.getByRole('button', { name: 'Second chord: E. Change' })).toBeVisible();
  await change.getByRole('button', { name: 'First chord: D. Change' }).click();
  const menu = change.getByRole('group', { name: 'Choose the first chord' });
  await expect(menu.getByRole('button')).toHaveText(['A', 'D', 'E']);
  await menu.getByRole('button', { name: 'A', exact: true }).click();
  await expect(change.getByRole('button', { name: 'First chord: A. Change' })).toBeFocused();
  await expect(change.getByRole('link', { name: 'Start the drill' })).toHaveAttribute(
    'href',
    '#/chord-drill?set=A,E',
  );
  await expect(change.getByRole('link', { name: 'One-minute changes' })).toHaveAttribute(
    'href',
    '#/one-minute?pair=A,E',
  );
  // Choosing the other slot's chord swaps them; so does the swap button.
  await change.getByRole('button', { name: 'Swap the two chords' }).click();
  await expect(change.getByRole('button', { name: 'First chord: E. Change' })).toBeVisible();

  for (const set of ['A, D, E', 'Am, C, G', 'G, D, Em, C', 'F5, Bb5, Ab5, Db5']) {
    await expect(page.getByRole('link', { name: `Practise ${set}`, exact: true })).toBeVisible();
  }

  // Pick my own chords: up to four.
  await page.getByRole('button', { name: 'Pick my own chords' }).click();
  const picks = page.getByRole('group', { name: 'Pick up to 4 chords' });
  for (const c of ['G', 'C', 'Em', 'D', 'Am'])
    await picks.getByRole('button', { name: c, exact: true }).click();
  await expect(picks.getByRole('button', { name: 'Am', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByRole('link', { name: 'Repeat G, C, Em, D until I stop' })).toBeVisible();

  // Songs you can play now: the A-D-E songs are open now, Louie Louie needs Em.
  const songs = page.getByRole('region', { name: 'Songs you can play now' });
  await expect(songs.getByText('Three Little Birds')).toBeVisible();
  await expect(songs.locator('.song-row', { hasText: 'Louie Louie' })).toContainText('Needs Em');
  await expect(songs.locator('.song-row', { hasText: 'Ode to Joy' })).toContainText('Needs C, G');

  // Home's plan uses the same data, says why, and shows the path.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Home' }).click();
  await expect(page.getByTestId('plan-step-drill')).toContainText('Chords: D to E');
  await expect(page.getByTestId('plan-reason')).toContainText('D to E');
  await expect(page.getByTestId('path-line')).toContainText(
    'Stage 1 of 4 · 2 of 3 chords mastered',
  );
  await expect(page.locator('a.tile', { hasText: 'Em opens next' })).toBeVisible();
  await expect(page.getByTestId('plan-step-one-minute')).toHaveAttribute(
    'href',
    '#/one-minute?pair=D,E',
  );

  expect(errors).toEqual([]);
  await app.close();
});

test('the chord drill and one-minute changes render without audio', async () => {
  const app = await launch(userData);
  const page = await app.firstWindow();
  const errors = watchErrors(page);

  await page.evaluate(() => (window.location.hash = '#/chord-drill?set=A,D,E'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 1 of 4 · String check');
  await expect(page.getByText("The app can't hear your guitar yet.")).toBeVisible();
  await expect(page.getByTestId('chord-lane')).toHaveAttribute(
    'aria-label',
    'Chord lane. Now: A. Coming up: A, A, A.',
  );
  await expect(page.getByTestId('chord-box')).toHaveAttribute(
    'aria-label',
    /^A major chord diagram/,
  );
  await expect(page.getByTestId('feedback')).toContainText('Pick each string of A');
  // Which chords, and a way back to the pickers.
  await expect(page.getByTestId('drill-what')).toContainText('Practising A, D, E');
  await expect(page.getByRole('link', { name: 'Change chords' })).toHaveAttribute(
    'href',
    '#/chords',
  );
  await expect(page.getByRole('radio', { name: '50%' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: '100%' }).click();
  await expect(page.getByRole('radio', { name: '100%' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: 'Move on: when clean' }).click();
  await expect(page.getByRole('button', { name: 'Move on: on the beat' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip to strumming A' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 2 of 4 · Hold');
  for (let k = 0; k < 5; k++) await page.getByRole('button', { name: /^Skip to/ }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Step 3 of 4 · Changes');
  await expect(page.getByText(/Anchor finger: keep your 1st finger/).first()).toBeVisible();

  // Power chords start at fret 4.
  await page.evaluate(() => (window.location.hash = '#/chords'));
  await page.evaluate(() => (window.location.hash = '#/chord-drill?set=Ab5'));
  await expect(page.getByText('starts at fret 4')).toBeVisible();

  // One-minute changes from the drill's pair.
  await page.evaluate(() => (window.location.hash = '#/one-minute?pair=A,D'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('One-minute changes · A and D');
  await expect(page.getByTestId('minute-count')).toContainText('0clean changes1:00 left');
  await page.getByRole('button', { name: 'Count one more' }).click();
  await expect(page.getByTestId('minute-count')).toContainText('1clean changes');
  await expect(
    page.getByText(
      "Anchor finger: keep your 1st finger on the 3rd thinnest string (G), fret 2. Don't lift it.",
    ),
  ).toBeVisible();
  // The chords change right there: choosing A for the second swaps them.
  await page.getByRole('button', { name: 'Second chord: D. Change' }).click();
  await page
    .getByRole('group', { name: 'Choose the second chord' })
    .getByRole('button', { name: 'A', exact: true })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('One-minute changes · D and A');
  await expect(page.getByText(/^No tries yet at D and A/)).toBeVisible();

  // The hidden test-takes screen (Ctrl+Shift+R), with no input open.
  await page.keyboard.press('Control+Shift+R');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Record test takes');
  await expect(page.getByText('No input is open.')).toBeVisible();

  expect(errors).toEqual([]);
  await app.close();
});
