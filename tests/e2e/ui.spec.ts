import { expect, test } from "@playwright/test";
import {
  expectAccessible,
  expectNoHorizontalOverflow,
  readPanel,
  startButton,
  stopButton,
  tunerPanel,
} from "./helpers";

/** The UI without a real signal: idle, errors, ?demo. No fake microphone here. */

test.describe("idle", () => {
  test("shows the tuner at rest", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/sonance/i);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/sonance, a guitar tuner/i);
    const panel = tunerPanel(page);
    await expect(panel).toHaveAttribute("data-state", "idle");
    await expect(panel.getByTestId("cents")).toHaveText("--.-¢");
    await expect(page.getByRole("radiogroup", { name: "string" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "auto-detect" })).toHaveAttribute("aria-checked", "true");
    await expect(startButton(page)).toBeEnabled();
  });

  test("string selector moves with the arrow keys", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("radio", { name: "auto-detect" }).focus();
    await page.keyboard.press("ArrowRight");
    const e2 = page.getByRole("radio", { name: "string 6, low e" });
    await expect(e2).toHaveAttribute("aria-checked", "true");
    await expect(e2).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("radio", { name: "string 1, high e" })).toHaveAttribute("aria-checked", "true");
    // In manual mode the panel names the target before a note sounds.
    await expect(tunerPanel(page).getByText("string 1 · high e")).toBeVisible();
  });
});

test.describe("errors", () => {
  test("denied microphone shows how to allow it", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
    });
    await page.goto("/");
    await startButton(page).click();
    const alert = page.getByRole("alert");
    await expect(alert.getByRole("heading")).toHaveText("error: denied");
    await expect(alert).toContainText("microphone access is blocked");
    await expect(alert).toContainText("website settings → microphone");
    await expect(page.getByRole("button", { name: /try again/i })).toBeVisible();
  });

  test("insecure page asks for https", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "isSecureContext", { get: () => false, configurable: true });
    });
    await page.goto("/");
    await startButton(page).click();
    const alert = page.getByRole("alert");
    await expect(alert.getByRole("heading")).toHaveText("error: insecure");
    await expect(alert).toContainText("this page needs https");
  });
});

test.describe("?demo", () => {
  test("shows readings after start, with no microphone", async ({ page }) => {
    await page.goto("/?demo");
    await startButton(page).click();
    await expect(stopButton(page)).toBeVisible();
    await expect
      .poll(async () => (await readPanel(page)).cents, { timeout: 3_000 })
      .not.toBeNull();
    await expect(tunerPanel(page)).toContainText("string 6 · low e");
    await stopButton(page).click();
    await expect(tunerPanel(page)).toHaveAttribute("data-state", "idle");
  });
});

test.describe("layout at 360px", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("no horizontal overflow: idle, demo listening, error", async ({ page }) => {
    await page.goto("/");
    await expectNoHorizontalOverflow(page);

    await page.goto("/?demo");
    await startButton(page).click();
    await expect.poll(async () => (await readPanel(page)).cents).not.toBeNull();
    await expectNoHorizontalOverflow(page);

    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
    });
    await page.goto("/");
    await startButton(page).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibility, ${colorScheme}`, () => {
    test.use({ colorScheme });

    test("idle: no WCAG 2 A/AA violations", async ({ page }) => {
      await page.goto("/");
      await expect(startButton(page)).toBeVisible();
      await expectAccessible(page);
    });

    test("demo in tune: no WCAG 2 A/AA violations", async ({ page }) => {
      await page.goto("/?demo");
      await startButton(page).click();
      await expect(tunerPanel(page)).toHaveAttribute("data-state", "in-tune", { timeout: 5_000 });
      await expectAccessible(page);
    });

    test("error: no WCAG 2 A/AA violations", async ({ page }) => {
      await page.addInitScript(() => {
        navigator.mediaDevices.getUserMedia = () =>
          Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
      });
      await page.goto("/");
      await startButton(page).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expectAccessible(page);
    });
  });
}
