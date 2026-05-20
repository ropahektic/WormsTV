import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import busboy from "busboy";

import { appendPersonalsReplayToSearchCatalogue } from "./chat-catalogue.js";
import { parseReplayLog } from "./log-parse.js";
import {
  authorizePersonalsUpload,
  sanitizePersonalsUsername,
  sanitizeWagameFilename,
  writePersonalsWagameUnique,
} from "./personals-upload.js";
import { appendUploadLog, readUploadLog } from "./upload-log.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Same shape as Browser `splitPlainDuel` — used when OBS gets match text but no duel JSON.
 * @param {string} plain
 * @returns {{ prefix: string; left: string; right: string } | null}
 */
function splitPlainMatchLine(plain) {
  let s = String(plain).trim();
  let prefix = "";
  const mpre = s.match(/^\s*((?:Round\s+\d+|Matchday\s+\d+)\s+)/i);
  if (mpre) {
    prefix = mpre[1].trim() + " ";
    s = s.slice(mpre[0].length).trim();
  }
  const parts = s.split(/\s+vs\s+/i);
  if (parts.length < 2) return null;
  return {
    prefix,
    left: parts[0].trim(),
    right: parts.slice(1).join(" vs ").trim(),
  };
}

/** @typedef {{ text: string; color: string }} DuelSide */
/** @typedef {{ text: string; color?: string }} DuelSegment */
/** @typedef {{ prefix: string; left: DuelSide; right: DuelSide; segments?: DuelSegment[] }} MatchDuelPayload */

/** Full JSON for GET /api/state (duel colours + plain match line fallback). */
let state = {
  prefix: "",
  left: { text: "", color: "#eceff1" },
  right: { text: "", color: "#eceff1" },
  /** Per-name coloured spans when roster has multiple players per team or 3+ teams. */
  segments: /** @type {DuelSegment[] | null} */ (null),
  /** Plain match line — fallback in Browser overlay when duel styling is empty */
  matchPlain: "",
};

/** @type {import("node:http").Server | null} */
let server = null;

/** Port we successfully bound (for idempotent restarts). */
let listeningPort = null;

function readObsCustomCssFile() {
  const p = path.join(__dirname, "..", "obs", "browser-overlay-custom.css");
  try {
    return fs.readFileSync(p, "utf8");
  } catch {
    return "/* optional: add obs/browser-overlay-custom.css */\n";
  }
}

/**
 * @param {MatchDuelPayload | null} duel
 * @param {string} [matchPlain] same string as optional OBS Text match — always available in Browser overlay
 */
export function setMatchOverlayState(duel, matchPlain = "") {
  const plain = typeof matchPlain === "string" ? matchPlain : "";
  if (!duel && plain.trim()) {
    const pair = splitPlainMatchLine(plain);
    if (pair) {
      state = {
        prefix: pair.prefix,
        left: { text: pair.left, color: "#FF5252" },
        right: { text: pair.right, color: "#448AFF" },
        segments: null,
        matchPlain: plain,
      };
      return;
    }
  }
  if (!duel) {
    state = {
      prefix: "",
      left: { text: "", color: "#eceff1" },
      right: { text: "", color: "#eceff1" },
      segments: null,
      matchPlain: plain,
    };
    return;
  }
  state = {
    prefix: duel.prefix ?? "",
    left: { ...duel.left },
    right: { ...duel.right },
    segments: Array.isArray(duel.segments) ? duel.segments : null,
    matchPlain: plain,
  };
}

/**
 * Inline styles + optional duplicate in OBS “Custom CSS” (see obs/browser-overlay-custom.css).
 */
