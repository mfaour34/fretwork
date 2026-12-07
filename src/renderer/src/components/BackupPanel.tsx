// "Your data" (M5): save the player's progress and songs as a backup file, or restore them
// from one. Restoring asks first (what will be replaced; the old data is kept aside), waits
// for any practice still being saved, and reloads the app afterwards.

import { useRef, useState } from 'react';
import type { ProfileDoc } from '../../../shared/store-types';
import { dayAndMonth, localDay } from '../practice/practice-log';
import { savePracticeTime } from '../practice/usePracticeClock';
import { progressSaving } from '../practice/useProgress';

/** A restore waits this long for practice still being saved (ms). */
const SAVE_WAIT_MS = 3000;
/** The "restored" sentence shows this long before the app reloads (ms). */
const RELOAD_AFTER_MS = 1500;

type Message = { tone: 'done' | 'problem'; text: string };

function plain(error: unknown): string {
  console.error('[backup]', error);
  return 'Something went wrong, and nothing was changed. Try again.';
}

/** Saves practice still waiting; false if it doesn't finish in time. */
async function settle(): Promise<boolean> {
  const done = savePracticeTime().then(() => true);
  const timeout = new Promise<boolean>((r) => window.setTimeout(() => r(false), SAVE_WAIT_MS));
  return (await Promise.race([done, timeout])) && !progressSaving();
}

export function BackupPanel({ profile }: { profile: ProfileDoc }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);

  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await settle();
      const r = await window.fretwork.backup.export(profile.id);
      if (r.status === 'saved')
        setMessage({ tone: 'done', text: `Saved a backup of ${profile.name} to ${r.path}` });
      else if (r.status === 'failed') setMessage({ tone: 'problem', text: r.message });
    } catch (e) {
      setMessage({ tone: 'problem', text: plain(e) });
    } finally {
      setBusy(false);
    }
  };

  const askRestore = () => {
    setMessage(null);
    dialog.current?.showModal();
  };

  const closeDialog = () => {
    dialog.current?.close();
    restoreButton.current?.focus();
  };

  const restore = async () => {
    closeDialog();
    setBusy(true);
    try {
      if (!(await settle())) {
        setMessage({
          tone: 'problem',
          text: 'Your practice is still being saved. Try again in a moment.',
        });
        return;
      }
      const r = await window.fretwork.backup.import(profile.id);
      if (r.status === 'restored') {
        const made = dayAndMonth(localDay(new Date(r.backupCreatedAt)));
        setMessage({
          tone: 'done',
          text: `Restored ${profile.name} from the backup made on ${made}. Opening it now…`,
        });
        window.setTimeout(() => window.location.reload(), RELOAD_AFTER_MS);
        return; // stays busy until the reload
      }
      if (r.status === 'failed') setMessage({ tone: 'problem', text: r.message });
      setBusy(false);
    } catch (e) {
      setMessage({ tone: 'problem', text: plain(e) });
      setBusy(false);
    }
  };

  return (
    <section className="progress-card" aria-labelledby="your-data" data-testid="your-data">
      <h2 id="your-data">Your data</h2>
      <p className="progress-card__note">
        A backup keeps {profile.name}&apos;s chords, practice minutes and songs in one file, to move
        to another PC or to keep safe.
      </p>
      <div className="backup__buttons">
        <button
          type="button"
          className="outline-button"
          onClick={() => void save()}
          disabled={busy}
        >
          Save a backup…
        </button>
        <button
          type="button"
          className="outline-button"
          onClick={askRestore}
          disabled={busy}
          ref={restoreButton}
        >
          Restore from a backup…
        </button>
      </div>
      <p
        className="backup__message"
        role="status"
        data-tone={message?.tone}
        data-testid="backup-message"
      >
        {message?.text ?? ''}
      </p>

      <dialog
        ref={dialog}
        className="confirm"
        aria-labelledby="restore-title"
        aria-describedby="restore-text"
        onCancel={(e) => {
          e.preventDefault();
          closeDialog();
        }}
      >
        <h2 id="restore-title">Restore {profile.name} from a backup?</h2>
        <div id="restore-text">
          <p>
            {profile.name}&apos;s chords, practice minutes and songs on this PC will be replaced by
            the ones in the backup you choose next.
          </p>
          <p>
            Nothing is deleted: the current data is kept aside in Fretwork&apos;s backups folder.
          </p>
        </div>
        <div className="confirm__buttons">
          <button type="button" className="primary-button" onClick={() => void restore()} autoFocus>
            Choose the backup file…
          </button>
          <button type="button" className="outline-button" onClick={closeDialog}>
            Cancel
          </button>
        </div>
      </dialog>
    </section>
  );
}
