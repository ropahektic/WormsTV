/**
 * Strict majority of concurrent viewers (> 50%).
 * Requires at least ⌊n/⌋ + 1 votes — e.g. 5 viewers → 3 votes, 6 → 4.
 *
 * @param {number} totalViewers
 * @returns {number}
 */
export function votesNeededStrictMajority(totalViewers) {
  const n = Number(totalViewers);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n / 2) + 1;
}
