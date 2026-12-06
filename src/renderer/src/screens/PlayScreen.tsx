import { hrefFor } from '../app/routes';
import { BarHeader } from '../components/BarHeader';
import { CheckIcon } from '../components/icons';
import { Placeholder } from '../components/Placeholder';

export function PlayScreen() {
  return (
    <div className="screen">
      <BarHeader back="home" backLabel="Back to home" title="Practice">
        <a href={hrefFor('results')} className="action-button">
          <CheckIcon />
          Done
        </a>
      </BarHeader>
      <Placeholder note="Song practice on a fretboard picture, with “Wait for me” and “Play along”, lands in M4." />
    </div>
  );
}
