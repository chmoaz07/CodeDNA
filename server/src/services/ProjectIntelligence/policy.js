
const path = require('node:path');
const { isExcludedPart } = require('../../utils/intakeSafety');

const VERSION = 'intake-1';
const MiB = 1024 * 1024;
const CEILINGS = {
  archiveBytes: 50 * MiB, entries: 5000, fileBytes: 8 * MiB,
  sourceBytes: 32 * MiB, parserBytes: MiB, depth: 24,
  ratio: 100, evidence: 3000, recordBytes: 4 * MiB,
  acquisitionMs: 30000, jobMs: 90000, concurrency: 2, backlog: 24
};

function intakeLimits(env = process.env) {
  return Object.fromEntries(Object.entries(CEILINGS).map(([name, maximum]) => {
    const key = 'CODEDNA_' + name.replace(/[A-Z]/g, (letter) => '_' + letter).toUpperCase();
    const value = Number(env[key]);
    return [name, Number.isSafeInteger(value) && value > 0 ? Math.min(value, maximum) : maximum];
  }));
}

class IntakeError extends Error {
  constructor(code, message, retryable = false) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

const JS = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/i;
const CONFIG = /^(?:package|angular|workspace|nx|project|tsconfig(?:\.[^.]+)*|(?:proxy(?:\.conf)?))\.json$/i;
const ENV_EXAMPLE = /^\.env\.(?:example|sample|template)$/i;

function fileCategory(relative) {
  const parts = relative.split('/');
  const name = parts.at(-1);
  const safeExample = ENV_EXAMPLE.test(name);
  if (parts.some((part, index) => (isExcludedPart(part) && !(safeExample && index === parts.length - 1)) ||
      /^(?:vendor|bower_components|\.angular|\.turbo|\.github|\.claude|\.agents|\.idea|\.vscode|\.ssh|\.aws|\.htpasswd|public|assets)$/i.test(part))) {
    return 'excluded_tree_or_sensitive';
  }
  if (safeExample) return 'configuration_example';
  if (/(?:^|\.)min\.js$|\.map$|\.d\.[cm]?ts$/i.test(name)) return 'generated';
  if (JS.test(name)) {
    if (/^(?:vite|webpack|jest|vitest|babel|proxy)\.config\./i.test(name)) return 'configuration';
    if (/\.(?:spec|test)\.[^.]+$/i.test(name) || parts.some((part) => /^(?:tests?|__tests__)$/i.test(part))) return 'test';
    return 'application';
  }
  if (CONFIG.test(name)) return 'configuration';
  if (/\.html?$/i.test(name)) return 'template_candidate';
  if (/^README(?:\.(?:md|txt|markdown))?$/i.test(name)) return 'documentation';
  if (/^(?:architecture|setup|installation)\.md$/i.test(name)) return 'documentation';
  if (/\.(?:csproj|py|php|java|rb)$/i.test(name) || /^(?:requirements\.txt|pyproject\.toml|pom\.xml)$/i.test(name)) return 'foreign_source';
  return 'irrelevant';
}

function normalizePath(raw, directory, limits) {
  const input = raw.replace(/\\/g, '/');
  const parts = (directory ? input.replace(/\/$/, '') : input).split('/');
  if (input.length > 1024 || parts.length > limits.depth || parts.some((part) =>
    !part || part === '.' || part === '..' || part.length > 255 ||
    /[<>:"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|[ .]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part))) {
    throw new IntakeError('UNSAFE_PATH', 'The archive contains an unsupported or unsafe path.');
  }
  return parts.map((part) => part.normalize('NFC')).join('/');
}

function isWithin(root, child) {
  const relative = path.relative(root, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

module.exports = { VERSION, intakeLimits, IntakeError, fileCategory, normalizePath, isWithin, JS };
