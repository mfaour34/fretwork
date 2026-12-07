// Results of the backup calls (window.fretwork.backup), shared by main and renderer.
// A backup is one player's folder as a .zip; see src/main/backup.ts for the format.

import type { ProfileId } from './store-types';

export type BackupExportResult =
  | { status: 'saved'; path: string }
  | { status: 'cancelled' }
  /** `message` is one plain sentence that can be shown to the player as it is. */
  | { status: 'failed'; message: string };

export type BackupImportResult =
  | {
      status: 'restored';
      profileId: ProfileId;
      /** The player's name as saved in the backup. */
      profileName: string;
      /** When the backup was made (ISO time). */
      backupCreatedAt: string;
      /** Where the player's previous folder was moved; null if there was none. */
      previousFolder: string | null;
    }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };
