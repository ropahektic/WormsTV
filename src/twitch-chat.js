import tmi from "tmi.js";

import { chunkSearchPickMessages } from "./chat-catalogue.js";
import {
  fetchLiveViewerSnapshot,
  resolveHelixClientIdFromToken,
} from "./twitch-helix-viewers.js";
import { votesNeededStrictMajority } from "./vote-majority.js";

/** Time to reply with 1–5 after !search */
const PICK_TTL_MS = 4 * 60 * 1000;

/**
 * @typedef {import("./chat-catalogue.js").CataloguedReplay} CataloguedReplay
 * @typedef {ReturnType<import("./public-queue.js").createPublicQueue>} PublicQueue
 */

/**
 * Twitch chat bot (catalogue queue + community skip quorum).
 *
 * @param {{
 *   username: string;
 *   password: string;
 *   channel: string;
 *   clientId?: string;
 *   skipVoteFallbackViewers?: number;
 *   uploadPageUrl?: string;
 *   uploadLinkMode?: string;
 *   minChatGapMs?: number;
 * }} twitchCfg `TWITCH_CLIENT_ID` optional — inferred from OAuth token validate when unset.
 * @param {{
 *   searchCatalogue: (c: CataloguedReplay[], q: string) => CataloguedReplay[];
 *   pickRandomFive: (rows: CataloguedReplay[], rng?: () => number) => CataloguedReplay[];
 *   catalogue: CataloguedReplay[];
 *   queue: PublicQueue;
 *   queueSnapshot?: () => Array<{ userId: string; displayName: string; replay: CataloguedReplay }>;
 *   onSkipVoteThreshold?: () => void;
 * }} deps
 * @returns {Promise<{ disconnect: () => Promise<void>; resetSkipVote: () => void } | null>}
 */
