
const { fixtures, toZip } = require('../phase1/projects');
const json = (value) => JSON.stringify(value, null, 2);
const credential = ['Opaque', 'Fixture', 'Value', 92471].join('-');

const base = {
  ...fixtures.mern,
  'server/package.json': json({ name: 'order-api', dependencies: {
    express: '^5', mongoose: '^8', jsonwebtoken: '^9', zod: '^4'
  }, devDependencies: { jest: '^29' }, scripts: { dev: 'node app.js', test: 'jest' } }),
  'server/handlers/orders.js': "import { storeOrder } from '../services.js';\nimport jwt from 'jsonwebtoken';\nimport { z } from 'zod';\nconst schema = z.object({ quantity: z.number() });\nexport async function createOrder(req, res) {\n  jwt.verify(req.headers.authorization, process.env.JWT_SECRET);\n  const details = schema.parse(req.body);\n  const order = await storeOrder(details);\n  return res.status(201).json(order);\n}\n",
  'server/orders.test.js': "import { storeOrder } from './services.js';\ndescribe('orders', () => {\n  beforeEach(() => {});\n  test('links the order service', () => { expect(typeof storeOrder).toBe('function'); });\n  test.skip('skip sample', () => {});\n  test.todo('new scenario');\n});\n",
  'server/.env.example': 'MONGO_URI=\nJWT_SECRET=change-me\n',
  'README.md': '# Storefront\nUse npm ci, then npm run dev.\n'
};

const control = "export function review(order, urgent = false) {\n  if (order && urgent) {\n    for (const item of order.items) {\n      if (item.enabled) {\n        if (item.available) {\n          while (item.waiting) {\n            if (item.accepted) return item.value ?? 0;\n          }\n        }\n      }\n    }\n  }\n  return order?.items?.length || 0;\n}\n";

const deep = "export function calculate(items) {\n" +
  Array.from({ length: 21 }, (_, i) => '  if (items[' + i + ']) return ' + i + ';\n').join('') +
  "  return -1;\n}\n";

const cloned = "export function summarize(items) {\n  const selected = [];\n  for (const entry of items) {\n    if (entry.enabled && entry.count > 0) selected.push({ count: entry.count, key: entry.key });\n  }\n  const count = selected.length;\n  const active = count > 0;\n  return { count, active, selected };\n}\n";

const defect = {
  ...base,
  'server/package.json': base['server/package.json'].replace('"^5"', '"^4"'),
  'server/handlers/orders.js': "import { Order } from '../model.js';\nconst jwtSecret = " + JSON.stringify(credential) + ";\nexport async function createOrder(req, res) {\n  const order = await Order.create({ quantity: req.body.quantity });\n  await Order.findOne(req.query);\n  try { JSON.parse('[]'); } catch (error) {}\n  return res.status(201).json(order);\n}\n",
  'server/calc.js': control + deep,
  'server/summary-a.js': cloned,
  'server/summary-b.js': cloned,
  'server/link-a.js': "import { b } from './link-b.js';\nexport const a = () => b();\n",
  'server/link-b.js': "import { a } from './link-a.js';\nexport const b = () => a();\n",
  'client/preview.jsx': "import React from 'react';\nexport function Preview({ html }) { return <div dangerouslySetInnerHTML={{ __html: html }} />; }\n",
  'README.md': '# Storefront\n'
};

const reused = {
  ...base,
  'server/measure.ts': "export function first(flag: boolean) { function same() { if (flag) return 1; return 0; } return same(); }\n" +
    "export function second(flag: boolean) { function same() { return flag ? 1 : 0; } return same(); }\n" +
    "export function cases(value = 0) { switch (value) { case 1: return 1; case 2: return 2; default: return 0; } }\n"
};

const ambiguous = { ...fixtures.mern };
delete ambiguous['client/vite.config.js'];
ambiguous['server/app.js'] = ambiguous['server/app.js'].replace('app.listen(4101);', 'app.listen(4141);');

const typeOnly = {
  ...base,
  'server/types-a.ts': "import type { B } from './types-b';\nexport interface A { other?: B }\n",
  'server/types-b.ts': "import type { A } from './types-a';\nexport interface B { other?: A }\n"
};

const unknown = { ...base, 'server/calc-broken.js': 'export function broken( ' };
const samples = { clean: base, defect, mean: fixtures.mean, workspace: fixtures.workspace, reused, ambiguous, typeOnly, unknown,
  partial: fixtures.reactOnly, unsupported: fixtures.unsupported };

module.exports = { samples, credential, toZip };
