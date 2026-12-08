import { useCallback, useEffect, useState } from "react";
import {
  STANDARD_TUNING,
  type TunerApi,
  type TunerMode,
  type TunerReading,
} from "../lib/types";

const STEP_MS = 100;
/** Each string gets a slow glide from ~-40c into tune, then holds. */
const CYCLE_STEPS = 40;

function demoReading(tick: number, mode: TunerMode): TunerReading {
  const index =
    mode === "auto"
      ? Math.floor(tick / CYCLE_STEPS) % STANDARD_TUNING.length
      : STANDARD_TUNING.findIndex((s) => s.id === mode);
  const target = STANDARD_TUNING[index];
  const phase = tick % CYCLE_STEPS;
  const glide = Math.min(phase / 25, 1);
  const wobble = Math.sin(tick / 3) * 1.5;
  const cents = -40 * (1 - glide) + wobble;
  return {
    frequency: target.frequency * 2 ** (cents / 1200),
    target: target.id,
    targetHz: target.frequency,
    cents,
    clarity: 0.97,
    inTune: Math.abs(cents) <= 5,
  };
}

/** Fake tuner for `?demo`: no microphone, cycles readings so the UI can be seen. */
export function useDemoTuner(): TunerApi {
  const [listening, setListening] = useState(false);
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState<TunerMode>("auto");

  useEffect(() => {
    if (!listening) return;
    const id = window.setInterval(() => setTick((t) => t + 1), STEP_MS);
    return () => window.clearInterval(id);
  }, [listening]);

  const start = useCallback(() => setListening(true), []);
  const stop = useCallback(() => {
    setListening(false);
    setTick(0);
  }, []);

  return {
    status: listening ? "listening" : "idle",
    error: null,
    reading: listening ? demoReading(tick, mode) : null,
    level: listening ? 0.35 + 0.25 * Math.abs(Math.sin(tick / 5)) : 0,
    mode,
    setMode,
    sampleRate: listening ? 48000 : null,
    start,
    stop,
    debug: null,
  };
}
