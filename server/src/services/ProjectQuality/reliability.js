
module.exports = function reliability({ intelligence, issue, finish, metric, select }) {
  const handlers = select('async_handler');
  const operations = select('operation');
  const meaningful = new Set(['scoped_error_response_or_forwarding', 'recognized_async_wrapper', 'express_5_propagation']);
  let unknown = 0;
  let frameworkForwarded = 0;
  let otherForwarded = 0;
  let potential = 0;
  for (const handler of handlers) {
    const own = operations.filter((event) => event.routeId === handler.routeId);
    if (own.length && own.every((event) => event.handling === 'express_5_propagation')) { frameworkForwarded++; continue; }
    if (own.length && own.every((event) => meaningful.has(event.handling))) { otherForwarded++; continue; }
    unknown++;
    if (handler.major === 4 && handler.node.async && own.some((event) => !meaningful.has(event.handling))) {
      potential++;
      issue('REL-01', [handler, ...own.filter((event) => !meaningful.has(event.handling))], 'POTENTIAL_ISSUE', 'CORROBORATED',
        'An Express 4 async handler has a linked operation without a recognized forwarding mechanism.',
        'Verify that the registered handler forwards failures to the Express error chain.', handler.key, null, ['reliability']);
    }
  }
  finish('REL-01', potential ? 'POTENTIAL_ISSUE' : unknown ? 'PARTIAL_EVIDENCE' : handlers.length ? 'OBSERVED_CONTROL' : 'NOT_ASSESSED', [
    metric('express5_handlers', 'Recognized Express 5 async handlers with framework propagation', frameworkForwarded, handlers.length, 'handlers'),
    metric('explicit_handlers', 'Handlers with supported forwarding or local catch evidence', otherForwarded, handlers.length, 'handlers'),
    metric('unresolved_handlers', 'Handler propagation unresolved', unknown, handlers.length, 'handlers')
  ], unknown);
  const handled = operations.filter((event) => meaningful.has(event.handling)).length;
  finish('REL-02', !operations.length ? 'NOT_ASSESSED' : handled < operations.length ? 'PARTIAL_EVIDENCE' : 'OBSERVED_CONTROL', [
    metric('locally_or_framework_handled', 'Operations with local or framework handling evidence', handled, operations.length, 'operations'),
    metric('database_operations', 'Source-linked database operations evaluated for handling', operations.filter((event) => event.category === 'database').length, operations.length, 'operations'),
    metric('catch_presence_only', 'Operations with catch syntax and unresolved recovery', operations.filter((event) =>
      ['local_catch_present', 'promise_catch_present'].includes(event.handling)).length, operations.length, 'operations')
  ], operations.length - handled);
  const empty = select('empty_catch');
  const errors = select('error_response');
  const middleware = select('middleware');
  for (const item of empty) issue('REL-03', [item], 'ISSUE_DETECTED', 'DIRECT',
    'An empty catch block suppresses the caught exception.', 'Handle the error explicitly or forward it to the approved error boundary.');
  for (const item of middleware) issue('REL-03', [item], 'OBSERVED_CONTROL', 'CORROBORATED',
    'An Express error middleware signature is present on a registered middleware link.',
    'Review the middleware’s response policy and ensure applicable handlers forward errors.');
  finish('REL-03', empty.length ? 'ISSUE_DETECTED' : errors.length || middleware.length ? 'OBSERVED_CONTROL' : 'NOT_ASSESSED', [
    metric('empty_catches', 'Empty application catch blocks', empty.length, null, 'blocks'),
    metric('http_error_responses', 'Recognized error status call sites', errors.length, null, 'call_sites'),
    metric('error_middleware', 'Registered four-argument middleware patterns', middleware.length, null, 'handlers')
  ]);
  const controls = select('validation');
  const inputIds = new Set(intelligence.entities.filter((entity) => entity.kind === 'express_request_input').map((entity) => entity.id));
  const readers = new Set(intelligence.relationships.filter((row) => row.type === 'reads_request' && inputIds.has(row.to)).map((row) => row.from));
  const associated = new Set(controls.map((control) => control.intelligenceId).filter((id) => readers.has(id)));
  for (const item of controls) issue('REL-04', [item], 'OBSERVED_CONTROL', 'DIRECT',
    'A recognized server-side validation call is present in a linked route handler.',
    'Check that the validator’s outcome controls the relevant operation.');
  finish('REL-04', controls.length || inputIds.size ? 'PARTIAL_EVIDENCE' : 'NOT_ASSESSED', [
    metric('request_input_reads', 'Source-linked request input reads', inputIds.size, null, 'call_sites'),
    metric('validation_calls', 'Recognized server validation calls', controls.length, null, 'call_sites'),
    metric('reader_handlers', 'Recognized handlers that read request inputs', readers.size, null, 'handlers'),
    metric('validator_in_reader', 'Reader handlers with a nearby recognized validator', associated.size, readers.size, 'handlers')
  ], readers.size || inputIds.size || Number(controls.length > 0));
};
