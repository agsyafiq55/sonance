/**
 * Deterministic guitar-like signal synthesis for tests and WAV fixtures.
 *
 * Shared by the Vitest suites and `scripts/gen-fixtures.ts`, which Node runs
 * with type stripping, so this file must stay dependency-free and use only
 * erasable TypeScript syntax.
 */

/** Small seeded PRNG so every test run and fixture is bit-identical. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function detune(frequency: number, cents: number): number {
  return frequency * 2 ** (cents / 1200);
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

export function rmsOf(signal: Float32Array, start = 0, end = signal.length): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += signal[i] * signal[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

export interface PluckOptions {
  frequency: number;
  sampleRate: number;
  /** Seconds. */
  duration: number;
  /** Peak amplitude after normalisation. Default 0.3. */
  amplitude?: number;
  /** Seconds for the fundamental to decay by 60 dB. Default 4. */
  t60?: number;
  seed?: number;
}

/**
 * Karplus-Strong plucked string with a first-order allpass fractional delay
 * (Jaffe & Smith) so the pitch is exact rather than quantised to whole samples.
 */
export function karplusStrong(options: PluckOptions): Float32Array {
  const { frequency, sampleRate, duration } = options;
  const amplitude = options.amplitude ?? 0.3;
  const t60 = options.t60 ?? 4;
  const random = mulberry32(options.seed ?? 1);
  const out = new Float32Array(Math.round(duration * sampleRate));

  // Loop delay = N (delay line) + 0.5 (two-point average) + d (allpass).
  const period = sampleRate / frequency;
  let n = Math.floor(period - 0.5);
  let d = period - 0.5 - n;
  if (d < 0.1) {
    // Keep the allpass coefficient away from its unstable/inaccurate edge.
    n -= 1;
    d += 1;
  }
  const c = (1 - d) / (1 + d);
  const loopGain = 10 ** (-3 / (frequency * t60));

  const line = new Float32Array(n);
  // Lowpassed noise burst: a softer pick, less fizz at the attack.
  let prev = 0;
  for (let i = 0; i < line.length; i++) {
    const white = random() * 2 - 1;
    prev = 0.5 * prev + 0.5 * white;
    line[i] = prev;
  }
  let mean = 0;
  for (let i = 0; i < line.length; i++) mean += line[i];
  mean /= line.length;
  for (let i = 0; i < line.length; i++) line[i] -= mean;

  let index = 0;
  let lastDelayed = 0;
  let apIn = 0;
  let apOut = 0;
  for (let i = 0; i < out.length; i++) {
    const delayed = line[index];
    const averaged = 0.5 * (delayed + lastDelayed) * loopGain;
    lastDelayed = delayed;
    const allpassed = c * averaged + apIn - c * apOut;
    apIn = averaged;
    apOut = allpassed;
    line[index] = allpassed;
    index = (index + 1) % line.length;
    out[i] = delayed;
  }
  return normalizePeak(out, amplitude);
}

export interface HarmonicOptions extends PluckOptions {
  /** Level of the fundamental relative to the 2nd harmonic. Default -20 dB. */
  fundamentalDb?: number;
  /** Highest partial. Default 8. */
  partials?: number;
  /** String stiffness B: partial n sits at n * f0 * sqrt(1 + B n^2). Default 1e-4. */
  inharmonicity?: number;
}

/**
 * Additive "phone mic" guitar: harmonics 2..8 at 2/n, a fundamental attenuated
 * (default -20 dB vs the 2nd harmonic), stiff-string inharmonicity and faster
 * decay for higher partials.
 */
