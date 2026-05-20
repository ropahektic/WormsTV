/**
 * Build an ordered list of replays for one matchup: same tournament folder, year, and seriesKey.
 * Includes rounds 1..n in order; stops at the first gap (e.g. has r1,r2,r4 → plays r1,r2 only).
 *
 * @param {import("../replay-index.js").IndexedReplay[]} pool  usually items from one tournament
 * @param {import("../replay-index.js").IndexedReplay} seed     any row in the series (e.g. round 1)
 * @returns {import("../replay-index.js").IndexedReplay[]}
 */
export function expandConsecutiveSeries(pool, seed) {
  const { tournament, year, seriesKey } = seed;
  const siblings = pool
    .filter(
      (r) =>
        r.tournament === tournament &&
        r.year === year &&
        r.seriesKey === seriesKey &&
        r.round != null,
    )
    .sort((a, b) => /** @type {number} */ (a.round) - /** @type {number} */ (b.round));

  if (!siblings.length) return [seed];

  /** @type {import("../replay-index.js").IndexedReplay[]} */
  const out = [];
  let expected = 1;
  for (const row of siblings) {
    const rr = /** @type {number} */ (row.round);
    if (rr === expected) {
      out.push(row);
      expected += 1;
    } else if (rr > expected) {
      break;
    }
  }
  return out.length ? out : [seed];
}