export async function startTwitchChatBot(twitchCfg, deps) {
  const {
    searchCatalogue,
    pickRandomFive,
    catalogue,
    queue,
    queueSnapshot,
    onSkipVoteThreshold,
  } = deps;
  const channel = twitchCfg.channel.replace(/^#/, "").toLowerCase();
  const target = `#${channel}`;

  /** @type {string | null} */
  let helixClientIdInfer = null;

  /** Twitch silently drops rapid chat sends — serialize outbound traffic (see Twitch IRC rate limits). */
  const minChatGapMs =
    typeof twitchCfg.minChatGapMs === "number" && twitchCfg.minChatGapMs >= 400
      ? twitchCfg.minChatGapMs
      : 1550;

  /** @type {Map<string, { options: CataloguedReplay[]; expiresAt: number }>} */
  const pendingPickByUser = new Map();

  function prunePending() {
    const now = Date.now();
    for (const [uid, p] of pendingPickByUser) {
      if (p.expiresAt < now) pendingPickByUser.delete(uid);
    }
  }

  const pruneTimer = setInterval(prunePending, 60_000);

  const client = new tmi.Client({
    options: { skipUpdatingEmotesets: true },
    connection: {
      reconnect: true,
      secure: true,
    },
    identity: {
      username: twitchCfg.username.toLowerCase(),
      password: twitchCfg.password.startsWith("oauth:")
        ? twitchCfg.password
        : `oauth:${twitchCfg.password}`,
    },
    channels: [channel],
  });

  let outboundChain = Promise.resolve();
  let lastOutboundAt = 0;

  /** @param {number} ms */
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * @param {() => Promise<void>} sendFn

   * @returns {Promise<void>}

   */
  function pacedSend(sendFn) {
    outboundChain = outboundChain

      .then(async () => {
        const elapsed = Date.now() - lastOutboundAt;

        if (lastOutboundAt > 0 && elapsed < minChatGapMs) {
          await sleep(minChatGapMs - elapsed);
        }

        await sendFn();
      })

      .catch((e) => console.error("[twitch]", e))

      .finally(() => {
        lastOutboundAt = Date.now();
      });

    return outboundChain;
  }

  /**

   * @param {string} msg

   */

  function say(msg) {
    if (msg.length > 480) msg = `${msg.slice(0, 477)}…`;

    void pacedSend(async () => {
      await client.say(channel, msg);
    });
  }

  /** @typedef {{ voterIds: Set<string>; required: number; viewerSnapshot: number; liveSnapshot: boolean }} SkipVote */

  /** @type {SkipVote | null} */

  let skipVote = null;

  /** @type {boolean} */

  let skipVoteStarting = false;

  /** Cancels tally when replay segment ends. */

  function resetSkipVote() {
    skipVote = null;

    skipVoteStarting = false;
  }

  /**

   * @param {string} voterId

   */

  function registerSkipBallot(voterId) {
    if (!skipVote || !onSkipVoteThreshold) return;

    if (!voterId || skipVote.voterIds.has(voterId)) return;

    skipVote.voterIds.add(voterId);

    const required = skipVote.required;

    const n = skipVote.voterIds.size;

    if (n >= required) {
      skipVote = null;

      onSkipVoteThreshold();

      say(`Skip vote passed (${n}/${required}). Ending this replay.`);

      return;
    }

    say(`Skip vote: ${n}/${required}.`);
  }

  /**

   * @param {string} displayName

   * @param {CataloguedReplay[]} picks

   * @param {CataloguedReplay[]} matches

   */

  async function sendSearchResults(displayName, picks, matches) {
    const total = matches.length;

    const extra = total > 5 ? " • 5 random picks shown" : "";

    const header = `▬▬ @${displayName} ┃ ${total} match${total === 1 ? "" : "es"}${extra} ━━`;

    try {
      await pacedSend(async () => {
        await client.say(channel, header.slice(0, 500));
      });

      const bodyChunks = chunkSearchPickMessages(picks);

      for (const chunk of bodyChunks) {
        await pacedSend(async () => {
          await client.say(
            channel,
            chunk.length > 480 ? `${chunk.slice(0, 477)}…` : chunk,
          );
        });
      }

      await pacedSend(async () => {
        await client.action(
          channel,

          "Reply with 1, 2, 3, 4 or 5 in chat to queue that replay.",
        );
      });
    } catch (e) {
      console.error("[twitch] sendSearchResults", e);
    }
  }

  client.on("message", (ch, tags, message, self) => {
    if (self) return;

    if (ch.toLowerCase() !== target.toLowerCase()) return;

    const userId = tags["user-id"] || "";

    const displayName = tags["display-name"] || tags.username || "user";

    const trimmed = message.trim();

    const lower = trimmed.toLowerCase();

    /** Whole message is exactly skip (case-insensitive), not `!skip` or longer chatter. */

    const wantsSkipBallot = trimmed.length <= 480 && /^skip$/i.test(trimmed);

    if (lower === "!upload") {
      const url = (twitchCfg.uploadPageUrl || "").trim();

      if (!url) {
        say(
          `@${displayName} Upload page URL is not set. Add TWITCH_UPLOAD_PAGE_URL in the director .env (HTTPS link to the upload site).`,
        );

        return;
      }

      const mode =
        twitchCfg.uploadLinkMode === "two" ||
        twitchCfg.uploadLinkMode === "readable"
          ? twitchCfg.uploadLinkMode
          : "full";

      if (mode === "two") {
        say(
          `@${displayName} Upload your .WAgame here — link in the next line:`,
        );

        say(url);

        return;
      }

      if (mode === "readable") {
        let line = url;

        try {
          const u = new URL(url);

          const host = u.hostname.replace(/\./g, " DOT ");

          line = `https://${host}${u.pathname}${u.search}`;
        } catch {
          /* keep url */
        }

        say(
          `@${displayName} Copy/paste into your browser and replace every DOT with a period: ${line.slice(0, 420)}`,
        );

        return;
      }

      say(`@${displayName} Upload your .WAgame here: ${url}`);

      return;
    }

    if (lower === "!skip") {
      if (!onSkipVoteThreshold) return;

      if (skipVote) {
        say(
          `@${displayName} A skip vote is already active — type skip to join (${skipVote.voterIds.size}/${skipVote.required}).`,
        );

        return;
      }

      if (skipVoteStarting) {
        say(`@${displayName} A skip vote is already starting.`);

        return;
      }

      skipVoteStarting = true;

      void (async () => {
        try {
          let viewerBaseline = NaN;

          let liveSnap = true;

          try {
            let helixClientId = (twitchCfg.clientId ?? "").trim();
            if (!helixClientId) {
              helixClientIdInfer ??= await resolveHelixClientIdFromToken(
                twitchCfg.password,
              );
              helixClientId = helixClientIdInfer;
            }

            const snap = await fetchLiveViewerSnapshot({
              clientId: helixClientId,

              bearerToken: twitchCfg.password,

              userLogin: channel,
            });

            viewerBaseline = snap.viewerCount;

            liveSnap = snap.live;
          } catch (e) {
            console.error("[twitch] Helix viewer snapshot failed:", e);

            const fb = twitchCfg.skipVoteFallbackViewers;

            if (typeof fb === "number") {
              viewerBaseline = fb;

              liveSnap = false;

              console.error(
                `[twitch] Using TWITCH_SKIP_VOTE_FALLBACK_VIEWERS=${viewerBaseline}`,
              );
            } else {
              say(
                `@${displayName} Can't reach Twitch viewer counts (offline, bad token, or network). Renew TWITCH_OAUTH_TOKEN or set TWITCH_SKIP_VOTE_FALLBACK_VIEWERS for offline tests.`,
              );

              return;
            }
          }

          if (
            (!Number.isFinite(viewerBaseline) ||
              viewerBaseline < 1 ||
              !liveSnap) &&
            twitchCfg.skipVoteFallbackViewers
          ) {
            viewerBaseline = twitchCfg.skipVoteFallbackViewers;

            liveSnap = false;
          }

          if (!Number.isFinite(viewerBaseline) || viewerBaseline < 1) {
            say(
              `@${displayName} Stream offline or viewer count unavailable — set TWITCH_SKIP_VOTE_FALLBACK_VIEWERS or go live before skip votes.`,
            );

            return;
          }

          const required = votesNeededStrictMajority(viewerBaseline);

          const voterIds = new Set();

          const uid = typeof userId === "string" ? userId.trim() : "";

          if (uid) voterIds.add(uid);
          else voterIds.add(`anon:${tags.username ?? "anon"}`);

          skipVote = {
            voterIds,

            required,

            viewerSnapshot: viewerBaseline,

            liveSnapshot: liveSnap,
          };

          const liveNote = liveSnap
            ? "live viewers (Helix snapshot)"
            : "offline / fallback baseline";

          const opened = `${displayName} has triggered a skip vote — type skip if you want to end the current replay.`;

          const stats = `${required} votes needed (strict majority, >50% — baseline ${viewerBaseline} ${liveNote}). (${voterIds.size}/${required}); your !skip counts.`;

          say(opened.slice(0, 480));

          say(stats.slice(0, 480));

          if (skipVote && skipVote.voterIds.size >= skipVote.required) {
            skipVote = null;

            onSkipVoteThreshold();

            say("Skip threshold reached immediately — ending this replay.");
          }
        } finally {
          skipVoteStarting = false;
        }
      })();

      return;
    }

    if (lower === "!queue") {
      if (!queueSnapshot) return;

      const rows = queueSnapshot();

      if (!rows.length) {
        say(`@${displayName} Queue is empty.`);

        return;
      }

      say(`@${displayName} Queue (${rows.length}) — next up first:`);

      const maxLines = 12;

      const slice = rows.slice(0, maxLines);

      for (let i = 0; i < slice.length; i++) {
        const r = slice[i];

        const label = r.replay.stem || pathBasename(r.replay.path);

        say(`${i + 1}. ${label.slice(0, 110)} — ${r.displayName}`);
      }

      if (rows.length > maxLines) {
        say(`…and ${rows.length - maxLines} more`);
      }

      return;
    }

    if (lower.startsWith("!search")) {
      const q = trimmed.slice(7).trim();

      if (!q) {
        say(
          `@${displayName} Usage: !search <words …> — fuzzy match across path / folder / filename (all words must match, order free).`,
        );

        return;
      }

      const matches = searchCatalogue(catalogue, q);

      if (!matches.length) {
        say(`@${displayName} No replays matched “${q.slice(0, 80)}”.`);

        return;
      }

      const picks = pickRandomFive(matches);

      pendingPickByUser.set(userId, {
        options: picks,
        expiresAt: Date.now() + PICK_TTL_MS,
      });

      void sendSearchResults(displayName, picks, matches);

      return;
    }

    if (wantsSkipBallot) {
      if (!skipVote) return;

      const ballotId =
        typeof userId === "string" && userId.trim()
          ? userId.trim()
          : `anon:${(tags.username || "anon").toLowerCase()}`;
      registerSkipBallot(ballotId);

      return;
    }

    if (/^[1-5]$/.test(trimmed)) {
      const pending = pendingPickByUser.get(userId);

      if (!pending || Date.now() > pending.expiresAt) {
        say(`@${displayName} Run !search <words> first, then send a number.`);

        return;
      }

      const idx = Number(trimmed) - 1;

      const replay = pending.options[idx];

      if (!replay) return;

      pendingPickByUser.delete(userId);

      const res = queue.tryEnqueue(userId, displayName, replay);

      if (!res.ok) {
        say(
          `@${displayName} You already have a replay waiting— it will clear when that replay starts playing.`,
        );

        return;
      }

      const label = replay.stem || pathBasename(replay.path);

      say(`@${displayName} Queued: ${label.slice(0, 200)}`);

      return;
    }
  });

  try {
    await client.connect();

    console.error(
      `[twitch] Connected chat bot as ${twitchCfg.username} in #${channel} (min outbound spacing ${minChatGapMs} ms)`,
    );
  } catch (e) {
    clearInterval(pruneTimer);

    console.error("[twitch] Failed to connect — chat commands disabled.", e);

    return null;
  }

  return {
    resetSkipVote,

    disconnect: async () => {
      clearInterval(pruneTimer);

      resetSkipVote();

      await client.disconnect().catch(() => {});
    },
  };
}

function pathBasename(p) {
  const s = String(p).replace(/\\/g, "/");

  const i = s.lastIndexOf("/");

  return i >= 0 ? s.slice(i + 1) : s;
}
