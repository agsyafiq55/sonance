import { expect, test } from "@playwright/test";
import { FIXTURES } from "../../src/test/fixtures.ts";
import {
  STRING_UI,
  expectAccessible,
  expectInTune,
  expectNoHorizontalOverflow,
  expectSteady,
  readPanel,
  sampleReadings,
  snap,
  startButton,
  stopButton,
  tunerPanel,
} from "./helpers";

/**
 * The real pipeline: Chromium's fake microphone loops a WAV fixture (see
 * playwright.config.ts) through getUserMedia, Web Audio, pitchy and the
 * tracker. Each test's tag names the fixture its project plays.
 */

async function startListening(page: import("@playwright/test").Page, path = "/") {
  await page.goto(path);
  await startButton(page).click();
  await expect(stopButton(page)).toBeVisible();
}

/**
 * The weak-fundamental fixture is a stiff (inharmonic) string: its sharp upper
 * partials decay first, so a fresh pluck reads 2-3¢ sharp for its first frames
 * (+2.8¢ seen at Chromium's loop wrap, where smoothing restarts; a frame that
 * straddles the onset can read higher) before settling near +0.5¢. Judge it as
 * "near 0": every reading within ±4¢, the median within ±2¢.
 */
const WEAK_FUNDAMENTAL = { tolerance: 4, medianTolerance: 2 };

const IN_TUNE = FIXTURES.filter((f) => f.synth === "karplus-strong" && f.cents === 0);

test.describe("auto mode", () => {
  for (const f of IN_TUNE) {
    test(`${f.string} is detected and reads in tune`, { tag: `@${f.name}` }, async ({ page }, testInfo) => {
      const ui = STRING_UI[f.string];
      await startListening(page);

      // A pluck every 2 s: the in-tune state is seen within ~4 s of start.
      await expectInTune(page, f.string);
      const panel = tunerPanel(page);
      await expect(panel).toHaveAccessibleName("in tune");
      await expect(panel.getByText(ui.meta)).toBeVisible();
      await expect(panel.getByText(`${ui.hz} hz`)).toBeVisible();
      // Auto mode outlines the heard string in the selector.
      await expect(page.getByRole("radio", { name: `${ui.radio} (hearing)` })).toBeVisible();
      if (f.string === "E2") await snap(page, testInfo, "e2-in-tune");

      // Then it stays on that string, within ±3¢, through plucks and decays.
      expectSteady(await sampleReadings(page, 3_000), f.string, 0);
    });
  }

  test("E2 at −20¢ reads flat", { tag: "@E2-flat20" }, async ({ page }, testInfo) => {
    await startListening(page);
    await expect.poll(() => readPanel(page), { timeout: 4_000 }).toMatchObject({ string: "E2" });
    await expect(tunerPanel(page).getByText("« ♭ flat · tune up")).toBeVisible();
    await expect(tunerPanel(page)).toHaveAttribute("data-state", "reading");
    await snap(page, testInfo, "e2-flat20");
    expectSteady(await sampleReadings(page, 3_000), "E2", -20);
  });

  test("A2 at +20¢ reads sharp", { tag: "@A2-sharp20" }, async ({ page }) => {
    await startListening(page);
    await expect.poll(() => readPanel(page), { timeout: 4_000 }).toMatchObject({ string: "A2" });
    await expect(tunerPanel(page).getByText("tune down · sharp ♯ »")).toBeVisible();
    expectSteady(await sampleReadings(page, 3_000), "A2", 20);
  });

  test("E2 with a weak fundamental still resolves to E2", { tag: "@E2-weak-fundamental" }, async ({ page }) => {
    await startListening(page);
    await expectInTune(page, "E2");
    // Never another string (no octave error onto D3 at 2×E2), near 0¢.
    expectSteady(await sampleReadings(page, 3_000), "E2", 0, WEAK_FUNDAMENTAL);
  });
});

test.describe("manual lock", () => {
  test("[e2] on a weak-fundamental low E reads e2 near 0¢", { tag: "@E2-weak-fundamental" }, async ({ page }) => {
    await page.goto("/");
    const e2 = page.getByRole("radio", { name: "string 6, low e" });
    await e2.click();
    await expect(e2).toHaveAttribute("aria-checked", "true");
    await startButton(page).click();
    await expect(stopButton(page)).toBeVisible();
    // The prompt shows the locked command.
    await expect(page.getByRole("banner")).toContainText("tune --string e2");

    await expectInTune(page, "E2");
    expectSteady(await sampleReadings(page, 3_000), "E2", 0, WEAK_FUNDAMENTAL);
  });
});

test.describe("session", () => {
  test("stop returns to idle and releases the microphone", { tag: "@E2" }, async ({ page }) => {
    // Record every stream and AudioContext the app opens.
    await page.addInitScript(() => {
      const w = window as unknown as { __streams: MediaStream[]; __contexts: AudioContext[] };
      w.__streams = [];
      w.__contexts = [];
      const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        const stream = await gum(c);
        w.__streams.push(stream);
        return stream;
      };
      const Ctx = window.AudioContext;
      window.AudioContext = class extends Ctx {
        constructor(options?: AudioContextOptions) {
          super(options);
          w.__contexts.push(this);
        }
      };
    });

    await startListening(page);
    await expectInTune(page, "E2");
    await expect(page.getByRole("contentinfo")).toContainText("mic on");

    await stopButton(page).click();
    await expect(startButton(page)).toBeVisible();
    const panel = tunerPanel(page);
    await expect(panel).toHaveAttribute("data-state", "idle");
    await expect(panel.getByTestId("cents")).toHaveText("--.-¢");
    await expect(panel.getByText("any string")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toContainText("mic off");

    const released = await page.evaluate(() => {
      const w = window as unknown as { __streams: MediaStream[]; __contexts: AudioContext[] };
      return {
        streams: w.__streams.length,
        live: w.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === "live").length,
        contexts: w.__contexts.map((c) => c.state),
      };
    });
    expect(released).toEqual({ streams: 1, live: 0, contexts: ["closed"] });

    // Stays idle: no reading creeps back in.
    await page.waitForTimeout(500);
    expect(await readPanel(page)).toMatchObject({ state: "idle", string: null, cents: null });

    // And it can start again.
    await startButton(page).click();
    await expectInTune(page, "E2");
  });

  test("?debug shows the engine's raw numbers", { tag: "@E2" }, async ({ page }) => {
    await startListening(page, "/?debug");
    const debug = page.getByRole("complementary", { name: "debug readout" });
    await expect(debug).toBeVisible();
    await expect(debug).toContainText("running");
    // Raw detector output: E2 or its 2nd harmonic.
    await expect(debug).toContainText(/raw\s*(8[12]|16[45])\.\d\d hz/);
  });
});

test.describe("layout at 360px", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("no horizontal overflow, idle and listening", { tag: "@E2" }, async ({ page }) => {
    await page.goto("/");
    await expectNoHorizontalOverflow(page);
    await startButton(page).click();
    await expectInTune(page, "E2");
    await expectNoHorizontalOverflow(page);
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibility, ${colorScheme}`, () => {
    test.use({ colorScheme });

    test("in tune: no WCAG 2 A/AA violations", { tag: "@E2" }, async ({ page }, testInfo) => {
      await startListening(page);
      await expectInTune(page, "E2");
      if (colorScheme === "dark") await snap(page, testInfo, "e2-in-tune-dark");
      await expectAccessible(page);
    });
  });
}
