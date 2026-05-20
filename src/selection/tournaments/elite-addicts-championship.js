/**
 * Elite Addicts Championship — selection policy (editable).
 *
 * Behaviour:
 * 1. Consider only replays whose tournament folder name includes `TOURNAMENT_FOLDER_INCLUDES`.
 * 2. From all `-round1` files across every year, pick one uniformly at random.
 * 3. Play that matchup to completion: same year, same `seriesKey` prefix, rounds 1→2→3…
 *    until the next round file is missing (consecutive rounds only).
 * 4. Repeat forever (stream loop): another random round-1 seed.
 *
 * Tune `TOURNAMENT_FOLDER_INCLUDES` if your folder label on disk changes.
 */

import { expandConsecutiveSeries } from "../strategies/consecutive-series.js";

export const id = "elite-addicts-championship";

/** Case-sensitive substring match against the `Replays/<name>/…` folder. */
export const tournamentFolderIncludes = "Elite Addicts Championship";

/**
 * @param {import("../replay-index.js").IndexedReplay[]} allIndexed full index (all tournaments)
 * @param {{ rng?: () => number; maxSeries?: number }} [opts]
 * @returns {Generator<import("../replay-index.js").IndexedReplay[]>}
 */
export function* eachSeries(allIndexed, opts = {}) {
  const rng = opts.rng ?? Math.random;
  const maxSeries = opts.maxSeries ?? Infinity;

  const pool = allIndexed.filter((r) => r.tournament.includes(tournamentFolderIncludes));
  const round1 = pool.filter((r) => r.round === 1);

  if (!round1.length) {
    throw new Error(
      `[${id}] No -round1 replay files for folders containing "${tournamentFolderIncludes}".`,
    );
  }

  let count = 0;
  while (count < maxSeries) {
    const seed = round1[Math.floor(rng() * round1.length)];
    yield expandConsecutiveSeries(pool, seed);
    count += 1;
  }
}
