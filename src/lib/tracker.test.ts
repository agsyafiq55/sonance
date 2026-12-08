import { describe, expect, it } from "vitest";
import {
  StringTracker,
  TRACKER,
  foldToString,
  nearestString,
  resolveAutoString,
  stringFrequency,
} from "./tracker";
import { STANDARD_TUNING, type StringId, type TunerMode, type TunerReading } from "./types";
import { centsBetween } from "./pitch";

const FRAME_MS = 1000 / 30;
const hz = (id: StringId, cents = 0) => stringFrequency(id) * 2 ** (cents / 1200);

/** Feeds a constant pitch for `frames` frames starting at `t0`; returns the readings. */
function feed(
  tracker: StringTracker,
  pitch: number | null,
  frames: number,
  t0: number,
  mode: TunerMode = "auto",
): { readings: (TunerReading | null)[]; t: number } {
  const readings: (TunerReading | null)[] = [];
  let t = t0;
  for (let i = 0; i < frames; i++) {
    readings.push(tracker.update(pitch, 0.97, t, mode));
    t += FRAME_MS;
  }
  return { readings, t };
}

describe("resolveAutoString", () => {
  it("takes real strings at face value, including D3 and E4", () => {
    for (const s of STANDARD_TUNING) {
      for (const cents of [-100, -30, 0, 30, 100]) {
        const m = resolveAutoString(hz(s.id, cents), null, null);
        expect(m?.id).toBe(s.id);
        expect(m?.cents).toBeCloseTo(cents, 6);
      }
    }
    expect(resolveAutoString(146.83, null, null)?.id).toBe("D3");
    expect(resolveAutoString(329.63, null, null)?.id).toBe("E4");
  });

  it("folds octave-up detector errors onto the right string with no lock", () => {
    for (const s of STANDARD_TUNING) {
      for (const cents of [-30, 0, 30]) {
        const m = resolveAutoString(2 * hz(s.id, cents), null, null);
        expect(m?.id).toBe(s.id);
        expect(m?.cents).toBeCloseTo(cents, 6);
      }
    }
  });

  it("folds octave-down detector errors onto the right string with no lock", () => {
    for (const id of ["D3", "G3", "B3"] as const) {
      expect(resolveAutoString(hz(id) / 2, null, null)?.id).toBe(id);
    }
  });

  it("prefers the octave-up explanation when both fit (164.8 Hz = 2*E2 = E4/2)", () => {
    // MPM's typical failure is picking half the period (reading 2f), so a
    // stray 164.8 Hz is far more likely a weak-fundamental E2 than an E4.
    expect(resolveAutoString(164.82, null, null)?.id).toBe("E2");
  });

  it("keeps a lock through an octave jump", () => {
    // Locked on E2 reading -20c: an exact 2x frame is the same string.
    const m = resolveAutoString(2 * hz("E2", -20), "E2", hz("E2", -20));
    expect(m?.id).toBe("E2");
    expect(m?.cents).toBeCloseTo(-20, 6);
  });

  it("ignores pitches far from every string", () => {
    expect(resolveAutoString(600, null, null)).toBeNull();
  });
});

describe("foldToString", () => {
  it("folds any octave into +/-600 cents of the target", () => {
    expect(foldToString(164.82, 82.41)).toBeCloseTo(82.41, 6);
    expect(foldToString(329.64, 82.41)).toBeCloseTo(82.41, 6);
    expect(foldToString(41.2, 82.41)).toBeCloseTo(82.4, 6);
    expect(Math.abs(centsBetween(foldToString(500, 110), 110))).toBeLessThanOrEqual(600);
  });
});

describe("nearestString", () => {
  it("picks by cents, not Hz", () => {
    // The geometric midpoint of E2 and A2 is 95.2 Hz (the arithmetic one is 96.2).
    expect(nearestString(95).id).toBe("E2");
    expect(nearestString(96.5).id).toBe("A2");
  });
});

