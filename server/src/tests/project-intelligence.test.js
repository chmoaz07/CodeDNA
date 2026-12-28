
const AdmZip = require('adm-zip');
const { analyze } = require('../services/ProjectIntelligence/analyzer');
const { intakeLimits, normalizePath } = require('../services/ProjectIntelligence/policy');
const { acquire, readArchive, canonicalRepository } = require('../services/ProjectIntelligence/acquisition');
const { fixtures, toZip } = require('./fixtures/phase1/projects');
const annotations = require('./fixtures/phase1/annotations.json');
const limits = intakeLimits({});

test.each(Object.entries(annotations))('%s matches annotated stack and selected static facts', async (name, expected) => {
  const result = await analyze(toZip(fixtures[name]), { type: 'zip' }, limits);
  expect(result.compatibility).toMatchObject({ status: expected.status, stack: expected.stack });
  for (const [kind, path] of Object.entries(expected.entityPaths || {})) {
    expect(result.entities).toEqual(expect.arrayContaining([expect.objectContaining({ kind, location: expect.objectContaining({ path }) })]));
  }
  const entities = new Map(result.entities.map((entity) => [entity.id, entity]));
  for (const [from, type, to] of expected.relations || []) {
    expect(result.relationships.some((link) => link.type === type &&
      entities.get(link.from).kind === from && entities.get(link.to).kind === to)).toBe(true);
  }
  if (expected.flow) expect(result.featureFlows).toContainEqual(expect.objectContaining(expected.flow));
  if (expected.failedPath) expect(result.manifest.files).toContainEqual(expect.objectContaining({ path: expected.failedPath, parseStatus: 'failed' }));
  for (const item of result.entities) {
    const original = fixtures[name][(expected.archiveWrapper ? expected.archiveWrapper + '/' : '') + item.location.path];
    expect(original).toBeDefined();
    expect(item.location.startLine).toBeGreaterThan(0);
    expect(item.location.endLine).toBeLessThanOrEqual(original.split(/\r\n|\n|\r/).length);
  }
  expect(result.processing.parseCalls).toBe(result.coverage.parseEligible - result.coverage.skipped);
  expect(result).not.toHaveProperty('score');
});

test('equivalent GitHub and ZIP packaging produces the same analyzed-source digest', async () => {
  const wrapped = toZip(fixtures.mean, 'example-commit/');
  const remote = jest.fn().mockResolvedValueOnce(new Response('a'.repeat(40))).mockResolvedValueOnce(new Response(wrapped));
  const github = await acquire({ type: 'github', url: 'https://github.com/example/project' }, limits, undefined, remote);
  const [one, two] = await Promise.all([
    analyze(toZip(fixtures.mean), { type: 'zip' }, limits),
    analyze(github.buffer, github.sourceIdentity, limits)
  ]);
  expect(one.snapshotId).toBe(two.snapshotId);
  expect(one.sourceIdentity.archiveHash).not.toBe(two.sourceIdentity.archiveHash);
  expect(two.sourceIdentity.commit).toBe('a'.repeat(40));
  expect(two.manifest.files).toEqual(one.manifest.files);
});

test('manifest excludes secret and unassociated template content', async () => {
  const fixture = { ...fixtures.ignored, 'portal/.env.example': 'EMPTY=""\nJWT_SECRET=synthetic-value' };
  const result = await analyze(toZip(fixture), { type: 'zip' }, limits);
  expect(result.manifest.excluded.unassociated_html).toBe(1);
  expect(result.manifest.files.map(({ path }) => path)).toContain('portal/booking.html');
  expect(JSON.stringify(result)).not.toContain('never-retain');
  expect(JSON.stringify(result)).not.toContain('ghost()');
  expect(JSON.stringify(result)).not.toContain('synthetic-value');
  expect(result.entities.find((entity) => entity.kind === 'configuration_example').facts.keys).toEqual([
    { name: 'EMPTY', sample: 'placeholder' }, { name: 'JWT_SECRET', sample: 'redacted' }
  ]);
});

