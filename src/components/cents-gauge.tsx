import "./cents-gauge.css";

const RANGE = 50;
const TICKS = [-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50];

interface CentsGaugeProps {
  /** Deviation from the target; null hides the needle. */
  cents: number | null;
}

/**
 * A ±50¢ ruler drawn in 1px lines, with a solid accent needle. The needle sits on a rail as
 * wide as the scale, so translateX(n%) of the rail moves it n% of the scale: transform only,
 * no layout per frame. Decorative: the readout and the live region carry the same facts.
 */
export function CentsGauge({ cents }: CentsGaugeProps) {
  const clamped = cents === null ? 0 : Math.max(-RANGE, Math.min(RANGE, cents));
  const pinned = cents !== null && Math.abs(cents) > RANGE;

  return (
    <div className="gauge" aria-hidden="true">
      <div className="gauge__scale">
        <span className="gauge__zone dither" />
        {TICKS.map((c) => (
          <span
            key={c}
            className={c === 0 ? "gauge__tick gauge__tick--centre" : "gauge__tick"}
            style={{ left: `${c + RANGE}%` }}
          />
        ))}
        {cents !== null && (
          <span
            className={pinned ? "gauge__rail is-pinned" : "gauge__rail"}
            style={{ transform: `translateX(${clamped}%)` }}
          >
            <span className="gauge__needle" />
          </span>
        )}
      </div>
      <div className="gauge__numerals">
        {TICKS.map((c) => (
          <span key={c} style={{ left: `${c + RANGE}%` }}>
            {Math.abs(c)}
          </span>
        ))}
      </div>
    </div>
  );
}
