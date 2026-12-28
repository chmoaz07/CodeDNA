const { sha256 } = require('./acquisition');
const { redactSource } = require('./sourcePrivacy');

const POLICY = 'codedna.source-excerpt/2';
const LEGACY_POLICY = 'codedna.source-excerpt/1';
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ITEMS = 180;
const MAX_EXCERPTS_BYTES = 192 * 1024;
const MAX_EXCERPT_BYTES = 8 * 1024;
const MAX_FULL_FILE_BYTES = 64 * 1024;
const MAX_FULL_FILES_BYTES = 384 * 1024;
const MAX_INSPECTED_BYTES = 4 * 1024 * 1024;
const MAX_FULL_LINES = 4000;
const graphAnchors = new Set(['express_router', 'express_app', 'router_mount']);
const eligible = new Set([
  'express_endpoint', 'route_handler', 'http_request', 'mongo_operation', 'ui_component', 'frontend_handler',
  'express_route', 'ui_event', 'angular_template', 'angular_service', 'backend_service', 'service_call',
  'http_response', 'mongoose_model', 'mongo_collection', 'express_middleware',
  ...graphAnchors
]);
const excerptDigest = e => sha256(JSON.stringify([
  POLICY, e.snapshotId, e.referenceId, e.path, e.fileDigest, e.language, e.startLine, e.endLine,
  e.focusLine, e.focusEndLine, e.text, e.fullFileAvailable, e.redactions
]));
const fileDigest = e => sha256(JSON.stringify([
  POLICY, e.snapshotId, e.path, e.fileDigest, e.language, e.startLine, e.endLine, e.text, e.redactions
]));
const linesOf = text => text.split(/\r\n|\r|\n/);

function excerpt(lines, location) {
  const focusLine = location.startLine;
  if (!Number.isInteger(focusLine) || focusLine < 1 || focusLine > lines.length) return null;
  const focusEndLine = Math.min(lines.length, Math.max(focusLine, location.endLine || focusLine));
  let startLine = Math.max(1, focusLine - 7);
  let endLine = Math.min(lines.length, Math.max(focusLine + 11, Math.min(focusEndLine, focusLine + 22) + 5));
  let text = lines.slice(startLine - 1, endLine).join('\n');
  while (Buffer.byteLength(text) > MAX_EXCERPT_BYTES && endLine > startLine) {
    if (endLine - focusLine >= focusLine - startLine) endLine--;
    else startLine++;
    text = lines.slice(startLine - 1, endLine).join('\n');
  }
  if (Buffer.byteLength(text) > MAX_EXCERPT_BYTES) return null;
  return { startLine, endLine, focusLine, focusEndLine, text };
}

