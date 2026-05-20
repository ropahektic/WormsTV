/**
 * Regression: Node's path.basename(p, ".WAgame") does not strip `.WAGame` (capital G) — log files were never found.
 */

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { expectedLogPaths } from "../src/wa.js";

test("expectedLogPaths uses stem without extension regardless of .wagame casing", () => {
  const replay = path.join("C:", "Replays", "T", "2011", "matchday11-franz-random00-round1.WAGame");
  const waDir = path.join("C:", "Games", "WA");
  const paths = expectedLogPaths(replay, waDir);
  assert.ok(
    paths.some((p) => p.endsWith(path.join("2011", "matchday11-franz-random00-round1.log"))),
    `expected .log next to replay; got:\n${paths.join("\n")}`,
  );
  assert.ok(
    !paths.some((p) => p.toLowerCase().includes(".wagame")),
    "log paths must not embed the replay extension in the filename",
  );
});
