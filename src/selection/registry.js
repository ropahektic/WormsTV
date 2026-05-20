import * as eliteAddicts from "./tournaments/elite-addicts-championship.js";
import * as universalFolders from "./tournaments/universal-folders.js";

/** @typedef {typeof eliteAddicts} TournamentModule */

/** @type {Record<string, TournamentModule>} */
const BY_ID = {
  [universalFolders.id]: universalFolders,
  [eliteAddicts.id]: eliteAddicts,
};

/**
 * @param {string} ruleId
 * @returns {TournamentModule}
 */
export function getTournamentModule(ruleId) {
  const mod = BY_ID[ruleId];
  if (!mod) {
    throw new Error(
      `Unknown SELECTION_RULE "${ruleId}". Known: ${Object.keys(BY_ID).join(", ")}`,
    );
  }
  return mod;
}

export function listSelectionRules() {
  return Object.keys(BY_ID);
}
