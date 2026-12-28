const path = require('node:path');
const fs = require('node:fs/promises');
const AdmZip = require('adm-zip');

const MAX_ENTRIES = 5000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 150 * 1024 * 1024;
const EXCLUDED_DIRECTORY = /^(node_modules|dist|build|coverage|\.git|\.next|\.cache|out)$/i;
const SOURCE_FILE = /\.(?:[cm]?js|jsx|ts|tsx|json|md|txt)$/i;
const SECRET_FILE = /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git-credentials|id_(?:rsa|ed25519)|(?:credentials|secrets?|service[-_]?account)(?:[._-].*)?)$|\.(?:pem|key|pfx|p12|jks)$/i;

function isExcludedPart(name) {
  return EXCLUDED_DIRECTORY.test(name) || SECRET_FILE.test(name);
}

function archiveEntryParts(entry) {
  const name = entry.entryName.replace(/\\/g, '/');
  const parts = (entry.isDirectory ? name.replace(/\/$/, '') : name).split('/');
  const invalid = parts.some((part) => !part || part === '.' || part === '..' ||
    /[<>:"|?*\x00-\x1f]|[ .]$/.test(part) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part));
  const mode = (entry.attr >>> 16) & 0o170000;
  if (invalid || (mode && mode !== (entry.isDirectory ? 0o040000 : 0o100000))) {
    throw new Error('Archive contains an unsafe entry.');
  }
  return parts;
}

async function extractProjectArchive(zipPath, destination) {
  let entries;
  try {
    entries = new AdmZip(zipPath).getEntries();
  } catch {
    throw new Error('The uploaded file could not be read as a ZIP archive.');
  }
  if (entries.length > MAX_ENTRIES) throw new Error('Archive contains too many entries.');

  let declaredBytes = 0;
  const selected = [];
  const names = new Set();
  for (const entry of entries) {
    const parts = archiveEntryParts(entry);
    if (entry.isDirectory || parts.some(isExcludedPart) || !SOURCE_FILE.test(parts.at(-1))) continue;
    const normalizedName = parts.join('/').toLowerCase();
    if (names.has(normalizedName)) throw new Error('Archive contains duplicate source paths.');
    names.add(normalizedName);

    const { size, compressedSize, encrypted } = entry.header;
    declaredBytes += size;
    if (encrypted || size > MAX_FILE_BYTES || declaredBytes > MAX_TOTAL_BYTES ||
        (size > 0 && (compressedSize === 0 || size / compressedSize > 100))) {
      throw new Error('Archive exceeds source extraction limits or contains encrypted entries.');
    }
    if (size > 0) selected.push({ entry, parts });
  }

  for (const { entry, parts } of selected) {
    const target = path.join(destination, ...parts);
    let contents;
    try {
      contents = entry.getData();
      if (contents.length !== entry.header.size) throw new Error('Unexpected entry length.');
    } catch {
      throw new Error('Archive contains a corrupt source entry.');
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents, { flag: 'wx' });
  }
}

module.exports = { extractProjectArchive, isExcludedPart, MAX_ENTRIES, MAX_FILE_BYTES, MAX_TOTAL_BYTES };
