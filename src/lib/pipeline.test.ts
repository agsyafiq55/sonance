import { afterAll, describe, expect, it } from "vitest";
import { ANALYSIS, FrameAnalyzer } from "./pitch";
import { STANDARD_TUNING, type StringId, type TunerMode } from "./types";
import { runPipeline, type PipelineFrame } from "../test/pipeline";
import { FIXTURES, FIXTURE_SAMPLE_RATE, renderFixture } from "../test/fixtures";
import {
  addNoise,
  browserFilterChain,
  dbToGain,
  detune,
  harmonicPluck,
  karplusStrong,
  placeAt,
  rmsOf,
} from "../test/synth";

/**
 * End-to-end tests of the pure pipeline (filters -> 4096-sample windows every
 * 1/30 s -> MPM -> gate -> tracker) on synthetic plucks.
 */

const SAMPLE_RATES = [44100, 48000] as const;
const DETUNES = [0, -10, 10, -30, 30] as const;
const ONSET = 0.5; // seconds of noise before the pluck, so the gate can learn
const DURATION = 3;
/** Judge the smoothed reading over this window after the onset. */
const SETTLE = 0.5;
const JUDGE_UNTIL = 2.0;
const TOLERANCE_CENTS = 2;

type Synth = "karplus-strong" | "weak-fundamental";

interface Case {
  synth: Synth;
  sampleRate: number;
  id: StringId;
  cents: number;
  fundamentalDb?: number;
  mode?: TunerMode;
  level?: number;
}

/** Pluck at `level` peak amplitude, preceded by noise, with white noise at -40 dB re the pluck RMS. */
function makeSignal(c: Case): Float32Array {
  const frequency = detune(STANDARD_TUNING.find((s) => s.id === c.id)?.frequency ?? 0, c.cents);
  const options = {
    frequency,
    sampleRate: c.sampleRate,
    duration: DURATION - ONSET,
    amplitude: c.level ?? 0.3,
    seed: Math.round(frequency * 10),
  };
  const pluck =
    c.synth === "karplus-strong"
      ? karplusStrong(options)
      : harmonicPluck({ ...options, fundamentalDb: c.fundamentalDb ?? -20 });
  const noiseRms = rmsOf(pluck, 0, Math.round(0.5 * c.sampleRate)) * dbToGain(-40);
  return addNoise(placeAt(pluck, c.sampleRate, ONSET, DURATION), noiseRms, 7);
}

interface Stats {
  frames: PipelineFrame[];
  /** First time (s after onset) a reading appeared. */
  firstReading: number | null;
  wrongTarget: number;
  judged: number;
  missing: number;
  maxError: number;
  meanError: number;
}

function evaluate(c: Case): Stats {
  const frames = runPipeline(makeSignal(c), c.sampleRate, { mode: c.mode ?? "auto" });
  let firstReading: number | null = null;
  let wrongTarget = 0;
  let judged = 0;
  let missing = 0;
  let maxError = 0;
  let sumError = 0;
  for (const f of frames) {
    const since = f.t - ONSET;
    if (f.reading) {
      firstReading ??= since;
      if (f.reading.target !== c.id) wrongTarget++;
    }
    if (since >= SETTLE && since <= JUDGE_UNTIL) {
      if (!f.reading) {
        missing++;
        continue;
      }
      judged++;
      const err = f.reading.cents - c.cents;
      maxError = Math.max(maxError, Math.abs(err));
      sumError += err;
    }
  }
  return { frames, firstReading, wrongTarget, judged, missing, maxError, meanError: sumError / Math.max(1, judged) };
}

const report: string[] = [];

afterAll(() => {
  if (report.length) {
    console.log(
      [
        "Pipeline accuracy (auto mode, smoothed cents vs truth, 0.5-2.0 s after onset):",
        "synth              sr     string detune  first(s)  max|err|  mean err",
        ...report,
      ].join("\n"),
    );
  }
});

function expectAccurate(c: Case, s: Stats) {
  expect(s.wrongTarget, "readings on the wrong string").toBe(0);
  expect(s.firstReading, "no reading at all").not.toBeNull();
  expect(s.firstReading as number).toBeLessThan(SETTLE);
  expect(s.missing, "dropouts in the judged window").toBe(0);
  expect(s.judged).toBeGreaterThan(40);
  expect(s.maxError).toBeLessThanOrEqual(TOLERANCE_CENTS);
  report.push(
    [
      c.synth.padEnd(18),
      String(c.sampleRate).padEnd(6),
      c.id.padEnd(6),
      `${c.cents > 0 ? "+" : ""}${c.cents}`.padStart(6),
      (s.firstReading ?? NaN).toFixed(2).padStart(9),
      s.maxError.toFixed(2).padStart(9),
      s.meanError.toFixed(2).padStart(9),
    ].join(" "),
  );
}

