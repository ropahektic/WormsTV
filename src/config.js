import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

dotenv.config({ path: path.join(root, ".env") });

/**
 * Normalize values from `.env` (trim, strip CR/BOM quirks, optional wrapping quotes).
 * @param {string} s
 */
function envStr(s) {
  let x = String(s).replace(/^\uFEFF/, "");
  x = x.replace(/\r$/, "");
  x = x.trim();
  if (
    (x.startsWith('"') && x.endsWith('"')) ||
    (x.startsWith("'") && x.endsWith("'"))
  ) {
    x = x.slice(1, -1).trim();
  }
  return x;
}

function req(name, fallback = "") {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return envStr(v);
}

function truthy(name) {
  const v = req(name).toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

/** Skip OBS Text updates when unset / `-` / none / off / `0` (same rule as `OBS_INPUT_BROWSER`). */
function optionalObsSourceName(envKey, defaultWhenKeyMissing = "-") {
  const raw = req(envKey, defaultWhenKeyMissing);
  const t = raw.trim().toLowerCase();
  if (t === "" || t === "-" || t === "none" || t === "off" || t === "0")
    return "";
  return raw.trim();
}

/** @param {string} raw */
function normalizeOverlayBind(raw) {
  const x = envStr(raw).toLowerCase();
  if (!x || x === "loopback" || x === "local") return "127.0.0.1";
  if (x === "all" || x === "lan" || x === "any" || x === "*" || x === "0.0.0.0")
    return "0.0.0.0";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(x.trim())) return x.trim();
  return "127.0.0.1";
}

