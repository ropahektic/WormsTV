# Internet upload for `.WAgame` (HTTPS + Cloudflare)

Anyone can use the static page in `web/replay-upload/index.html` (the director also serves it at `http://127.0.0.1:<port>/upload` when the overlay HTTP server runs). No viewer account and no token in the page are required when the director is configured for **public upload** (see below).

Browsers require **HTTPS → HTTPS**: if the page is on `https://`, the API URL must be **`https://`** as well. The usual way to get HTTPS to a home PC is **Cloudflare Tunnel** (no router port-forwarding).

## 1. Director configuration (streaming PC)

In `.env`:

```env
REPLAYS_ROOT=C:\path\to\replays
PERSONALS_UPLOAD_ENABLE=1
PERSONALS_UPLOAD_PUBLIC=1
# OVERLAY_HTTP_PORT=8795
```

This enables `POST /api/personals-upload` **without** an `Authorization` header so anyone who can reach your tunnel can upload. The director logs a warning on startup when public mode is on.

**Optional: token-protected uploads** — if you do **not** want open uploads, omit `PERSONALS_UPLOAD_PUBLIC` and set a long secret:

```env
PERSONALS_UPLOAD_ENABLE=1
PERSONALS_UPLOAD_TOKEN=use-a-long-random-secret-at-least-12-chars
```

Then the static page can set `UPLOAD_TOKEN` in `index.html` to the same value, or any client must send `Authorization: Bearer …`.

Run `npm start` (or keep `play-selection` + Twitch catalogue so `!search` picks up uploads immediately).

## 2. Cloudflare Tunnel → overlay HTTP

Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/) on the **director PC**.

Quick tunnel (pick a hostname on a zone you already have in Cloudflare DNS):

```bash
cloudflared tunnel --url http://127.0.0.1:8795
```

For a **stable hostname**, create a named tunnel in Cloudflare Zero Trust and route DNS (e.g. `wormstv-api.yourdomain.com` → `http://127.0.0.1:8795`). See [`web/cloudflared-config.example.yml`](../web/cloudflared-config.example.yml) for an ingress template.

You must tunnel to the port shown at startup (**`getOverlayHttpPort()`**); if the preferred port was busy, the director logs the actual bound port.

## 3. Static page on Cloudflare Pages (or Netlify, etc.)

1. Copy **only** the folder `web/replay-upload/` (contains `index.html`) into a new git repo or zip.
2. Deploy that folder as the site root on [Cloudflare Pages](https://pages.cloudflare.com/) (free tier is enough).
3. At the top of `index.html`, set **`API_BASE`** to `https://wormstv-api.yourdomain.com` (your tunnel hostname — **no path**, no trailing slash), or leave it empty if users only open the upload UI from the same tunnel origin.
4. Leave **`UPLOAD_TOKEN`** empty when using **`PERSONALS_UPLOAD_PUBLIC=1`**. Only set it when the director requires Bearer auth.

### Security note (public mode)

Anyone who can reach the tunneled URL can upload replays into `Personals/` (with optional folder `username` capped server-side). Treat **open upload** as intentional exposure of that endpoint; use firewall, tunnel access rules, or token auth if you need to restrict who can POST.

## 4. Same-origin shortcut

If you **only** open the upload page from the tunnel URL itself (e.g. `https://wormstv-api.yourdomain.com/upload` served by the director), leave **`API_BASE`** empty — the script uses `location.origin` and same-origin POST avoids extra CORS configuration.

## 5. Troubleshooting

| Symptom | Cause |
|--------|--------|
| Mixed content / blocked | Page is `https://` but API is `http://` — use tunnel HTTPS URL. |
| CORS error | Preflight failed — ensure `POST /api/personals-upload` is reachable; director sends `Access-Control-Allow-Origin: *` on responses. |
| 503 from API | Upload disabled in `.env` or `REPLAYS_ROOT` missing. |
| 401 | Token mode is on (`PERSONALS_UPLOAD_PUBLIC` not set / false) but request is missing or has wrong `Authorization: Bearer`. |
| File not in `!search` | Director must run `play-selection` so `attachSearchCatalogue` runs; file is still saved under `Personals/inbox/`. |
