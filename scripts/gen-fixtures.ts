/**
 * Writes the e2e audio fixtures to tests/fixtures/*.wav (16-bit mono 48 kHz).
 *
 *   npm run fixtures
 *
 * Runs on plain Node 22.6+ via type stripping, so: `.ts` import extensions and
 * erasable TypeScript only.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FIXTURES, FIXTURE_SAMPLE_RATE, renderFixture } from "../src/test/fixtures.ts";
import { encodeWav16 } from "../src/test/synth.ts";

const outDir = new URL("../tests/fixtures/", import.meta.url);
mkdirSync(outDir, { recursive: true });

for (const spec of FIXTURES) {
  const file = new URL(`${spec.name}.wav`, outDir);
  const samples = renderFixture(spec);
  writeFileSync(file, encodeWav16(samples, FIXTURE_SAMPLE_RATE));
  const seconds = (samples.length / FIXTURE_SAMPLE_RATE).toFixed(1);
  console.log(`${fileURLToPath(file)}  ${spec.string} ${spec.cents >= 0 ? "+" : ""}${spec.cents}c  ${seconds}s`);
}
