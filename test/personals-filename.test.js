import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeWagameFilename } from "../src/personals-upload.js";

test("accepts plain name with space (hitler monkeys)", () => {
  const s = sanitizeWagameFilename("hitler monkeys.wagame");
  assert.equal(s, "hitler monkeys.wagame");
});

test("strips browser fakepath / full path before validation", () => {
  assert.equal(
    sanitizeWagameFilename("C:\\fakepath\\hitler monkeys.wagame"),
    "hitler monkeys.wagame",
  );
});

test("accepts league-style # replay names", () => {
  const s = sanitizeWagameFilename("#04667__2004-12-15__Real_VIPer_Roper.WAgame");
  assert.equal(s, "#04667__2004-12-15__Real_VIPer_Roper.wagame");
});

test("accepts spaces, brackets, commas (WA auto-save style)", () => {
  const name =
    "#03480__2004-11-09__Soldier61_maggot_Roper - 2004-11-09 17.14.11 [Online] a, b.WAgame";
  const s = sanitizeWagameFilename(name);
  assert.ok(s);
  assert.match(s, /\.wagame$/);
});

test("accepts unicode in stem", () => {
  assert.ok(sanitizeWagameFilename("replay_SPèéDY_test.WAgame"));
});

test("rejects missing extension", () => {
  assert.equal(sanitizeWagameFilename("foo.txt"), null);
});

test("path-like filename uses basename only (no extra folders in upload)", () => {
  assert.equal(sanitizeWagameFilename("x/y.wagame"), "y.wagame");
  assert.equal(sanitizeWagameFilename("../evil.wagame"), "evil.wagame");
});

test("allows double dot inside stem (not path traversal)", () => {
  assert.ok(sanitizeWagameFilename("foo..bar.wagame"));
});

test("rejects Windows-illegal characters in name", () => {
  assert.equal(sanitizeWagameFilename('bad<>.wagame'), null);
  assert.equal(sanitizeWagameFilename('q|pipe.wagame'), null);
});
