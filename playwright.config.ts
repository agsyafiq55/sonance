import { defineConfig, devices, type Project } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { FIXTURES } from "./src/test/fixtures.ts";

/**
 * End-to-end tests against the production build, in Chromium only: it is the
 * one browser that can play a WAV file into getUserMedia. The fake-mic file is
 * a launch argument, so every fixture gets its own project (and browser);
 * tests pick their fixture with a tag, e.g. `{ tag: "@E2-flat20" }`.
 */

const PORT = 4173;
const fixturesDir = fileURLToPath(new URL("./tests/fixtures/", import.meta.url));

function fakeMic(fixture: string): Project["use"] {
  return {
    permissions: ["microphone"],
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
        // Chromium loops the file for as long as the stream is open.
        `--use-file-for-fake-audio-capture=${fixturesDir}${fixture}.wav`,
      ],
    },
  };
}

/** Matches `@E2` but not `@E2-flat20`. */
function tagged(fixture: string): RegExp {
  return new RegExp(`@${fixture}(?![\\w-])`);
}

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // What Vercel serves: the production build.
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    // UI without a real signal: errors, ?demo, layout, accessibility at rest.
    {
      name: "pixel7",
      testMatch: "ui.spec.ts",
      use: { ...devices["Pixel 7"] },
    },
    // The real pipeline: one project per WAV fixture.
    ...FIXTURES.map(
      (f): Project => ({
        name: `pixel7:${f.name}`,
        testMatch: "pipeline.spec.ts",
        grep: tagged(f.name),
        use: { ...devices["Pixel 7"], ...fakeMic(f.name) },
      }),
    ),
    {
      name: "iphone14:E2",
      testMatch: "pipeline.spec.ts",
      grep: tagged("E2"),
      // iPhone 14 screen, touch and UA, still rendered by Chromium (browserName
      // wins over the descriptor's defaultBrowserType: webkit).
      use: { ...devices["iPhone 14"], browserName: "chromium", ...fakeMic("E2") },
    },
  ],
});
