import fs from "node:fs/promises";
import path from "node:path";

const MAX_ENTRIES = 200;
const FILE_NAME = ".public-upload-log.json";

/** @type {Map<string, Promise<void>>} */
const writeTail = new Map();

function logFilePath(replaysRoot) {
  return path.join(path.resolve(replaysRoot), "Personals", FILE_NAME);
}

/**
 * @param {string} replaysRoot
 * @returns {Promise<{ file: string; by: string; at: number }[]>}
 */
export async function readUploadLog(replaysRoot) {
  const p = logFilePath(replaysRoot);
  try {
    const raw = await fs.readFile(p, "utf8");
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.entries)) return [];
    return data.entries.filter(
      (e) =>
        e &&
        typeof e.file === "string" &&
        typeof e.by === "string" &&
        typeof e.at === "number",
    );
  } catch {
    return [];
  }
}

/**
 * @param {string} replaysRoot
 * @param {{ file: string; by: string }} entry
 */
export async function appendUploadLog(replaysRoot, entry) {
  const key = path.resolve(replaysRoot);
  const prev = writeTail.get(key) ?? Promise.resolve();
  const next = prev
    .then(() => appendUploadLogImpl(key, entry))
    .catch((e) => console.error("[upload-log]", e));
  writeTail.set(key, next);
  return next;
}

/**
 * @param {string} resolvedRoot
 * @param {{ file: string; by: string }} entry
 */
async function appendUploadLogImpl(resolvedRoot, entry) {
  const file = path.join(resolvedRoot, "Personals", FILE_NAME);
  await fs.mkdir(path.dirname(file), { recursive: true });

  /** @type {{ entries: { file: string; by: string; at: number }[] }} */
  let data = { entries: [] };
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries)) data = parsed;
  } catch {
    /* new file */
  }

  data.entries.unshift({
    file: String(entry.file).slice(0, 512),
    by: String(entry.by).slice(0, 128),
    at: Date.now(),
  });
  data.entries = data.entries.slice(0, MAX_ENTRIES);
  await fs.writeFile(file, JSON.stringify(data, null, 2), "utf8");
}
