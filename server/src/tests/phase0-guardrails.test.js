const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const { extractProjectArchive } = require('../utils/intakeSafety');
const { requireProductionConfiguration } = require('../config/runtimeSecurity');
const { redactModelInput } = require('../utils/modelPrivacy');

test('production requires a strong signing secret and explicit database URI', () => {
  const valid = {
    NODE_ENV: 'production',
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    MONGO_URI: 'mongodb://127.0.0.1:27199/codedna_test'
  };
  expect(() => requireProductionConfiguration(valid)).not.toThrow();
  expect(() => requireProductionConfiguration({ ...valid, JWT_SECRET: '' })).toThrow('JWT_SECRET');
  expect(() => requireProductionConfiguration({ ...valid, MONGO_URI: '' })).toThrow('MONGO_URI');
});

test('model privacy removes credential values from snippets and JSON', () => {
  const prompt = JSON.stringify({ code: 'const apiKey = "synthetic-value";' });
  expect(redactModelInput(prompt)).not.toContain('synthetic-value');
  expect(redactModelInput('Authorization: Bearer synthetic-token')).toBe('Authorization: Bearer [redacted]');
  expect(redactModelInput('const port = 5000')).toBe('const port = 5000');
});

test('project extraction preserves regular source and excludes credential files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'codedna-intake-test-'));
  try {
    const input = path.join(directory, 'project.zip');
    const output = path.join(directory, 'project');
    const zip = new AdmZip();
    zip.addFile('project/app.js', Buffer.from('export const port = 5000;'));
    zip.addFile('project/.env.local', Buffer.from('TOKEN=fixture'));
    zip.addFile('project/.npmrc', Buffer.from('fixture'));
    zip.writeZip(input);
    await extractProjectArchive(input, output);
    expect(await fs.readdir(path.join(output, 'project'))).toEqual(['app.js']);
    const invalid = path.join(directory, 'invalid.zip');
    await fs.writeFile(invalid, 'Fixture without ZIP format');
    await expect(extractProjectArchive(invalid, output)).rejects.toThrow('could not be read');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
