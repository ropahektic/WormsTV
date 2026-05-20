/**
 * Infer the Twitch app's client id from a user/access token (`validate` exposes it).
 *
 * @see https://dev.twitch.tv/docs/authentication/validate-tokens
 *
 * @param {string} bearerTokenWithOrWithoutOAuthPrefix token from IRC / Helix
 * @returns {Promise<string>}
 */
export async function resolveHelixClientIdFromToken(
  bearerTokenWithOrWithoutOAuthPrefix,
) {
  const token = String(bearerTokenWithOrWithoutOAuthPrefix ?? "")
    .replace(/^oauth:/i, "")
    .trim();
  if (!token) throw new Error("[validate] Missing OAuth token");

  const res = await fetch("https://id.twitch.tv/oauth2/validate", {
    headers: { Authorization: `OAuth ${token}` },
  });

  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`[validate] HTTP ${res.status}: ${raw.slice(0, 200)}`);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error("[validate] Invalid JSON");
  }

  const cid = typeof body.client_id === "string" ? body.client_id.trim() : "";
  if (!cid) throw new Error("[validate] Response missing client_id");
  return cid;
}

/**
 * Twitch Helix viewer count — used by skip-vote quorum (snapshot at vote start).
 *
 * @see https://dev.twitch.tv/docs/api/reference#get-streams
 *
 * @param {{
 *   clientId: string;
 *   bearerToken: string;
 *   userLogin: string;
 * }} opts
 * @returns {Promise<{ viewerCount: number; live: boolean }>}
 */
export async function fetchLiveViewerSnapshot(opts) {
  const clientId = opts.clientId.trim();
  const token = opts.bearerToken.replace(/^oauth:/i, "").trim();
  const userLogin = opts.userLogin.replace(/^#/, "").trim().toLowerCase();

  if (!clientId || !token || !userLogin) {
    throw new Error(
      "[helix] Missing Client-Id / token / channel for viewer snapshot",
    );
  }

  const url = new URL("https://api.twitch.tv/helix/streams");
  url.searchParams.set("user_login", userLogin);

  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "Client-Id": clientId,
      Authorization: `Bearer ${token}`,
    },
  });

  const bodyRaw = await res.text();
  if (!res.ok) {
    throw new Error(
      `[helix] GET /streams HTTP ${res.status}: ${bodyRaw.slice(0, 200)}`,
    );
  }

  let body;
  try {
    body = JSON.parse(bodyRaw);
  } catch {
    throw new Error("[helix] Invalid JSON from /streams");
  }

  const row = Array.isArray(body.data) ? body.data[0] : null;
  if (!row) {
    return { viewerCount: 0, live: false };
  }

  const viewerCount =
    typeof row.viewer_count === "number" && Number.isFinite(row.viewer_count)
      ? Math.max(0, Math.floor(row.viewer_count))
      : 0;

  return { viewerCount, live: true };
}
