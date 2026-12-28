const { samples, toZip } = require('../phase2/projects');

const reviewable = { ...samples.clean, 'server/handlers/orders.js': [
  "import { Order } from '../model.js';", "import jwt from 'jsonwebtoken';", "import { z } from 'zod';",
  'const schema = z.object({ quantity: z.number() });',
  'export async function createOrder(req, res, next) {',
  '  try {',
  '    req.user = jwt.verify(req.headers.authorization, process.env.JWT_SECRET);',
  "    if (req.user.role !== 'reviewer') return res.sendStatus(403);",
  '    const details = schema.parse(req.body);',
  '    const order = await Order.create({ quantity: details.quantity });',
  '    return res.status(201).json(order);',
  '  } catch (error) { return next(error); }',
  '}'
].join('\n') };

function syntheticResponse(input) {
  const data = JSON.parse(input.contents[0].parts[0].text);
  const flow = data.flows.find((item) => item.status === 'RESOLVED');
  const finding = data.findings.find((item) => item.outcome === 'OBSERVED_CONTROL');
  const technology = data.entities.find((item) => item.kind === 'ui_component');
  const handler = data.entities.find((item) => item.kind === 'route_handler');
  const observations = {
    project: flow ? [{ type: 'CONNECTED_WORKFLOW', evidenceIds: [flow.id] }] : [],
    quality: finding ? [{ type: 'OBSERVED_CONTROL', evidenceIds: [finding.id] }] : [],
    viva: [
      ...(technology ? [{ type: 'DU-01', evidenceIds: [technology.id] }, { type: 'DU-02', evidenceIds: [technology.id] }] : []),
      ...(flow ? [{ type: 'DU-03', evidenceIds: [flow.id] }, { type: 'DU-05', evidenceIds: [flow.id] }] : []),
      ...(handler ? [{ type: 'DU-04', evidenceIds: [handler.id] }] : [])
    ]
  };
  const support = { 'PQ-01': 'ARC-02', 'PQ-02': 'MNT-01', 'PQ-03': 'REL-03', 'PQ-05': 'VER-02' };
  const output = data.task === 'criterion' ? { criterionId: data.criterionId, proposedLevel: 3,
    reason: 'EVIDENCE_SUPPORTS_LEVEL', support: [support[data.criterionId]], limitations: [] } :
    { observations: observations[data.task] };
  return { text: JSON.stringify(output), modelVersion: 'codedna-fixture-1',
    usageMetadata: { promptTokenCount: 171, candidatesTokenCount: 28, totalTokenCount: 199 } };
}
const syntheticConfig = () => ({ enabled: true, model: 'gemini-3.5-flash-lite', provider: 'isolated-fixture-transport',
  generation: 'synthetic/1', policy: 'nonconfidential/1' });
module.exports = { reviewable, samples, toZip, syntheticResponse, syntheticConfig };