const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<meta name="color-scheme" content="dark"/>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0;
    width: 100%;
    min-width: 0;
    height: 100%;
    min-height: 120px;
    background: transparent !important;
    background-color: rgba(0,0,0,0) !important;
    overflow: hidden;
    font-family: "Segoe UI", system-ui, sans-serif;
    font-weight: 700;
    font-size: clamp(20px, 2.5vw, 36px);
    -webkit-font-smoothing: antialiased;
    pointer-events: none;
    opacity: 1 !important;
    visibility: visible !important;
  }
  #root, #wrap, #line {
    opacity: 1 !important;
    visibility: visible !important;
  }
  #root {
    display: flex !important;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-height: 120px;
    padding: 8px 12px;
  }
  #wrap {
    background: rgba(0, 0, 0, 0.72);
    border-radius: 10px;
    padding: 10px 18px;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.55);
    min-width: 120px;
    min-height: 44px;
  }
  #line {
    display: inline-block;
    text-align: center;
    line-height: 1.35;
    max-width: 96vw;
  }
  #pfx {
    color: rgba(255,255,255,.95);
    font-weight: 600;
    margin-right: 0.2em;
    text-shadow: 0 1px 3px rgba(0,0,0,.9), 0 0 8px rgba(0,0,0,.6);
  }
  .vs {
    color: rgba(255,255,255,.88);
    font-weight: 700;
    margin: 0 0.35em;
    letter-spacing: 0.04em;
    text-shadow: 0 1px 3px rgba(0,0,0,.9);
  }
  .nm {
    font-weight: 800;
    text-shadow:
      0 0 2px rgba(0,0,0,.95),
      0 1px 4px rgba(0,0,0,.9),
      0 0 12px rgba(0,0,0,.45);
  }
  #warn {
    color: #ffcc80;
    font-size: 0.55em;
    display: block;
    margin-top: 6px;
    text-shadow: 0 1px 2px #000;
  }
</style>
</head>
<body>
  <div id="root">
    <div id="wrap">
      <div id="line"><span class="nm" style="color:#eee">Starting…</span></div>
      <div id="warn" style="display:none;text-align:center;font-size:0.5em;color:#fb8;margin-top:4px;"></div>
    </div>
  </div>
