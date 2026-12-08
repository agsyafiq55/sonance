import type { TunerDebug } from "../lib/types";
import "./debug-overlay.css";

interface DebugOverlayProps {
  debug: TunerDebug;
  sampleRate: number | null;
}

function fixed(n: number, digits: number): string {
  return Number.isFinite(n) ? n.toFixed(digits) : String(n);
}

/** `?debug`: the engine's raw numbers in a small fixed box. */
export function DebugOverlay({ debug, sampleRate }: DebugOverlayProps) {
  const rows: Array<[string, string]> = [
    ["raw", debug.rawFrequency === null ? "null" : `${fixed(debug.rawFrequency, 2)} hz`],
    ["clarity", fixed(debug.clarity, 3)],
    ["rms", fixed(debug.rms, 4)],
    ["floor", fixed(debug.noiseFloor, 4)],
    ["context", debug.contextState],
    ["rate", sampleRate === null ? "null" : `${sampleRate} hz`],
  ];
  return (
    <aside className="debug" aria-label="debug readout">
      <p className="debug__title">debug</p>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </aside>
  );
}
