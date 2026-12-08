import { centsBetween } from "./pitch";
import {
  STANDARD_TUNING,
  type StringId,
  type TunerMode,
  type TunerReading,
} from "./types";

/**
 * Turns a stream of raw per-frame pitches into a stable tuner reading:
 * string selection (manual lock or auto with hysteresis and octave-error
 * handling), median + EMA smoothing, in-tune hysteresis and a short hold when
 * the signal drops. Pure: no DOM, driven entirely by the timestamps it is fed.
 */

export const TRACKER = {
  /** Keep showing the last reading this long after the signal drops. */
  holdMs: 1500,
  /** A gap longer than this restarts smoothing (a new pluck may be retuned). */
  gapResetMs: 250,
  medianSize: 5,
  emaAlpha: 0.3,
  /** Auto: consecutive frames that must agree before the first lock... */
  lockFrames: 2,
  /** ...and before switching away from an existing lock. */
  switchFrames: 4,
  /** Auto: a different string must be this much closer (cents) than the lock to count. */
  switchMarginCents: 50,
  /** Tolerance for "this pitch is an octave of X". */
  octaveToleranceCents: 50,
  /** Auto: a raw pitch this close to a string is taken at face value, never folded. */
  directMatchCents: 150,
  /** Auto: farther than this from every string (after octave checks) is ignored. */
  autoMaxCents: 400,
  /** Manual: fold by octaves into +/- this many cents of the locked string. */
  foldRangeCents: 600,
  inTuneEnterCents: 5,
  inTuneExitCents: 7,
} as const;

const FREQ_BY_ID = new Map<StringId, number>(STANDARD_TUNING.map((s) => [s.id, s.frequency]));

export function stringFrequency(id: StringId): number {
  const f = FREQ_BY_ID.get(id);
  if (f === undefined) throw new Error(`Unknown string ${id}`);
  return f;
}

export interface StringMatch {
  id: StringId;
  /** Frequency attributed to the string (possibly octave-folded). */
  frequency: number;
  cents: number;
}

/** Nearest standard-tuning string by absolute cents. */
export function nearestString(frequency: number): StringMatch {
  let best: StringMatch | null = null;
  for (const s of STANDARD_TUNING) {
    const cents = centsBetween(frequency, s.frequency);
    if (best === null || Math.abs(cents) < Math.abs(best.cents)) {
      best = { id: s.id, frequency, cents };
    }
  }
  // STANDARD_TUNING is non-empty, so best is always set.
  return best as StringMatch;
}

/** Manual mode: move `frequency` by whole octaves into +/-600 cents of `target`. */
export function foldToString(frequency: number, target: number): number {
  let f = frequency;
  while (centsBetween(f, target) > TRACKER.foldRangeCents) f /= 2;
  while (centsBetween(f, target) < -TRACKER.foldRangeCents) f *= 2;
  return f;
}

/**
 * Auto mode: which string does a raw pitch belong to?
 *
 * 1. Octave guard. If a string is locked and the pitch sits within +/-50 cents
 *    of twice (or half) the lock's current frequency, it is the detector
 *    jumping an octave on the same string (phone mics barely capture the E2/A2
 *    fundamental, so the 2nd harmonic dominates): keep the lock and fold.
 * 2. Direct match. If the pitch is within 150 cents of a string, take it as
 *    is. No string is closer than 200 cents to an octave of another string
 *    (2*E2=164.8 is +200 from D3, 2*A2=220 is -200 from B3, 2*D3=293.7 is
 *    -200 from E4), so an in-tune or moderately detuned real string, such as
 *    D3 at 146.83 or E4 at 329.63, is never reinterpreted.
 * 3. Octave fallback. Otherwise, if f/2 (an octave-up error, the common case,
 *    tried first)
 *    or 2f (octave-down) lands within 50 cents of a string, use that string.
 *    This turns 164.8 into E2, 220 into A2 and 293.7 into D3 even with no
 *    prior lock. Only exact-ish string matches are accepted, so folding can
 *    only move a reading onto a real string.
 * 4. Otherwise the nearest string, unless it is more than 400 cents away.
 *
 * Remaining ambiguity: a string detuned by more than ~150 cents whose octave
 * happens to land on another string (e.g. E4 at -150 vs a D3 octave error)
 * may be misattributed; manual mode is the escape hatch.
 */
