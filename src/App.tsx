import { DebugOverlay } from "./components/debug-overlay";
import { ErrorPanel } from "./components/error-panel";
import { Header } from "./components/header";
import { MicMeter } from "./components/mic-meter";
import { StartButton } from "./components/start-button";
import { StatusBar } from "./components/status-bar";
import { StringTabs } from "./components/string-tabs";
import { stringInfo } from "./components/strings";
import { TunerPanel } from "./components/tuner-panel";
import { useDemoTuner } from "./hooks/use-demo-tuner";
import { useTuner } from "./hooks/use-tuner";
import type { TunerApi } from "./lib/types";

// `?demo` runs a fake tuner (no microphone) so the UI can be shown anywhere.
const useActiveTuner: () => TunerApi = new URLSearchParams(window.location.search).has("demo")
  ? useDemoTuner
  : useTuner;

/** What the prompt is "running": `tune --auto`, `tune --string e2`, or nothing at rest. */
function promptCommand({ status, mode }: TunerApi): string {
  if (status !== "starting" && status !== "listening") return "";
  if (mode === "auto") return "tune --auto";
  const s = stringInfo(mode);
  return `tune --string ${s.letter}${s.octave}`;
}

/** Only meaningful changes: the target string and in-tune state, never every cent. */
function announcement({ status, reading }: TunerApi): string {
  if (status === "starting") return "starting the microphone";
  if (status !== "listening") return "";
  if (!reading) return "listening. play a string.";
  const s = stringInfo(reading.target);
  return `string ${s.number}, ${s.name}${reading.inTune ? ", in tune" : ""}`;
}

export default function App() {
  const tuner = useActiveTuner();
  const { status, error, reading, level, mode, setMode, sampleRate, start, stop, debug } = tuner;
  const listening = status === "listening";
  const detected = mode === "auto" && reading ? reading.target : null;

  return (
    <div className="app">
      <Header command={promptCommand(tuner)} />

      <main className="frame app-main">
        {error ? (
          <ErrorPanel error={error} />
        ) : (
          <TunerPanel status={status} reading={reading} mode={mode} />
        )}
        <div className="strings">
          <div className="strings__head">
            <p className="mono muted" id="strings-label">
              string
            </p>
            <MicMeter level={level} on={listening} />
          </div>
          <StringTabs mode={mode} setMode={setMode} detected={detected} labelledBy="strings-label" />
        </div>
        <StartButton status={status} start={start} stop={stop} />
        <p className="sr-only" aria-live="polite">
          {announcement(tuner)}
        </p>
      </main>

      <StatusBar sampleRate={sampleRate} micOn={listening} />

      {debug && <DebugOverlay debug={debug} sampleRate={sampleRate} />}
    </div>
  );
}
