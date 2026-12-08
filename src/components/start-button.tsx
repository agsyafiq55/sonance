import { memo } from "react";
import type { TunerStatus } from "../lib/types";
import "./start-button.css";

interface StartButtonProps {
  status: TunerStatus;
  start(): void;
  stop(): void;
}

const LABELS: Record<TunerStatus, string> = {
  idle: "start tuning",
  starting: "starting…",
  listening: "stop",
  error: "try again",
};

/** `[ start tuning ]`: full width, at the bottom, in thumb reach. */
export const StartButton = memo(function StartButton({ status, start, stop }: StartButtonProps) {
  const listening = status === "listening";
  return (
    <button
      type="button"
      className={listening ? "start is-stop" : "start"}
      disabled={status === "starting"}
      onClick={listening ? stop : start}
    >
      <span className="bracketed">
        <span className="start__label">{LABELS[status]}</span>
      </span>
    </button>
  );
});
