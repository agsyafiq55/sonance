import { defineConfig } from "vitest/config";

// Standalone from vite.config.ts: the audio engine tests are pure TS and need
// neither the React nor the Tailwind plugin.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
