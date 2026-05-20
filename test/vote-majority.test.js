import assert from "node:assert/strict";
import test from "node:test";

import { votesNeededStrictMajority } from "../src/vote-majority.js";

test("strict majority quorum (greater than half, rounded)", () => {
  assert.equal(votesNeededStrictMajority(1), 1);
  assert.equal(votesNeededStrictMajority(2), 2);
  assert.equal(votesNeededStrictMajority(3), 2);
  assert.equal(votesNeededStrictMajority(5), 3);
  assert.equal(votesNeededStrictMajority(6), 4);
});
