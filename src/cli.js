#!/usr/bin/env node
import path from "node:path";
import { loadConfig, validateConfig } from "./config.js";
import {
  applyOverlay,
  connectObs,
  isActiveObsTextInputName,
  obsCanvasFields,
  syncObsBrowserOverlaySessionStart,
} from "./obs-client.js";
import { collectReplays } from "./queue.js";
import { extractReplayLog, playReplay } from "./wa.js";
import { parseReplayLog, replayStemFromPath } from "./log-parse.js";
import {
  buildReplayIndex,
  getTournamentModule,
  listSelectionRules,
} from "./selection/index.js";
import { getOverlayHttpPort, startOverlayHttp } from "./overlay-http.js";
import { obsContextFromReplayPath } from "./replay-path-context.js";
import {
  augmentCatalogueWithSearchText,
  searchCatalogue,
  pickRandomFive,
  attachSearchCatalogue,
} from "./chat-catalogue.js";
import { createPublicQueue } from "./public-queue.js";
import { startTwitchChatBot } from "./twitch-chat.js";

/**
 * Single-replay playback order (must stay this way):
 * 1. Pull `/getlog` text (`extractReplayLog`) so roster lines exist before we infer colours.
 * 2. `parseReplayLog` → build match line + `matchDuel` (left/right hex from roster).
 * 3. `applyOverlay` → optional OBS Text (`wormstv_context`; match/result optional) + Browser overlay + `setMatchOverlayState` for polling.
 *    On connect, `syncObsBrowserOverlaySessionStart` forces the Browser URL (with cache-bust) so OBS CEF matches the live overlay port — not only after the first replay.
 * 4. Only then `playReplay` — WA must not start until the overlay has the parsed log.
 */

/** Start localhost HTML overlay once (coloured match line). Binds next free port if needed. */
async function ensureOverlayServer(cfg) {
  if (!cfg.overlay?.enabled) return;
  const p = cfg.overlay.httpPort;
  if (!Number.isFinite(p) || p <= 0) return;
  await startOverlayHttp(p, cfg.overlay.bindHost, {
    replaysRoot: cfg.replaysRoot || "",
    upload: cfg.personalsUpload,
  });
}

/**
 * @param {{ tournament: string; year: string }[]} items
 */
function tallyBySeason(items) {
  const map = new Map();
  for (const it of items) {
    const k = `${it.tournament}|||${it.year}`;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([k, n]) => {
      const [tournament, year] = k.split("|||");
      return { tournament, year, n };
    })
    .sort((a, b) => {
      const c = a.tournament.localeCompare(b.tournament);
      if (c !== 0) return c;
      return a.year.localeCompare(b.year, undefined, { numeric: true });
    });
}

/**
 * Close code `4009` from OBS corresponds to Identify rejection (normally wrong OBS_PASSWORD).
 *
 * @param {unknown} err
 * @param {{ host: string; port: number }} obsCfg
 */
function formatObsAuthHelp(err, obsCfg) {
  let code = null;
  if (err && typeof err === "object" && "code" in err)
    code = /** @type {{ code?: number }} */ (err).code;
  let msg =
    `\nOBS WebSocket authentication failed (code ${code ?? "unknown"}).\n` +
    `  • In OBS → Settings → OBS WebSocket: server enabled on port ${obsCfg.port}; copy the password again into OBS_PASSWORD.\n`;
  msg +=
    obsCfg.host === "127.0.0.1" || obsCfg.host === "localhost"
      ? ""
      : `  • You are targeting "${obsCfg.host}" — firewall on that PC must allow inbound TCP ${obsCfg.port}.\n`;
  msg +=
    `  • If Enable authentication is off in OBS, delete OBS_PASSWORD from .env entirely.\n` +
    `  • Use no wrapping quotes in .env unless the quotes are literally part of the password.\n`;
  return msg;
}

async function withObsCatch(cfg, fn) {
  try {
    return await fn();
  } catch (err) {
    const msg = /** @type {{ code?: number; message?: string }} */ err;
    if (
      msg.code === 4009 ||
      /Authentication failed/i.test(String(msg.message))
    ) {
      console.error(formatObsAuthHelp(err, cfg.obs));
    }
    throw err;
  }
}

