# WormsTV director

Node.js CLI: index `REPLAYS_ROOT`, run `WA.exe /getlog` → `parseReplayLog`, push OBS (WebSocket) + optional overlay HTTP (Browser duel line). Optional Twitch chat (`!search`, queue, skip vote) when `TWITCH_CHAT_*` is set.

**Requirements:** Node **≥ 18**, Worms Armageddon (`WA.exe`, `/play`, `/getlog`), OBS with **WebSocket** server enabled.

`.WAgame` replay files and the `Replays/` tree are **gitignored** — point `REPLAYS_ROOT` at your local library.

## Setup

```bash
npm install
cp .env.example .env   # edit .env — do not commit secrets
```

## `.env` (see `.env.example`)

| Area | Variables |
|------|-----------|
| OBS WS | `OBS_HOST`, `OBS_PORT`, `OBS_PASSWORD`, optional `OBS_CANVAS_UUID` |
| OBS inputs | `OBS_INPUT_CONTEXT` — Text source name (default **`wormstv_context`**). `OBS_INPUT_MATCH`, `OBS_INPUT_RESULT`: omit or `-` to skip. `OBS_INPUT_BROWSER`: Browser source name or `-` |
| W:A / replays | `WA_DIR` or `WA_EXE`, `REPLAYS_ROOT` |
| Overlay HTTP | `OVERLAY_HTTP_PORT`, `OVERLAY_HTTP_BIND` (`127.0.0.1` vs `all`), `OVERLAY_HTTP_DISABLE` |
| Selection | `SELECTION_RULE`, optional `SELECTION_MAX_SERIES` |
| Personals API | `PERSONALS_UPLOAD_ENABLE`, `PERSONALS_UPLOAD_PUBLIC` and/or `PERSONALS_UPLOAD_TOKEN` |
| Twitch | `TWITCH_CHAT_ENABLE`, bot user/token/channel, optional `TWITCH_CLIENT_ID` (inferred from token if unset), optional `TWITCH_SKIP_VOTE_FALLBACK_VIEWERS` |

## OBS

Program scene: add a **Text** source whose name matches `OBS_INPUT_CONTEXT` (by default create or name it **`wormstv_context`**).  
Default Browser source `wormstv_browser` is created/updated with overlay URL + CSS unless `OBS_INPUT_BROWSER=-`.  
Use `npm run obs-ping` to list inputs and program scene items.

Remote director + local OBS: point Browser at `http://<director-host>:<OVERLAY_HTTP_PORT>/` and set `OVERLAY_HTTP_BIND=all` if needed.

## Selection rules

Implement under `src/selection/tournaments/` and register in `src/selection/registry.js`. List IDs: `npm run selection-rules`.

## Commands

| Script | Action |
|--------|--------|
| `npm start` | `play-selection` (uses `SELECTION_RULE`) |
| `npm run play-selection` | Same |
| `npm run play-queue` | All replays, sort order |
| `npm run play-one -- <path.WAgame>` | Single replay |
| `npm run preview-log -- <path>` | `/getlog` + parse dump |
| `npm run scan` | Counts by tournament × year; `-- --list` full paths |
| `npm run obs-ping` | OBS WS check + input listing |
| `npm run overlay` | HTTP overlay only |
| `npm run selection-rules` | Print rule IDs |
| `npm test` | Tests |

## Logs

`/getlog` output resolution: `src/wa.js` (`expectedLogPaths`).

## Personals upload UI

Static page: `web/replay-upload/`. Deploy notes: `web/replay-upload/DEPLOY-GITHUB-PAGES.md`, `docs/internet-replay-upload.md`.

## Parser / overlay payload

`src/log-parse.js`, `src/overlay-http.js`.
