import { TopNav } from '../components/TopNav';
import { Placeholder } from '../components/Placeholder';

export function ChordsScreen() {
  return (
    <div className="screen">
      <TopNav current="chords" />
      <Placeholder
        title="Chords"
        note="Today's drill, the chord path and “Pick my own chords” land in M3."
      />
    </div>
  );
}