function usage() {
  console.log(`
WormsTV director — commands:
  obs-ping                          Test OBS WebSocket + list inputs
  scan [--list]                     Summarize replays (use --list for every path)
  preview-log <replay.WAgame>       Run /getlog and print parsed summary
  play-one <replay.WAgame>          Overlay + play a single replay
  play-queue                        All replays in sort order
  play-selection                    Tournament rule + Twitch !search / !queue / community skip vote (TWITCH_CHAT_ENABLE)
  selection-rules                   List built-in selection rule IDs
  overlay                           HTTP match overlay only (keeps running; open URL in browser/OBS)

Copy .env.example to .env and configure paths and OBS text source names.
`);
}

async function cmdObsPing(cfg) {
  const errors = validateConfig(cfg, false);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  const obs = await withObsCatch(cfg, () => connectObs(cfg.obs));
  const version = await obs.call("GetVersion");
  console.log("OBS:", version);

  try {
    const canvases = await obs.call("GetCanvasList");
    console.log("\nCanvases:", canvases.canvases);
    if (!cfg.obs.canvasUuid && canvases.canvases?.length) {
      console.log(
        "Optional: copy a canvasUuid into OBS_CANVAS_UUID in .env if OBS requires it for your setup.\n",
      );
    }
  } catch (e) {
    console.warn("GetCanvasList not available or failed:", e?.message ?? e);
  }

  const inputs = await obs.call("GetInputList");
  const names = inputs.inputs.map((i) => i.inputName).sort();
  console.log("\nRegistered inputs (global list):\n", names.join("\n"));

  try {
    const prog = await obs.call("GetCurrentProgramScene");
    const sceneName = prog.sceneName ?? prog.currentProgramSceneName;
    console.log("\nPROGRAM scene:", sceneName ?? "(unknown)");
    if (sceneName) {
      const itemList = await obs.call("GetSceneItemList", {
        sceneName,
        ...obsCanvasFields(cfg.obs),
      });
      const rows = itemList.sceneItems ?? [];
      console.log(
        "Sources on PROGRAM (use these names in OBS_INPUT_* if you target scene sources):\n",
      );
      for (const it of rows) {
        const nm = /** @type {{ sourceName?: string; sourceKind?: string }} */ (
          it
        ).sourceName;
        const kd =
          /** @type {{ sourceName?: string; sourceKind?: string }} */ (it)
            .inputKind ?? "";
        if (nm) console.log(`  • ${nm}${kd ? ` (${kd})` : ""}`);
      }
      if (!rows.length) console.log("  (none reported)");
    }
  } catch (e) {
    console.warn("Could not list PROGRAM scene items:", e?.message ?? e);
  }

  for (const key of ["context", "match", "result"]) {
    const name = cfg.obsInputs[key];
    if (!isActiveObsTextInputName(name)) continue;
    try {
      const s = await obs.call("GetInputSettings", {
        inputName: name,
        ...obsCanvasFields(cfg.obs),
      });
      console.log(`\n[${key}] ${name} (${s.inputKind}):`, s.inputSettings);
    } catch (e) {
      console.warn(`\n[${key}] ${name}: not found —`, e?.message ?? e);
    }
  }

  console.log(
    "\nOverlay Text sources: OBS_INPUT_CONTEXT names the tournament line; OBS_INPUT_MATCH / OBS_INPUT_RESULT are optional (omit or set `-` to skip — match is usually the Browser source only).\n",
  );

  const br = cfg.obsInputs.browser;
  const livePort = getOverlayHttpPort();
  const port = livePort ?? cfg.overlay.httpPort;
  if (cfg.overlay.enabled && br) {
    console.log(
      `\nColoured match line (Browser source "${br}"):\n` +
        `  Director will set URL to http://127.0.0.1:${port}/ and paste Custom CSS from obs/browser-overlay-custom.css\n` +
        `  (after npm start, if this source is missing it is created on your PROGRAM scene).\n` +
        `  Disable: set OBS_INPUT_BROWSER=- in .env\n`,
    );
    try {
      const s = await obs.call("GetInputSettings", {
        inputName: br,
        ...obsCanvasFields(cfg.obs),
      });
      console.log(
        `  Current "${br}" (${s.inputKind}): url =`,
        s.inputSettings?.url ?? "(none)",
      );
    } catch {
      console.log(
        `  Source "${br}" not found yet — it will be created on first replay update.\n`,
      );
    }
  } else if (cfg.overlay.enabled && !br) {
    console.log(
      "\n(OBS_INPUT_BROWSER disabled — no automatic Browser overlay.)\n",
    );
  }

  await obs.disconnect();
}