describe("StringTracker", () => {
  it("locks after two agreeing frames and smooths to the true value", () => {
    const tracker = new StringTracker();
    const { readings } = feed(tracker, hz("A2", 12), 20, 0);
    expect(readings[0]).toBeNull();
    expect(readings[1]?.target).toBe("A2");
    const last = readings.at(-1);
    expect(last?.cents).toBeCloseTo(12, 6);
    expect(last?.frequency).toBeCloseTo(hz("A2", 12), 6);
    expect(last?.targetHz).toBe(110);
  });

  it("reads E2 when the detector only ever sees its 2nd harmonic", () => {
    const tracker = new StringTracker();
    const { readings } = feed(tracker, 2 * hz("E2", -8), 15, 0);
    expect(readings.at(-1)?.target).toBe("E2");
    expect(readings.at(-1)?.cents).toBeCloseTo(-8, 6);
  });

  it("stays on E2 when octave errors are interleaved", () => {
    const tracker = new StringTracker();
    let t = 0;
    for (let i = 0; i < 60; i++) {
      const f = i % 3 === 0 ? 2 * hz("E2", 5) : hz("E2", 5);
      const r = tracker.update(f, 0.95, t, "auto");
      if (r) {
        expect(r.target).toBe("E2");
        expect(r.cents).toBeCloseTo(5, 6);
      }
      t += FRAME_MS;
    }
  });

  it("switches string only after four consecutive frames agree", () => {
    const tracker = new StringTracker();
    let { t } = feed(tracker, hz("E2"), 10, 0);
    const before = tracker.update(hz("E2"), 0.97, t, "auto");
    t += FRAME_MS;
    const r = feed(tracker, hz("A2"), TRACKER.switchFrames, t);
    expect(r.readings.slice(0, TRACKER.switchFrames - 1).every((x) => x === before)).toBe(true);
    expect(r.readings.at(-1)?.target).toBe("A2");
  });

  it("does not switch on fewer than four stray frames", () => {
    const tracker = new StringTracker();
    let { t } = feed(tracker, hz("D3"), 10, 0);
    for (let i = 0; i < 10; i++) {
      t = feed(tracker, hz("G3"), 3, t).t;
      const r = feed(tracker, hz("D3"), 1, t);
      t = r.t;
      expect(r.readings[0]?.target).toBe("D3");
    }
  });

  it("keeps a badly flat string instead of hopping to its neighbour", () => {
    const tracker = new StringTracker();
    let { t } = feed(tracker, hz("A2", -140), 10, 0);
    // Tune further down to -255c: nearer to E2 (+245c) but within the margin.
    t = feed(tracker, hz("A2", -255), 20, t).t;
    expect(tracker.update(hz("A2", -255), 0.97, t, "auto")?.target).toBe("A2");
  });

  it("holds the last reading for 1.5 s, then clears", () => {
    const tracker = new StringTracker();
    const { readings, t } = feed(tracker, hz("G3"), 10, 0);
    const last = readings.at(-1);
    const lastT = t - FRAME_MS;
    expect(tracker.update(null, 0, lastT + 1000, "auto")).toBe(last);
    expect(tracker.update(null, 0, lastT + TRACKER.holdMs, "auto")).toBe(last);
    expect(tracker.update(null, 0, lastT + TRACKER.holdMs + 1, "auto")).toBeNull();
  });

  it("forgets the lock once the hold expires", () => {
    const tracker = new StringTracker();
    let { t } = feed(tracker, hz("E2"), 10, 0);
    t = feed(tracker, null, 60, t).t;
    // A fresh B3 needs only the initial two frames, not four.
    const r = feed(tracker, hz("B3"), 2, t);
    expect(r.readings[1]?.target).toBe("B3");
  });

  it("restarts smoothing after a gap", () => {
    const tracker = new StringTracker();
    let { t } = feed(tracker, hz("B3", -20), 15, 0);
    t = feed(tracker, null, 12, t).t; // 400 ms of silence
    const r = feed(tracker, hz("B3", 15), 1, t);
    expect(r.readings[0]?.cents).toBeCloseTo(15, 6);
  });

  it("applies median then EMA", () => {
    const tracker = new StringTracker();
    let { t } = feed(tracker, hz("D3"), 10, 0);
    // A single outlier frame is removed by the median.
    const spike = tracker.update(hz("D3", 40), 0.95, t, "auto");
    t += FRAME_MS;
    expect(Math.abs(spike?.cents ?? 99)).toBeLessThan(0.01);
    // A real step is followed with EMA alpha 0.3 after the median catches up.
    const r = feed(tracker, hz("D3", 20), 30, t);
    expect(r.readings.at(-1)?.cents).toBeCloseTo(20, 2);
  });

  it("enters tune at 5 cents and leaves above 7", () => {
    const tracker = new StringTracker();
    let { t, readings } = feed(tracker, hz("E4", 6), 30, 0);
    expect(readings.at(-1)?.inTune).toBe(false);
    ({ t, readings } = feed(tracker, hz("E4", 4.5), 30, t));
    expect(readings.at(-1)?.inTune).toBe(true);
    ({ t, readings } = feed(tracker, hz("E4", 6.8), 30, t));
    expect(readings.at(-1)?.inTune).toBe(true);
    ({ readings } = feed(tracker, hz("E4", -7.5), 30, t));
    expect(readings.at(-1)?.inTune).toBe(false);
  });

  it("manual mode folds every octave onto the locked string", () => {
    const tracker = new StringTracker();
    let t = 0;
    for (const f of [hz("E2", -10), 2 * hz("E2", -10), 4 * hz("E2", -10), hz("E2", -10) / 2]) {
      const r = feed(tracker, f, 10, t, "E2");
      t = r.t;
      expect(r.readings.every((x) => x?.target === "E2")).toBe(true);
      expect(r.readings.at(-1)?.cents).toBeCloseTo(-10, 6);
      expect(r.readings.at(-1)?.frequency).toBeCloseTo(hz("E2", -10), 6);
    }
  });

  it("manual mode reads the nearest octave of a different note relative to the lock", () => {
    const tracker = new StringTracker();
    const { readings } = feed(tracker, hz("A2"), 5, 0, "E2");
    expect(readings[0]?.target).toBe("E2");
    expect(readings[0]?.cents).toBeCloseTo(500, 0);
  });

  it("resets when the mode changes", () => {
    const tracker = new StringTracker();
    const { t } = feed(tracker, hz("A2"), 10, 0, "auto");
    expect(tracker.update(null, 0, t, "D3")).toBeNull();
    expect(tracker.update(hz("A2"), 0.97, t + FRAME_MS, "D3")?.target).toBe("D3");
  });
});
