import path from "node:path";

import { buildReplayIndex, indexPersonalsWaGamePath } from "./selection/replay-index.js";

/**
 * @typedef {import("./selection/replay-index.js").IndexedReplay & { searchText: string }} CataloguedReplay
 */

/**
 * @param {import("./selection/replay-index.js").IndexedReplay[]} indexed
 * @returns {CataloguedReplay[]}
 */
export function augmentCatalogueWithSearchText(indexed) {
  return indexed.map((r) => ({
    ...r,
    searchText: normalizeSearchString(
      [r.context, r.rootFolder, r.tournament, r.year, r.stem, path.basename(r.path), r.path]
        .filter(Boolean)
        .join(" "),
    ),
  }));
}

/**
 * @deprecated Prefer `buildReplayIndex` + `augmentCatalogueWithSearchText` to avoid double scans.
 * @param {string} replaysRoot
 * @returns {Promise<CataloguedReplay[]>}
 */
export async function buildChatCatalogue(replaysRoot) {
  const indexed = await buildReplayIndex(replaysRoot);
  return augmentCatalogueWithSearchText(indexed);
}

/**
 * Lowercase NFKD-ish normalization shared by catalogue text and viewer queries (accents / spacing).
 * @param {string} s
 */
function normalizeSearchString(s) {
  return String(s ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Tokens from a chat query — split on punctuation and whitespace; each chunk is alphanumeric.
 */
export function searchQueryTokens(queryRaw) {
  const norm = normalizeSearchString(queryRaw);
  if (!norm.length) return [];
  return norm.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Cached word runs for lowercase haystrings (digits kept as part of alphanumeric runs).
 *
 * @param {string} hayLower
 */
function wordsFromHaystack(hayLower) {
  return hayLower.split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Levenshtein distance — small bounded strings only (stem / path snippets).
 *
 * @param {string} a
 * @param {string} b
 */
function levenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  /** @type {number[]} */
  const row = [];
  for (let j = 0; j <= n; j++) row[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const corner = prev + (a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1);
      prev = row[j];
      row[j] = Math.min(corner, row[j] + 1, row[j - 1] + 1);
    }
  }
  return row[n];
}

/**
 * Allowed edits for typo tolerance (keeps fuzzy search from matching unrelated paths).
 *
 * @param {number} tokenLen
 */
function maxEditsForToken(tokenLen) {
  if (tokenLen <= 2) return 0;
  if (tokenLen <= 5) return 1;
  return 2;
}

/**
 * @param {string} tokenNormalized lowercase alphanumeric
 * @param {string} haystackLower full joined search blob for one replay
 */
function tokenMatchesHaystack(tokenNormalized, haystackLower) {
  const token = tokenNormalized;
  const hay = haystackLower;
  if (!token.length || !hay.length) return false;
  /* Fast path — exact contiguous phrase anywhere in catalogue text */
  if (hay.includes(token)) return true;

  /* Very short tokens: avoid fuzzy word matches (too many false positives) */
  const maxDist = maxEditsForToken(token.length);
  if (maxDist === 0) return false;

  for (const w of wordsFromHaystack(hay)) {
    if (Math.abs(w.length - token.length) > maxDist) continue;
    if (levenshtein(token, w) <= maxDist) return true;
  }
  return false;
}

/**
 * @param {CataloguedReplay[]} catalogue
 * @param {string} queryRaw
 * @returns {CataloguedReplay[]}
 */
export function searchCatalogue(catalogue, queryRaw) {
  const tokens = searchQueryTokens(queryRaw);
  if (!tokens.length) return [];
  return catalogue.filter((r) => tokens.every((t) => tokenMatchesHaystack(t, r.searchText)));
}

/**
 * @template T
 * @param {T[]} rows
 * @param {() => number} [rng]
 * @returns {T[]}
 */
export function pickRandomFive(rows, rng = Math.random) {
  if (rows.length <= 5) return [...rows];
  const a = [...rows];
  for (let i = 0; i < 5; i++) {
    const j = i + Math.floor(rng() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, 5);
}

/**
 * @param {import("./selection/replay-index.js").IndexedReplay} r
 * @param {number} index 0..4
 * @returns {string}
 */
export function formatSearchResultBlockLine(r, index) {
  const digits = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];
  const stem = (r.stem || "?").replace(/\s+/g, " ").trim();
  const ctx = (r.context || "").replace(/\s+/g, " ").trim();
  let line = `${digits[index] ?? `${index + 1}.`} ${stem} — ${ctx}`;
  if (line.length > 480) {
    line = `${line.slice(0, 477)}…`;
  }
  return line;
}

/** Separator between numbered picks when packing into one PRIVMSG (avoid `\n`; Twitch may mishandle bursts). */
const TWITCH_SEARCH_LINE_JOINER = "  ║  ";

/**
 * Pack numbered !search picks into fewer chat messages — reduces dropped PRIVMSGs from Twitch rate limits.
 *
 * @param {import("./selection/replay-index.js").IndexedReplay[]} picks length ≤ 5
 * @param {number} [maxCombinedLength] stay under Twitch's ~500 char cap (leave margin for IRC)
 * @returns {string[]}
 */
export function chunkSearchPickMessages(picks, maxCombinedLength = 496) {
  const lines = picks.map((row, idx) => formatSearchResultBlockLine(row, idx));
  /** @type {string[]} */
  const chunks = [];
  let group = "";

  for (const line of lines) {
    const trial = group ? `${group}${TWITCH_SEARCH_LINE_JOINER}${line}` : line;
    if (trial.length <= maxCombinedLength) group = trial;
    else {
      if (group) chunks.push(group);
      if (line.length <= maxCombinedLength) group = line;
      else chunks.push(`${line.slice(0, maxCombinedLength - 1)}…`);
      if (line.length > maxCombinedLength) group = "";
    }
  }
  if (group) chunks.push(group);
  return chunks;
}

/**
 * @param {import("./selection/replay-index.js").IndexedReplay} r
 * @param {number} index 0..4
 */
export function formatReplayChoiceLine(r, index) {
  const stem = r.stem || "?";
  const ctx = r.context || "";
  const s = `${index + 1}. ${stem} — ${ctx}`;
  return s.length > 120 ? `${s.slice(0, 117)}…` : s;
}

/** Live `!search` array from `play-selection` — set once so uploads can append without restarting. */
/** @type {CataloguedReplay[] | null} */
let twitchSearchCatalogueRef = null;

/**
 * Wire the catalogue used by the Twitch bot so HTTP uploads can add Personals replays immediately.
 * @param {CataloguedReplay[]} catalogue same array reference passed to {@link import("./twitch-chat.js").startTwitchChatBot}
 */
export function attachSearchCatalogue(catalogue) {
  twitchSearchCatalogueRef = catalogue;
}

/**
 * Append or replace one Personals `.WAgame` in the live `!search` catalogue.
 *
 * @param {string} replaysRoot
 * @param {string} absPath
 * @returns {{ searchIndexed: boolean; reason?: string }}
 */
export function appendPersonalsReplayToSearchCatalogue(replaysRoot, absPath) {
  if (!twitchSearchCatalogueRef) {
    return { searchIndexed: false, reason: "search_catalogue_not_loaded" };
  }
  /** @type {CataloguedReplay} */
  let row;
  try {
    const indexed = indexPersonalsWaGamePath(replaysRoot, absPath);
    [row] = augmentCatalogueWithSearchText([indexed]);
  } catch (e) {
    return { searchIndexed: false, reason: String(/** @type {Error} */ (e).message) };
  }
  const abs = path.resolve(absPath);
  const i = twitchSearchCatalogueRef.findIndex((r) => path.resolve(r.path) === abs);
  if (i >= 0) twitchSearchCatalogueRef[i] = row;
  else twitchSearchCatalogueRef.push(row);
  return { searchIndexed: true };
}
