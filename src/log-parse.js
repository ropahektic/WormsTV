/**
 * W:A replay overlay text — compact match heading + heuristic result footer.
 */

import path from "node:path";

/**
 * `/getlog` text sometimes uses curly quotes or a BOM; roster regexes expect ASCII `"`.
 * @param {string} raw
 */
function normalizeGetlogText(raw) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/\u201c|\u201d|\u00ab|\u00bb|\u201e|\u201f/g, '"')
    .replace(/\u2018|\u2019|\u201a|\u201b/g, "'")
    .replace(/\r\n/g, "\n");
}

/**
 * `/getlog` lines may be prefixed with chat-style timestamps or bullets. Roster regexes expect the colour token first.
 * @param {string} line
 */
function stripLineForRoster(line) {
  if (typeof line !== "string") return "";
  let s = line.replace(/\r/g, "").replace(/\u00a0/g, " ").trim();
  s = s.replace(/^\[[^\]\r\n]{1,48}\]\s*/, "");
  s = s.replace(/^[*•·▪▸\-\u2013\u2014]\s+/, "");
  return s.trim();
}

const medalRe =
  /\b(bronze|silver|gold|medal|award|mvp|achievement)\b[^:]+:.+$/gim;

/**
 * `/getlog` roster lines always look like `ColourHeader: …`. Overlay tint comes **only** from that
 * **line-start** header (after optional `[hh:mm]` / bullet strip) — never from `as "…"` team names
 * (e.g. a team called `"Red Monkeys"` must not affect colour). Known headers are matched at **`^`**
 * so random colons (`Game ID: …`) or mid-sentence `Red:` are ignored.
 */

/**
 * Roster colour token at **start of line** (same words WA prints before `:`). Order: longer Blue/Green
 * spellings before the single-word `Blue` / `Green`.
 * @param {string} line
 * @returns {string | null}
 */
function rosterHeaderFromLineStart(line) {
  const s = stripLineForRoster(line);
  const m = s.match(
    /^\s*((?:Lt\.\s*Blue|Dark\s*Blue|Lt\.\s*Green|Red|Green|Blue|Yellow|Orange|Purple|Pink|Magenta|Cyan|Spectator))\s*:/i,
  );
  return m ? m[1].replace(/\s+/g, " ").trim() : null;
}

/** Trailing tags on roster lines, e.g. `as "T" [Local Player] [Host]`. */
const ROSTER_LINE_TAIL_TAGS = "(?:\\s*\\[[^\\]]+\\])*";

/** Max roster lines scanned (multiple players can share one colour). */
const ROSTER_LINE_MAX = 64;

/**
 * Walk replay text in order. Only lines that **begin** with a roster colour header contribute; player/team
 * strings are used for name matching only, not for inferring hue. Duplicate **full-line** text is skipped.
 *
 * @param {string} raw
 * @returns {{ sortKey: string; color: string; player: string; team: string }[]}
 */
function collectRosterTable(raw) {
  if (!raw?.trim()) return [];

  const seenNorm = new Set();
  /** @type {{ sortKey: string; color: string; player: string; team: string }[]} */
  const rows = [];

  function tryAddLine(line) {
    const colourPart = rosterHeaderFromLineStart(line);
    if (!colourPart) return;
    const mapped = waTeamHeaderToSortKeyAndColor(colourPart);
    if (!mapped) return;

    const norm = stripLineForRoster(line).slice(0, 400);
    if (seenNorm.has(norm)) return;
    seenNorm.add(norm);

    const parsed = rosterRowFromLine(line);
    const row =
      parsed ||
      (/** @type {{ sortKey: string; color: string; player: string; team: string }} */ ({
        sortKey: mapped.sortKey,
        color: mapped.color,
        player: "",
        team: "",
      }));
    rows.push(row);
  }

  for (const line of raw.split(/\r?\n/)) {
    tryAddLine(line);
    if (rows.length >= ROSTER_LINE_MAX) break;
  }

  return rows;
}
const ROSTER_PLAYER_AS_TEAM = new RegExp(
  "^\\s*(Red|Green|Blue|Yellow|Lt\\.\\s*Blue|Orange|Purple|Pink|Magenta|Cyan|Lt\\.\\s*Green|Dark\\s*Blue)\\s*:\\s*" +
    "\"((?:[^\"\\\\]|\\\\.)*)\"\\s+as\\s+\"((?:[^\"\\\\]|\\\\.)*)\"" +
    ROSTER_LINE_TAIL_TAGS +
    "\\s*$",
  "i",
);