export function resolveAutoString(
  frequency: number,
  lock: StringId | null,
  lockFrequency: number | null,
): StringMatch | null {
  if (lock !== null) {
    const ref = lockFrequency ?? stringFrequency(lock);
    const tol = TRACKER.octaveToleranceCents;
    if (Math.abs(centsBetween(frequency, 2 * ref)) <= tol) {
      const f = frequency / 2;
      return { id: lock, frequency: f, cents: centsBetween(f, stringFrequency(lock)) };
    }
    if (Math.abs(centsBetween(frequency, ref / 2)) <= tol) {
      const f = frequency * 2;
      return { id: lock, frequency: f, cents: centsBetween(f, stringFrequency(lock)) };
    }
  }

  const direct = nearestString(frequency);
  if (Math.abs(direct.cents) <= TRACKER.directMatchCents) return direct;

  // f/2 first: it is the far more common MPM failure, and since 4*E2 == E4
  // the two candidates can tie (164.8 Hz is both 2*E2 and E4/2).
  for (const alt of [frequency / 2, frequency * 2]) {
    const m = nearestString(alt);
    if (Math.abs(m.cents) <= TRACKER.octaveToleranceCents) return m;
  }

  return Math.abs(direct.cents) <= TRACKER.autoMaxCents ? direct : null;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface Pending {
  id: StringId;
  count: number;
  frequencies: number[];
}

export class StringTracker {
  private mode: TunerMode | null = null;
  private target: StringId | null = null;
  private pending: Pending | null = null;
  private recent: number[] = [];
  private emaCents: number | null = null;
  private inTune = false;
  private lastAcceptedAt = -Infinity;
  private reading: TunerReading | null = null;

  reset(): void {
    this.target = null;
    this.pending = null;
    this.resetSmoothing();
    this.lastAcceptedAt = -Infinity;
    this.reading = null;
  }

  /**
   * Feed one analysed frame. `rawHz` is the accepted detector pitch or null
   * (silence / unclear). Returns the reading to display; the same object is
   * returned while it is being held, so callers can compare by identity.
   */
  update(
    rawHz: number | null,
    clarity: number,
    timestampMs: number,
    mode: TunerMode,
  ): TunerReading | null {
    if (mode !== this.mode) {
      this.mode = mode;
      this.reset();
    }

    const valid = rawHz !== null && Number.isFinite(rawHz) && rawHz > 0;
    const match = valid ? this.match(rawHz, mode) : null;
    if (match === null) {
      this.pending = null;
      return this.hold(timestampMs);
    }

    if (match.id !== this.target) {
      // Auto mode only: manual matches always equal the target.
      const needed = this.target === null ? TRACKER.lockFrames : TRACKER.switchFrames;
      if (this.pending?.id === match.id) {
        this.pending.count += 1;
        this.pending.frequencies.push(match.frequency);
      } else {
        this.pending = { id: match.id, count: 1, frequencies: [match.frequency] };
      }
      if (this.pending.count < needed) return this.hold(timestampMs);

      const confirmed = this.pending;
      this.pending = null;
      this.target = confirmed.id;
      this.resetSmoothing();
      this.recent = confirmed.frequencies.slice(-TRACKER.medianSize);
      return this.accept(clarity, timestampMs);
    }

    this.pending = null;
    if (timestampMs - this.lastAcceptedAt > TRACKER.gapResetMs) this.resetSmoothing();
    this.recent.push(match.frequency);
    if (this.recent.length > TRACKER.medianSize) this.recent.shift();
    return this.accept(clarity, timestampMs);
  }

  private match(rawHz: number, mode: TunerMode): StringMatch | null {
    if (mode !== "auto") {
      const targetHz = stringFrequency(mode);
      const f = foldToString(rawHz, targetHz);
      this.target = mode;
      return { id: mode, frequency: f, cents: centsBetween(f, targetHz) };
    }

    const lockHz = this.target !== null && this.reading !== null ? this.reading.frequency : null;
    const m = resolveAutoString(rawHz, this.target, lockHz);
    if (m === null || this.target === null || m.id === this.target) return m;

    // Hysteresis: stay on the lock unless the new string is clearly closer.
    const lockCents = centsBetween(rawHz, stringFrequency(this.target));
    if (Math.abs(lockCents) <= Math.abs(m.cents) + TRACKER.switchMarginCents) {
      return { id: this.target, frequency: rawHz, cents: lockCents };
    }
    return m;
  }

  private accept(clarity: number, timestampMs: number): TunerReading {
    const target = this.target as StringId;
    const targetHz = stringFrequency(target);
    const medianCents = centsBetween(median(this.recent), targetHz);
    this.emaCents =
      this.emaCents === null
        ? medianCents
        : this.emaCents + TRACKER.emaAlpha * (medianCents - this.emaCents);
    const cents = this.emaCents;
    const abs = Math.abs(cents);
    this.inTune = this.inTune ? abs <= TRACKER.inTuneExitCents : abs <= TRACKER.inTuneEnterCents;
    this.lastAcceptedAt = timestampMs;
    this.reading = {
      frequency: targetHz * 2 ** (cents / 1200),
      target,
      targetHz,
      cents,
      clarity,
      inTune: this.inTune,
    };
    return this.reading;
  }

  private hold(timestampMs: number): TunerReading | null {
    if (this.reading !== null && timestampMs - this.lastAcceptedAt <= TRACKER.holdMs) {
      return this.reading;
    }
    if (this.reading !== null || this.target !== null) {
      // Signal gone: forget the lock so the next pluck is judged afresh.
      const pending = this.pending;
      this.reset();
      this.pending = pending;
    }
    return null;
  }

  private resetSmoothing(): void {
    this.recent = [];
    this.emaCents = null;
    this.inTune = false;
  }
}
