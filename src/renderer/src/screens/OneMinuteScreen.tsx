import { BarHeader } from '../components/BarHeader';
import { Placeholder } from '../components/Placeholder';

export function OneMinuteScreen() {
  return (
    <div className="screen">
      <BarHeader back="chords" backLabel="Back to chords" title="One-minute changes" />
      <Placeholder note="One-minute changes, with the automatic count and your best per pair, land in M3." />
    </div>
  );
}