/** `Purple: wormyworm as "team"` */
const ROSTER_UNQUOTED_PLAYER_AS_TEAM = new RegExp(
  "^\\s*(Red|Green|Blue|Yellow|Lt\\.\\s*Blue|Orange|Purple|Pink|Magenta|Cyan|Lt\\.\\s*Green|Dark\\s*Blue)\\s*:\\s*" +
    "(\\S+)\\s+as\\s+\"((?:[^\"\\\\]|\\\\.)*)\"" +
    ROSTER_LINE_TAIL_TAGS +
    "\\s*$",
  "i",
);

const WA_TEAM_HEAD =
  /^\s*(Red|Green|Blue|Yellow|Lt\.\s*Blue|Orange|Purple|Pink|Magenta|Cyan|Lt\.\s*Green|Dark\s*Blue|Spectator)\b/i;

/** Short roster line where only `as "nick"` is present (no quoted player id). */
const COLOR_ROSTER_LOOSE = new RegExp(
  "^\\s*(?:Red|Green|Blue|Yellow|Lt\\.\\s*Blue|Orange|Purple|Pink|Magenta|Cyan|Lt\\.\\s*Green|Dark\\s*Blue)\\b" +
    "[^\"\\n]{0,480}?\\bas\\s+\"((?:[^\"\\\\]|\\\\.)*)\"",
  "im",
);

/**
 * Strip .WAgame from a path basename (any case).
 * @param {string} filePath
 */
export function replayStemFromPath(filePath) {
  return path.basename(filePath).replace(/\.wagame$/i, "");
}

/**
 * Tournament replay filenames often look like: matchday1-crazy-husk-round2
 * @param {string} stem basename without extension
 */
export function parseReplayStem(stem) {
  let s = stem;
  let round = null;
  const rRound = /-round(\d+)$/i.exec(s);
  if (rRound) {
    round = Number(rRound[1], 10);
    s = s.slice(0, -rRound[0].length);
  }

  let matchday = null;
  const rDay = /^matchday(\d+)-/i.exec(s);
  if (rDay) {
    matchday = Number(rDay[1], 10);
    s = s.slice(rDay[0].length);
  }

  return { round, matchday, slug: s };
}

/**
 * @param {string} slug e.g. "crazy-husk" or "franz-johnmcclane"
 * @returns {[string, string]}
 */
