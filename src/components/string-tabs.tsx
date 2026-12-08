import { memo, useRef, type KeyboardEvent } from "react";
import type { StringId, TunerMode } from "../lib/types";
import { STRINGS } from "./strings";
import "./string-tabs.css";

interface Option {
  mode: TunerMode;
  label: string;
  octave?: string;
  /** Accessible name, e.g. "string 6, low e". */
  name: string;
}

const OPTIONS: ReadonlyArray<Option> = [
  { mode: "auto", label: "auto", name: "auto-detect" },
  ...STRINGS.map((s) => ({
    mode: s.id,
    label: s.letter,
    octave: s.octave,
    name: `string ${s.number}, ${s.name}`,
  })),
];

interface StringTabsProps {
  mode: TunerMode;
  setMode(mode: TunerMode): void;
  /** In auto mode, the string currently being heard (outlined). */
  detected: StringId | null;
  /** Id of the visible label for the group. */
  labelledBy: string;
}

/**
 * `[auto] [e2] [a2] [d3] [g3] [b3] [e4]`: a TUI tab bar, low string to high. A radio
 * group: one tab stop, arrow keys move the choice, the chosen tab is inverted.
 */
export const StringTabs = memo(function StringTabs({
  mode,
  setMode,
  detected,
  labelledBy,
}: StringTabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = OPTIONS.findIndex((o) => o.mode === mode);
    const last = OPTIONS.length - 1;
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = current === last ? 0 : current + 1;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = current === 0 ? last : current - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    setMode(OPTIONS[next].mode);
    refs.current[next]?.focus();
  }

  return (
    <div
      className="strings__tabs mono"
      role="radiogroup"
      aria-labelledby={labelledBy}
      onKeyDown={onKeyDown}
    >
      {OPTIONS.map((o, i) => {
        const checked = o.mode === mode;
        const heard = !checked && mode === "auto" && o.mode === detected;
        return (
          <button
            key={o.mode}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={heard ? `${o.name} (hearing)` : o.name}
            tabIndex={checked ? 0 : -1}
            className={heard ? "strings__tab is-heard" : "strings__tab"}
            onClick={() => setMode(o.mode)}
          >
            <span className="bracketed" aria-hidden="true">
              {o.label}
              {o.octave && <span className="strings__octave">{o.octave}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
});
