import assert from "node:assert/strict";
import test from "node:test";

import { eachSeries } from "../src/selection/tournaments/universal-folders.js";

/**
 * @param {string} path
 * @param {string} rootFolder
 * @param {string} stem
 * @param {number | null} round
 */
function ir(path, rootFolder, stem, round = null) {
  return {
    path,
    tournament: rootFolder,
    year: "2024",
    context: `${rootFolder} · 2024`,
    rootFolder,
    stem,
    round,
    seriesKey: stem.replace(/-round\d+$/i, ""),
  };
}

test("throws when index has no rootFolder / no replays", () => {
  assert.throws(() => {
    eachSeries([]).next();
  }, /No replays indexed/);
});

test("first cycle visits each top-level folder exactly once (random order)", () => {
  const indexed = [
    ir("/r/A/a", "Alpha", "a", null),
    ir("/r/B/b", "Beta", "b", null),
    ir("/r/C/c", "Gamma", "c", null),
  ];
  let ri = 0;
  /** deterministic shuffle + pool picks */
  const seq = [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.2];
  const rng = () => seq[ri++] ?? 0.5;

  const batches = [];
  for (const s of eachSeries(indexed, { rng, maxSeries: 3 })) {
    batches.push(s);
  }

  assert.equal(batches.length, 3);
  const seen = new Set(batches.map((b) => b[0].rootFolder));
  assert.equal(seen.size, 3);
});

test("Elite Addicts Championship folder is excluded from universal-folders rotation", () => {
  const elite = "Elite Addicts Championship";
  const indexed = [
    ir("/x/m-round1", elite, "p-round1", 1),
    ir("/x/m-round2", elite, "p-round2", 2),
    ir("/z/o", "Other", "o", null),
  ];

  const batches = [];
  const rng = () => 0.1;

  for (const s of eachSeries(indexed, { rng, maxSeries: 5 })) {
    batches.push(s);
  }

  assert.ok(batches.length >= 1);
  for (const b of batches) {
    assert.notEqual(b[0].rootFolder, elite);
  }
});
