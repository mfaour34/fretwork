// A small picture of the six strings as the player looks down at the guitar, with the
// thickest one (low E, nearest the face) highlighted. Spike 1: "low E" alone gets mixed up.

const WIDTHS = [4.5, 3.6, 2.8, 2.1, 1.5, 1.1]; // thickest (low E) first

export function ThickestString() {
  return (
    <figure className="thickest-string">
      <svg width="260" height="96" viewBox="0 0 260 96" aria-hidden="true">
        {WIDTHS.map((w, i) => (
          <line
            key={i}
            x1="8"
            x2="252"
            y1={14 + i * 14}
            y2={14 + i * 14}
            stroke={i === 0 ? 'var(--color-amber)' : 'var(--color-line-faint)'}
            strokeWidth={w}
            strokeLinecap="round"
          />
        ))}
      </svg>
      <figcaption>
        The <b>thickest string (low E)</b>: the one nearest your face as you hold the guitar.
      </figcaption>
    </figure>
  );
}
