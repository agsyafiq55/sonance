import { describe, expect, it } from "vitest";
import {
  ANALYSIS,
  FrameAnalyzer,
  GATE,
  INITIAL_GATE,
  computeRms,
  gateIsOpen,
  rmsToLevel,
  toDb,
  updateNoiseFloor,
} from "./pitch";
import { addNoise, dbToGain } from "../test/synth";

function sine(frequency: number, sampleRate: number, length: number, amplitude = 0.1) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return out;
}

describe("level", () => {
  it("computes RMS", () => {
    expect(computeRms(new Float32Array(64))).toBe(0);
    expect(computeRms(sine(1000, 48000, 4800, 1))).toBeCloseTo(Math.SQRT1_2, 3);
  });

  it("maps -60..-10 dBFS onto 0..1 and clamps", () => {
    expect(rmsToLevel(0)).toBe(0);
    expect(rmsToLevel(dbToGain(-70))).toBe(0);
    expect(rmsToLevel(dbToGain(-60))).toBeCloseTo(0, 5);
    expect(rmsToLevel(dbToGain(-35))).toBeCloseTo(0.5, 5);
    expect(rmsToLevel(dbToGain(-10))).toBeCloseTo(1, 5);
    expect(rmsToLevel(1)).toBe(1);
  });

  it("keeps silence finite in dB", () => {
    expect(toDb(0)).toBe(-120);
  });
});

describe("noise gate", () => {
  it("never opens on digital silence", () => {
    let floor: number = GATE.initialFloorDb;
    for (let i = 0; i < 300; i++) floor = updateNoiseFloor(floor, toDb(0), false, 33);
    expect(floor).toBe(GATE.minFloorDb);
    expect(gateIsOpen({ floorDb: floor, open: false }, toDb(0))).toBe(false);
  });

  it("learns a quieter floor quickly and a louder one slowly", () => {
    let floor: number = GATE.initialFloorDb;
    for (let i = 0; i < 15; i++) floor = updateNoiseFloor(floor, -70, false, 33);
    expect(floor).toBeLessThan(-69.5);

    floor = -70;
    for (let i = 0; i < 30; i++) floor = updateNoiseFloor(floor, -50, false, 1000 / 30);
    // ~3 dB per second of unvoiced frames.
    expect(floor).toBeCloseTo(-67, 1);
  });

  it("barely moves while a note is sounding", () => {
    let floor = -65;
    // 30 s of loud voiced frames.
    for (let i = 0; i < 900; i++) floor = updateNoiseFloor(floor, -20, true, 1000 / 30);
    expect(floor).toBeLessThan(-57);
  });

  it("is clamped so a loud room cannot deafen the tuner", () => {
    let floor: number = GATE.initialFloorDb;
    for (let i = 0; i < 3000; i++) floor = updateNoiseFloor(floor, -10, false, 33);
    expect(floor).toBe(GATE.maxFloorDb);
  });

  it("has open/close hysteresis", () => {
    const floorDb = -60;
    expect(gateIsOpen({ floorDb, open: false }, -53)).toBe(false);
    expect(gateIsOpen({ floorDb, open: false }, -50)).toBe(true);
    expect(gateIsOpen({ floorDb, open: true }, -53)).toBe(true);
    expect(gateIsOpen({ floorDb, open: true }, -56)).toBe(false);
    expect(INITIAL_GATE.open).toBe(false);
  });
});

describe("FrameAnalyzer", () => {
  for (const sampleRate of [44100, 48000]) {
    it(`detects pure tones accurately at ${sampleRate} Hz`, () => {
      for (const f of [82.41, 110, 146.83, 196, 246.94, 329.63, 650]) {
        const analyzer = new FrameAnalyzer(sampleRate);
        const result = analyzer.analyze(sine(f, sampleRate, ANALYSIS.windowSize));
        expect(result.gateOpen).toBe(true);
        expect(result.clarity).toBeGreaterThan(0.99);
        expect(result.pitch).not.toBeNull();
        expect(Math.abs(1200 * Math.log2((result.pitch as number) / f))).toBeLessThan(0.5);
      }
    });
  }

  it("rejects pitches outside 70..700 Hz", () => {
    const analyzer = new FrameAnalyzer(48000);
    expect(analyzer.analyze(sine(60, 48000, 4096)).pitch).toBeNull();
    expect(analyzer.analyze(sine(900, 48000, 4096)).pitch).toBeNull();
  });

  it("returns nothing for silence and does not run the detector", () => {
    const analyzer = new FrameAnalyzer(48000);
    const r = analyzer.analyze(new Float32Array(4096));
    expect(r.gateOpen).toBe(false);
    expect(r.rawPitch).toBeNull();
    expect(r.pitch).toBeNull();
    expect(r.level).toBe(0);
  });

  it("returns nothing for white noise", () => {
    const analyzer = new FrameAnalyzer(48000);
    for (let i = 0; i < 60; i++) {
      const noise = addNoise(new Float32Array(4096), 0.03, 100 + i);
      expect(analyzer.analyze(noise).pitch).toBeNull();
    }
  });

  it("learns the floor from quiet frames", () => {
    const analyzer = new FrameAnalyzer(48000);
    for (let i = 0; i < 60; i++) analyzer.analyze(addNoise(new Float32Array(4096), 0.0003, i));
    expect(analyzer.noiseFloorDb).toBeLessThan(-69);
  });
});
