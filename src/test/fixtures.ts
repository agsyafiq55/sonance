/**
 * The WAV fixtures for the browser e2e test (Chrome's fake mic loops them).
 * Rendered by `npm run fixtures`, and run through the pure pipeline in
 * pipeline.test.ts so a broken fixture fails fast in unit tests.
 *
 * Imported by Node with type stripping: `.ts` extensions, erasable syntax only.
 */
import { addNoise, dbToGain, detune, harmonicPluck, karplusStrong, normalizePeak, repeatPlucks } from "./synth.ts";

export const FIXTURE_SAMPLE_RATE = 48000;
const DURATION = 6;
const PLUCK_EVERY = 2;
const FIRST_PLUCK = 0.25;

export type FixtureString = "E2" | "A2" | "D3" | "G3" | "B3" | "E4";

export interface FixtureSpec {
  /** File name without extension. */
  name: string;
  string: FixtureString;
  /** Expected reading in cents. */
  cents: number;
  synth: "karplus-strong" | "weak-fundamental";
}

const NOMINAL: Record<FixtureString, number> = {
  E2: 82.41,
  A2: 110,
  D3: 146.83,
  G3: 196,
  B3: 246.94,
  E4: 329.63,
};

export const FIXTURES: readonly FixtureSpec[] = [
  ...(Object.keys(NOMINAL) as FixtureString[]).map(
    (id): FixtureSpec => ({ name: id, string: id, cents: 0, synth: "karplus-strong" }),
  ),
  { name: "E2-flat20", string: "E2", cents: -20, synth: "karplus-strong" },
  { name: "A2-sharp20", string: "A2", cents: 20, synth: "karplus-strong" },
  // Fundamental 30 dB under the 2nd harmonic: a phone mic's view of a low E.
  { name: "E2-weak-fundamental", string: "E2", cents: 0, synth: "weak-fundamental" },
];

/** ~6 s mono: a pluck every 2 s over a -70 dBFS noise floor, peak -6 dBFS. */
export function renderFixture(spec: FixtureSpec): Float32Array {
  const frequency = detune(NOMINAL[spec.string], spec.cents);
  const signal = repeatPlucks(
    (seed) =>
      spec.synth === "karplus-strong"
        ? karplusStrong({ frequency, sampleRate: FIXTURE_SAMPLE_RATE, duration: DURATION, t60: 4, seed })
        : harmonicPluck({
            frequency,
            sampleRate: FIXTURE_SAMPLE_RATE,
            duration: DURATION,
            t60: 4,
            seed,
            fundamentalDb: -30,
          }),
    FIXTURE_SAMPLE_RATE,
    DURATION,
    PLUCK_EVERY,
    FIRST_PLUCK,
  );
  normalizePeak(signal, dbToGain(-6));
  return addNoise(signal, dbToGain(-70), 99);
}
