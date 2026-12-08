import { STANDARD_TUNING, type StringId } from "../lib/types";

export interface StringInfo {
  id: StringId;
  /** Guitar string number: 6 (low e) to 1 (high e). */
  number: number;
  /** Note letter, e.g. "e". */
  letter: string;
  /** Scientific-pitch octave, e.g. "2". */
  octave: string;
  /** Spoken name, telling the two e strings apart. */
  name: string;
  frequency: number;
}

/** Standard tuning, low to high, with the labels the UI needs. */
export const STRINGS: ReadonlyArray<StringInfo> = STANDARD_TUNING.map((s, i) => ({
  id: s.id,
  number: STANDARD_TUNING.length - i,
  letter: s.label,
  octave: s.id.slice(1),
  name: i === 0 ? "low e" : i === STANDARD_TUNING.length - 1 ? "high e" : s.label,
  frequency: s.frequency,
}));

const BY_ID = Object.fromEntries(STRINGS.map((s) => [s.id, s])) as Record<StringId, StringInfo>;

export function stringInfo(id: StringId): StringInfo {
  return BY_ID[id];
}

const MINUS = "−";

/** Hz with two decimals: "82.41". */
export function formatHz(hz: number): string {
  return hz.toFixed(2);
}

/** Signed cents with one decimal and a real minus sign: "−12.3", "+4.0", "±0.0". */
export function formatCents(cents: number): string {
  const rounded = Math.round(cents * 10) / 10;
  if (rounded === 0) return "±0.0";
  return `${rounded < 0 ? MINUS : "+"}${Math.abs(rounded).toFixed(1)}`;
}
