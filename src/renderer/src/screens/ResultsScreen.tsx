import { hrefFor } from '../app/routes';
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
        >
          <a href={hrefFor('record-takes')} className="small-link">
            Record test takes (for checking the chord detection)
          </a>
        </Placeholder>
      </div>
    </div>
  );
}