function buildExcerpts(context, result) {
  const items = [], files = [];
  const inspected = new Map(), used = new Set();
  const manifest = new Map(result.manifest.files.map(file => [file.path, file]));
  let excerptBytes = 0, retainedBytes = 0, inspectedBytes = 0;
  const entities = new Map(result.entities.map(entity => [entity.id, entity]));
  const linked = new Set(result.featureFlows.flatMap(flow => flow.evidenceIds));
  const routerExamples = result.entities.filter(entity => graphAnchors.has(entity.kind)).slice(0, 16);
  const candidates = [
    ...routerExamples,
    ...(result.quality?.findings || []).map(finding => ({ id: finding.findingId, location: finding.sourceReferences[0] })),
    ...[...linked].map(id => entities.get(id)).filter(entity => eligible.has(entity?.kind)),
    ...result.entities.filter(entity => eligible.has(entity.kind) && !linked.has(entity.id))
  ];
  for (const { id, location } of candidates) {
    if (items.length >= MAX_ITEMS) break;
    if (used.has(id) || !location) continue;
    const unit = context.units.get(location.path);
    const file = manifest.get(location.path);
    const html = file?.category === 'angular_template';
    if (!unit || (!html && (unit.category !== 'application' || unit.status !== 'parsed' || !unit.ast))) continue;
    if (!inspected.has(unit.path)) {
      if (inspectedBytes + unit.bytes > MAX_INSPECTED_BYTES) continue;
      inspectedBytes += unit.bytes;
      const language = html ? 'html' : /\.[cm]?tsx?$/i.test(unit.path) ? 'typescript' : 'javascript';
      let projected;
      try { projected = redactSource(unit, language); }
      catch { /* Withhold this file if its privacy projection could not be completed. */ }
      if (!projected) {
        inspected.set(unit.path, null);
        continue;
      }
      const lines = linesOf(projected.text);
      const common = { snapshotId: result.snapshotId, path: unit.path, fileDigest: unit.hash, language, redactions: projected.redactions };
      let fullFileAvailable = false;
      if (unit.bytes <= MAX_FULL_FILE_BYTES && file.lines <= MAX_FULL_LINES) {
        const document = { ...common, startLine: 1, endLine: file.lines, text: projected.text };
        document.digest = fileDigest(document);
        const bytes = Buffer.byteLength(JSON.stringify(document));
        if (retainedBytes + bytes <= MAX_FULL_FILES_BYTES) {
          files.push(document);
          retainedBytes += bytes;
          fullFileAvailable = true;
        }
      }
      inspected.set(unit.path, { lines, common, fullFileAvailable });
    }
    const projection = inspected.get(unit.path);
    if (!projection) continue;
    const { lines, common, fullFileAvailable } = projection;
    const snippet = excerpt(lines, location);
    if (!snippet) continue;
    const item = { ...common, ...snippet, referenceId: id, fullFileAvailable };
    item.digest = excerptDigest(item);
    const bytes = Buffer.byteLength(JSON.stringify(item));
    if (excerptBytes + bytes > MAX_EXCERPTS_BYTES) continue;
    excerptBytes += bytes;
    items.push(item);
    used.add(id);
  }
  const referencedFiles = new Set(items.filter(item => item.fullFileAvailable).map(item => item.path));
  return { policy: POLICY, snapshotId: result.snapshotId, items, files: files.filter(file => referencedFiles.has(file.path)) };
}

function bound(item, snapshotId, file) {
  return item && file && item.snapshotId === snapshotId && file.path === item.path && file.hash === item.fileDigest &&
    ['javascript', 'typescript', 'html'].includes(item.language) &&
    Number.isSafeInteger(item.startLine) && Number.isSafeInteger(item.endLine) &&
    item.startLine >= 1 && item.endLine >= item.startLine && item.endLine <= file.lines &&
    typeof item.text === 'string';
}

function validate(item, snapshotId, file) {
  return !!(bound(item, snapshotId, file) &&
    Number.isSafeInteger(item.focusLine) && Number.isSafeInteger(item.focusEndLine) &&
    item.focusLine >= item.startLine && item.focusLine <= item.endLine &&
    item.focusEndLine >= item.focusLine && item.focusEndLine <= file.lines &&
    Buffer.byteLength(item.text) <= MAX_EXCERPT_BYTES &&
    linesOf(item.text).length === item.endLine - item.startLine + 1 && excerptDigest(item) === item.digest);
}

function validateFile(item, snapshotId, file) {
  return !!(bound(item, snapshotId, file) && item.startLine === 1 && item.endLine === file.lines &&
    item.endLine <= MAX_FULL_LINES && Buffer.byteLength(item.text) <= MAX_FULL_FILE_BYTES &&
    linesOf(item.text).length === item.endLine && fileDigest(item) === item.digest);
}

function excerptFromFile(document, snapshotId, manifest, referenceId, location) {
  if (!location || location.path !== document?.path || !validateFile(document, snapshotId, manifest)) return null;
  const snippet = excerpt(linesOf(document.text), location);
  if (!snippet) return null;
  const { path, fileDigest, language, redactions } = document;
  const item = { snapshotId, referenceId, path, fileDigest, language, redactions, ...snippet, fullFileAvailable: true };
  item.digest = excerptDigest(item);
  return item;
}

module.exports = { buildExcerpts, validate, validateFile, excerptFromFile, POLICY, LEGACY_POLICY, RETENTION_MS };