describe("auto mode resolves every string, in tune and detuned", () => {
  for (const synth of ["karplus-strong", "weak-fundamental"] as const) {
    for (const sampleRate of SAMPLE_RATES) {
      describe(`${synth} @ ${sampleRate} Hz`, () => {
        for (const s of STANDARD_TUNING) {
          it(`${s.id} at ${DETUNES.join("/")} cents`, () => {
            for (const cents of DETUNES) {
              const c: Case = { synth, sampleRate, id: s.id, cents };
              expectAccurate(c, evaluate(c));
            }
          });
        }
      });
    }
  }
});

describe("octave errors", () => {
  for (const sampleRate of SAMPLE_RATES) {
    it(`manual E2 lock reads E2 when the 2nd harmonic dominates (@ ${sampleRate})`, () => {
      for (const fundamentalDb of [-20, -30, -60]) {
        for (const cents of [0, -20]) {
          const c: Case = { synth: "weak-fundamental", sampleRate, id: "E2", cents, fundamentalDb, mode: "E2" };
          const s = evaluate(c);
          expect(s.wrongTarget).toBe(0);
          expect(s.missing).toBe(0);
          expect(s.maxError).toBeLessThanOrEqual(TOLERANCE_CENTS);
        }
      }
    });

    it(`auto mode survives a -30 dB / missing fundamental on every string (@ ${sampleRate})`, () => {
      for (const s of STANDARD_TUNING) {
        for (const fundamentalDb of [-30, -60]) {
          const c: Case = { synth: "weak-fundamental", sampleRate, id: s.id, cents: -10, fundamentalDb };
          const r = evaluate(c);
          expect(r.wrongTarget, `${s.id} @ ${fundamentalDb} dB`).toBe(0);
          expect(r.maxError, `${s.id} @ ${fundamentalDb} dB`).toBeLessThanOrEqual(TOLERANCE_CENTS);
        }
      }
    });
  }

  it("a real D3 and a real E4 are not folded by the octave heuristic", () => {
    for (const id of ["D3", "E4"] as const) {
      for (const synth of ["karplus-strong", "weak-fundamental"] as const) {
        for (const cents of [-30, 0, 30]) {
          const r = evaluate({ synth, sampleRate: 48000, id, cents });
          expect(r.wrongTarget).toBe(0);
          expect(r.maxError).toBeLessThanOrEqual(TOLERANCE_CENTS);
        }
      }
    }
  });
});

describe("silence and noise", () => {
  it("digital silence never produces a reading", () => {
    for (const sampleRate of SAMPLE_RATES) {
      const frames = runPipeline(new Float32Array(sampleRate * 3), sampleRate);
      expect(frames.every((f) => f.reading === null && !f.analysis.gateOpen)).toBe(true);
    }
  });

  it("white noise at any level never produces a reading", () => {
    for (const sampleRate of SAMPLE_RATES) {
      for (const db of [-70, -50, -30, -15]) {
        const noise = addNoise(new Float32Array(sampleRate * 3), dbToGain(db), 40 + db);
        const frames = runPipeline(noise, sampleRate);
        expect(frames.filter((f) => f.reading !== null).length, `${db} dBFS`).toBe(0);
      }
    }
  });

  it("noise that suddenly gets louder never produces a reading", () => {
    const sampleRate = 48000;
    const quiet = addNoise(new Float32Array(sampleRate * 2), dbToGain(-65), 1);
    const loud = addNoise(new Float32Array(sampleRate * 4), dbToGain(-35), 2);
    const signal = new Float32Array(quiet.length + loud.length);
    signal.set(quiet);
    signal.set(loud, quiet.length);
    expect(runPipeline(signal, sampleRate).every((f) => f.reading === null)).toBe(true);
  });

  it("clears the reading ~1.5 s after the note dies", () => {
    const sampleRate = 48000;
    const pluck = karplusStrong({ frequency: 110, sampleRate, duration: 1, t60: 0.6 });
    const signal = addNoise(placeAt(pluck, sampleRate, 0.5, 5), dbToGain(-70), 3);
    const frames = runPipeline(signal, sampleRate);
    const lastVoiced = frames.filter((f) => f.analysis.pitch !== null).at(-1)?.t ?? 0;
    const lastShown = frames.filter((f) => f.reading !== null).at(-1)?.t ?? 0;
    expect(lastShown - lastVoiced).toBeGreaterThan(1.4);
    expect(lastShown - lastVoiced).toBeLessThan(1.6);
    expect(frames.at(-1)?.reading).toBeNull();
  });
});

