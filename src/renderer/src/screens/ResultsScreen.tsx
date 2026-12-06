import { BackLink } from '../components/BackLink';
import { Placeholder } from '../components/Placeholder';

export function ResultsScreen() {
  return (
    <div className="screen">
      <div className="flow">
        <div className="flow__top">
          <BackLink to="home">Home</BackLink>
        </div>
        <Placeholder
          title="Progress"
          note="Session results land in M4; practice minutes and best scores over time in M5."
        />
      </div>
    </div>
  );
}