test('archive rejects malformed data and caps compressed bytes, entry count and expanded source', async () => {
  const input = toZip(fixtures.mean);
  await expect(readArchive(input.subarray(0, input.length - 30), limits)).rejects.toMatchObject({ code: 'INVALID_ARCHIVE' });
  await expect(readArchive(input, { ...limits, archiveBytes: 10 })).rejects.toMatchObject({ code: 'ARCHIVE_LIMIT' });
  await expect(readArchive(input, { ...limits, entries: 1 })).rejects.toMatchObject({ code: 'ENTRY_LIMIT' });
  await expect(readArchive(input, { ...limits, sourceBytes: 300 })).rejects.toMatchObject({ code: 'SOURCE_LIMIT' });
});

test('path policy rejects unsupported names and detects Unicode and file-directory collisions', async () => {
  for (const name of ['../file.js', '/root.js', 'C:\\file.js', '\\\\other\\file.js', 'app/NUL.js', 'app/a.']) {
    expect(() => normalizePath(name, false, limits)).toThrow('unsafe path');
  }
  for (const pair of [{ 'App.js': 'one', 'app.js': 'two' }, { 'é.js': 'one', 'e\u0301.js': 'two' },
    { 'app.js': 'one', 'app.js/root.js': 'two' }]) {
    await expect(readArchive(toZip(pair), limits)).rejects.toMatchObject({ code: 'PATH_COLLISION' });
  }
});

test('archive refuses non-regular entry types', async () => {
  const zip = new AdmZip();
  zip.addFile('reference.js', Buffer.from('innocuous-source.js'));
  zip.getEntry('reference.js').attr = (0o120777 << 16) >>> 0;
  await expect(readArchive(zip.toBuffer(), limits)).rejects.toMatchObject({ code: 'UNSUPPORTED_ENTRY' });
});

test('oversized parser inputs remain selected but do not reach Babel', async () => {
  const result = await analyze(toZip(fixtures.mern), { type: 'zip' }, { ...limits, parserBytes: 128 });
  expect(result.coverage.skipped).toBeGreaterThan(0);
  expect(result.processing.parseCalls).toBe(result.coverage.parseEligible - result.coverage.skipped);
});

test('GitHub policy rejects unauthorized destinations and redirects and enforces byte/time limits', async () => {
  const url = 'https://github.com/Example/repo.git';
  expect(canonicalRepository(url).url).toBe('https://github.com/example/repo');
  for (const forbidden of ['https://github.com:443/o/r', 'https://token@github.com/o/r', 'http://github.com/o/r',
    'https://localhost/o/r', 'ssh://github.com/o/r', 'https://github.com/o/r/tree/main']) {
    expect(canonicalRepository(forbidden)).toBeNull();
  }
  const source = { type: 'github', url };
  const redirected = jest.fn().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://example.test' } }));
  await expect(acquire(source, limits, undefined, redirected)).rejects.toMatchObject({ code: 'REPOSITORY_REDIRECT' });
  expect(redirected).toHaveBeenCalledTimes(1);
  const huge = jest.fn().mockResolvedValueOnce(new Response('a'.repeat(40))).mockResolvedValueOnce(new Response('x'.repeat(20)));
  await expect(acquire(source, { ...limits, archiveBytes: 10 }, undefined, huge)).rejects.toMatchObject({ code: 'ARCHIVE_LIMIT' });
  const cancelled = AbortSignal.abort();
  const abortable = jest.fn((_url, { signal }) => new Promise((_resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  await expect(acquire(source, { ...limits, acquisitionMs: 15 }, cancelled, abortable)).rejects.toMatchObject({ code: 'REPOSITORY_UNAVAILABLE' });
  await expect(acquire(source, { ...limits, acquisitionMs: 15 }, undefined, abortable)).rejects.toMatchObject({ code: 'REPOSITORY_UNAVAILABLE' });
});
