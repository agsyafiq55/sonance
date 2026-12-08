import { PitchDetector } from "pitchy";

/**
 * Frame-level analysis: level metering, an adaptive noise gate and McLeod
 * pitch detection (via pitchy). Pure: no DOM or Web Audio, so the exact same
 * code runs in the browser and in the Vitest pipeline tests.
 */

export const ANALYSIS = {
  /** Samples per analysis window (AnalyserNode.fftSize). ~85 ms at 48 kHz = 7 periods of E2. */
  windowSize: 4096,
  /** Analyses per second; the rAF loop is throttled to this. */
  rateHz: 30,
  /** Raw detector output outside this range is discarded. */
  minHz: 70,
  maxHz: 700,
  /** MPM clarity (NSDF peak height) required to accept a frame. */
  clarityThreshold: 0.9,
  /** Filters in front of the analyser (see useTuner). */
  highpassHz: 60,
  lowpassHz: 1200,
} as const;

/* ------------------------------------------------------------------ level */

/** dBFS of an RMS value, floored at -120 so silence stays finite. */
export function toDb(rms: number): number {
  return rms > 1e-6 ? 20 * Math.log10(rms) : -120;
}

export function computeRms(buffer: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}

const LEVEL_MIN_DB = -60;
const LEVEL_MAX_DB = -10;

/** Perceptual 0..1 meter value: -60 dBFS -> 0, -10 dBFS -> 1, linear in dB. */
export function rmsToLevel(rms: number): number {
  const t = (toDb(rms) - LEVEL_MIN_DB) / (LEVEL_MAX_DB - LEVEL_MIN_DB);
  return Math.min(1, Math.max(0, t));
}

/* ------------------------------------------------------------- noise gate */

export const GATE = {
  /** Starting guess for the room noise floor. */
  initialFloorDb: -60,
  /** The floor never drops below this, so digital silence can never open the gate. */
  minFloorDb: -75,
  /** ...nor rises above this, so a loud room can't make the tuner deaf. */
  maxFloorDb: -35,
  /** Gate opens this far above the floor... */
  openDb: 9,
  /** ...and closes when the signal falls back to this (hysteresis for decaying notes). */
  closeDb: 5,
  /** Fraction of the gap closed per frame when a frame is quieter than the floor. */
  fallRate: 0.25,
  /** Max dB/s the floor rises on frames with no confident pitch. */
  riseDbPerSec: 3,
  /**
   * Max dB/s the floor rises while a pitch is present: slow enough that minutes
   * of playing barely move it, but a constant tonal hum is learned eventually.
   */
  voicedRiseDbPerSec: 0.25,
} as const;

export interface GateState {
  floorDb: number;
  open: boolean;
}

export const INITIAL_GATE: GateState = { floorDb: GATE.initialFloorDb, open: false };

/** Whether a frame at `rmsDb` passes the gate, with open/close hysteresis. */
export function gateIsOpen(state: GateState, rmsDb: number): boolean {
  const margin = state.open ? GATE.closeDb : GATE.openDb;
  return rmsDb > state.floorDb + margin;
}

/**
 * Tracks the noise floor in dB: falls quickly toward quieter frames, rises
 * slowly (rate-limited per second) otherwise, and clamps to sane bounds.
 */
export function updateNoiseFloor(
  floorDb: number,
  rmsDb: number,
  voiced: boolean,
  dtMs: number,
): number {
  let next: number;
  if (rmsDb < floorDb) {
    next = floorDb + (rmsDb - floorDb) * GATE.fallRate;
  } else {
    const rate = voiced ? GATE.voicedRiseDbPerSec : GATE.riseDbPerSec;
    const maxStep = (rate * Math.min(dtMs, 250)) / 1000;
    next = floorDb + Math.min(rmsDb - floorDb, maxStep);
  }
  return Math.min(GATE.maxFloorDb, Math.max(GATE.minFloorDb, next));
}

/* --------------------------------------------------------------- analysis */

export interface FrameAnalysis {
  rms: number;
  /** 0..1 meter value. */
  level: number;
  /** Noise floor (linear RMS) after this frame. */
  noiseFloor: number;
  gateOpen: boolean;
  /** Detector output before gating/range checks (null when the gate is closed). */
  rawPitch: number | null;
  clarity: number;
  /** Accepted pitch in Hz: gate open, clarity >= threshold, within range. */
  pitch: number | null;
}

/**
 * Stateful per-stream analyser: owns the pitchy detector (preallocated for one
 * window size) and the noise-gate state. Create one per AudioContext.
 */
export class FrameAnalyzer {
  readonly sampleRate: number;
  readonly windowSize: number;
  private readonly detector: PitchDetector<Float32Array>;
  private gate: GateState = INITIAL_GATE;

  constructor(sampleRate: number, windowSize: number = ANALYSIS.windowSize) {
    this.sampleRate = sampleRate;
    this.windowSize = windowSize;
    this.detector = PitchDetector.forFloat32Array(windowSize);
    // Volume gating is ours; pitchy's k (peak-picking threshold) stays at the
    // paper's 0.9 so it prefers the true period over its sub-multiples.
    this.detector.minVolumeAbsolute = 0;
  }

  get noiseFloorDb(): number {
    return this.gate.floorDb;
  }

  reset(): void {
    this.gate = INITIAL_GATE;
  }

  /** `dtMs` is the time since the previous analysed frame. */
  analyze(buffer: Float32Array, dtMs: number = 1000 / ANALYSIS.rateHz): FrameAnalysis {
    const rms = computeRms(buffer);
    const rmsDb = toDb(rms);
    const open = gateIsOpen(this.gate, rmsDb);

    let rawPitch: number | null = null;
    let clarity = 0;
    if (open) {
      const [p, c] = this.detector.findPitch(buffer, this.sampleRate);
      if (Number.isFinite(p) && p > 0) {
        rawPitch = p;
        clarity = Number.isFinite(c) ? c : 0;
      }
    }

    const pitch =
      rawPitch !== null &&
      clarity >= ANALYSIS.clarityThreshold &&
      rawPitch >= ANALYSIS.minHz &&
      rawPitch <= ANALYSIS.maxHz
        ? rawPitch
        : null;

    this.gate = {
      floorDb: updateNoiseFloor(this.gate.floorDb, rmsDb, pitch !== null, dtMs),
      open,
    };

    return {
      rms,
      level: rmsToLevel(rms),
      noiseFloor: 10 ** (this.gate.floorDb / 20),
      gateOpen: open,
      rawPitch,
      clarity,
      pitch,
    };
  }
}

/* ------------------------------------------------------------------ notes */

export function centsBetween(frequency: number, reference: number): number {
  return 1200 * Math.log2(frequency / reference);
}
