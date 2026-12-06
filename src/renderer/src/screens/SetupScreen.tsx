import { BackLink } from '../components/BackLink';
import { Placeholder } from '../components/Placeholder';

export function SetupScreen() {
  return (
    <div className="screen">
      <div className="flow">
        <div className="flow__top">
          <BackLink to="home">Home</BackLink>
          <span className="step-dots" aria-label="Step 1 of 3">
            <span data-on="true" />
            <span />
            <span />
          </span>
        </div>
        <Placeholder
          title="How is your guitar connected?"
          note="Choosing the amp or the mic, the level check and the latency calibration land in M2."
        />
      </div>
    </div>
  );
}