export function harmonicPluck(options: HarmonicOptions): Float32Array {
  const { frequency, sampleRate, duration } = options;
  const amplitude = options.amplitude ?? 0.3;
  const t60 = options.t60 ?? 4;
  const fundamentalGain = dbToGain(options.fundamentalDb ?? -20);
  const partials = options.partials ?? 8;
  const b = options.inharmonicity ?? 1e-4;
  const random = mulberry32(options.seed ?? 2);
  const out = new Float32Array(Math.round(duration * sampleRate));
  const attack = Math.round(0.004 * sampleRate);

  for (let k = 1; k <= partials; k++) {
    const gain = k === 1 ? fundamentalGain : 2 / k;
    const f = k * frequency * Math.sqrt(1 + b * k * k);
    if (f >= sampleRate / 2) break;
    const tau = t60 / 6.9078 / (1 + 0.35 * (k - 1));
    const phase = random() * 2 * Math.PI;
    const w = (2 * Math.PI * f) / sampleRate;
    for (let i = 0; i < out.length; i++) {
      const env = Math.exp(-i / sampleRate / tau) * Math.min(1, i / attack);
      out[i] += gain * env * Math.sin(w * i + phase);
    }
  }
  return normalizePeak(out, amplitude);
}

export function normalizePeak(signal: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (let i = 0; i < signal.length; i++) max = Math.max(max, Math.abs(signal[i]));
  if (max > 0) {
    const scale = peak / max;
    for (let i = 0; i < signal.length; i++) signal[i] *= scale;
  }
  return signal;
}

/** Adds white noise with the given RMS, in place. */
export function addNoise(signal: Float32Array, rms: number, seed = 3): Float32Array {
  const random = mulberry32(seed);
  // Uniform noise in [-a, a] has RMS a / sqrt(3).
  const a = rms * Math.sqrt(3);
  for (let i = 0; i < signal.length; i++) signal[i] += (random() * 2 - 1) * a;
  return signal;
}

/** `count` copies of `pluck`, one every `everySeconds`, overlapping tails summed. */
export function repeatPlucks(
  makePluck: (seed: number) => Float32Array,
  sampleRate: number,
  duration: number,
  everySeconds: number,
  startSeconds = 0,
): Float32Array {
  const out = new Float32Array(Math.round(duration * sampleRate));
  let seed = 11;
  for (let t = startSeconds; t < duration; t += everySeconds) {
    const pluck = makePluck(seed++);
    const offset = Math.round(t * sampleRate);
    for (let i = 0; i < pluck.length && offset + i < out.length; i++) {
      out[offset + i] += pluck[i];
    }
  }
  return out;
}

/** Places `signal` after `leadSeconds` of silence inside a buffer of `duration`. */
export function placeAt(
  signal: Float32Array,
  sampleRate: number,
  leadSeconds: number,
  duration: number,
): Float32Array {
  const out = new Float32Array(Math.round(duration * sampleRate));
  const offset = Math.round(leadSeconds * sampleRate);
  for (let i = 0; i < signal.length && offset + i < out.length; i++) {
    out[offset + i] = signal[i];
  }
  return out;
}

export type BiquadType = "highpass" | "lowpass";

/**
 * RBJ-cookbook biquad, the same design Web Audio's BiquadFilterNode uses.
 * `q` is the linear Q (Web Audio takes lowpass/highpass Q in dB instead).
 */
export function biquad(
  signal: Float32Array,
  sampleRate: number,
  type: BiquadType,
  frequency: number,
  q = Math.SQRT1_2,
): Float32Array {
  const w0 = (2 * Math.PI * frequency) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  const b1 = type === "lowpass" ? 1 - cos : -(1 + cos);
  const b0 = type === "lowpass" ? (1 - cos) / 2 : (1 + cos) / 2;
  const b2 = b0;
  const a1 = -2 * cos;
  const a2 = 1 - alpha;
  const out = new Float32Array(signal.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x = signal[i];
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

/** The highpass + lowpass pair that `useTuner` puts in front of the analyser. */
export function browserFilterChain(
  signal: Float32Array,
  sampleRate: number,
  highpassHz: number,
  lowpassHz: number,
): Float32Array {
  return biquad(biquad(signal, sampleRate, "highpass", highpassHz), sampleRate, "lowpass", lowpassHz);
}

/** 16-bit PCM mono WAV. */
export function encodeWav16(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return bytes;
}
