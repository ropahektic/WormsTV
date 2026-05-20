import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const USERNAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Twitch-style login / folder slug (no path chars).
 * @param {string} raw
 * @returns {string | null}
 */
export function sanitizePersonalsUsername(raw) {
  const s = String(raw ?? "").trim();
  if (!USERNAME_RE.test(s)) return null;
  return s;
}

/**
 * WA replays often look like `#12345__2004-12-15__PlayerA_PlayerB_Roper.WAgame` or include spaces,
 * `[Online]`, commas, etc. We only reject Windows-forbidden characters and path tricks — same idea
 * as real files under your `Replays/` tree.
 *
 * @param {string} original client-provided filename
 * @returns {string | null} safe basename ending in `.wagame`
 */
export function sanitizeWagameFilename(original) {
  const raw = String(original ?? "").trim();
  const norm = raw.replace(/\\/g, "/");
  /** Browsers sometimes send `C:\fakepath\name.wagame` or a full path — only the final name matters. */
  const base = path.basename(norm);
  if (!base || base === "." || base === "..") return null;
  if (base.includes("/") || base.includes("\\")) return null;

  const m = /^(.+)\.(wagame)$/i.exec(base);
  if (!m) return null;
  const stem = m[1];
  if (stem.length < 1 || stem.length > 220) return null;

  // Windows filename: no control chars, no <>:"/\|?*
  if (/[\x00-\x1f<>:"/\\|?*]/.test(base)) return null;

  return `${stem}.wagame`;
}

/**
 * Constant-time Bearer comparison (mitigate token guessing via timing).
 * @param {import("node:http").IncomingMessage} req
 * @param {string} expectedToken
 */
export function authorizePersonalsUpload(req, expectedToken) {
  if (!expectedToken?.trim()) return false;
  const h = req.headers?.authorization;
  if (!h || typeof h !== "string" || !h.startsWith("Bearer ")) return false;
  const got = h.slice(7).trim();
  const a = Buffer.from(got, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Write bytes to `REPLAYS_ROOT/Personals/<username>/<filename>` (overwrite if path exists).
 *
 * @param {string} replaysRoot
 * @param {string} username sanitized
 * @param {string} filename sanitized basename
 * @param {Buffer} data
 * @returns {Promise<string>} absolute path written
 */
export async function writePersonalsWagame(replaysRoot, username, filename, data) {
  const root = path.resolve(replaysRoot);
  const dest = path.join(root, "Personals", username, filename);
  const rel = path.relative(root, dest);
  const low = rel.toLowerCase();
  const prefix = `personals${path.sep}`.toLowerCase();
  if (rel.startsWith("..") || path.isAbsolute(rel) || !low.startsWith(prefix)) {
    throw new Error("Refusing path outside Personals/");
  }
  await fs.mkdir(path.join(root, "Personals", username), { recursive: true });
  await fs.writeFile(dest, data);
  return dest;
}

/**
 * Same as {@link writePersonalsWagame} but picks a new basename if the file already exists (`stem_<ms>.wagame`).
 *
 * @param {string} replaysRoot
 * @param {string} username sanitized
 * @param {string} filename sanitized basename
 * @param {Buffer} data
 * @returns {Promise<string>} absolute path written
 */
export async function writePersonalsWagameUnique(replaysRoot, username, filename, data) {
  const root = path.resolve(replaysRoot);
  const userDir = path.join(root, "Personals", username);
  let name = filename;
  for (let n = 0; n < 100; n++) {
    const dest = path.join(userDir, name);
    const rel = path.relative(root, dest);
    const prefix = `personals${path.sep}`.toLowerCase();
    if (rel.startsWith("..") || path.isAbsolute(rel) || !rel.toLowerCase().startsWith(prefix)) {
      throw new Error("Refusing path outside Personals/");
    }
    try {
      await fs.access(dest);
      const extMatch = /\.wagame$/i.exec(name);
      const ext = extMatch ? extMatch[0] : ".wagame";
      const stem = extMatch ? name.slice(0, -ext.length) : name;
      name = `${stem}_${Date.now()}${ext}`;
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT") throw e;
      await fs.mkdir(userDir, { recursive: true });
      await fs.writeFile(dest, data);
      return dest;
    }
  }
  throw new Error("Could not pick a unique filename");
}
