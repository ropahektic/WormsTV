import assert from "node:assert/strict";
import test from "node:test";

import {
  searchCatalogue,
  searchQueryTokens,
  pickRandomFive,
  augmentCatalogueWithSearchText,
  formatSearchResultBlockLine,
  chunkSearchPickMessages,
} from "../src/chat-catalogue.js";
import { createPublicQueue } from "../src/public-queue.js";

test("searchCatalogue substring", () => {
  const cat = augmentCatalogueWithSearchText([
    {
      path: "C:/R/Personals/X/a.WAgame",
      tournament: "Personals",
      year: "X",
      context: "Personals · X",
      rootFolder: "Personals",
      stem: "cool-match-round1",
      round: 1,
      seriesKey: "cool-match",
    },
  ]);
  assert.ok(searchCatalogue(cat, "personals").length);
  assert.ok(searchCatalogue(cat, "cool-match").length);
  assert.equal(searchCatalogue(cat, "nope").length, 0);
});

test("searchCatalogue treats multiple words as AND over tokens", () => {
  const cat = augmentCatalogueWithSearchText([
    {
      path: "C:/R/Leagues/2024/superplayer-vs-megazord.WAgame",
      tournament: "Leagues",
      year: "2024",
      context: "Leagues · super · 2024",
      rootFolder: "Leagues",
      stem: "superplayer-vs-megazord",
      round: null,
      seriesKey: "superplayer-vs-megazord",
    },
  ]);
  assert.equal(searchCatalogue(cat, "leagues megazord").length, 1);
  assert.equal(searchCatalogue(cat, "megazord leagues").length, 1);
  assert.equal(searchCatalogue(cat, "personals megazord").length, 0);
});

test("searchCatalogue tolerates minor typos against tokenized path words", () => {
  const cat = augmentCatalogueWithSearchText([
    {
      path: "C:/R/Tourney/finals/cool-player-final.WAgame",
      tournament: "Tourney",
      year: "2024",
      context: "Tourney · finals",
      rootFolder: "Tourney",
      stem: "cool-player-final",
      round: null,
      seriesKey: "cool-player-final",
    },
  ]);
  /* one edit: playr → player */
  assert.ok(searchCatalogue(cat, "playr").length);

  /** @type {import("../src/selection/replay-index.js").IndexedReplay} */
  const other = {
    path: "C:/R/Tourney/other/nothing-like-it.WAgame",
    tournament: "Tourney",
    year: "2024",
    context: "Tourney · finals",
    rootFolder: "Tourney",
    stem: "nothing-like-it",
    round: null,
    seriesKey: "nothing-like-it",
  };
  assert.equal(searchCatalogue(augmentCatalogueWithSearchText([other]), "playr").length, 0);
});

test("searchQueryTokens splits on punctuation and whitespace", () => {
  assert.deepEqual(searchQueryTokens("  cool!,  mega-zord "), ["cool", "mega", "zord"]);
});

test("pickRandomFive caps at 5", () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ n: i }));
  const rng = () => 0.5;
  const p = pickRandomFive(rows, rng);
  assert.equal(p.length, 5);
});

test("public queue: one entry per user until release", () => {
  const q = createPublicQueue();
  const r1 = /** @type {import("../src/selection/replay-index.js").IndexedReplay} */ ({
    path: "/a.WAgame",
    stem: "a",
    tournament: "t",
    year: "y",
    context: "c",
    rootFolder: "R",
  });
  const r2 = { ...r1, path: "/b.WAgame", stem: "b" };

  assert.equal(q.tryEnqueue("u1", "U1", r1).ok, true);
  assert.equal(q.tryEnqueue("u1", "U1", r2).ok, false);
  const x = q.shiftOne();
  assert.ok(x);
  assert.equal(x.userId, "u1");
  q.releaseUser("u1");
  assert.equal(q.tryEnqueue("u1", "U1", r2).ok, true);
});

test("public queue snapshot preserves FIFO order without dequeuing", () => {
  const q = createPublicQueue();
  const r1 = /** @type {import("../src/selection/replay-index.js").IndexedReplay} */ ({
    path: "/a.WAgame",
    stem: "first",
    tournament: "t",
    year: "y",
    context: "c",
    rootFolder: "R",
  });
  const r2 = { ...r1, path: "/b.WAgame", stem: "second" };

  assert.equal(q.tryEnqueue("u1", "Alice", r1).ok, true);
  assert.equal(q.tryEnqueue("u2", "Bob", r2).ok, true);

  const snap = q.snapshot();
  assert.equal(snap.length, 2);
  assert.equal(snap[0].displayName, "Alice");
  assert.equal(snap[0].replay.stem, "first");
  assert.equal(snap[1].replay.stem, "second");
  assert.equal(q.length(), 2);
});

test("formatSearchResultBlockLine starts with emoji digit", () => {
  const line = formatSearchResultBlockLine(
    /** @type {import("../src/selection/replay-index.js").IndexedReplay} */ ({
      path: "/x.WAgame",
      stem: "a-round1",
      tournament: "T",
      year: "y",
      context: "ctx",
      rootFolder: "R",
      round: 1,
      seriesKey: "a",
    }),
    0,
  );
  assert.ok(line.startsWith("1️⃣"));
});

/** @returns {import("../src/selection/replay-index.js").IndexedReplay} */
function stubReplay(stem, ctx) {
  return {
    path: `/x/${stem}.WAgame`,
    stem,
    tournament: "T",
    year: "y",
    context: ctx,
    rootFolder: "R",
    round: 1,
    seriesKey: stem,
  };
}

test("chunkSearchPickMessages packs five short picks into one message", () => {
  const picks = Array.from({ length: 5 }, (_, i) => stubReplay(`s${i}`, `ctx-${i}`));
  const chunks = chunkSearchPickMessages(picks);
  assert.equal(chunks.length, 1);
  assert.ok(chunks[0].includes("1️⃣"));
  assert.ok(chunks[0].includes("5️⃣"));
});

test("chunkSearchPickMessages splits when combined length exceeds limit", () => {
  const longStem = "x".repeat(220);
  const picks = Array.from({ length: 5 }, (_, i) =>
    stubReplay(`${longStem}-${i}`, `${longStem}-ctx-${i}`),
  );
  const chunks = chunkSearchPickMessages(picks, 496);
  assert.ok(chunks.length >= 2);
});
