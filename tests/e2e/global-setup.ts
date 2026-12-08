import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FIXTURES } from "../../src/test/fixtures.ts";

/** Renders the WAV fixtures (gitignored) if any are missing. */
export default function globalSetup(): void {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const dir = `${root}tests/fixtures/`;
  const missing = FIXTURES.filter((f) => !existsSync(`${dir}${f.name}.wav`));
  if (missing.length === 0) return;
  console.log(`Missing audio fixtures (${missing.map((f) => f.name).join(", ")}): npm run fixtures`);
  execSync("npm run fixtures", { cwd: root, stdio: "inherit" });
}