async function cmdScan(cfg, listAll = false) {
  const errors = validateConfig(cfg, true);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  const root = path.resolve(cfg.replaysRoot);
  const items = await collectReplays(cfg.replaysRoot);
  const tallies = tallyBySeason(items);

  console.log(`Replay root:\n  ${root}\n`);
  console.log(`Total .WAgame files: ${items.length}\n`);
  console.log(`By tournament × year:`);
  for (const row of tallies) {
    console.log(`  ${row.tournament} / ${row.year} — ${row.n}`);
  }

  if (listAll) {
    console.log("");
    for (const it of items) {
      console.log(`${it.tournament} / ${it.year} — ${it.name}\n  ${it.path}`);
    }
  } else {
    console.log(
      `\nOmit ${items.length.toLocaleString()} path lines.` +
        ` Full list:\n  npm run scan -- --list\n`,
    );
  }
}

async function cmdPreviewLog(cfg, replayPath) {
  const errors = validateConfig(cfg, false);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  const abs = path.resolve(replayPath);
  const stem = replayStemFromPath(abs);
  const raw = await extractReplayLog(cfg.wa, abs);
  if (raw == null) {
    console.log(
      "No log text returned (check /getlog output path or WA_SKIP_GETLOG).",
    );
    const p = parseReplayLog("", stem);
    console.log("Derived match line (filename only):", p.matchLine);
    console.log("Duel payload:", JSON.stringify(p.matchDuel, null, 2));
    process.exit(0);
  }
  const parsed = parseReplayLog(raw, stem);
  console.log("--- match ---\n%s\n", parsed.matchLine);
  console.log(
    "--- coloured duel (Browser overlay) ---\n%s\n",
    JSON.stringify(parsed.matchDuel, null, 2),
  );
  console.log("--- result ---\n%s\n", parsed.resultSummary || "(empty)");
}

function tournamentYearFromReplayPath(replaysRoot, replayPath) {
  return obsContextFromReplayPath(replaysRoot ?? "", replayPath);
}

/**
 * One queue/selection item: log → parse → overlay → play (see module comment above).
 * @param {{ wa: object; obs: object; obsInputs: object }} cfg
 * @param {import("obs-websocket-js").default} obs
 * @param {{ path: string; tournament: string; year: string; context: string }} item
 * @param {{
 *   waPlayChild: import("node:child_process").ChildProcess | null;
 *   skipAbortSeries: boolean;
 *   clearStaleSkipVote?: () => void;
 * } | null} [playbackCtl] When set, registers WA `/play` child so community skip votes can kill playback; also clears IRC skip-vote caches when a replay segment begins.
 */
async function runOverlayAndPlay(cfg, obs, item, playbackCtl = null) {
  playbackCtl?.clearStaleSkipVote?.();
  let matchText = "";
  let resultText = "";
  let parsed;
  try {
    const stem = replayStemFromPath(item.path);
    const raw = await extractReplayLog(cfg.wa, item.path);
    parsed = parseReplayLog(raw ?? "", stem);
    matchText = parsed.matchLine;
    resultText = parsed.resultSummary;
  } catch (e) {
    console.warn("getlog failed:", item.path, e);
    parsed = parseReplayLog("", replayStemFromPath(item.path));
    matchText = parsed.matchLine;
    resultText = parsed.resultSummary;
  }

  await applyOverlay(
    obs,
    cfg.obs,
    cfg.obsInputs,
    {
      context: item.context,
      match: matchText,
      result: resultText,
      matchDuel: parsed.matchDuel,
    },
    cfg.overlay.enabled,
  );

  console.log("\nPlaying:", item.path);
  try {
    const spawnOpts =
      playbackCtl == null
        ? undefined
        : {
            onSpawn(
              /** @type {import("node:child_process").ChildProcess} */ child,
            ) {
              playbackCtl.waPlayChild = child;
            },
          };
    const { code } = await playReplay(cfg.wa, item.path, spawnOpts);
    if (code !== 0) console.warn("WA exited with code", code);
  } finally {
    if (playbackCtl) playbackCtl.waPlayChild = null;
  }
}

