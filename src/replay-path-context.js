import path from "node:path";

import { isCwtPlayoffBracketFolderName } from "./cwt-layout.js";

/** Matches `playoff`, `playoffs`, `play-offs`, etc. (aligned with queue.js). */
function isPlayoffsSegment(seg) {
  return isCwtPlayoffBracketFolderName(seg);
}

/**
 * Derive OBS `wormstv_context` text and tally fields from a replay path under `REPLAYS_ROOT`.
 *
 * Layouts:
 * - Default: `Tournament / Year / *.WAgame` → `Tournament · Year`
 * - `Personals / <user> / …` → `Personals · <user>` (user = first folder under Personals)
 * - `Leagues / <league> / …` → `Leagues · <league>`
 * - `CWT / <year> / playoff|playoffs / …` → `CWT <year> playoffs …` (bracket folder name may vary)
 *
 * @param {string} replaysRoot
 * @param {string} replayPath absolute or relative path to a `.WAgame` file
 * @returns {{ context: string; tournament: string; year: string }}
 */
export function obsContextFromReplayPath(replaysRoot, replayPath) {
  const file = path.resolve(replayPath);
  const baseDir = path.basename(path.dirname(file));
  const fallback = {
    context: `${baseDir} · —`,
    tournament: baseDir,
    year: "—",
  };

  if (!replaysRoot?.trim()) return fallback;

  const root = path.resolve(replaysRoot);
  const rel = path.relative(root, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return fallback;

  const parts = rel.split(path.sep).filter(Boolean);
  if (parts.length < 2) return fallback;

  const top = parts[0];

  if (/^personals$/i.test(top) && parts.length >= 3) {
    const user = parts[1];
    return {
      context: `Personals · ${user}`,
      tournament: "Personals",
      year: user,
    };
  }

  if (/^leagues$/i.test(top) && parts.length >= 3) {
    const league = parts[1];
    return {
      context: `Leagues · ${league}`,
      tournament: "Leagues",
      year: league,
    };
  }

  if (/^cwt$/i.test(top) && parts.length >= 4) {
    const yearFolder = parts[1];
    const playoffsSeg = parts[2];
    if (isPlayoffsSegment(playoffsSeg)) {
      if (parts.length >= 5) {
        const phaseFolder = parts[3];
        const phase = phaseFolder.toLowerCase();
        return {
          context: `CWT ${yearFolder} playoffs ${phase}`,
          tournament: "CWT",
          year: `${yearFolder} playoffs ${phase}`,
        };
      }
      return {
        context: `CWT ${yearFolder} playoffs`,
        tournament: "CWT",
        year: `${yearFolder} playoffs`,
      };
    }
  }

  if (parts.length >= 3) {
    const tournament = parts[0];
    const year = parts[1];
    return {
      context: `${tournament} · ${year}`,
      tournament,
      year,
    };
  }

  if (parts.length === 2) {
    const tournament = parts[0];
    return {
      context: `${tournament} · —`,
      tournament,
      year: "—",
    };
  }

  return fallback;
}
