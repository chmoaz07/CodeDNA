
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const yauzl = require('yauzl');
const { crc32 } = require('node:zlib');
const { IntakeError, fileCategory, normalizePath } = require('./policy');
const { tokenKind } = require('../ProjectQuality/privacy');

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const zipError = () => new IntakeError('INVALID_ARCHIVE', 'The source could not be read as a complete ZIP archive.');
const safeConfiguration = (text) => text.split(/\r\n|\n|\r/).map((line) => {
  const match = /^\s*(?:export\s+)?([A-Z][A-Z\d_]{0,79})\s*=\s*(.*)$/i.exec(line);
  if (!match) return '';
  const [, key, value] = match;
  return key + '=' + (/^(?:|""|''|<[^>]+>|change[_-]?me|replace[_-]?me)$/i.test(value.trim()) ? 'placeholder' : 'redacted');
}).join('\n');

function scanEntries(zip, limits, signal) {
  const entries = [];
  const nodes = new Map();
  return new Promise((resolve, reject) => {
    zip.once('error', reject);
    zip.once('end', () => resolve(entries));
    zip.on('entry', (entry) => {
      try {
        signal?.throwIfAborted();
        if (entries.length >= limits.entries) throw new IntakeError('ENTRY_LIMIT', 'The archive contains too many entries.');
        const directory = /[\\/]$/.test(entry.fileName);
        const unixType = (entry.externalFileAttributes >>> 16) & 0o170000;
        const canonical = normalizePath(entry.fileName, directory, limits);
        const excludedLink = unixType === 0o120000 && canonical.includes('/') && fileCategory(canonical.slice(canonical.indexOf('/') + 1)) === 'excluded_tree_or_sensitive' && fileCategory(canonical) === 'excluded_tree_or_sensitive';
        if (!excludedLink && unixType && unixType !== (directory ? 0o040000 : 0o100000)) {
          throw new IntakeError('UNSUPPORTED_ENTRY', 'The archive contains a link or another unsupported file type.');
        }
        if (entry.generalPurposeBitFlag & 1) throw new IntakeError('ENCRYPTED_ENTRY', 'Encrypted ZIP entries are unsupported.');
        const originalParts = entry.fileName.replace(/\\/g, '/').replace(/\/$/, '').split('/');
        const parts = canonical.split('/');
        let key = '';
        let original = '';
        for (const [index, part] of parts.entries()) {
          key += '/' + part.toLowerCase();
          original += '/' + originalParts[index];
          const explicit = index === parts.length - 1;
          const kind = explicit && !directory ? 'file' : 'directory';
          const prior = nodes.get(key);
          if (prior && (prior.original !== original || prior.kind !== kind || (explicit && prior.explicit))) {
            throw new IntakeError('PATH_COLLISION', 'Archive paths collide after normalization.');
          }
          nodes.set(key, { original, kind, explicit: explicit || Boolean(prior?.explicit) });
        }
        entries.push({ entry, canonical, directory, excludedLink });
        zip.readEntry();
      } catch (error) {
        reject(error);
      }
    });
    zip.readEntry();
  });
}

function entryStream(zip, entry) {
  return new Promise((resolve, reject) => zip.openReadStream(entry, (error, stream) => {
    if (error) reject(error); else resolve(stream);
  }));
}

