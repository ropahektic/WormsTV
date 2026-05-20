import { tournamentFolderIncludes } from "./elite-addicts-championship.js";

export const id = "universal-folders";

/**
 * Universal stream rule — visits every **top-level folder** under `REPLAYS_ROOT` once per cycle,
 * in a **random order**, then shuffles and repeats (no folder repeats until the full set has been used).
 *
 * Elite Addicts Championship is **not** included in random rotation here so streams can rely on Personals / Leagues / CWT / etc.
 * Those replays remain on disk for **`!search`** and manual queue picks.
 *
 * Per folder among the remaining top-level folders:
 * - One **random** replay per folder visit (respecting how indexing filters paths).
 */

/**
 * @template T
 * @param {T[]} arr
 * @param {() => number} rng
 * @returns {T[]}
 */
function shuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * @param {import("../replay-index.js").IndexedReplay[]} allIndexed
 * @param {{ rng?: () => number; maxSeries?: number }} [opts]
 * @returns {Generator<import("../replay-index.js").IndexedReplay[]>}
 */
export function* eachSeries(allIndexed, opts = {}) {
  if (!allIndexed.length) {
    throw new Error(`[${id}] No replays indexed — check REPLAYS_ROOT and .WAgame files.`);
  }

  const rng = opts.rng ?? Math.random;
  const maxSeries = opts.maxSeries ?? Infinity;

  /** @type {Set<string>} */
  const folderSet = new Set();
  for (const r of allIndexed) {
    if (r.rootFolder) folderSet.add(r.rootFolder);
  }

  let yielded = 0;

  while (yielded < maxSeries) {
    let folders = [...folderSet].filter((f) => !f.includes(tournamentFolderIncludes));
    if (!folders.length) {
      throw new Error(
        `[${id}] After excluding folders containing "${tournamentFolderIncludes}", none remain for random rotation (still searchable via !search). Remove exclusion or add other top-level tournaments.`,
      );
    }
    folders = shuffle(folders, rng);

    for (const folder of folders) {
      if (yielded >= maxSeries) return;

      const pool = allIndexed.filter((r) => r.rootFolder === folder);
      if (!pool.length) continue;

      yield [pool[Math.floor(rng() * pool.length)]];

      yielded += 1;
    }
  }
}