export function loadConfig() {
  const waDir = req("WA_DIR");
  const waExe = req("WA_EXE") || (waDir ? path.join(waDir, "WA.exe") : "");
  const canvasUuid = req("OBS_CANVAS_UUID");

  return {
    root,
    obs: {
      host: req("OBS_HOST", "127.0.0.1"),
      port: Number(req("OBS_PORT", "4455")),
      password: req("OBS_PASSWORD"),
      ...(canvasUuid ? { canvasUuid } : {}),
    },
    obsInputs: {
      context: req("OBS_INPUT_CONTEXT", "wormstv_context"),
      /** Plain match line Text source — disabled by default (Browser overlay shows the match). */
      match: optionalObsSourceName("OBS_INPUT_MATCH"),
      /** Result / awards Text source — disabled by default. */
      result: optionalObsSourceName("OBS_INPUT_RESULT"),
      /**
       * Browser source name for the coloured match line (optional disable: `-`, `none`, or `0`).
       * Default `wormstv_browser` — director sets URL + Custom CSS via WebSocket; creates source on PROGRAM if missing.
       */
      browser: (() => {
        const raw = req("OBS_INPUT_BROWSER", "wormstv_browser");
        const t = raw.trim().toLowerCase();
        if (t === "" || t === "-" || t === "none" || t === "off" || t === "0")
          return "";
        return raw.trim();
      })(),
    },
    wa: {
      dir: waDir,
      exe: waExe,
      skipGetlog: truthy("WA_SKIP_GETLOG"),
    },
    replaysRoot: req("REPLAYS_ROOT"),
    selection: {
      /** @see `src/selection/registry.js` — default cycles every top-level folder under REPLAYS_ROOT once per round. */
      ruleId: req("SELECTION_RULE", "universal-folders"),
      maxSeries:
        req("SELECTION_MAX_SERIES") === ""
          ? Infinity
          : Number(req("SELECTION_MAX_SERIES")) || Infinity,
    },
    overlay: (() => {
      const p = Number(req("OVERLAY_HTTP_PORT", "8795"));
      const httpPort =
        Number.isFinite(p) && p > 0 && p < 65536 ? Math.floor(p) : 8795;
      return {
        httpPort,
        bindHost: normalizeOverlayBind(req("OVERLAY_HTTP_BIND", "127.0.0.1")),
        enabled: !truthy("OVERLAY_HTTP_DISABLE"),
      };
    })(),
    /** POST `/api/personals-upload` — saves under `Personals/<folder>/*.wagame`. */
    personalsUpload: (() => {
      const enabled = truthy("PERSONALS_UPLOAD_ENABLE");
      const publicUpload = truthy("PERSONALS_UPLOAD_PUBLIC");
      const token = req("PERSONALS_UPLOAD_TOKEN");
      const maxMbRaw = Number(req("PERSONALS_UPLOAD_MAX_MB", "32"));
      const maxMb =
        Number.isFinite(maxMbRaw) && maxMbRaw > 0
          ? Math.min(512, Math.floor(maxMbRaw))
          : 32;
      const maxBytes = maxMb * 1024 * 1024;
      const tokenOk = typeof token === "string" && token.length >= 12;
      const uploadsOk = enabled && (publicUpload || tokenOk);
      return {
        enabled: uploadsOk,
        /** If true, anyone may POST files (no `Authorization` header). */
        public: publicUpload,
        token,
        maxBytes,
      };
    })(),
    /** Twitch chat: !search, !queue, community skip votes, 1–5 queue picks (optional). */
    twitch: (() => {
      const enabled = truthy("TWITCH_CHAT_ENABLE");
      let password = req("TWITCH_OAUTH_TOKEN");
      if (password && !/^oauth:/i.test(password)) {
        password = `oauth:${password}`;
      }
      const rawGap = Number(req("TWITCH_CHAT_MIN_GAP_MS", "1550"));
      const gap =
        Number.isFinite(rawGap) && rawGap >= 400
          ? Math.min(600_000, Math.floor(rawGap))
          : 1550;

      const fvRaw = req("TWITCH_SKIP_VOTE_FALLBACK_VIEWERS").trim();
      let skipVoteFallbackViewers =
        fvRaw !== "" ? Number.parseInt(fvRaw, 10) : NaN;
      skipVoteFallbackViewers =
        Number.isFinite(skipVoteFallbackViewers) && skipVoteFallbackViewers >= 1
          ? Math.min(2_147_483_647, Math.floor(skipVoteFallbackViewers))
          : undefined;

      return {
        enabled,
        username: req("TWITCH_BOT_USERNAME"),
        password,
        channel: req("TWITCH_CHANNEL").replace(/^#/, ""),
        /** Optional Twitch app Client Id — if unset, inferred from OAuth token validate (same credential as IRC). */
        clientId: req("TWITCH_CLIENT_ID"),
        /** When stream offline or Helix fails, pretend this many viewers (dev / fallback). Omit to require a live viewer snapshot. */
        skipVoteFallbackViewers,
        /** Public HTTPS page where viewers upload .WAgame (e.g. GitHub Pages). Replied for `!upload`. */
        uploadPageUrl: req("TWITCH_UPLOAD_PAGE_URL").replace(/\/$/, ""),
        /**
         * `full` — one line with raw URL (default when mod / link posting allowed).
         * `two` — intro line then URL alone.
         * `readable` — DOT spelling (only if chat still strips hyperlinks).
         */
        uploadLinkMode: (() => {
          const m = req("TWITCH_UPLOAD_LINK_MODE", "full").toLowerCase();
          return m === "full" || m === "two" || m === "readable" ? m : "full";
        })(),
        /** Min milliseconds between outbound chat lines — Twitch silently drops rapid PRIVMSG floods. Default 1550. */
        minChatGapMs: gap,
      };
    })(),
  };
}

export function validateConfig(cfg, needsReplaysRoot = false) {
  const errors = [];
  if (!cfg.wa.exe)
    errors.push("WA_DIR (or WA_EXE) must be set to locate WA.exe");
  if (!Number.isFinite(cfg.obs.port) || cfg.obs.port <= 0)
    errors.push("OBS_PORT must be a positive number");
  if (needsReplaysRoot && !cfg.replaysRoot)
    errors.push("REPLAYS_ROOT must be set for this command");
  return errors;
}
