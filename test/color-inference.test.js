/**
 * Golden-file tests: `/getlog`-style text + replay stem → overlay left/right hex colours.
 *
 * Add a case: create `test/fixtures/cases/<id>.json` with `raw`, `stem`, `expected.(leftColor|rightColor)`.
 * Run: `npm test`
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { parseReplayLog } from "../src/log-parse.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CASES_DIR = join(__dirname, "fixtures", "cases");

/**
 * @typedef {{
 *   id: string;
 *   description?: string;
 *   raw: string;
 *   stem: string;
 *   skip?: boolean;
 *   expected: {
 *     leftColor: string;
 *     rightColor: string;
 *     leftText?: string;
 *     rightText?: string;
 *     matchLine?: string;
 *     segments?: { text: string; color?: string }[];
 *   };
 * }} ColorCase
 */

const files = readdirSync(CASES_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort();

if (files.length === 0) {
  test("color inference", () => {
    assert.fail(`No JSON cases in ${CASES_DIR}`);
  });
}

for (const file of files) {
  /** @type {ColorCase} */
  const c = JSON.parse(readFileSync(join(CASES_DIR, file), "utf8"));
  const title = `${c.id ?? file}${c.description ? ` — ${c.description}` : ""}`;

  if (c.skip) {
    test.skip(title, () => {});
    continue;
  }
  test(title, () => {
    const out = parseReplayLog(c.raw, c.stem);
    const { matchDuel: d } = out;

    assert.equal(
      d.left.color,
      c.expected.leftColor,
      `left color (got ${d.left.color}, want ${c.expected.leftColor}; leftText=${d.left.text})`,
    );
    assert.equal(
      d.right.color,
      c.expected.rightColor,
      `right color (got ${d.right.color}, want ${c.expected.rightColor}; rightText=${d.right.text})`,
    );

    if (c.expected.leftText !== undefined) {
      assert.equal(d.left.text, c.expected.leftText, "left text");
    }
    if (c.expected.rightText !== undefined) {
      assert.equal(d.right.text, c.expected.rightText, "right text");
    }
    if (c.expected.matchLine !== undefined) {
      assert.equal(out.matchLine, c.expected.matchLine, "match line");
    }
    if (c.expected.segments !== undefined) {
      assert.deepEqual(d.segments, c.expected.segments, "duel segments");
    }
  });
}

test("no roster lines → fallback colours (cannot infer from log)", () => {
  const out = parseReplayLog("", "matchday1-x-y-round1");
  assert.equal(out.matchDuel.left.color, "#FF5252");
  assert.equal(out.matchDuel.right.color, "#448AFF");
});

test("case files cover at least six scenarios", () => {
  assert.ok(files.length >= 6, `expected ≥6 case files, got ${files.length}`);
});
