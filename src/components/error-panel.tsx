import type { ReactNode } from "react";
import type { TunerError, TunerErrorKind } from "../lib/types";
import "./error-panel.css";

interface Help {
  title: string;
  tips: ReadonlyArray<ReactNode>;
}

const HELP: Record<TunerErrorKind, Help> = {
  insecure: {
    title: "this page needs https",
    tips: [
      "browsers only share the microphone with secure pages.",
      "open sonance from its https:// address (or localhost) and try again.",
    ],
  },
  denied: {
    title: "microphone access is blocked",
    tips: [
      <>
        iphone (safari): tap <kbd>aA</kbd> in the address bar → website settings → microphone →
        allow, then reload.
      </>,
      "android (chrome): tap the icon left of the address → permissions → microphone → allow, then reload.",
      "desktop: click the icon left of the address and allow the microphone.",
    ],
  },
  "no-device": {
    title: "no microphone found",
    tips: [
      "plug in or switch on a microphone, or open sonance on your phone.",
      "check that the system has an input device selected.",
    ],
  },
  busy: {
    title: "the microphone is busy",
    tips: [
      "another app or tab is using it: a call, a recorder, another tuner.",
      "close that app, then try again.",
    ],
  },
  unsupported: {
    title: "this browser can't listen",
    tips: [
      "it has no microphone or web audio support.",
      "try a current safari, chrome or firefox.",
    ],
  },
  unknown: {
    title: "something went wrong",
    tips: ["reload the page and try again. if it keeps happening, try another browser."],
  },
};

/** What went wrong, in words, and how to fix it on the phone in hand. */
export function ErrorPanel({ error }: { error: TunerError }) {
  const help = HELP[error.kind];
  return (
    <section className="panel error" role="alert" aria-labelledby="error-title">
      <h2 className="panel-title error__title" id="error-title">
        error: {error.kind}
      </h2>
      <p className="error__headline">{help.title}</p>
      {/* The browser's own words, case kept (samp is exempt from the lowercase rule). */}
      {error.message && (
        <p className="error__message mono">
          <samp>{error.message}</samp>
        </p>
      )}
      <ul className="error__tips">
        {help.tips.map((tip, i) => (
          <li key={i}>{tip}</li>
        ))}
      </ul>
    </section>
  );
}
