// Test helper: a copy of the sample project (examples/northstar-launch) with the overrides the tests were written
// against (test/fixtures/northstar-overrides.json). The sample in the repo is also the landing page's live demo, so
// people's studio edits land in its overrides.json; the tests shouldn't move with them.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLE = path.join(here, "..", "examples", "northstar-launch");

export function copySample(dest, opts = {}) {
  fs.cpSync(SAMPLE, dest, { recursive: true, ...opts });
  fs.copyFileSync(path.join(here, "fixtures", "northstar-overrides.json"), path.join(dest, "overrides.json"));
  return dest;
}
