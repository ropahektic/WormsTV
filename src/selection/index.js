/**
 * Replay selection — isolated from OBS / WA runners. Add new tournaments under
 * `tournaments/` and register them in `registry.js`.
 */

export { buildReplayIndex, seriesKeyFromStem, roundFromStem } from "./replay-index.js";
export { expandConsecutiveSeries } from "./strategies/consecutive-series.js";
export { getTournamentModule, listSelectionRules } from "./registry.js";
export * as eliteAddicts from "./tournaments/elite-addicts-championship.js";
