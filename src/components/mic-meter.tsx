import "./mic-meter.css";

const CELLS = 10;

interface MicMeterProps {
  /** 0..1 input level. */
  level: number;
  on: boolean;
}

/**
 * `mic [▮▮▮▮▮▯▯▯]`: a segmented bar that shows the phone hears the guitar. Drawn in CSS
 * (the fonts have no block glyphs), filled by transform in half-cell steps. Decorative:
 * the level changes many times a second and would only be noise to a screen reader.
 */
export function MicMeter({ level, on }: MicMeterProps) {
  const steps = CELLS * 2;
  const fill = on ? Math.round(Math.max(0, Math.min(1, level)) * steps) / steps : 0;

  return (
    <div className="meter mono" aria-hidden="true">
      <span className="meter__label">mic</span>
      <span className="meter__box bracketed">
        <span className="meter__bar dither">
          <span className="meter__fill" style={{ transform: `scaleX(${fill})` }} />
        </span>
      </span>
      <span className={on ? "meter__state is-on" : "meter__state"}>{on ? "on" : "off"}</span>
    </div>
  );
}
