import { hrefFor } from '../app/routes';
import { BarHeader } from '../components/BarHeader';
import { CheckIcon } from '../components/icons';
import { Placeholder } from '../components/Placeholder';

export function ChordDrillScreen() {
  return (
    <div className="screen">
      <BarHeader back="chords" backLabel="Back to chords" title="Chord drill">
        <a href={hrefFor('results')} className="action-button">
          <CheckIcon />
          I&apos;m done
        </a>
      </BarHeader>
      <Placeholder note="The chord drill (shape, string check, hold, changes, mix) lands in M3." />
    </div>
  );
}
