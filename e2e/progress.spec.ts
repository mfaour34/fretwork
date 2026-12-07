// Progress and backups end to end (M5): the Progress screen draws the progress file's
// practice minutes, chord bests and song bests (and encourages when there are none); the
// one-minute timer's time is saved as practice minutes; "Your data" saves a backup and
// restores it through the (stubbed) file dialogs, asking first and reloading after.

import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
let userData: string;
let scratch: string;

async function launch(): Promise<ElectronApplication> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RENDERER_URL') env[key] = value;
  }
  env.FRETWORK_USER_DATA = userData;
  return electron.launch({
    args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), appDir],
    env,
  });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** The local date `back` days ago, "2026-12-07" (the app uses the same time zone). */
function day(back = 0): string {
  const t = new Date();
  t.setHours(12, 0, 0, 0);
  t.setDate(t.getDate() - back);
  const m = String(t.getMonth() + 1).padStart(2, '0');
  const d = String(t.getDate()).padStart(2, '0');
  return `${t.getFullYear()}-${m}-${d}`;
}

const progressFile = () => join(userData, 'profiles', 'p1', 'progress', 'chords.json');

async function writeProgress(doc: object): Promise<void> {
  await mkdir(join(userData, 'profiles', 'p1', 'progress'), { recursive: true });
  await writeFile(progressFile(), JSON.stringify(doc));
}

async function readProgress(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(progressFile(), 'utf8')) as Record<string, unknown>;
}

/** Twelve minutes today, ten yesterday; A to D one-minute counts on two days; one song. */
function practisedDoc() {
  return {
    schemaVersion: 1,
    chords: [
      { name: 'A', bestPerMinute: 19, cleanRate: 0.8, state: 'learning', strums: 40 },
      { name: 'D', bestPerMinute: 19, cleanRate: 0.7, state: 'learning', strums: 40 },
    ],
    pairs: [{ a: 'A', b: 'D', best: 19, tries: [14, 19], changeMs: 1400 }],
    songs: [
      {
        id: 'ode-to-joy',
        title: 'Ode to Joy',
        lastPlayedAt: new Date().toISOString(),
        bestScore: 80,
        lastScore: 72,
        plays: 3,
        completed: true,
      },
    ],
    practice: [
      { day: day(1), seconds: { drill: 480, oneMinute: 120 } },
      { day: day(0), seconds: { drill: 360, song: 360 } },
    ],
    chordBests: [
      { day: day(1), chord: 'A', best: 14 },
      { day: day(1), chord: 'D', best: 14 },
      { day: day(0), chord: 'A', best: 19 },
      { day: day(0), chord: 'D', best: 19 },
    ],
  };
}

test.beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'fretwork-e2e-progress-'));
  scratch = await mkdtemp(join(tmpdir(), 'fretwork-e2e-backups-'));
});

test.afterEach(async () => {
  for (const dir of [userData, scratch]) {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(
      () => undefined,
    );
  }
});

test('Progress shows practice minutes, chord bests and song bests', async () => {
  await writeProgress(practisedDoc());
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);

  // Home counts today's minutes against the plan.
  await expect(page.getByTestId('plan-intro')).toHaveText(
    "Today's practice takes about 15 minutes. You've done 12 so far.",
  );
  await expect(page.getByTestId('plan-step-drill')).toContainText(/\d+ min · repeat until clean/);

  await page
    .getByRole('navigation', { name: 'Main' })
    .getByRole('link', { name: 'Progress' })
    .click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Progress');
  await expect(page).toHaveTitle('Progress · Fretwork');
  await expect(page.getByTestId('week-summary')).toHaveText(
    'This week: 22 minutes on 2 days. 2 days in a row.',
  );
  await expect(
    page.getByRole('img', { name: /^Practice minutes, the last 14 days: 22 minutes on 2 days\.$/ }),
  ).toBeVisible();
  await expect(page.getByTestId('minutes-chart').locator('rect.chart__bar')).toHaveCount(2);

  // Chord changes: the latest chord first; the radio group switches chord (keys too).
  await expect(page.getByTestId('chord-best')).toHaveText(
    /^(A|D): your best is 19 clean changes a minute\.$/,
  );
  await expect(page.getByTestId('chord-chart').locator('circle.chart__dot')).toHaveCount(2);
  const chord = page.getByRole('radiogroup', { name: 'Chord' });
  await chord.getByRole('radio', { name: 'A' }).click();
  await expect(chord.getByRole('radio', { name: 'A' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('chord-best')).toHaveText(
    'A: your best is 19 clean changes a minute.',
  );
  await page.keyboard.press('ArrowRight');
  await expect(chord.getByRole('radio', { name: 'D' })).toHaveAttribute('aria-checked', 'true');
  await expect(chord.getByRole('radio', { name: 'D' })).toBeFocused();
  await expect(page.getByTestId('chord-best')).toHaveText(
    'D: your best is 19 clean changes a minute.',
  );

  // Song bests.
  const songs = page.getByTestId('songs-played');
  await expect(songs).toContainText('Ode to Joy');
  await expect(songs).toContainText('best 80% · played 3 times · played to the end');

  expect(errors).toEqual([]);
  await app.close();
});

test('an empty Progress page encourages instead of showing empty charts', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await page.evaluate(() => (window.location.hash = '#/results'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Progress');
  await expect(page.getByTestId('week-summary')).toHaveText(
    'Nothing this week yet. Today is a good day to start.',
  );
  await expect(page.getByText(/^Your minutes show here after your first practice\./)).toBeVisible();
  await expect(page.getByText(/^Try one-minute changes and your counts show here/)).toBeVisible();
  await expect(page.getByText(/^No songs played yet\./)).toBeVisible();
  await expect(page.locator('svg.chart__svg')).toHaveCount(0);
  expect(errors).toEqual([]);
  await app.close();
});

test('the one-minute timer counts as practice minutes', async () => {
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome back');
  await page.evaluate(() => (window.location.hash = '#/one-minute?pair=A,D'));
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  // Leaving the screen saves its time.
  await page.evaluate(() => (window.location.hash = '#/results'));
  await expect
    .poll(
      async () => {
        const doc = await readProgress().catch(() => ({}) as Record<string, unknown>);
        const practice = (doc.practice ?? []) as { day: string; seconds: { oneMinute?: number } }[];
        return practice.find((p) => p.day === day(0))?.seconds.oneMinute ?? 0;
      },
      { timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(3);
  // Under a minute still shows as a bar for today.
  await page.reload();
  await expect(page.getByTestId('minutes-chart').locator('rect.chart__bar')).toHaveCount(1);
  expect(errors).toEqual([]);
  await app.close();
});

test('save a backup, then restore it (asking first, reloading after)', async () => {
  const original = practisedDoc();
  await writeProgress(original);
  const app = await launch();
  const page = await app.firstWindow();
  const errors = watchErrors(page);
  const zip = join(scratch, 'player-1.zip');
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never;
  }, zip);

  await page.evaluate(() => (window.location.hash = '#/results'));
  const data = page.getByTestId('your-data');
  await data.getByRole('button', { name: 'Save a backup…' }).click();
  await expect(page.getByTestId('backup-message')).toHaveText(
    `Saved a backup of Player 1 to ${zip}`,
  );
  await access(zip);

  // Later practice changes the file; then the player restores the backup.
  await writeProgress({ schemaVersion: 1, chords: [], pairs: [] });
  await page.reload();
  await expect(page.getByTestId('week-summary')).toHaveText(
    'Nothing this week yet. Today is a good day to start.',
  );
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, zip);

  // It asks first; Escape (or Cancel) changes nothing.
  const restore = data.getByRole('button', { name: 'Restore from a backup…' });
  await restore.click();
  const confirm = page.getByRole('dialog', { name: 'Restore Player 1 from a backup?' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('kept aside');
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(restore).toBeFocused();
  expect(await readProgress()).toEqual({ schemaVersion: 1, chords: [], pairs: [] });

  await restore.click();
  await confirm.getByRole('button', { name: 'Choose the backup file…' }).click();
  await expect(page.getByTestId('backup-message')).toHaveText(
    /^Restored Player 1 from the backup made on \d+ \w+\. Opening it now…$/,
  );
  // The app reloads and shows the restored progress.
  await expect(page.getByTestId('week-summary')).toHaveText(
    'This week: 22 minutes on 2 days. 2 days in a row.',
    { timeout: 15_000 },
  );
  expect(await readProgress()).toEqual(original);
  // The replaced data was kept aside, not deleted.
  const replaced = await readdir(join(userData, 'backups', 'replaced'));
  expect(replaced.some((name) => name.startsWith('p1-'))).toBe(true);

  // A file that isn't a backup: one plain sentence, nothing changed.
  const bad = join(scratch, 'not-a-backup.zip');
  await writeFile(bad, 'hello');
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, bad);
  await page
    .getByTestId('your-data')
    .getByRole('button', { name: 'Restore from a backup…' })
    .click();
  await page.getByRole('button', { name: 'Choose the backup file…' }).click();
  await expect(page.getByTestId('backup-message')).toHaveText(/\.$/);
  await expect(page.getByTestId('backup-message')).not.toHaveText(/^Restored/);
  expect(await readProgress()).toEqual(original);

  // Cancelling the file dialog says nothing.
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as never;
  });
  await page.reload();
  await page
    .getByTestId('your-data')
    .getByRole('button', { name: 'Restore from a backup…' })
    .click();
  await page.getByRole('button', { name: 'Choose the backup file…' }).click();
  await expect(
    page.getByTestId('your-data').getByRole('button', { name: 'Restore from a backup…' }),
  ).toBeEnabled();
  await expect(page.getByTestId('backup-message')).toHaveText('');

  expect(errors).toEqual([]);
  await app.close();
});
