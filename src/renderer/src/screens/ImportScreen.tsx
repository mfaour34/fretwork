import { BackLink } from '../components/BackLink';
import { Placeholder } from '../components/Placeholder';

export function ImportScreen() {
  return (
    <div className="screen">
      <div className="flow">
        <div className="flow__top">
          <BackLink to="home">Home</BackLink>
        </div>
        <Placeholder
          title="Songs"
          note="Importing a Guitar Pro file, picking your part and how much of it to play land in M4."
        />
      </div>
    </div>
  );
}
