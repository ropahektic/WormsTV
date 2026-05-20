/**
 * FIFO viewer queue: at most one **pending** request per Twitch user until that replay starts.
 *
 * @typedef {import("./selection/replay-index.js").IndexedReplay} IndexedReplay
 */

/**
 * @typedef {{
 *   userId: string;
 *   displayName: string;
 *   replay: IndexedReplay;
 * }} QueuedReplayRequest
 */

/**
 * @returns {{
 *   tryEnqueue: (userId: string, displayName: string, replay: IndexedReplay) => { ok: true } | { ok: false; reason: string };
 *   shiftOne: () => QueuedReplayRequest | null;
 *   releaseUser: (userId: string) => void;
 *   hasUserBlocked: (userId: string) => boolean;
 *   length: () => number;
 * }}
 */
export function createPublicQueue() {
  /** @type {QueuedReplayRequest[]} */
  const fifo = [];

  /** User already has a replay waiting; cleared when that replay **starts** (director dequeues). */
  const blocked = new Set();

  return {
    tryEnqueue(userId, displayName, replay) {
      if (blocked.has(userId)) {
        return { ok: false, reason: "already_queued" };
      }
      blocked.add(userId);
      fifo.push({ userId, displayName, replay });
      return { ok: true };
    },

    shiftOne() {
      return fifo.shift() ?? null;
    },

    releaseUser(userId) {
      blocked.delete(userId);
    },

    hasUserBlocked(userId) {
      return blocked.has(userId);
    },

    length() {
      return fifo.length;
    },

    /** Ordered FIFO snapshot for chat display (does not dequeue). */
    snapshot() {
      return fifo.map((x) => ({
        userId: x.userId,
        displayName: x.displayName,
        replay: x.replay,
      }));
    },
  };
}