async function cmdPlayOne(cfg, replayPath) {
  const errors = validateConfig(cfg, false);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  await ensureOverlayServer(cfg);
  const abs = path.resolve(replayPath);
  const stem = replayStemFromPath(abs);
  const { context } = tournamentYearFromReplayPath(cfg.replaysRoot, abs);

  const obs = await withObsCatch(cfg, () => connectObs(cfg.obs));
  await syncObsBrowserOverlaySessionStart(cfg, obs);

  let matchText = "";
  let resultText = "";
  let parsed;
  try {
    const raw = await extractReplayLog(cfg.wa, abs);
    parsed = parseReplayLog(raw ?? "", stem);
    matchText = parsed.matchLine;
    resultText = parsed.resultSummary;
  } catch (e) {
    console.warn("getlog failed:", e);
    parsed = parseReplayLog("", stem);
    matchText = parsed.matchLine;
    resultText = parsed.resultSummary;
  }

  await applyOverlay(
    obs,
    cfg.obs,
    cfg.obsInputs,
    {
      context,
      match: matchText,
      result: resultText,
      matchDuel: parsed.matchDuel,
    },
    cfg.overlay.enabled,
  );

  console.log("Playing:", abs);
  const { code } = await playReplay(cfg.wa, abs);
  await obs.disconnect();
  if (code !== 0) console.warn("WA exited with code", code);
}

async function cmdOverlayOnly(cfg) {
  if (!cfg.overlay?.enabled) {
    console.error(
      "Overlay is disabled (OVERLAY_HTTP_DISABLE=1). Remove it from .env to run the server.",
    );
    process.exit(1);
  }
  const port = cfg.overlay.httpPort;
  await startOverlayHttp(port, cfg.overlay.bindHost, {
    replaysRoot: cfg.replaysRoot || "",
    upload: cfg.personalsUpload,
  });
  const bound = getOverlayHttpPort();
  console.error(
    `Match overlay on port ${bound ?? port} — Ctrl+C to stop. (Use the Browser URL from the lines above.)`,
  );
  await new Promise(() => {});
}

async function cmdPlayQueue(cfg) {
  const errors = validateConfig(cfg, true);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  await ensureOverlayServer(cfg);
  const items = await collectReplays(cfg.replaysRoot);
  if (!items.length) {
    console.log("No replays found.");
    return;
  }

  const obs = await withObsCatch(cfg, () => connectObs(cfg.obs));
  await syncObsBrowserOverlaySessionStart(cfg, obs);
  try {
    for (const it of items) {
      await runOverlayAndPlay(cfg, obs, it);
    }
  } finally {
    await obs.disconnect();
  }
}

