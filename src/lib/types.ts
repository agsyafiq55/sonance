export type StringId = "E2" | "A2" | "D3" | "G3" | "B3" | "E4";

/** Standard tuning, low (6th string) to high (1st string). A4 = 440 Hz. */
export const STANDARD_TUNING: ReadonlyArray<{
  id: StringId;
  frequency: number;
  label: string;
}> = [
  { id: "E2", frequency: 82.41, label: "e" },
  { id: "A2", frequency: 110.0, label: "a" },
  { id: "D3", frequency: 146.83, label: "d" },
  { id: "G3", frequency: 196.0, label: "g" },
  { id: "B3", frequency: 246.94, label: "b" },
  { id: "E4", frequency: 329.63, label: "e" },
];

export type TunerMode = "auto" | StringId;

export type TunerStatus = "idle" | "starting" | "listening" | "error";

export type TunerErrorKind =
  | "insecure"
  | "unsupported"
  | "denied"
  | "no-device"
  | "busy"
  | "unknown";

export interface TunerError {
  kind: TunerErrorKind;
  message: string;
}

export interface TunerReading {
  /** Smoothed detected frequency in Hz (after octave folding in manual mode). */
  frequency: number;
  /** The string being tuned toward. */
  target: StringId;
  targetHz: number;
  /** Smoothed deviation from target; negative = flat. */
  cents: number;
  /** 0..1 detector confidence. */
  clarity: number;
  /** |cents| <= 5 with hysteresis. */
  inTune: boolean;
}

export interface TunerDebug {
  rawFrequency: number | null;
  clarity: number;
  rms: number;
  noiseFloor: number;
  contextState: string;
}

export interface TunerApi {
  status: TunerStatus;
  error: TunerError | null;
  /** Held ~1.5s after the signal drops, then null. */
  reading: TunerReading | null;
  /** 0..1 input level for the mic meter. */
  level: number;
  mode: TunerMode;
  setMode(mode: TunerMode): void;
  sampleRate: number | null;
  start(): void;
  stop(): void;
  /** Only populated when the page is opened with ?debug. */
  debug: TunerDebug | null;
}
