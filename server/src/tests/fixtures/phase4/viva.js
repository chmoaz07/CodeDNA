const { samples, reviewable, toZip } = require('../phase3/projects');

const config = () => ({ enabled: true, model: 'gemini-3.5-flash-lite', provider: 'isolated-viva-fixture' });
const answers = {
  complete: 'This is the complete synthetic fixture explanation.',
  concise: 'A complete concise explanation.',
  partial: 'This synthetic explanation is intentionally incomplete.',
  incorrect: 'This is deliberately incorrect fixture content.',
  roman: 'Frontend order ki details API ko bhejta hai.'
};
function response(input, options = {}) {
  const payload = JSON.parse(input.contents[0].parts[0].text);
  let value;
  if (payload.task === 'VIVA_PLAN') {
    value = { questions: payload.slots.map(({ sequence, criterionId, difficulty, featureId, topic, intent, frontend }) => {
      const scope = topic === 'sign-in' ? 'sign in' : topic ? topic + 's' : 'this workflow';
      const wording = {
        purpose:'What would make the application useful to someone working with ' + scope + '?',
        demonstration:'What would you show first when demonstrating ' + scope + '?',
        interface:'What is ' + frontend + ' responsible for in the interface for ' + scope + '?',
        'api-responsibility':'What part does the server play once a request for ' + scope + ' arrives?',
        'api-response':'What does the server send back to the browser for the request about ' + scope + '?',
        trace:'How does an action by the user for ' + scope + ' travel through the API to the server?',
        'visible-outcome':'What would go on display for the user after completing the action for ' + scope + '?',
        'input-check':'Why would the server check the input for ' + scope + '?',
        'data-boundary':'What practical benefit comes from placing database access for ' + scope + ' on the server?',
        persistence:'What does the database do in the workflow for ' + scope + '?',
        diagnose:'If the workflow for ' + scope + ' appears to stall, what would you check first and why?',
        change:'If the request for ' + scope + ' fails, what change would help the user recover?',
      };
      return {sequence,criterionId,difficulty,featureId,questionText:wording[intent]};
    }) };
  } else {
    const ready = options.partial !== true || Boolean(payload.clarification);
    value = { questionId: payload.questionId, criterionId: payload.criterionId, proposedLevel: ready ? 4 : null,
      concepts: payload.concepts.map((concept, index) => ({
        id: concept.id, ...(payload.clarification ? { source: ready ? 'CLARIFICATION' : null } : {}),
        status: ready ? 'DEMONSTRATED' : index === 0 ? 'UNRESOLVED' : 'NOT_DEMONSTRATED',
        quote: ready ? (payload.clarification || payload.answer).slice(0, 140) : null,
        evidenceIds: [concept.evidenceIds[0]]
      })), explanation: ready ? 'Isolated synthetic contract fixture with all concepts represented.'
        : 'The fixture leaves the first concept unresolved for clarification testing.',
      clarificationTarget: ready ? null : payload.concepts[0].id };
  }
  return { text: JSON.stringify(value), modelVersion: 'isolated-viva-fixture-1',
    usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 70, totalTokenCount: 270 } };
}
module.exports = { samples, reviewable, toZip, config, response, answers };

