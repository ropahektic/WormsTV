import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  attachSearchCatalogue,
  augmentCatalogueWithSearchText,
  appendPersonalsReplayToSearchCatalogue,
} from "../src/chat-catalogue.js";
import { indexPersonalsWaGamePath } from "../src/selection/replay-index.js";

test("indexPersonalsWaGamePath matches Personals layout", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "wtv-pu-"));
  const userDir = path.join(root, "Personals", "SomeUser");
  await fs.mkdir(userDir, { recursive: true });
  const fp = path.join(userDir, "cool-round1.WAgame");
  await fs.writeFile(fp, Buffer.from("x"));
  const idx = indexPersonalsWaGamePath(root, fp);
  assert.equal(idx.rootFolder, "Personals");
  assert.equal(idx.stem, "cool-round1");
  assert.equal(idx.tournament, "Personals");
  assert.equal(idx.year, "SomeUser");
  assert.ok(idx.context.includes("SomeUser"));
});

test("appendPersonalsReplayToSearchCatalogue updates shared array", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "wtv-pu-"));
  const userDir = path.join(root, "Personals", "u1");
  await fs.mkdir(userDir, { recursive: true });
  const fp = path.join(userDir, "a.WAgame");
  await fs.writeFile(fp, Buffer.from("x"));

  const base = augmentCatalogueWithSearchText([]);
  attachSearchCatalogue(base);
  const r1 = appendPersonalsReplayToSearchCatalogue(root, fp);
  assert.equal(r1.searchIndexed, true);
  assert.equal(base.length, 1);

  const r2 = appendPersonalsReplayToSearchCatalogue(root, fp);
  assert.equal(r2.searchIndexed, true);
  assert.equal(base.length, 1);
});
