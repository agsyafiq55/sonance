import { ANALYSIS, FrameAnalyzer, type FrameAnalysis } from "../lib/pitch";
import { StringTracker } from "../lib/tracker";
import type { TunerMode, TunerReading } from "../lib/types";
import { browserFilterChain } from "./synth";

export interface PipelineFrame {
  /** Seconds from the start of the signal (end of the analysis window). */
  t: number;
  analysis: FrameAnalysis;
  reading: TunerReading | null;
}

export interface PipelineOptions {
  mode?: TunerMode;
  windowSize?: number;
  /** Apply the browser's highpass/lowpass chain first. Default true. */
  filter?: boolean;
}

/**
 * Runs exactly what useTuner's rAF loop does, minus Web Audio: filter the
 * signal, take the latest `windowSize` samples every 1/30 s (zeros before the
 * stream starts, like a fresh AnalyserNode), analyse, track.
 */
export function runPipeline(
  signal: Float32Array,
  sampleRate: number,
  options: PipelineOptions = {},
): PipelineFrame[] {
  const windowSize = options.windowSize ?? ANALYSIS.windowSize;
  const mode = options.mode ?? "auto";
  const input =
    options.filter === false
      ? signal
      : browserFilterChain(signal, sampleRate, ANALYSIS.highpassHz, ANALYSIS.lowpassHz);

  const analyzer = new FrameAnalyzer(sampleRate, windowSize);
  const tracker = new StringTracker();
  const buf = new Float32Array(windowSize);
  const hop = sampleRate / ANALYSIS.rateHz;
  const frames: PipelineFrame[] = [];

  for (let k = 1; ; k++) {
    const end = Math.round(k * hop);
    if (end > input.length) break;
    const start = end - windowSize;
    if (start >= 0) {
      buf.set(input.subarray(start, end));
    } else {
      buf.fill(0, 0, -start);
      buf.set(input.subarray(0, end), -start);
    }
    const t = end / sampleRate;
    const analysis = analyzer.analyze(buf, 1000 / ANALYSIS.rateHz);
    const reading = tracker.update(analysis.pitch, analysis.clarity, t * 1000, mode);
    frames.push({ t, analysis, reading });
  }
  return frames;
}
