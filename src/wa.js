import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import { replayStemFromPath } from "./log-parse.js";

/**
 * Run WA.exe with given args; working directory must be the W:A install folder.
 * @param {{ exe: string; dir: string }} wa
 * @param {string[]} args
 * @param {{
 *   env?: NodeJS.ProcessEnv;
 *   windowsHide?: boolean;
 *   onSpawn?: (child: import("node:child_process").ChildProcess) => void;
 * }} [opts]
 *        Pass `windowsHide: true` only if you need to suppress an extra console window (not for `/play`).
 */
export function runWa(wa, args, opts = {}) {
  return new Promise((resolve, reject) => {
    /** @type {import("node:child_process").SpawnOptions} */
    const spawnOpts = {
      cwd: wa.dir,
      stdio: "ignore",
      env: { ...process.env, ...opts.env },
    };
    // Never hide the WA window: CREATE_NO_CONSOLE can leave audio playing with no visible game.
    if (opts.windowsHide === true) spawnOpts.windowsHide = true;

    const child = spawn(wa.exe, args, spawnOpts);
    opts.onSpawn?.(child);
    child.on("error", reject);
    child.on("close", (code, signal) => {
      resolve({ code: code ?? 1, signal });
    });
  });
}

/**
 * Resolve likely path for /getlog output: same dir as replay, then User\Games.
 * @param {string} replayPath
 * @param {string} waDir
 */
export function expectedLogPaths(replayPath, waDir) {
  /** Must match replay filename extension case (e.g. `.WAGame`); `path.basename(p, ".WAgame")` does not. */
  const base = replayStemFromPath(replayPath);
  const dir = path.dirname(replayPath);
  /** WA usually writes `<stem>.txt` next to the replay or under `User\\Games`; some trees use `.log`. */
  const names = [`${base}.txt`, `${base}.log`];
  return [
    ...names.map((n) => path.join(dir, n)),
    ...names.map((n) => path.join(waDir, "User", "Games", n)),
  ];
}

/**
 * @param {{ exe: string; dir: string; skipGetlog?: boolean }} wa
 * @param {string} replayPath
 * @returns {Promise<string | null>} log file contents, or null if skipped / missing
 *
 * Call this **before** {@link playReplay}: director loads roster text first, updates overlay, then starts WA.
 */
export async function extractReplayLog(wa, replayPath) {
  if (wa.skipGetlog) return null;

  const before = new Map();
  for (const p of expectedLogPaths(replayPath, wa.dir)) {
    try {
      const st = await fs.stat(p);
      before.set(p, st.mtimeMs);
    } catch {
      before.set(p, null);
    }
  }

  const res = await runWa(wa, ["/quiet", "/getlog", replayPath]);
  if (res.code !== 0) {
    throw new Error(`WA.exe /getlog exited with code ${res.code}`);
  }

  for (const p of expectedLogPaths(replayPath, wa.dir)) {
    try {
      const st = await fs.stat(p);
      const prev = before.get(p);
      if (!prev || st.mtimeMs >= prev) {
        return await fs.readFile(p, "utf8");
      }
    } catch {
      /* try next */
    }
  }

  // Fallback: read if file exists even if mtime did not change
  for (const p of expectedLogPaths(replayPath, wa.dir)) {
    try {
      return await fs.readFile(p, "utf8");
    } catch {
      /* try next */
    }
  }

  return null;
}

/**
 * Play replay and wait until WA.exe exits.
 * @param {{ exe: string; dir: string }} wa
 * @param {string} replayPath
 * @param {{ onSpawn?: (child: import("node:child_process").ChildProcess) => void }} [spawnOpts]
 */
export function playReplay(wa, replayPath, spawnOpts) {
  return runWa(wa, ["/quiet", "/nointro", "/play", replayPath], spawnOpts ?? {});
}
