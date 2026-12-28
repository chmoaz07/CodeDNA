/**
 * server/src/utils/pathSanitizer.js
 * Universal path sanitizer for enterprise report cleanliness.
 * Strips temporary extraction directories, leading slashes, and normalizes backslashes.
 */

const path = require('path');

const sanitizePath = (p) => {
  if (!p) return '';
  return p
    .replace(/\\/g, '/')
    .replace(/^.*\/temp\/extract-[a-zA-Z0-9_-]+\//, '')
    .replace(/^\/+/, '');
};

const SOURCE_EXT_REGEX = /\.(js|jsx|ts|tsx|mjs|cjs)$/i;

/**
 * Normalizes a project-relative path to extensionless POSIX form.
 */
const stripSourceExtension = (p) => {
  return sanitizePath(p).replace(SOURCE_EXT_REGEX, '');
};

/**
 * Deterministically resolves a relative import specifier against a project-relative source file
 * strictly in POSIX coordinates (never prepending process.cwd()).
 */
const resolveProjectRelative = (fromFile, importSpecifier) => {
  if (!fromFile || !importSpecifier) return '';
  const normalizedFrom = sanitizePath(fromFile);
  const dir = path.posix.dirname(normalizedFrom);
  const joined = dir === '.' ? importSpecifier : path.posix.join(dir, importSpecifier);
  return path.posix.normalize(joined)
    .replace(/^\.\//, '')
    .replace(SOURCE_EXT_REGEX, '');
};

module.exports = {
  sanitizePath,
  stripSourceExtension,
  resolveProjectRelative
};
