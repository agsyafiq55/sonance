import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { FixtureString } from "../../src/test/fixtures.ts";

/** What the panel shows for each string: "string 6 · low e", "→ 82.41 hz". */
export const STRING_UI: Record<FixtureString, { number: number; meta: string; hz: string; radio: string }> = {
  E2: { number: 6, meta: "string 6 · low e", hz: "82.41", radio: "string 6, low e" },
  A2: { number: 5, meta: "string 5 · a", hz: "110.00", radio: "string 5, a" },
  D3: { number: 4, meta: "string 4 · d", hz: "146.83", radio: "string 4, d" },
  G3: { number: 3, meta: "string 3 · g", hz: "196.00", radio: "string 3, g" },
  B3: { number: 2, meta: "string 2 · b", hz: "246.94", radio: "string 2, b" },
  E4: { number: 1, meta: "string 1 · high e", hz: "329.63", radio: "string 1, high e" },
};

const BY_NUMBER = Object.fromEntries(
  (Object.keys(STRING_UI) as FixtureString[]).map((id) => [STRING_UI[id].number, id]),
) as Record<number, FixtureString>;

/** The tuner panel: a region named by its title, "tuner" or (inverted) "in tune". */
export const tunerPanel = (page: Page) =>
  page.getByRole("region", { name: /^(tuner|in tune)$/i });
export const startButton = (page: Page) => page.getByRole("button", { name: /start tuning/i });
export const stopButton = (page: Page) => page.getByRole("button", { name: /^stop$/i });

export interface PanelSample {
  /** data-state: idle | starting | listening | error | reading | in-tune. */
  state: string | null;
  string: FixtureString | null;
  /** null while the readout shows "--.-". */
  cents: number | null;
}

/** "−12.3" / "+4.0" / "±0.0" (the unit is stripped) to a number. */
export function parseCents(text: string): number | null {
  const t = text.replace("¢", "").replace("−", "-").replace("±", "").trim();
  if (t.startsWith("--")) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) throw new Error(`Unparseable cents: ${JSON.stringify(text)}`);
  return n;
}

// Runs in the page. Plain DOM; the region/test id match the locators above.
function readDom(): { state: string | null; text: string; cents: string } {
  const panel = document.querySelector<HTMLElement>('section[aria-labelledby="tuner-title"]');
  return {
    state: panel?.dataset.state ?? null,
    text: panel?.textContent ?? "",
    cents: panel?.querySelector('[data-testid="cents"]')?.textContent ?? "",
  };
}

function toSample(raw: { state: string | null; text: string; cents: string }): PanelSample {
  const reading = raw.state === "reading" || raw.state === "in-tune";
  const m = /string (\d)/.exec(raw.text);
  return {
    state: raw.state,
    string: reading && m ? BY_NUMBER[Number(m[1])] : null,
    cents: parseCents(raw.cents),
  };
}

export async function readPanel(page: Page): Promise<PanelSample> {
  return toSample(await page.evaluate(readDom));
}

/**
 * Samples the panel every `everyMs` for `durationMs`, inside the page (no
 * round trip per sample), and returns the samples that showed a reading.
 */
export async function sampleReadings(
  page: Page,
  durationMs: number,
  everyMs = 50,
): Promise<PanelSample[]> {
  const raw = await page.evaluate(
    async ({ durationMs, everyMs }) => {
      // Same reads as readDom (functions can't be passed into the page).
      const out: Array<{ state: string | null; text: string; cents: string }> = [];
      const end = performance.now() + durationMs;
      while (performance.now() < end) {
        const panel = document.querySelector<HTMLElement>('section[aria-labelledby="tuner-title"]');
        out.push({
          state: panel?.dataset.state ?? null,
          text: panel?.textContent ?? "",
          cents: panel?.querySelector('[data-testid="cents"]')?.textContent ?? "",
        });
        await new Promise((r) => setTimeout(r, everyMs));
      }
      return out;
    },
    { durationMs, everyMs },
  );
  return raw.map(toSample).filter((s) => s.string !== null);
}

/** Waits (polling) until the panel shows `string` and has been seen in tune. */
export async function expectInTune(page: Page, string: FixtureString, timeout = 4_000) {
  await expect
    .poll(() => readPanel(page), { timeout, intervals: [50] })
    .toMatchObject({ state: "in-tune", string });
}

/**
 * Asserts every sampled reading is on `string` and within `tolerance` of
 * `cents`, and (optionally) that the median is within `medianTolerance`.
 */
export function expectSteady(
  samples: PanelSample[],
  string: FixtureString,
  cents: number,
  { tolerance = 3, medianTolerance }: { tolerance?: number; medianTolerance?: number } = {},
) {
  const values = samples.map((s) => s.cents as number);
  test.info().annotations.push({
    type: "readings",
    description: samples.length
      ? `${samples.length} samples, ${string}, cents ${summary(values)}`
      : "none",
  });
  expect(samples.length, "readings sampled").toBeGreaterThan(20);
  const others = samples.filter((s) => s.string !== string);
  expect(others, `readings on another string than ${string}`).toEqual([]);
  const off = values.filter((c) => Math.abs(c - cents) > tolerance);
  expect(off, `cents outside ${cents}±${tolerance} (of ${values.length}: ${summary(values)})`).toEqual([]);
  if (medianTolerance !== undefined) {
    expect(Math.abs(median(values) - cents), `median cents (${summary(values)})`).toBeLessThanOrEqual(
      medianTolerance,
    );
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

function summary(values: number[]): string {
  return `min ${Math.min(...values)}, median ${median(values)}, max ${Math.max(...values)}`;
}

/** No sideways scrolling: the page fits the viewport width. */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(scrollWidth, `scrollWidth ${scrollWidth} > innerWidth ${innerWidth}`).toBeLessThanOrEqual(
    innerWidth,
  );
}

/** WCAG 2.x A/AA scan of the whole page. */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const violations = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    nodes: v.nodes.map((n) => n.target.join(" ")),
  }));
  expect(violations).toEqual([]);
}

/**
 * Screenshot into the test's output dir (attached to the report) and a copy
 * in test-results/screenshots/ for a quick look.
 */
export async function snap(page: Page, testInfo: TestInfo, name: string) {
  const file = `${testInfo.project.name.replace(/[^\w-]+/g, "-")}-${name}.png`;
  const body = await page.screenshot({ path: testInfo.outputPath(file) });
  mkdirSync("test-results/screenshots", { recursive: true });
  writeFileSync(`test-results/screenshots/${file}`, body);
  await testInfo.attach(name, { body, contentType: "image/png" });
}
