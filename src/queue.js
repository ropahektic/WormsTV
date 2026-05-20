import fs from "node:fs/promises";
import path from "node:path";
import { isCwtPlayoffBracketFolderName } from "./cwt-layout.js";
import { replayStemFromPath } from "./log-parse.js";
import { obsContextFromReplayPath } from "./replay-path-context.js";

/**
 * @typedef {{
 *   path: string;
 *   tournament: string;
 *   year: string;
 *   name: string;
 *   context: string;
 *   rootFolder: string;
 * }} ReplayItem
 */

function isWaGame(name) {
  return name.toLowerCase().endsWith(".wagame");
}

/**
 * All `.WAgame` files under `dir` (recursive).
 *
 * @param {string} dir
 * @returns {Promise<string[]>}
 */
async function collectWaGamesRecursive(dir) {
  /** @type {string[]} */
  const files = [];

  async function walk(d) {
    const entries = await fs.readdir(d, { withFileTypes: true });
    for (const ent of entries) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) {
        await walk(p);
      } else if (ent.isFile() && isWaGame(ent.name)) {
        files.push(p);
      }
    }
  }

  await walk(dir);
  return files;
}

/**
 * @param {string} yearDir
 * @returns {Promise<string | null>} absolute path to the playoff/bracket folder
 */
async function findPlayoffsUnderYear(yearDir) {
  let entries;
  try {
    entries = await fs.readdir(yearDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const p = entries.find((e) => e.isDirectory() && isCwtPlayoffBracketFolderName(e.name));
  return p ? path.join(yearDir, p.name) : null;
}

/**
 * All `.WAgame` under a year's playoff bracket folder (`playoff`, `playoffs`, etc.; recursive).
 *
 * @param {string} playoffsDir
 * @returns {Promise<string[]>}
 */
async function collectCwtUnderPlayoffs(playoffsDir) {
  return collectWaGamesRecursive(playoffsDir);
}

/**
 * Standard tree: `tournament / year / *.WAgame` or `tournament / *.WAgame` (year `—`).
 *
 * @param {string} replaysRoot
 * @param {string} tournamentDir
 * @param {string} rootFolder top-level directory name under REPLAYS_ROOT
 * @param {ReplayItem[]} out
 */
async function walkStandardTournament(replaysRoot, tournamentDir, rootFolder, out) {
  const entries = await fs.readdir(tournamentDir, { withFileTypes: true });

  /** @type {string[]} */
  const years = [];
  /** @type {string[]} */
  const files = [];

  for (const ent of entries) {
    const p = path.join(tournamentDir, ent.name);
    if (ent.isDirectory()) {
      years.push(p);
    } else if (ent.isFile() && isWaGame(ent.name)) {
      files.push(p);
    }
  }

  if (years.length) {
    for (const yearDir of years.sort()) {
      const year = path.basename(yearDir);
      const ye = await fs.readdir(yearDir, { withFileTypes: true });
      for (const ent of ye) {
        if (!ent.isFile() || !isWaGame(ent.name)) continue;
        const fp = path.join(yearDir, ent.name);
        const meta = obsContextFromReplayPath(replaysRoot, fp);
        out.push({
          path: fp,
          tournament: meta.tournament,
          year: meta.year,
          name: replayStemFromPath(ent.name),
          context: meta.context,
          rootFolder,
        });
      }
    }
  }

  for (const fp of files.sort()) {
    const meta = obsContextFromReplayPath(replaysRoot, fp);
    out.push({
      path: fp,
      tournament: meta.tournament,
      year: meta.year,
      name: replayStemFromPath(path.basename(fp)),
      context: meta.context,
      rootFolder,
    });
  }
}

/**
 * Expected layouts under `REPLAYS_ROOT`:
 * - Default: `Tournament / Year / *.WAgame` or `Tournament / *.WAgame`
 * - `Personals / <user> / …`
 * - `Leagues / <league> / …`
 * - `CWT / <year> / playoff|playoffs / …` — every `.WAgame` under that bracket folder (recursive).
 *   If there is no such folder under a year, that year contributes nothing from CWT.
 *
 * @param {string} replaysRoot
 * @returns {Promise<ReplayItem[]>}
 */
export async function collectReplays(replaysRoot) {
  const root = path.resolve(replaysRoot);
  /** @type {ReplayItem[]} */
  const out = [];

  const top = await fs.readdir(root, { withFileTypes: true });
  for (const ent of top) {
    if (!ent.isDirectory()) continue;
    const tournamentDir = path.join(root, ent.name);
    const low = ent.name.toLowerCase();

    if (low === "personals") {
      const users = await fs.readdir(tournamentDir, { withFileTypes: true });
      for (const ue of users) {
        if (!ue.isDirectory()) continue;
        const userDir = path.join(tournamentDir, ue.name);
        const files = await collectWaGamesRecursive(userDir);
        for (const fp of files) {
          const meta = obsContextFromReplayPath(root, fp);
          out.push({
            path: fp,
            tournament: meta.tournament,
            year: meta.year,
            name: replayStemFromPath(path.basename(fp)),
            context: meta.context,
            rootFolder: ent.name,
          });
        }
      }
      continue;
    }

    if (low === "leagues") {
      const leagues = await fs.readdir(tournamentDir, { withFileTypes: true });
      for (const le of leagues) {
        if (!le.isDirectory()) continue;
        const leagueDir = path.join(tournamentDir, le.name);
        const files = await collectWaGamesRecursive(leagueDir);
        for (const fp of files) {
          const meta = obsContextFromReplayPath(root, fp);
          out.push({
            path: fp,
            tournament: meta.tournament,
            year: meta.year,
            name: replayStemFromPath(path.basename(fp)),
            context: meta.context,
            rootFolder: ent.name,
          });
        }
      }
      continue;
    }

    if (low === "cwt") {
      const beforeCwt = out.length;
      let cwtYears = 0;
      let cwtBracketDirs = 0;
      const yearDirs = await fs.readdir(tournamentDir, { withFileTypes: true });
      for (const ye of yearDirs) {
        if (!ye.isDirectory()) continue;
        cwtYears++;
        const yearPath = path.join(tournamentDir, ye.name);
        const playoffsPath = await findPlayoffsUnderYear(yearPath);
        if (playoffsPath) cwtBracketDirs++;
        if (!playoffsPath) continue;
        const gamePaths = await collectCwtUnderPlayoffs(playoffsPath);
        for (const fp of gamePaths) {
          const meta = obsContextFromReplayPath(root, fp);
          out.push({
            path: fp,
            tournament: meta.tournament,
            year: meta.year,
            name: replayStemFromPath(path.basename(fp)),
            context: meta.context,
            rootFolder: ent.name,
          });
        }
      }
      if (cwtYears > 0 && out.length === beforeCwt) {
        if (cwtBracketDirs === 0) {
          console.warn(
            "[queue] CWT: year folders exist but none contain a bracket folder named `playoff` or `playoffs` (case/punctuation ignored). No CWT replays indexed.",
          );
        } else {
          console.warn(
            "[queue] CWT: bracket folder(s) found but 0 .WAgame files — only .WAgame is indexed for playback (not .log).",
          );
        }
      }
      continue;
    }

    await walkStandardTournament(root, tournamentDir, ent.name, out);
  }

  return out.sort((a, b) => {
    const t = a.tournament.localeCompare(b.tournament);
    if (t !== 0) return t;
    const y = a.year.localeCompare(b.year, undefined, { numeric: true });
    if (y !== 0) return y;
    return a.name.localeCompare(b.name);
  });
}