export function slugToPlayerTitles(slug) {
  const parts = slug.split("-").filter(Boolean);
  if (parts.length === 0) return ["?", "?"];
  const title = (/** @type {string} */ seg) =>
    seg
      .split(/[-_]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(" ");

  if (parts.length === 1) return [title(parts[0]), "?"];
  if (parts.length === 2) return [title(parts[0]), title(parts[1])];
  return [title(parts[0]), title(parts.slice(1).join("-"))];
}

/**
 * @param {{ round: number | null; matchday: number | null; left: string; right: string }} p
 */
export function formatMatchLine({ round, matchday, left, right }) {
  const duel = `${left} vs ${right}`;
  if (round != null) return `Round ${round} ${duel}`;
  if (matchday != null) return `Matchday ${matchday} ${duel}`;
  return duel;
}

/** W:A roster team → distinct overlay colours (stream-readable saturations). */
export const TEAM_COLOR_HEX = {
  red: "#FF5252",
  blue: "#448AFF",
  green: "#69F0AE",
  yellow: "#FFEE58",
  cyan: "#18FFFF",
  orange: "#FFAB40",
  purple: "#EA80FC",
};

/**
 * Map English colour line prefix to overlay hex (see `/getlog` roster).
 *
 * @param {string} header
 * @returns {{ sortKey: string; color: string } | null}
 */
function waTeamHeaderToSortKeyAndColor(header) {
  const raw = header.trim();
  if (/^spectator$/i.test(raw)) return null;

  const s = raw.toLowerCase().replace(/\s+/g, " ");
  const alnum = raw.toLowerCase().replace(/[^a-z]/g, "");

  if (alnum === "ltblue" || alnum === "darkblue") {
    return { sortKey: "blue", color: TEAM_COLOR_HEX.blue };
  }
  if (alnum === "ltgreen") {
    return { sortKey: "green", color: TEAM_COLOR_HEX.green };
  }
  if (/^lt\.?\s*blue$/i.test(raw) || (/dark/i.test(raw) && /blue/i.test(raw))) {
    return { sortKey: "blue", color: TEAM_COLOR_HEX.blue };
  }
  if (/^lt\.?\s*green$/i.test(raw)) {
    return { sortKey: "green", color: TEAM_COLOR_HEX.green };
  }

  /** Pink / magenta roster labels use the same slot as Purple on stream. */
  if (s === "pink" || s === "magenta" || s === "purple") {
    return { sortKey: "purple", color: TEAM_COLOR_HEX.purple };
  }

  if (s === "red") return { sortKey: "red", color: TEAM_COLOR_HEX.red };
  if (s === "green") return { sortKey: "green", color: TEAM_COLOR_HEX.green };
  if (s === "yellow") return { sortKey: "yellow", color: TEAM_COLOR_HEX.yellow };
  if (s === "orange") return { sortKey: "orange", color: TEAM_COLOR_HEX.orange };
  if (s === "cyan") return { sortKey: "cyan", color: TEAM_COLOR_HEX.cyan };
  if (s === "blue") return { sortKey: "blue", color: TEAM_COLOR_HEX.blue };
  return null;
}

/**
 * @param {string} s
 */
function cleanPlayerLabel(s) {
  return s.replace(/`/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Single `/getlog` roster line → colour + optional player/team ids (`Purple: "p" as "t"`, etc.).
 * @returns {{ sortKey: string; color: string; player: string; team: string } | null}
 */
function parseRosterRow(line) {
  line = stripLineForRoster(line);

  const strict = line.match(ROSTER_PLAYER_AS_TEAM);
  if (strict) {
    const mapped = waTeamHeaderToSortKeyAndColor(strict[1]);
    if (!mapped) return null;
    const player = cleanPlayerLabel(strict[2]);
    const team = cleanPlayerLabel(strict[3]);
    if (!player && !team) return null;
    return { sortKey: mapped.sortKey, color: mapped.color, player, team };
  }

  const unq = line.match(ROSTER_UNQUOTED_PLAYER_AS_TEAM);
  if (unq) {
    const mapped = waTeamHeaderToSortKeyAndColor(unq[1]);
    if (!mapped) return null;
    const player = cleanPlayerLabel(unq[2]);
    const team = cleanPlayerLabel(unq[3]);
    if (!player && !team) return null;
    return { sortKey: mapped.sortKey, color: mapped.color, player, team };
  }

  const headM = line.match(WA_TEAM_HEAD);
  if (!headM) return null;
  const mapped = waTeamHeaderToSortKeyAndColor(headM[1]);
  if (!mapped) return null;

  const asAll = [...line.matchAll(/\bas\s+"((?:[^"\\]|\\.)*)"/gi)];
  if (asAll.length) {
    const team = cleanPlayerLabel(asAll[asAll.length - 1][1]);
    const rest = line.slice(line.indexOf(":") + 1);
    const firstQ = rest.match(/^\s*"((?:[^"\\]|\\.)*)"/);
    const player = firstQ ? cleanPlayerLabel(firstQ[1]) : "";
    if (team || player) {
      return {
        sortKey: mapped.sortKey,
        color: mapped.color,
        player,
        team: team || player,
      };
    }
  }

  const cr = line.match(COLOR_ROSTER_LOOSE);
  if (cr) {
    return {
      sortKey: mapped.sortKey,
      color: mapped.color,
      player: "",
      team: cleanPlayerLabel(cr[1]),
    };
  }

  return null;
}

/**
 * Line starts with a W:A team colour + ":" — enough to tint the overlay even if `as "…"` parsing failed.
 * @returns {{ sortKey: string; color: string; player: string; team: string } | null}
 */
function parseColourOnlyLine(line) {
  const s = stripLineForRoster(line);
  if (!s.includes(":")) return null;
  const headM = s.match(WA_TEAM_HEAD);
  if (!headM) return null;
  const mapped = waTeamHeaderToSortKeyAndColor(headM[1]);
  if (!mapped) return null;
  return { sortKey: mapped.sortKey, color: mapped.color, player: "", team: "" };
}

/**
 * @returns {{ sortKey: string; color: string; player: string; team: string } | null}
 */
function rosterRowFromLine(line) {
  return parseRosterRow(line) || parseColourOnlyLine(line);
}

/**
 * "crazy-husk" → "Crazy Husk" (same idea as `slugToPlayerTitles` for one side).
 * @param {string} seg
 */
function titleCaseSlugSegment(seg) {
  return seg
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * Score how well `label` (player or team from `/getlog`) matches a hint (slug half, filename, etc.).
 * Avoids short substring traps ("in" inside "Martin").
 * @param {string} label
 * @param {string} hint
 */
function scoreRosterHint(label, hint) {
  const a = cleanPlayerLabel(label).toLowerCase();
  const b = cleanPlayerLabel(hint).toLowerCase();
  if (!a || !b) return 0;
  if (a === b) return 1_000_000;

  if (b.length >= 3 && a.includes(b)) return 8_000 + b.length;
  if (a.length >= 3 && b.includes(a)) return 6_000 + a.length;

  const al = a.replace(/[^a-z0-9]+/g, "");
  const bl = b.replace(/[^a-z0-9]+/g, "");
  if (al.length < 3 || bl.length < 3) return 0;
  if (al === bl) return 700_000;
  /** Require length ≥4 so "tea" does not match inside "steam". */
  if (bl.length >= 4 && al.includes(bl)) return 5_000 + bl.length;
  if (al.length >= 4 && bl.includes(al)) return 4_000 + al.length;

  return 0;
}

/**
 * Highest‑scoring roster row for `hint` among rows matching `predicate` (used to pick the **opponent**
 * row — never “first non‑anchor sortKey”, which mis‑orders multi‑team logs as Red vs Blue instead of Red vs Yellow).
 * @param {{ sortKey: string; color: string; player: string; team: string }[]} rows
 * @param {string} nameHint
 * @param {(r: { sortKey: string; color: string; player: string; team: string }) => boolean} predicate
 * @param {number} [minScore] default accepts any positive score (pick best opponent even when below strict name bar)
 */
function bestRosterRowForHintAmong(rows, nameHint, predicate, minScore = 1) {
  const hint = cleanPlayerLabel(nameHint);
  if (!hint || hint === "?") return null;
  let best = /** @type {{ sortKey: string; color: string; player: string; team: string } | null} */ (null);
  let bestScore = 0;
  for (const r of rows) {
    if (!predicate(r)) continue;
    for (const label of [r.player, r.team]) {
      if (!label) continue;
      const s = scoreRosterHint(label, hint);
      if (s > bestScore) {
        bestScore = s;
        best = r;
      }
    }
  }
  if (!best || bestScore < minScore) return null;
  return best;
}

/**
 * Best roster row for a name / slug hint (highest score wins).
 * @param {{ sortKey: string; color: string; player: string; team: string }[]} rows
 * @param {string} nameHint
 */
function matchRosterRowForName(rows, nameHint) {
  const hint = cleanPlayerLabel(nameHint);
  if (!hint || hint === "?") return null;
  let best = /** @type {{ sortKey: string; color: string; player: string; team: string } | null} */ (null);
  let bestScore = 0;
  for (const r of rows) {
    for (const label of [r.player, r.team]) {
      if (!label) continue;
      const s = scoreRosterHint(label, hint);
      if (s > bestScore) {
        bestScore = s;
        best = r;
      }
    }
  }
  if (bestScore < 4_000) return null;
  return best;
}

/**
 * @param {{ sortKey: string; color: string; player: string; team: string }[]} rows
 * @param {string} leftFb
 * @param {string} rightFb
 * @param {string} [slug] basename slug (`parseReplayStem`) — hyphen segments for colour lookup when names differ from `/getlog`
 */
function resolveDuelColorsFromRoster(rows, leftFb, rightFb, slug = "") {
  if (rows.length === 0) {
    return { left: TEAM_COLOR_HEX.red, right: TEAM_COLOR_HEX.blue };
  }

  let L = matchRosterRowForName(rows, leftFb);
  let R = matchRosterRowForName(rows, rightFb);

  if ((!L || !R) && slug && String(slug).trim()) {
    const parts = slug.split("-").filter((p) => p.length > 0);
    if (parts.length >= 2) {
      const leftSeg = parts[0];
      const rightSeg = parts.slice(1).join("-");
      const hintsL = [titleCaseSlugSegment(leftSeg), leftSeg];
      const hintsR = [titleCaseSlugSegment(rightSeg), rightSeg];
      if (!L) {
        for (const h of hintsL) {
          L = matchRosterRowForName(rows, h);
          if (L) break;
        }
      }
      if (!R) {
        for (const h of hintsR) {
          R = matchRosterRowForName(rows, h);
          if (R) break;
        }
      }
    }
  }

  if (L && R && L !== R) {
    return { left: L.color, right: R.color };
  }
  if (L && R && L === R) {
    const rAlt =
      bestRosterRowForHintAmong(rows, rightFb, (r) => r !== L, 4_000) ||
      bestRosterRowForHintAmong(rows, rightFb, (r) => r !== L, 2_500) ||
      bestRosterRowForHintAmong(rows, rightFb, (r) => r !== L, 1);
    if (rAlt) return { left: L.color, right: rAlt.color };
    const lAlt =
      bestRosterRowForHintAmong(rows, leftFb, (r) => r !== R, 4_000) ||
      bestRosterRowForHintAmong(rows, leftFb, (r) => r !== R, 2_500) ||
      bestRosterRowForHintAmong(rows, leftFb, (r) => r !== R, 1);
    if (lAlt) return { left: lAlt.color, right: R.color };
  }

  if (L && !R) {
    R =
      bestRosterRowForHintAmong(rows, rightFb, (r) => r !== L, 4_000) ||
      bestRosterRowForHintAmong(rows, rightFb, (r) => r !== L, 2_500) ||
      bestRosterRowForHintAmong(rows, rightFb, (r) => r !== L, 1);
    if (R) return { left: L.color, right: R.color };
    const r2 = rows.find((r) => r !== L);
    return { left: L.color, right: r2 ? r2.color : TEAM_COLOR_HEX.blue };
  }
  if (!L && R) {
    L =
      bestRosterRowForHintAmong(rows, leftFb, (r) => r !== R, 4_000) ||
      bestRosterRowForHintAmong(rows, leftFb, (r) => r !== R, 2_500) ||
      bestRosterRowForHintAmong(rows, leftFb, (r) => r !== R, 1);
    if (L) return { left: L.color, right: R.color };
    const l2 = rows.find((r) => r !== R);
    return { left: l2 ? l2.color : TEAM_COLOR_HEX.red, right: R.color };
  }

  if (rows.length >= 2) {
    if (rows[0].sortKey !== rows[1].sortKey) {
      return { left: rows[0].color, right: rows[1].color };
    }
    const other = rows.find((r) => r.sortKey !== rows[0].sortKey);
    if (other) return { left: rows[0].color, right: other.color };
  }
  if (rows.length === 1) {
    return { left: rows[0].color, right: TEAM_COLOR_HEX.blue };
  }
  return { left: TEAM_COLOR_HEX.red, right: TEAM_COLOR_HEX.blue };
}

/**
 * @param {{ sortKey: string; color: string; player: string; team: string }} r
 */
function displayLabelFromRow(r) {
  return cleanPlayerLabel(r.player || r.team || "");
}

/**
 * Multi-player rosters: same colour can appear on multiple lines (one line per worm). Two teams →
 * `A & B  V.S.  C & D`; three or more distinct team colours → `block vs block vs …` (blocks joined with `&`
 * when a colour has multiple players).
 *
 * @param {{ sortKey: string; color: string; player: string; team: string }[]} rows
 * @param {{ round: number | null; matchday: number | null }} meta
 * @returns {{
 *   prefix: string;
 *   matchPlainBody: string;
 *   segments: { text: string; color?: string }[];
 *   left: { text: string; color: string };
 *   right: { text: string; color: string };
 * } | null}
 */
function tryBuildMultiTeamRosterPresentation(rows, meta) {
  let prefix = "";
  if (meta.round != null) prefix = `Round ${meta.round} `;
  else if (meta.matchday != null) prefix = `Matchday ${meta.matchday} `;

  /** @type {{ sortKey: string; color: string; player: string; team: string; label: string }[]} */
  const labeled = [];
  for (const r of rows) {
    const label = displayLabelFromRow(r);
    if (!label) continue;
    labeled.push({ ...r, label });
  }
  if (labeled.length < 2) return null;

  /** @type {string[]} */
  const teamOrder = [];
  const byKey = new Map();
  for (const r of labeled) {
    if (!byKey.has(r.sortKey)) {
      byKey.set(r.sortKey, []);
      teamOrder.push(r.sortKey);
    }
    byKey.get(r.sortKey).push(r);
  }
  if (teamOrder.length < 2) return null;

  /** Classic 1v1: two roster colours, one player each — use slug + duel colour logic instead. */
  if (teamOrder.length === 2 && labeled.length <= 2) return null;

  /** Two teams, multiple worms: `A & B  V.S.  C & D`. */
  const twoTeamMulti = teamOrder.length === 2 && labeled.length > 2;
  /**
   * FFA-style: at least 3 colours and either an extra worm somewhere, or 4+ factions.
   * (Avoids treating 3 single-player “noise” lines as FFA when the filename is still a 1v1 slug.)
   */
  const ffaMulti =
    teamOrder.length >= 3 &&
    (labeled.length > teamOrder.length || teamOrder.length >= 4);

  if (!twoTeamMulti && !ffaMulti) return null;

  /** @type {{ text: string; color?: string }[]} */
  const segments = [];

  if (twoTeamMulti) {
    const t0 = byKey.get(teamOrder[0]) ?? [];
    const t1 = byKey.get(teamOrder[1]) ?? [];
    for (let i = 0; i < t0.length; i++) {
      if (i) segments.push({ text: " & " });
      segments.push({ text: t0[i].label, color: t0[i].color });
    }
    segments.push({ text: "  V.S.  " });
    for (let i = 0; i < t1.length; i++) {
      if (i) segments.push({ text: " & " });
      segments.push({ text: t1[i].label, color: t1[i].color });
    }
  } else {
    for (let t = 0; t < teamOrder.length; t++) {
      if (t) segments.push({ text: " vs " });
      const list = byKey.get(teamOrder[t]) ?? [];
      for (let i = 0; i < list.length; i++) {
        if (i) segments.push({ text: " & " });
        segments.push({ text: list[i].label, color: list[i].color });
      }
    }
  }

  const matchPlainBody = segments.map((s) => s.text).join("");

  const la = byKey.get(teamOrder[0]) ?? [];
  const rb = byKey.get(teamOrder[1]) ?? [];
  const left = {
    text: la.map((x) => x.label).join(" & "),
    color: la[0]?.color ?? TEAM_COLOR_HEX.red,
  };
  const right = {
    text: rb.map((x) => x.label).join(" & "),
    color: rb[0]?.color ?? TEAM_COLOR_HEX.blue,
  };

  return { prefix, matchPlainBody, segments, left, right };
}

/**
 * Display names for the match line: prefer `/getlog` roster nicknames that match the replay slug,
 * else first two named entries from the duel roster scan, else quoted `as` fallbacks.
 * @param {string} raw
 * @param {string} slugLeft title from filename (e.g. "Crazy Husk")
 * @param {string} slugRight
 * @returns {string[]}
 */
function extractParticipantsFromLog(raw, slugLeft, slugRight) {
  const rows = collectRosterTable(raw);

  const a = matchRosterRowForName(rows, slugLeft);
  const b = matchRosterRowForName(rows, slugRight);
  if (a && b && a.sortKey !== b.sortKey) {
    const left = a.player || a.team;
    const right = b.player || b.team;
    if (left && right) return [left, right];
  }

  if (a && !b) {
    const left = a.player || a.team;
    const other = rows.find((r) => r.sortKey !== a.sortKey && (r.player || r.team));
    const right = other ? other.player || other.team : slugRight;
    if (left && right && right !== "?") return [left, right];
  }
  if (!a && b) {
    const right = b.player || b.team;
    const other = rows.find((r) => r.sortKey !== b.sortKey && (r.player || r.team));
    const left = other ? other.player || other.team : slugLeft;
    if (left && right && left !== "?") return [left, right];
  }

  const named = [];
  const seen = new Set();
  for (const r of rows) {
    const n = r.player || r.team;
    if (!n) continue;
    const k = n.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    named.push(n);
  }
  if (named.length >= 2) return [named[0], named[1]];

  const head = raw.slice(0, 6000);
  const seen2 = new Set(named.map((x) => x.toLowerCase()));
  const re = /\bas\s+"((?:[^"\\]|\\.)*)"/g;
  let m;
  while (named.length < 2 && (m = re.exec(head))) {
    const t = cleanPlayerLabel(m[1]);
    if (!t.length || t.length > 72) continue;
    if (/^worm(?:\s|\d)/i.test(t)) continue;
    const k = t.toLowerCase();
    if (seen2.has(k)) continue;
    seen2.add(k);
    named.push(t);
  }
  return named;
}

/**
 * @param {string} line
 * @returns {{ sortKey: string; label: string; color: string } | null}
 */
export function parseRosterLine(line) {
  const r = parseRosterRow(stripLineForRoster(line));
  if (!r) return null;
  const label = r.player || r.team;
  if (!label) return null;
  return { sortKey: r.sortKey, label, color: r.color };
}

/**
 * First two **named** teams in duel roster order (two `/getlog` lines).
 * @param {string} raw
 */
export function extractRosterDuel(raw) {
  const rows = collectRosterTable(raw);
  const named = rows.filter((r) => r.player || r.team);
  if (named.length < 2) return null;
  const a = named[0];
  const b = named[1];
  return {
    left: { label: a.player || a.team || "", color: a.color },
    right: { label: b.player || b.team || "", color: b.color },
  };
}

/**
 * Overlay tints: two roster lines from `/getlog`, then match `leftFb` / `rightFb` to those rows.
 * When the roster has multiple players per team (or 3+ teams), builds per-name `segments` instead.
 *
 * @param {string} raw
 * @param {{ round: number | null; matchday: number | null; slug?: string }} meta
 * @param {string} leftFb
 * @param {string} rightFb
 * @param {{ sortKey: string; color: string; player: string; team: string }[]} [cachedRows]
 */
export function buildMatchDuelPayload(raw, meta, leftFb, rightFb, cachedRows) {
  let prefix = "";
  if (meta.round != null) prefix = `Round ${meta.round} `;
  else if (meta.matchday != null) prefix = `Matchday ${meta.matchday} `;

  const rows = cachedRows ?? collectRosterTable(raw?.trim() ? raw : "");
  const multi = tryBuildMultiTeamRosterPresentation(rows, meta);
  if (multi) {
    return {
      prefix: multi.prefix,
      left: multi.left,
      right: multi.right,
      segments: multi.segments,
    };
  }

  const { left: leftColor, right: rightColor } = resolveDuelColorsFromRoster(
    rows,
    leftFb,
    rightFb,
    meta.slug ?? "",
  );

  return {
    prefix,
    left: { text: leftFb, color: leftColor },
    right: { text: rightFb, color: rightColor },
  };
}

function buildResultSummary(raw) {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const tail = lines.slice(-40);

  /** @type {string[]} */
  const winners = [];
  let m;
  const singleWinnerRe = /\b(winner|won)\b[^\n.]*/gi;
  while ((m = singleWinnerRe.exec(raw))) {
    const s = m[0].replace(/\s+/g, " ").trim();
    if (s.length < 120) winners.push(s);
  }

  const medals = [...raw.matchAll(medalRe)].map((x) => x[0].replace(/\s+/g, " ").trim());

  let footer = [...new Set([...winners.slice(-4), ...medals.slice(-6)])].join("\n");
  if (!footer) {
    footer = tail
      .filter((l) => /winner|award|bronze|silver|gold|victory|defeat|team|won/i.test(l))
      .slice(-6)
      .join("\n");
  }

  return footer || "";
}

/**
 * @param {string} raw log text
 * @param {string} replayStem basename without .WAgame
 */
export function parseReplayLog(raw, replayStem = "") {
  raw = normalizeGetlogText(raw ?? "");
  const meta = parseReplayStem(replayStem);
  const [slugL, slugR] = meta.slug ? slugToPlayerTitles(meta.slug) : ["?", "?"];
  const rows = collectRosterTable(raw);

  const multi = tryBuildMultiTeamRosterPresentation(rows, meta);
  if (multi) {
    const matchLine = multi.prefix + multi.matchPlainBody;
    const matchDuel = {
      prefix: multi.prefix,
      left: multi.left,
      right: multi.right,
      segments: multi.segments,
    };
    const resultSummary =
      raw?.trim()
        ? buildResultSummary(raw) || "(No end-of-match lines detected — tune log-parse.js)"
        : "";
    return {
      matchLine,
      matchSummary: matchLine,
      resultSummary,
      matchDuel,
    };
  }

  const nicks = extractParticipantsFromLog(raw, slugL, slugR);

  let left;
  let right;

  if (nicks.length >= 2) {
    left = nicks[0];
    right = nicks[1];
  } else if (nicks.length === 1) {
    left = nicks[0];
    const squash = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const n0 = squash(nicks[0]);
    const L = squash(slugL);
    const R = squash(slugR);
    if (L.length > 1 && (L.includes(n0) || n0.includes(L))) right = slugR;
    else if (R.length > 1 && (R.includes(n0) || n0.includes(R))) right = slugL;
    else right = slugR;
  } else {
    left = slugL;
    right = slugR;
  }

  const matchLine = formatMatchLine({
    round: meta.round,
    matchday: meta.matchday,
    left,
    right,
  });

  const matchDuel = buildMatchDuelPayload(raw, meta, left, right, rows);

  const resultSummary =
    raw?.trim()
      ? buildResultSummary(raw) || "(No end-of-match lines detected — tune log-parse.js)"
      : "";

  return {
    /** Single-line heading for match overlay (optional Text + Browser) */
    matchLine,
    /** Legacy multi-line blob (not used on overlay by default) */
    matchSummary: matchLine,
    resultSummary,
    /** Browser overlay (coloured names); plain `matchLine` stays on Text source */
    matchDuel,
  };
}
