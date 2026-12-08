import { memo } from "react";
import "./status-bar.css";

interface StatusBarProps {
  sampleRate: number | null;
  micOn: boolean;
}

/** Inverted status bar, like the bottom line of a terminal app. */
export const StatusBar = memo(function StatusBar({ sampleRate, micOn }: StatusBarProps) {
  return (
    <footer className="statusbar">
      <div className="frame statusbar__inner">
        <p>
          {sampleRate ? `${sampleRate}hz · ` : ""}a4=440 · standard
        </p>
        <p className={micOn ? "statusbar__mic is-on" : "statusbar__mic"}>
          <span className="statusbar__dot" aria-hidden="true" />
          mic {micOn ? "on" : "off"}
        </p>
        <p className="statusbar__src">
          <a href="https://github.com/agsyafiq55/sonance" rel="noopener">
            github.com/agsyafiq55/sonance
          </a>
        </p>
      </div>
    </footer>
  );
});
