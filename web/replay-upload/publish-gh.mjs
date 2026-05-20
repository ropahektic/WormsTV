/**
 * Push `index.html` + `api-base.json` to GitHub (WormsTV-upload) via Contents API.
 *
 * - Reads director HTTPS URL from WormsTV root `.env`: UPLOAD_PAGE_API_URL
 *   (your Cloudflare tunnel URL, no trailing slash). Update when the tunnel URL changes,
 *   then re-run this script — no manual edits on GitHub or inside index.html.
 *
 * Usage: GITHUB_TOKEN=ghp_... node web/replay-upload/publish-gh.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..", "..");
dotenv.config({ path: path.join(repoRoot, ".env") });

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.error("Set GITHUB_TOKEN");
  process.exit(1);
}

const owner = process.env.GH_OWNER || "ropahektic";
const repo = process.env.GH_REPO || "WormsTV-upload";
const branch = process.env.GH_BRANCH || "main";

const apiUrlRaw = (
  process.env.UPLOAD_PAGE_API_URL ||
  process.env.PUBLIC_UPLOAD_API_URL ||
  ""
).trim();
const apiUrl = apiUrlRaw.replace(/\/$/, "");
if (!apiUrl || !/^https:\/\//i.test(apiUrl)) {
  console.error(
    "Set UPLOAD_PAGE_API_URL in the WormsTV .env file on this PC (HTTPS tunnel to the director, e.g. https://xxx.trycloudflare.com — no trailing slash).",
  );
  process.exit(1);
}

const apiBaseJson = `${JSON.stringify({ url: apiUrl }, null, 2)}\n`;

const headers = {
  Authorization: `Bearer ${token}`,
  Accept: "application/vnd.github+json",
  "User-Agent": "WormsTV-publish-gh",
  "X-GitHub-Api-Version": "2022-11-28",
};

/**
 * @param {string} repoPath e.g. "index.html"
 * @param {string} bodyUtf8
 * @param {string} message
 */
async function putContents(repoPath, bodyUtf8, message) {
  const api = `https://api.github.com/repos/${owner}/${repo}/contents/${repoPath}`;
  const b64 = Buffer.from(bodyUtf8, "utf8").toString("base64");

  const getRes = await fetch(`${api}?ref=${branch}`, { headers });
  let sha = undefined;
  if (getRes.status === 404) {
    sha = undefined;
  } else if (getRes.ok) {
    const meta = await getRes.json();
    sha = meta.sha;
  } else {
    const meta = await getRes.json();
    console.error(`GET ${repoPath} failed:`, getRes.status, meta.message || JSON.stringify(meta));
    process.exit(1);
  }

  const putBody = {
    message,
    content: b64,
    branch,
  };
  if (sha) putBody.sha = sha;

  const putRes = await fetch(api, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(putBody),
  });
  const out = await putRes.text();
  if (!putRes.ok) {
    console.error(`PUT ${repoPath} failed:`, putRes.status, out);
    process.exit(1);
  }
  console.log(`OK ${repoPath}`, putRes.status);
}

const indexPath = path.join(__dirname, "index.html");
const indexHtml = fs.readFileSync(indexPath, "utf8");

await putContents("index.html", indexHtml, "Update upload page");
await putContents("api-base.json", apiBaseJson, `Set API base for upload page (${apiUrl})`);

const localApiPath = path.join(__dirname, "api-base.json");
fs.writeFileSync(localApiPath, apiBaseJson, "utf8");
console.log("Wrote local", localApiPath);

console.log("Published. api-base.json url →", apiUrl);
