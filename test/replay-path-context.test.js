import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { obsContextFromReplayPath } from "../src/replay-path-context.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("default tournament / year layout", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "Elite Addicts", "2024", "a-b-round1.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "Elite Addicts · 2024");
  assert.equal(o.tournament, "Elite Addicts");
  assert.equal(o.year, "2024");
});

test("Personals · contributor", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "Personals", "Zippyheads", "match.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "Personals · Zippyheads");
  assert.equal(o.tournament, "Personals");
  assert.equal(o.year, "Zippyheads");
});

test("Leagues · league name", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "Leagues", "WA Premier", "x.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "Leagues · WA Premier");
});

test("CWT year playoffs finals (space-separated, no middle dot)", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "CWT", "2011", "playoffs", "finals", "grand.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "CWT 2011 playoffs finals");
  assert.equal(o.tournament, "CWT");
  assert.equal(o.year, "2011 playoffs finals");
});

test("CWT semifinals folder casing", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "CWT", "2019", "playoffs", "SemiFinals", "r1.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "CWT 2019 playoffs semifinals");
});

test("CWT play-offs folder spelling (not exact `playoffs` segment)", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "CWT", "2011", "play-offs", "finals", "x.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "CWT 2011 playoffs finals");
});

test("CWT singular playoff folder (DVD layout)", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "CWT", "2007", "playoff", "Final", "x.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "CWT 2007 playoffs final");
  assert.equal(o.year, "2007 playoffs final");
});

test("CWT nested file under finals", () => {
  const root = path.join(__dirname, "fixtures", "fake-replays");
  const file = path.join(root, "CWT", "2011", "playoffs", "finals", "nested", "x.WAgame");
  const o = obsContextFromReplayPath(root, file);
  assert.equal(o.context, "CWT 2011 playoffs finals");
});
