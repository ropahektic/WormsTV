import path from "node:path";
import { replayStemFromPath } from "../log-parse.js";
import { obsContextFromReplayPath } from "../replay-path-context.js";
import { collectReplays } from "../queue.js";

/**
 * One replay on disk with parsed filename fields.
 *
 * @typedef {object} IndexedReplay
 * @property {string} path
 * @property {string} tournament  folder name under REPLAYS_ROOT (or logical group, e.g. Personals)
 * @property {string} year
 * @property {string} context  OBS `wormstv_context` line (`Tournament · Year`, or Personals/Leagues/CWT rules)
 * @property {string} rootFolder  first segment under REPLAYS_ROOT (which top-level library folder)
 * @property {string} stem       basename without .WAgame
 * @property {number | null} round    from trailing -roundN in stem; null if malformed
 * @property {string} seriesKey  stem with -roundN removed (matchday / player slugs prefix)
 */

/**
 * @param {string} stem
 * @returns {number | null}
 */
export function roundFromStem(stem) {
  const m = /-round(\d+)$/i.exec(stem);
  return m ? Number(m[1], 10) : null;
}

/**
 * @param {string} stem
 */
export function seriesKeyFromStem(stem) {
  return stem.replace(/-round\d+$/i, "");
}

/**
 * Build one {@link IndexedReplay} for a `.WAgame` under `Personals/<user>/…` (matches `buildReplayIndex` / `collectReplays`).
 *
 * @param {string} replaysRoot
 * @param {string} absPath absolute path to the `.WAgame` file
 * @returns {IndexedReplay}
 */
export function indexPersonalsWaGamePath(replaysRoot, absPath) {
  const root = path.resolve(replaysRoot);
  const abs = path.resolve(absPath);
  if (!abs.toLowerCase().endsWith(".wagame")) {
    throw new Error("File must have a .wagame extension");
  }
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error("Path outside REPLAYS_ROOT");
  }
  const segs = rel.split(path.sep).filter(Boolean);
  if (segs.length < 3 || segs[0].toLowerCase() !== "personals") {
    throw new Error("Replay must be under Personals/<username>/");
  }
  const meta = obsContextFromReplayPath(root, abs);
  const stem = replayStemFromPath(path.basename(abs));
  return {
    path: abs,
    tournament: meta.tournament,
    year: meta.year,
    context: meta.context,
    rootFolder: "Personals",
    stem,
    round: roundFromStem(stem),
    seriesKey: seriesKeyFromStem(stem),
  };
}

/**
 * @param {string} replaysRoot
 * @returns {Promise<IndexedReplay[]>}
 */
export async function buildReplayIndex(replaysRoot) {
  const rows = await collectReplays(replaysRoot);
  const root = path.resolve(replaysRoot);
  return rows.map((it) => {
    const stem = it.name;
    let rootFolder = it.rootFolder;
    if (!rootFolder) {
      const rel = path.relative(root, path.resolve(it.path));
      const seg = rel.split(path.sep).filter(Boolean)[0];
      if (seg) rootFolder = seg;
    }
    return {
      path: it.path,
      tournament: it.tournament,
      year: it.year,
      context: it.context,
      rootFolder,
      stem,
      round: roundFromStem(stem),
      seriesKey: seriesKeyFromStem(stem),
    };
  });
}
