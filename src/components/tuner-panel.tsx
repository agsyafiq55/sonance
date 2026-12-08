import type { TunerMode, TunerReading, TunerStatus } from "../lib/types";
import { CentsGauge } from "./cents-gauge";
import { formatCents, formatHz, stringInfo } from "./strings";
import "./tuner-panel.css";

interface TunerPanelProps {
  status: TunerStatus;
  reading: TunerReading | null;
  mode: TunerMode;
}

/**
 * The one loud thing: the note, how far off it is, and which way to turn the peg. When the
 * string is in tune the whole panel inverts, and says so in words.
 */
export function TunerPanel({ status, reading, mode }: TunerPanelProps) {
  // In manual mode the target is known before a note sounds; in auto it isn't.
  const target = reading?.target ?? (mode === "auto" ? null : mode);
  const info = target ? stringInfo(target) : null;
  const inTune = reading?.inTune ?? false;

  return (
    <section
      className={inTune ? "panel tuner inverted" : "panel tuner"}
      data-state={reading ? (inTune ? "in-tune" : "reading") : status}
      aria-labelledby="tuner-title"
    >
      <h2 className="panel-title" id="tuner-title">
        {inTune ? "in tune" : "tuner"}
      </h2>

      <div className="tuner__main">
        {/* Top right, in the room the note keeps for the ascenders of d and b. */}
        <p className="tuner__meta mono">
          <span>{info ? `string ${info.number} · ${info.name}` : "any string"}</span>
          <span className="muted">
            {reading ? `clarity ${Math.round(reading.clarity * 100)}%` : " "}
          </span>
        </p>
        <p className={reading ? "tuner__note" : "tuner__note muted"} aria-hidden="true">
          <span className="tuner__letter">{info ? info.letter : "?"}</span>
          {info && <span className="tuner__octave">{info.octave}</span>}
        </p>
        {/* Baseline-aligned with the note; the hz line hangs in the note's descender room. */}
        <div className="tuner__numbers">
          <p className={reading ? "tuner__cents" : "tuner__cents muted"} data-testid="cents">
            {reading ? formatCents(reading.cents) : "--.-"}
            <span className="tuner__unit">¢</span>
          </p>
          <p className="tuner__hz mono">
            <span>{reading ? formatHz(reading.frequency) : "--.--"}</span>
            <span className="muted"> → </span>
            <span className="muted">{info ? formatHz(info.frequency) : "--.--"} hz</span>
          </p>
        </div>
      </div>

      <CentsGauge cents={reading ? reading.cents : null} />

      <div className="tuner__hint">
        <Hint status={status} reading={reading} />
      </div>
    </section>
  );
}

function Hint({ status, reading }: { status: TunerStatus; reading: TunerReading | null }) {
  if (reading) {
    if (reading.inTune) return <p className="hint hint--centre mono">in tune</p>;
    // Flat: the needle is left of centre, tighten the string to raise the pitch.
    return reading.cents < 0 ? (
      <p className="hint hint--start mono">« ♭ flat · tune up</p>
    ) : (
      <p className="hint hint--end mono">tune down · sharp ♯ »</p>
    );
  }
  if (status === "listening") {
    return (
      <p className="hint hint--start mono">
        play a string…
        <span className="cursor" aria-hidden="true" />
      </p>
    );
  }
  if (status === "starting") {
    return (
      <p className="hint hint--start mono">
        asking for the microphone…
        <span className="cursor" aria-hidden="true" />
      </p>
    );
  }
  return (
    <p className="hint hint--prose">
      press start, allow the microphone, then pluck one string near your phone.
    </p>
  );
}