<script>
(function () {
  const YELLOW_SOFT = new Set(["fff3a6", "ffee58"]);
  function isSoftYellow(hex) {
    if (!hex || typeof hex !== "string") return false;
    var h = hex.replace(/^#/, "").toLowerCase();
    return YELLOW_SOFT.has(h);
  }
  /** Valid #RGB / #RRGGBB from API, else fallback (never white — body would make names look washed out). */
  function nameColor(side, fallbackHex) {
    var c = side && side.color;
    if (typeof c === "string") {
      var t = c.trim();
      if (/^#[0-9A-Fa-f]{3,8}$/.test(t)) return t;
      if (/^[0-9A-Fa-f]{6}$/i.test(t)) return "#" + t;
    }
    return fallbackHex;
  }
  /** When match line is split client-side, keep roster hex from API if present (avoid forcing red/blue). */
  function hexForPlainSplit(side, fallbackHex) {
    var t = nameColor(side, fallbackHex);
    var rawC = side && side.color && String(side.color).trim();
    if (
      rawC &&
      /^#[0-9A-Fa-f]{3,8}$/.test(rawC) &&
      rawC.toLowerCase() !== "#eceff1" &&
      t === fallbackHex
    ) {
      return rawC;
    }
    return t;
  }
  var fails = 0;
  function apiUrl() {
    return location.protocol + "//" + location.host;
  }
  /** When structured duel is empty, split plain match line (uses state colours if present). */
  function splitPlainDuel(plain) {
    var s = String(plain).trim();
    var prefix = "";
    var mpre = s.match(/^\s*((?:Round\s+\d+|Matchday\s+\d+)\s+)/i);
    if (mpre) {
      prefix = mpre[1].trim() + " ";
      s = s.slice(mpre[0].length).trim();
    }
    var parts = s.split(/\s+vs\s+/i);
    if (parts.length < 2) return null;
    return {
      prefix: prefix,
      left: parts[0].trim(),
      right: parts.slice(1).join(" vs ").trim(),
    };
  }
  async function tick() {
    var line = document.getElementById("line");
    var warn = document.getElementById("warn");
    try {
      var r = await fetch(apiUrl() + "/api/state", {
        cache: "no-store",
        mode: "cors",
        credentials: "omit",
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      var d = await r.json();
      fails = 0;
      warn.style.display = "none";

      function duelVisible() {
        if (d.segments && d.segments.length) return true;
        return (
          (d.prefix && String(d.prefix).trim()) ||
          (d.left && d.left.text && String(d.left.text).trim()) ||
          (d.right && d.right.text && String(d.right.text).trim())
        );
      }

      if (!duelVisible() && d.matchPlain && String(d.matchPlain).trim()) {
        var pair = splitPlainDuel(d.matchPlain);
        line.replaceChildren();
        if (pair) {
          var L = document.createElement("span");
          L.className = "nm";
          L.style.setProperty("color", hexForPlainSplit(d.left, "#FF5252"), "important");
          L.textContent = pair.left;
          var V0 = document.createElement("span");
          V0.className = "vs";
          V0.textContent = " vs ";
          var R0 = document.createElement("span");
          R0.className = "nm";
          R0.style.setProperty("color", hexForPlainSplit(d.right, "#448AFF"), "important");
          R0.textContent = pair.right;
          var pfxStr = (d.prefix && String(d.prefix).trim()) || (pair.prefix && pair.prefix.trim());
          if (pfxStr) {
            var px0 = document.createElement("span");
            px0.id = "pfx";
            px0.textContent = pfxStr;
            px0.style.setProperty("color", "rgba(255,255,255,0.95)", "important");
            line.appendChild(px0);
          }
          line.appendChild(L);
          line.appendChild(V0);
          line.appendChild(R0);
        } else {
          var one = document.createElement("span");
          one.className = "nm";
          one.style.setProperty("color", "#eceff1", "important");
          one.textContent = String(d.matchPlain).trim();
          line.appendChild(one);
        }
        return;
      }

      if (!duelVisible() && (!d.matchPlain || !String(d.matchPlain).trim())) {
        line.replaceChildren();
        var ph = document.createElement("span");
        ph.className = "nm";
        ph.style.setProperty("color", "#cfd8dc", "important");
        ph.textContent =
          "WormsTV overlay — waiting for match data (is npm start running?).";
        line.appendChild(ph);
        return;
      }

      if (d.segments && d.segments.length) {
        line.replaceChildren();
        if (d.prefix) {
          var pfxSeg = document.createElement("span");
          pfxSeg.id = "pfx";
          pfxSeg.textContent = d.prefix;
          pfxSeg.style.setProperty("color", "rgba(255,255,255,0.95)", "important");
          line.appendChild(pfxSeg);
        }
        for (var si = 0; si < d.segments.length; si++) {
          var sg = d.segments[si];
          var sp = document.createElement("span");
          if (sg.color) {
            var hxs = nameColor({ color: sg.color }, "#eceff1");
            sp.className = "nm" + (isSoftYellow(hxs) ? " softyellow" : "");
            sp.style.setProperty("color", hxs, "important");
            sp.textContent = sg.text;
          } else {
            sp.className = "vs";
            sp.textContent = sg.text;
          }
          line.appendChild(sp);
        }
        return;
      }

      var leftHex = nameColor(d.left, "#FF5252");
      var rightHex = nameColor(d.right, "#448AFF");
      var a = document.createElement("span");
      a.className = "nm" + (isSoftYellow(leftHex) ? " softyellow" : "");
      a.style.setProperty("color", leftHex, "important");
      a.textContent = (d.left && d.left.text) || "";

      var vs = document.createElement("span");
      vs.className = "vs";
      vs.textContent = "vs";

      var b = document.createElement("span");
      b.className = "nm" + (isSoftYellow(rightHex) ? " softyellow" : "");
      b.style.setProperty("color", rightHex, "important");
      b.textContent = (d.right && d.right.text) || "";

      line.replaceChildren();
      if (d.prefix) {
        var pfx = document.createElement("span");
        pfx.id = "pfx";
        pfx.textContent = d.prefix;
        pfx.style.setProperty("color", "rgba(255,255,255,0.95)", "important");
        line.appendChild(pfx);
      }
      line.appendChild(a);
      line.appendChild(vs);
      line.appendChild(b);
    } catch (e) {
      fails++;
      line.replaceChildren();
      var m = document.createElement("span");
      m.className = "nm";
      m.style.setProperty("color", "#bdbdbd", "important");
      m.textContent =
        fails < 4
          ? "Waiting for director…"
          : "Is npm start running? URL: " + apiUrl();
      line.appendChild(m);
      warn.style.display = "block";
      warn.textContent = String(e && e.message ? e.message : e);
    }
  }
  setInterval(tick, 300);
  tick();
})();
</script>
</body>
</html>`;

/** Paste `/getlog` + stem; server runs the same `parseReplayLog()` as tests & director (not a separate code path). */
const CHECK_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>WormsTV — colour check</title>
<style>
  body { font-family: "Segoe UI", system-ui, sans-serif; background: #1a1a1e; color: #e8eaf0; padding: 16px 20px 40px; max-width: 920px; margin: 0 auto; line-height: 1.45; }
  h1 { font-size: 1.35rem; font-weight: 700; margin: 0 0 8px; }
  .note { color: #90a4ae; font-size: 0.9rem; margin: 0 0 16px; }
  label { display: block; margin-top: 14px; font-weight: 600; font-size: 0.85rem; }
  textarea, input[type=text] { width: 100%; box-sizing: border-box; font-size: 13px; border-radius: 8px; border: 1px solid #37474f; background: #263238; color: #eceff1; padding: 10px 12px; }
  textarea { min-height: 240px; font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
  button { margin-top: 14px; padding: 10px 22px; font-weight: 700; cursor: pointer; border-radius: 8px; border: 0; background: #42a5f5; color: #0d1117; }
  button:hover { filter: brightness(1.06); }
  #preview { margin-top: 22px; padding: 16px 20px; background: rgba(0,0,0,0.72); border-radius: 12px; font-size: clamp(20px, 2.2vw, 32px); font-weight: 800; text-align: center; box-shadow: 0 2px 12px rgba(0,0,0,0.45); }
  #out { margin-top: 14px; font-size: 11px; overflow: auto; background: #111; padding: 14px; border-radius: 8px; white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, monospace; color: #b0bec5; max-height: 50vh; }
  .vs { color: rgba(255,255,255,0.88); margin: 0 0.35em; font-weight: 700; }
  #err { color: #ffab91; margin-top: 12px; font-size: 0.9rem; white-space: pre-wrap; }
</style>
</head>
<body>
  <h1>Colour check</h1>
  <p class="note">The server calls <code>parseReplayLog()</code> — identical to <code>npm test</code> and the director after each <code>/getlog</code>. Paste log text and the replay basename (stem) like <code>matchday3-crazy-nino-round1</code>.</p>
  <label for="stem">Replay stem (no .WAgame)</label>
  <input type="text" id="stem" spellcheck="false" placeholder="matchday1-alice-bob-round1" />
  <label for="raw">Log text</label>
  <textarea id="raw" spellcheck="false" placeholder="Paste /getlog output here…"></textarea>
  <button type="button" id="run">Parse</button>
  <div id="err"></div>
  <div id="preview"></div>
  <div id="out"></div>
<script>
(function () {
  var stem = document.getElementById("stem");
  var raw = document.getElementById("raw");
  var run = document.getElementById("run");
  var preview = document.getElementById("preview");
  var out = document.getElementById("out");
  var err = document.getElementById("err");
  run.onclick = function () {
    err.textContent = "";
    preview.innerHTML = "";
    out.textContent = "";
    fetch(location.origin + "/api/infer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw: raw.value, stem: stem.value.trim() }),
    })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = t ? JSON.parse(t) : {};
          if (!r.ok) throw new Error(j.error || "HTTP " + r.status);
          return j;
        });
      })
      .then(function (data) {
        var d = data.matchDuel;
        var line = document.createElement("div");
        if (d.prefix) {
          var p = document.createElement("span");
          p.style.cssText = "color:rgba(255,255,255,0.95);font-weight:600;margin-right:0.2em;";
          p.textContent = d.prefix;
          line.appendChild(p);
        }
        var L = document.createElement("span");
        L.style.color = d.left.color;
        L.textContent = d.left.text;
        var V = document.createElement("span");
        V.className = "vs";
        V.textContent = "vs";
        var R = document.createElement("span");
        R.style.color = d.right.color;
        R.textContent = d.right.text;
        line.appendChild(L);
        line.appendChild(V);
        line.appendChild(R);
        preview.appendChild(line);
        out.textContent = JSON.stringify(data, null, 2);
      })
      .catch(function (e) {
        err.textContent = String(e && e.message ? e.message : e);
      });
  };
})();
</script>
</body>
</html>`;

/**
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {{ replaysRoot: string; token: string; maxBytes: number; public?: boolean }} opts
 */
function handlePersonalsUploadRequest(req, res, opts) {
  const jsonHeaders = {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  };

  const allowAnonymous = Boolean(opts.public);
  if (!allowAnonymous && !authorizePersonalsUpload(req, opts.token)) {
    res.writeHead(401, jsonHeaders);
    res.end(
      JSON.stringify({
        error: "unauthorized",
        detail: "Set PERSONALS_UPLOAD_PUBLIC=1 or send Authorization: Bearer <PERSONALS_UPLOAD_TOKEN>",
      }),
    );
    return;
  }

  const bb = busboy({
    headers: req.headers,
    limits: { fileSize: opts.maxBytes, fields: 8, files: 2 },
  });

  /** @type {Record<string, string>} */
  const fields = {};
  /** @type {Buffer[]} */
  const chunks = [];
  /** @type {string} */
  let clientFilename = "";
  let fileCount = 0;
  let limitHit = false;

  bb.on("field", (name, val) => {
    fields[String(name)] = String(val ?? "").trim();
  });

  bb.on("file", (_name, file, info) => {
    fileCount++;
    if (fileCount > 1) {
      file.resume();
      return;
    }
    clientFilename = info.filename || "upload.WAgame";
    file.on("data", (d) => chunks.push(d));
    file.on("limit", () => {
      limitHit = true;
    });
  });

  bb.on("error", (err) => {
    console.error("[personals-upload] busboy error:", err);
    if (!res.writableEnded) {
      res.writeHead(400, jsonHeaders);
      res.end(JSON.stringify({ error: "multipart_parse_failed", detail: String(err?.message ?? err) }));
    }
  });

  bb.on("finish", () => {
    void (async () => {
      if (res.writableEnded) return;
      try {
        if (limitHit) {
          res.writeHead(413, jsonHeaders);
          res.end(JSON.stringify({ error: "file_too_large", maxBytes: opts.maxBytes }));
          return;
        }
        if (fileCount > 1) {
          res.writeHead(400, jsonHeaders);
          res.end(JSON.stringify({ error: "too_many_files", detail: "Send only one file part" }));
          return;
        }
        const fileBuf = Buffer.concat(chunks);
        if (fileBuf.length === 0) {
          res.writeHead(400, jsonHeaders);
          res.end(
            JSON.stringify({
              error: "missing_file",
              detail: 'Include one file part (e.g. multipart field name `file`). Optional field `username` defaults to `inbox`.',
            }),
          );
          return;
        }
        const rawUser = (fields.username ?? "").trim();
        /** @type {string} */
        let username;
        if (!rawUser) {
          username = "inbox";
        } else {
          const u = sanitizePersonalsUsername(rawUser);
          if (!u) {
            res.writeHead(400, jsonHeaders);
            res.end(
              JSON.stringify({
                error: "bad_username",
                detail: "Optional `username` must match [a-zA-Z0-9_-]{1,64}, or omit for folder `inbox`",
              }),
            );
            return;
          }
          username = u;
        }
        const basename = sanitizeWagameFilename(clientFilename);
        if (!basename) {
          res.writeHead(400, jsonHeaders);
          res.end(
            JSON.stringify({
              error: "bad_filename",
              detail:
                "Filename must end with .wagame and may not contain \\ / : * ? \" < > | or other invalid path characters.",
            }),
          );
          return;
        }

        const dest = await writePersonalsWagameUnique(opts.replaysRoot, username, basename, fileBuf);
        await appendUploadLog(opts.replaysRoot, { file: basename, by: username });
        const appendResult = appendPersonalsReplayToSearchCatalogue(opts.replaysRoot, dest);

        console.error(
          `[personals-upload] saved ${dest}${appendResult.searchIndexed ? " (live !search)" : ` (!search: ${appendResult.reason ?? "inactive"})`}`,
        );

        res.writeHead(200, jsonHeaders);
        res.end(
          JSON.stringify({
            ok: true,
            path: dest,
            searchIndexed: appendResult.searchIndexed,
            searchNote: appendResult.searchIndexed
              ? null
              : appendResult.reason === "search_catalogue_not_loaded"
                ? "Replay is on disk; run `npm start` / play-selection so the bot attaches the search catalogue — then re-upload or restart once to index."
                : appendResult.reason ?? null,
          }),
        );
      } catch (e) {
        const msg = /** @type {Error} */ (e)?.message ?? String(e);
        console.error("[personals-upload] write failed:", e);
        if (!res.writableEnded) {
          res.writeHead(500, jsonHeaders);
          res.end(JSON.stringify({ error: "write_failed", detail: msg }));
        }
      }
    })();
  });

  req.pipe(bb);
}

/**
 * @param {import("node:http").IncomingMessage} req
 * @param {number} [maxBytes]
 * @returns {Promise<Buffer>}
 */
function readRequestBody(req, maxBytes = 2_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = /** @type {Buffer[]} */ ([]);
    let len = 0;
    req.on("data", (c) => {
      len += c.length;
      if (len > maxBytes) {
        reject(new Error("request body too large (max " + maxBytes + " bytes)"));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function listLanIPv4() {
  /** @type {string[]} */
  const out = [];
  for (const infos of Object.values(os.networkInterfaces())) {
    if (!infos) continue;
    for (const info of infos) {
      if (info.family !== "IPv4") continue;
      if (info.internal) continue;
      out.push(info.address);
    }
  }
  return [...new Set(out)].sort();
}

/**
 * @param {number} port
 * @param {string} bindHost
 */
function logOverlayListenUrls(port, bindHost) {
  if (bindHost === "0.0.0.0") {
    const lan = listLanIPv4();
    let msg =
      `\nMatch overlay (listening on all interfaces):\n` +
      `  http://127.0.0.1:${port}/  (this PC)\n`;
    if (lan.length) {
      msg +=
        `If OBS runs on another machine, use one of:\n` +
        lan.map((ip) => `  http://${ip}:${port}/\n`).join("");
    } else {
      msg += `  (No LAN IPv4 — browser on another PC may need OVERLAY_HTTP_BIND / firewall.)\n`;
    }
    msg +=
      `Custom CSS:\n  http://127.0.0.1:${port}/obs-custom.css\n` +
      `Colour check (same parse as tests): http://127.0.0.1:${port}/check\n` +
      `Project file: obs/browser-overlay-custom.css\n`;
    console.error(msg);
    return;
  }
  console.error(
    `\nMatch overlay Browser URL:\n  http://${bindHost}:${port}/\n` +
      `Colour check (same \`parseReplayLog()\` as \`npm test\`):\n  http://${bindHost}:${port}/check\n` +
      `OBS Custom CSS (paste in Browser properties) or open in browser:\n  http://${bindHost}:${port}/obs-custom.css\n` +
      `Project file: obs/browser-overlay-custom.css\n`,
  );
}

/**
 * @param {import("node:http").Server} srv
 * @param {number} port
 * @param {string} hostname bind address (e.g. 127.0.0.1 or 0.0.0.0)
 * @returns {Promise<boolean>} true if listening, false if port was busy (EADDRINUSE)
 */
function listenOnHost(srv, port, hostname) {
  return new Promise((resolve, reject) => {
    function onError(err) {
      cleanup();
      if (/** @type {{ code?: string }} */ (err).code === "EADDRINUSE") resolve(false);
      else reject(err);
    }
    function cleanup() {
      srv.removeListener("error", onError);
    }
    srv.once("error", onError);
    srv.listen(port, hostname, () => {
      cleanup();
      resolve(true);
    });
  });
}

/** Active port after a successful bind (may differ from .env when the preferred port was taken). */
export function getOverlayHttpPort() {
  return listeningPort;
}

/**
 * Binds `bindHost`, trying `preferredPort`, then `preferredPort+1`, … so a leftover
 * listener does not block `npm start`.
 *
 * @param {number} preferredPort
 * @param {string} [bindHost] `127.0.0.1` (default) or `0.0.0.0` for OBS on another PC
 * @param {null | {
 *   replaysRoot: string;
 *   upload: { enabled: boolean; token: string; maxBytes: number; public?: boolean };
 * }} [uploadCtx] Personals `.WAgame` HTTP upload (optional)
 * @returns {Promise<() => void>}
 */
export async function startOverlayHttp(preferredPort, bindHost = "127.0.0.1", uploadCtx = null) {
  if (server?.listening && listeningPort !== null) {
    return () => stopOverlayHttp();
  }
  if (server && !server.listening) {
    return () => stopOverlayHttp();
  }
  if (server) {
    stopOverlayHttp();
  }

  const obsCss = readObsCustomCssFile();
  const handler = /** @type {import("node:http").RequestListener} */ ((req, res) => {
    const u = req.url?.split("?")[0] ?? "";
    const upl = uploadCtx?.upload;
    const rootUp = uploadCtx?.replaysRoot?.trim() ?? "";

    const jsonHeaders = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    };

    if (req.method === "OPTIONS" && u === "/api/personals-upload") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Authorization, Content-Type",
        "Access-Control-Max-Age": "86400",
      });
      res.end();
      return;
    }

    if (req.method === "POST" && u === "/api/personals-upload") {
      if (!upl?.enabled || !rootUp) {
        res.writeHead(503, jsonHeaders);
        res.end(
          JSON.stringify({
            error: "personals_upload_unavailable",
            detail:
              "Enable PERSONALS_UPLOAD_ENABLE, set REPLAYS_ROOT, and either PERSONALS_UPLOAD_PUBLIC=1 (no auth) or PERSONALS_UPLOAD_TOKEN (≥12 chars) for Bearer auth. Overlay HTTP must be on.",
          }),
        );
        return;
      }
      handlePersonalsUploadRequest(req, res, {
        replaysRoot: rootUp,
        token: upl.token,
        maxBytes: upl.maxBytes,
        public: upl.public,
      });
      return;
    }

    if (req.method === "OPTIONS" && u === "/api/upload-log") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Max-Age": "86400",
      });
      res.end();
      return;
    }

    if (req.method === "GET" && u === "/api/upload-log") {
      if (!rootUp) {
        res.writeHead(503, jsonHeaders);
        res.end(JSON.stringify({ error: "no_replays_root", entries: [] }));
        return;
      }
      void (async () => {
        try {
          const entries = await readUploadLog(rootUp);
          res.writeHead(200, jsonHeaders);
          res.end(JSON.stringify({ entries }));
        } catch (e) {
          const msg = /** @type {Error} */ (e)?.message ?? String(e);
          res.writeHead(500, jsonHeaders);
          res.end(JSON.stringify({ error: msg, entries: [] }));
        }
      })();
      return;
    }

    if (req.method === "GET" && u === "/api-base.json") {
      try {
        const jpath = path.join(__dirname, "..", "web", "replay-upload", "api-base.json");
        const raw = fs.readFileSync(jpath, "utf8");
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(raw);
      } catch {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        });
        res.end(JSON.stringify({ url: "" }));
      }
      return;
    }

    if (
      req.method === "GET" &&
      (u === "/upload" || u === "/replay-upload" || u === "/replay-upload.html")
    ) {
      try {
        const htmlPath = path.join(__dirname, "..", "web", "replay-upload", "index.html");
        const html = fs.readFileSync(htmlPath, "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
      } catch {
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Missing web/replay-upload/index.html (reinstall or copy from the WormsTV repo).");
      }
      return;
    }

    if (req.method === "OPTIONS" && u === "/api/infer") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    if (req.method === "POST" && u === "/api/infer") {
      void (async () => {
        try {
          const buf = await readRequestBody(req);
          const text = buf.toString("utf8");
          /** @type {{ raw?: string; stem?: string }} */
          let body = {};
          try {
            body = text ? JSON.parse(text) : {};
          } catch {
            res.writeHead(400, jsonHeaders);
            res.end(JSON.stringify({ error: "invalid JSON body" }));
            return;
          }
          const raw = typeof body.raw === "string" ? body.raw : "";
          const stem = typeof body.stem === "string" ? body.stem : "";
          let parsed;
          try {
            parsed = parseReplayLog(raw, stem);
          } catch (e) {
            const msg = /** @type {Error} */ (e).message || String(e);
            res.writeHead(500, jsonHeaders);
            res.end(JSON.stringify({ error: msg }));
            return;
          }
          res.writeHead(200, jsonHeaders);
          res.end(JSON.stringify(parsed));
        } catch (e) {
          const msg = /** @type {Error} */ (e).message || String(e);
          res.writeHead(400, jsonHeaders);
          res.end(JSON.stringify({ error: msg }));
        }
      })();
      return;
    }

    if (u === "/api/state") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify(state));
      return;
    }
    if (u === "/obs-custom.css" || u === "/obs/browser-overlay-custom.css") {
      res.writeHead(200, {
        "Content-Type": "text/css; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(obsCss);
      return;
    }
    if (u === "/check") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(CHECK_HTML);
      return;
    }
    if (u === "/" || u === "/index.html") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(HTML);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const FALLBACK_MAX = 64;
  let bound = false;

  for (let i = 0; i < FALLBACK_MAX; i++) {
    const port = preferredPort + i;
    if (port > 65535) break;

    const srv = http.createServer(handler);
    try {
      const ok = await listenOnHost(srv, port, bindHost);
      if (!ok) {
        await new Promise((res) => srv.close(() => res()));
        continue;
      }

      server = srv;
      listeningPort = port;
      bound = true;

      server.on("error", (err) => {
        console.error("Match overlay HTTP:", err);
      });

      if (i > 0) {
        console.error(
          `Match overlay: preferred port ${preferredPort} was busy; bound ${port} instead — update the OBS Browser URL (include correct IP and port).\n`,
        );
      }
      logOverlayListenUrls(port, bindHost);
      if (uploadCtx?.upload?.enabled && uploadCtx.replaysRoot?.trim()) {
        const upl = uploadCtx.upload;
        if (upl.public) {
          console.warn(
            "[overlay] Personals upload is PUBLIC: POST /api/personals-upload accepts files without Authorization (PERSONALS_UPLOAD_PUBLIC=1).",
          );
        }
        console.error(
          upl.public
            ? `[overlay] Personals WAgame upload: POST …/api/personals-upload  (multipart: file + optional username; folder inbox if omitted; no Bearer required)\n`
            : `[overlay] Personals WAgame upload: POST …/api/personals-upload  (multipart: file + optional username; default folder inbox; send Authorization: Bearer <PERSONALS_UPLOAD_TOKEN>)\n`,
        );
      }
      break;
    } catch (err) {
      await new Promise((res) => srv.close(() => res()));
      throw err;
    }
  }

  if (!bound) {
    const last = Math.min(preferredPort + FALLBACK_MAX - 1, 65535);
    console.error(
      `Match overlay: could not bind ${bindHost} on any port from ${preferredPort} through ${last}.`,
    );
  }

  return () => stopOverlayHttp();
}

export function stopOverlayHttp() {
  if (server) {
    server.close();
    server = null;
  }
  listeningPort = null;
}
