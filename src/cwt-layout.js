/**
 * Shared CWT path rules (collector + OBS context) so spelling stays in sync.
 *
 * @param {string} basename directory name under e.g. CWT/<year>/
 */
export function lettersOnlyAsciiLetters(basename) {
  return basename.toLowerCase().replace(/[^a-z]/g, "");
}

/**
 * Matches `playoff`, `playoffs`, `play-offs`, `Play Off`, etc.
 * Discs shipped as `...\CWT\2007\playoff\...` use singular English.
 *
 * @param {string} basename
 */
export function isCwtPlayoffBracketFolderName(basename) {
  const w = lettersOnlyAsciiLetters(basename);
  return w === "playoff" || w === "playoffs";
}