async function readArchive(buffer, limits, signal) {
  if (buffer.length > limits.archiveBytes) throw new IntakeError('ARCHIVE_LIMIT', 'The ZIP exceeds the compressed upload limit.');
  const zip = await new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (error, value) => {
      if (error) reject(zipError()); else resolve(value);
    });
  });
  try {
    if (zip.entryCount > limits.entries) throw new IntakeError('ENTRY_LIMIT', 'The archive contains too many entries.');
    const entries = await scanEntries(zip, limits, signal);
    const files = entries.filter((item) => !item.directory);
    const roots = new Set(files.map(({ canonical }) => canonical.split('/')[0]));
    const wrapped = roots.size === 1 && files.every(({ canonical }) => canonical.includes('/'));
    const result = { archiveHash: sha256(buffer), entries: entries.length, excluded: {}, files: [] };
    let total = 0;
    for (const { entry, canonical, excludedLink } of files) {
      signal?.throwIfAborted();
      if(excludedLink){result.excluded.excluded_link=(result.excluded.excluded_link||0)+1;continue;}
      const relative = wrapped ? canonical.slice(canonical.indexOf('/') + 1) : canonical;
      const category = tokenKind(relative) ? 'excluded_tree_or_sensitive' : fileCategory(relative);
      if (['excluded_tree_or_sensitive', 'generated', 'irrelevant', 'foreign_source'].includes(category)) {
        result.excluded[category] = (result.excluded[category] || 0) + 1;
        continue;
      }
      if (![0, 8].includes(entry.compressionMethod)) {
        throw new IntakeError('UNSUPPORTED_COMPRESSION', 'The archive uses an unsupported compression method.');
      }
      if (entry.uncompressedSize > limits.fileBytes || entry.uncompressedSize + total > limits.sourceBytes ||
          entry.uncompressedSize > Math.max(1, entry.compressedSize) * limits.ratio) {
        throw new IntakeError('SOURCE_LIMIT', 'A selected file exceeds the project expansion limits.');
      }
      const chunks = [];
      let bytes = 0;
      let checksum = 0;
      for await (const chunk of await entryStream(zip, entry)) {
        signal?.throwIfAborted();
        bytes += chunk.length;
        if (bytes > limits.fileBytes || total + bytes > limits.sourceBytes || bytes > entry.uncompressedSize) {
          throw new IntakeError('SOURCE_LIMIT', 'The actual expanded source exceeds its limits.');
        }
        checksum = crc32(chunk, checksum);
        chunks.push(chunk);
      }
      if (bytes !== entry.uncompressedSize || checksum !== entry.crc32) throw zipError();
      total += bytes;
      const content = Buffer.concat(chunks, bytes);
      const text = content.toString('utf8');
      const selected = category === 'configuration_example' ? safeConfiguration(text) : text;
      result.files.push({ path: relative, category, bytes, hash: sha256(category === 'configuration_example' ? selected : content), text: selected });
    }
    return result;
  } catch (error) {
    if (error instanceof IntakeError || signal?.aborted) throw error;
    throw zipError();
  } finally {
    zip.close();
  }
}

function canonicalRepository(value) {
  if (typeof value !== 'string') return null;
  const match = /^https:\/\/github\.com\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_][a-z0-9_.-]{0,99})\/?$/i.exec(value);
  if (!match || match[0] !== value) return null;
  const project = match[2].replace(/\.git$/i, '');
  if (!project || project.endsWith('.')) return null;
  const slug = match[1].toLowerCase() + '/' + project.toLowerCase();
  return { slug, url: 'https://github.com/' + slug };
}

async function download(url, limit, signal, fetcher, accept) {
  let response;
  try {
    response = await fetcher(url, {
      redirect: 'manual', signal,
      headers: { 'User-Agent': 'CodeDNA-Project-Intelligence', Accept: accept }
    });
  } catch {
    throw new IntakeError('REPOSITORY_UNAVAILABLE', 'GitHub could not be reached before the download deadline.', true);
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new IntakeError('REPOSITORY_REDIRECT', 'GitHub redirected this URL. Submit the current repository URL.');
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new IntakeError('REPOSITORY_UNAVAILABLE', 'GitHub did not return a public repository snapshot.',
      response.status === 429 || response.status >= 500);
  }
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of response.body) {
      total += chunk.length;
      if (total > limit) throw new IntakeError('ARCHIVE_LIMIT', 'The repository download exceeds its byte limit.');
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof IntakeError) throw error;
    throw new IntakeError('REPOSITORY_UNAVAILABLE', 'The GitHub download stopped before completion.', true);
  }
  return Buffer.concat(chunks, total);
}

async function acquire(source, limits, signal, fetcher = fetch) {
  if (source.type === 'zip') {
    const handle = await fs.open(source.filePath, 'r').catch(() => {
      throw new IntakeError('RESUBMISSION_REQUIRED', 'The uploaded source is unavailable. Submit it again.');
    });
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > limits.archiveBytes) throw new IntakeError('ARCHIVE_LIMIT', 'The ZIP exceeds the compressed upload limit.');
      const buffer = Buffer.alloc(info.size);
      let offset = 0;
      while (offset < buffer.length) {
        signal?.throwIfAborted();
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) throw zipError();
        offset += bytesRead;
      }
      return { buffer, sourceIdentity: { type: 'zip' } };
    } finally {
      await handle.close();
    }
  }
  const repository = canonicalRepository(source.url);
  if (!repository) throw new IntakeError('INVALID_REPOSITORY', 'Use a public HTTPS GitHub repository URL.');
  const timeout = AbortSignal.timeout(limits.acquisitionMs);
  const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const commit = (await download('https://api.github.com/repos/' + repository.slug + '/commits/HEAD',
    256, bounded, fetcher, 'application/vnd.github.sha')).toString('utf8').trim();
  if (!/^[a-f0-9]{40}$/i.test(commit)) throw new IntakeError('UNRESOLVED_COMMIT', 'GitHub did not return a commit identifier.');
  const buffer = await download('https://codeload.github.com/' + repository.slug + '/zip/' + commit,
    limits.archiveBytes, bounded, fetcher, 'application/zip');
  return { buffer, sourceIdentity: { type: 'github', repository: repository.url, commit } };
}

module.exports = { acquire, readArchive, canonicalRepository, sha256 };