async function cmdPlaySelection(cfg) {
  const errors = validateConfig(cfg, true);
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exit(1);
  }
  if (!cfg.selection.ruleId) {
    console.error(
      'Set SELECTION_RULE in .env (default in config is universal-folders; run "npm run selection-rules" for IDs).',
    );
    process.exit(1);
  }

  await ensureOverlayServer(cfg);

  const indexed = await buildReplayIndex(cfg.replaysRoot);
  console.error(`[play-selection] SELECTION_RULE=${cfg.selection.ruleId}`);
  if (cfg.selection.ruleId === "universal-folders") {
    /** @type {Map<string, number>} */
    const byRoot = new Map();
    for (const r of indexed) {
      const k = r.rootFolder || "(missing rootFolder)";
      byRoot.set(k, (byRoot.get(k) ?? 0) + 1);
    }
    const parts = [...byRoot.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, n]) => `${name} (${n})`);
    console.error(
      `[play-selection] Indexed top-level folders under REPLAYS_ROOT: ${parts.length ? parts.join(", ") : "(none)"}`,
    );
  }

  console.error(
    "[play-selection] Chat search strings attached (same index, no second disk scan)…",
  );
  const catalogue = augmentCatalogueWithSearchText(indexed);
  attachSearchCatalogue(catalogue);
  console.error(
    `[play-selection] Chat catalogue: ${catalogue.length} replays (fuzzy multi-word search)`,
  );

  const publicQueue = createPublicQueue();

  /** @type {{
   * waPlayChild: import("node:child_process").ChildProcess | null;
   * skipAbortSeries: boolean;
   * clearStaleSkipVote?: () => void;
   * }} */
  const playbackCtl = {
    waPlayChild: null,
    skipAbortSeries: false,
  };

  function killCurrentWaPlayback() {
    const ch = playbackCtl.waPlayChild;
    if (!ch || ch.killed) return;
    playbackCtl.skipAbortSeries = true;
    ch.kill();
  }

  /** @type {{ disconnect: () => Promise<void>; resetSkipVote: () => void } | null} */
  let twitchChat = null;
  if (cfg.twitch?.enabled) {
    const missing = [];
    if (!cfg.twitch.username?.trim()) missing.push("TWITCH_BOT_USERNAME");
    if (!cfg.twitch.password?.replace(/^oauth:/i, "").trim())
      missing.push("TWITCH_OAUTH_TOKEN");
    if (!cfg.twitch.channel?.trim()) missing.push("TWITCH_CHANNEL");
    if (missing.length) {
      for (const m of missing) console.error(`[twitch] Missing ${m} in .env`);
      console.error(
        "[twitch] !search disabled until these are set (see .env.example).",
      );
    } else {
      twitchChat = await startTwitchChatBot(cfg.twitch, {
        catalogue,
        queue: publicQueue,
        searchCatalogue,
        pickRandomFive,
        queueSnapshot: () => publicQueue.snapshot(),
        onSkipVoteThreshold: killCurrentWaPlayback,
      });
      if (!twitchChat) {
        console.error(
          "[twitch] Connection failed — check token, bot username, and channel name.",
        );
      }
    }
  } else {
    console.error(
      "[twitch] Chat bot is off (!search will do nothing). Set TWITCH_CHAT_ENABLE=1 and bot credentials in .env — see .env.example",
    );
  }

  if (twitchChat?.resetSkipVote) {
    playbackCtl.clearStaleSkipVote = () => {
      twitchChat.resetSkipVote();
    };
  }

  const mod = getTournamentModule(cfg.selection.ruleId);
  const opts =
    cfg.selection.maxSeries === Infinity
      ? {}
      : { maxSeries: cfg.selection.maxSeries };

  const obs = await withObsCatch(cfg, () => connectObs(cfg.obs));
  await syncObsBrowserOverlaySessionStart(cfg, obs);
  const gen = mod.eachSeries(indexed, opts);

  /** @type {import("./selection/replay-index.js").IndexedReplay[] | null} */
  let bufferedSeries = null;
  let seriesIndex = 0;

  function nextFromSelectionRule() {
    if (bufferedSeries && seriesIndex < bufferedSeries.length) {
      return bufferedSeries[seriesIndex++];
    }
    const { value: series } = gen.next();
    if (!series) return null;
    const folder = series[0]?.rootFolder ?? "?";
    console.log(`\n--- series (${series.length} replays) [${folder}] ---`);
    bufferedSeries = series;
    seriesIndex = 0;
    return bufferedSeries[seriesIndex++];
  }

  try {
    try {
      for (;;) {
        const req = publicQueue.shiftOne();
        if (req) {
          publicQueue.releaseUser(req.userId);
          await runOverlayAndPlay(cfg, obs, req.replay, playbackCtl);
          twitchChat?.resetSkipVote?.();
          if (playbackCtl.skipAbortSeries) {
            bufferedSeries = null;
            seriesIndex = 0;
            playbackCtl.skipAbortSeries = false;
          }
          continue;
        }
        const it = nextFromSelectionRule();
        if (!it) break;
        await runOverlayAndPlay(cfg, obs, it, playbackCtl);
        twitchChat?.resetSkipVote?.();
        if (playbackCtl.skipAbortSeries) {
          bufferedSeries = null;
          seriesIndex = 0;
          playbackCtl.skipAbortSeries = false;
        }
      }
    } catch (err) {
      const m = String(err?.message ?? err);
      if (m.includes("No -round1")) {
        console.error(m);
        process.exit(1);
      }
      throw err;
    }
  } finally {
    if (twitchChat) {
      await twitchChat.disconnect();
    }
    await obs.disconnect();
  }
}

function cmdSelectionRules() {
  for (const id of listSelectionRules()) {
    console.log(id);
  }
}

async function main() {
  const cfg = loadConfig();
  const [, , cmd, ...rest] = process.argv;

  if (!cmd || cmd === "-h" || cmd === "--help") {
    usage();
    process.exit(cmd ? 0 : 1);
  }

  switch (cmd) {
    case "obs-ping":
      await cmdObsPing(cfg);
      break;
    case "scan": {
      const list =
        rest.includes("--list") ||
        rest.includes("--all") ||
        rest.includes("-l");
      await cmdScan(cfg, list);
      break;
    }
    case "preview-log": {
      const p = rest[0];
      if (!p) {
        console.error("Missing replay path");
        process.exit(1);
      }
      await cmdPreviewLog(cfg, p);
      break;
    }
    case "play-one": {
      const p = rest[0];
      if (!p) {
        console.error("Missing replay path");
        process.exit(1);
      }
      await cmdPlayOne(cfg, p);
      break;
    }
    case "play-queue":
      await cmdPlayQueue(cfg);
      break;
    case "play-selection":
      await cmdPlaySelection(cfg);
      break;
    case "overlay":
      await cmdOverlayOnly(cfg);
      break;
    case "selection-rules":
      cmdSelectionRules();
      break;
    default:
      console.error("Unknown command:", cmd);
      usage();
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