describe("realistic sequences", () => {
  it("follows the player across strings without ever showing a third string", () => {
    const sampleRate = 48000;
    const order: StringId[] = ["E2", "A2", "D3", "G3", "B3", "E4"];
    const each = 2;
    const signal = new Float32Array(sampleRate * (each * order.length + 0.5));
    order.forEach((id, i) => {
      const f = STANDARD_TUNING.find((s) => s.id === id)?.frequency ?? 0;
      const pluck = harmonicPluck({ frequency: f, sampleRate, duration: 4, seed: i });
      const offset = Math.round((0.5 + i * each) * sampleRate);
      for (let j = 0; j < pluck.length && offset + j < signal.length; j++) signal[offset + j] += pluck[j];
    });
    addNoise(signal, dbToGain(-65), 9);
    const frames = runPipeline(signal, sampleRate);
    order.forEach((id, i) => {
      const start = 0.5 + i * each;
      // While the next string sounds over the previous one's tail, allow 0.35 s to switch.
      const window = frames.filter((f) => f.t >= start + 0.35 && f.t < start + each);
      expect(window.every((f) => f.reading?.target === id), `${id}`).toBe(true);
    });
  });

  it("a soft pluck in a quiet room is still read", () => {
    const c: Case = { synth: "karplus-strong", sampleRate: 48000, id: "E2", cents: 10, level: dbToGain(-40) };
    expectAccurate(c, evaluate(c));
  });
});

describe("analysis window", () => {
  /** Raw (unsmoothed) per-frame E2 spread for a given window size. */
  function rawSpread(windowSize: number, sampleRate: number): number {
    const pluck = harmonicPluck({ frequency: 82.41, sampleRate, duration: 2 });
    addNoise(pluck, rmsOf(pluck) * dbToGain(-40), 5);
    const input = browserFilterChain(pluck, sampleRate, ANALYSIS.highpassHz, ANALYSIS.lowpassHz);
    const analyzer = new FrameAnalyzer(sampleRate, windowSize);
    const cents: number[] = [];
    for (let end = windowSize; end <= input.length; end += Math.round(sampleRate / 30)) {
      const p = analyzer.analyze(input.subarray(end - windowSize, end)).pitch;
      if (p !== null) cents.push(1200 * Math.log2(p / 82.41));
    }
    const mean = cents.reduce((a, b) => a + b, 0) / cents.length;
    return Math.sqrt(cents.reduce((a, b) => a + (b - mean) ** 2, 0) / cents.length);
  }

  it("4096 samples is enough for E2 even at 48 kHz (~7 periods)", () => {
    // A bigger window only trims raw jitter that the median+EMA already
    // absorbs, at the cost of latency and smearing while a peg is turned.
    for (const sampleRate of SAMPLE_RATES) {
      const at4096 = rawSpread(4096, sampleRate);
      const at8192 = rawSpread(8192, sampleRate);
      console.log(`E2 raw spread @ ${sampleRate}: 4096 -> ${at4096.toFixed(2)}c, 8192 -> ${at8192.toFixed(2)}c`);
      expect(at4096).toBeLessThan(1.5);
    }
  });
});

describe("e2e WAV fixtures", () => {
  for (const spec of FIXTURES) {
    it(`${spec.name} reads ${spec.string} ${spec.cents}c throughout`, () => {
      const frames = runPipeline(renderFixture(spec), FIXTURE_SAMPLE_RATE);
      const shown = frames.filter((f) => f.reading !== null);
      expect(shown.every((f) => f.reading?.target === spec.string)).toBe(true);
      // From 0.5 s after the first pluck to the end, always a reading within 2c.
      const judged = frames.filter((f) => f.t >= 0.75);
      for (const f of judged) {
        expect(f.reading, `t=${f.t.toFixed(2)}`).not.toBeNull();
        expect(Math.abs((f.reading?.cents ?? 99) - spec.cents), `t=${f.t.toFixed(2)}`).toBeLessThanOrEqual(
          TOLERANCE_CENTS,
        );
      }
    });
  }
});
