const { DOMAINS } = require('./policy');

// Single authoritative intent contract registry: slot validator regex cues and compact prompt guidance derive from here.
const INTENT_CONTRACTS = {
  standard: {
    purpose: {
      cues: [/\b(why|what|how)\b/],
      promptRule: 'intent "purpose": ask what user goal or problem the workflow serves using "why", "what", or "how" plus the topic.'
    },
    demonstration: {
      cues: [/\b(demo\w*|show\w*|start\w*|begin\w*|first)\b/],
      promptRule: 'intent "demonstration": include "show", "start", "begin", "first", or "demonstrate" plus the topic (either a "?" question or a single-sentence imperative starting with "Show", "Describe", "Explain", "Demonstrate", or "Walk through" ending with ".").'
    },
    interface: {
      cues: [/\b(react|angular|browser|interface|client|frontend|front end)\b/],
      promptRule: 'intent "interface": name the observed frontend framework ("React" or "Angular") or "browser", "interface", "client", or "frontend" plus the topic (NEVER name the wrong framework).'
    },
    'api-response': {
      cues: [/\b(api|express|server|backend|back end|handler|endpoint)\b/, /\b(send\w* back|return\w*|respond\w*|response|reply)\b/],
      promptRule: 'intent "api-response": include "API", "Express", "server", "backend", "handler", or "endpoint" AND "send back", "return", "respond", or "reply" plus the topic; leave format for the student and NEVER write "JSON".'
    },
    'api-responsibility': {
      cues: [/\b(api|express|server|backend|back end|handler|endpoint)\b/, /\b(request|receiv\w*|reach\w*|arriv\w*)\b/],
      promptRule: 'intent "api-responsibility": include "API", "Express", "server", "backend", "handler", or "endpoint" AND delivery wording ("request", "receives", "reaches", or "arrives") plus the topic.'
    },
    trace: {
      cues: [
        /\b(user|screen|browser|interface|client|ui|frontend|front end|component|page|react|angular|view|button|form)\b/,
        /\b(request|api|call|endpoint|route)\b/,
        /\b(server|backend|back end|express|mongodb|database|handler|controller)\b/
      ],
      promptRule: 'intent "trace": write ONE concise direct question (~140-180 chars) naming the topic plus ALL 3 hops: (1) user/screen/React or Angular, (2) API/request/endpoint/route, and (3) server/Express/backend, e.g. "How does clicking Book in Angular send the booking request through an API endpoint to the Express backend?"'
    },
    'visible-outcome': {
      cues: [/\b(see|show\w*|display\w*|appear\w*|notice|visible|expect\w*)\b/],
      promptRule: 'intent "visible-outcome": ask what the user sees after success using "see", "show", "display", "appear", "visible", or "expect" plus the topic.'
    },
    'input-check': {
      cues: [/\b(why|benefit|reason|advantage)\b/, /\b(check\w*|validat\w*|input)\b/],
      promptRule: 'intent "input-check": include "why", "reason", "benefit", or "advantage" AND "check", "validate", or "input" plus the topic.'
    },
    'data-boundary': {
      cues: [/\b(why|benefit|reason|advantage)\b/, /\b(database|mongo\w*|data access|persistence)\b/],
      promptRule: 'intent "data-boundary": include "why", "reason", "benefit", or "advantage" AND "database", "MongoDB", "data access", or "persistence" plus the topic.'
    },
    persistence: {
      cues: [/\b(database|mongo\w*|stored|storage|persist\w*)\b/],
      promptRule: 'intent "persistence": include "database", "MongoDB", "stored", "storage", or "persistence" plus the topic, and strictly AVOID ALL data/CRUD verbs (never write create, save, insert, find, look up, read, load, fetch, delete, remove, update, or write — even if shown in checks).'
    },
    diagnose: {
      cues: [/\b(check\w*|inspect\w*|look\w*|investigat\w*|diagnos\w*|verif\w*|test\w*)\b/, /\b(why|reason\w*|rule out|learn|tell|confirm|because|narrow\w*|determine)\b/],
      promptRule: 'intent "diagnose": use the hypothetical symptom and ask what first step to "check"/"inspect" AND "why" (e.g., ending "What would you check first, and why?") plus the topic.'
    },
    change: {
      cues: [/\b(change|improv\w*|modif\w*|add|help|feedback)\b/, /\b(fail\w*|error|unsuccessful)\b/],
      promptRule: 'intent "change": describe a "fail"/"error" case and ask what small UI "change", "improve", or "feedback" to add plus the topic.'
    }
  },
  limited: {
    purpose: {
      cues: [/\b(task|problem|purpose|support|goal|use|work)\b/],
      promptRule: 'intent "purpose": ask what user "task", "purpose", "goal", or "problem" the observed modules "support"/"use".'
    },
    interface: {
      cues: [/\b(react|angular|browser|frontend|component|interface)\b/],
      promptRule: 'intent "interface": name the observed frontend framework ("React" or "Angular") or "browser", "frontend", "component", or "interface".'
    },
    'api-responsibility': {
      cues: [/\b(server|api|express|route|handler|backend|data)\b/],
      promptRule: 'intent "api-responsibility": mention "server", "API", "Express", "route", "handler", "backend", or "data" without claiming unverified UI links.'
    },
    'data-boundary': {
      cues: [/\b(connect|link|client|server|route|api|environment|url|proxy)\b/],
      promptRule: 'intent "data-boundary": ask how "client", "server", "route", "API", or "environment"/"URL"/"proxy" "connect"/"link" partial modules.'
    },
    change: {
      cues: [/\b(check|error|fail|diagnos|inspect|feedback|message)\b/],
      promptRule: 'intent "change": ask what to "check"/"inspect" if a request "fails" and what "error"/"feedback"/"message" to show.'
    }
  }
};

function formatIntentRules(slots, isLimited = false) {
  const table = isLimited ? INTENT_CONTRACTS.limited : INTENT_CONTRACTS.standard;
  const seen = new Set();
  const lines = [];
  for (const slot of slots || []) {
    if (!slot?.intent || seen.has(slot.intent)) continue;
    seen.add(slot.intent);
    const rule = table[slot.intent]?.promptRule;
    if (rule) lines.push('- ' + rule);
  }
  return lines;
}

const concept = (id, description, evidenceIds, alternatives = []) => ({id, description, evidenceIds, alternatives, essential:true});
const inContext = feature => feature.subject ? ' for ' + feature.title : ' for this workflow';
const cue = value => value ? [value.replace('-', ' ')] : [];
function userAction(feature) {
  if (feature.subject==='sign-in') return 'sign in';
  if (feature.action==='create' && feature.subject==='order') return 'place an order';
  if (feature.action==='create' && feature.subject==='booking') return 'make a booking';
  if (feature.action==='create' && feature.subject==='user') return 'create an account';
  if (!feature.subject) return 'use this part of the application';
  const verb = {read:'look up',create:'add',update:'update',remove:'remove',unspecified:'work with'}[feature.action];
  return verb + ' ' + feature.noun;
}
const brief = (feature, intent, objective, wording, concepts, cues, options = {}) =>
  ({feature, intent, objective, wording, concepts, cues, ...options});

function blueprint(catalogue, {local = false} = {}) {
  const [first,...others] = catalogue.groups;
  const feature = id => catalogue.features.find(row => row.id === id);
  const a = feature(first.workflowIds[0]);
  const b = feature(others[0]?.workflowIds[0] || first.workflowIds[1] || a.id);
  const c = feature(others[1]?.workflowIds[0] || others[0]?.workflowIds[1] || first.workflowIds[1] || b.id);
  const knownPurpose = local && catalogue.purpose;
  const browser = a.facts.frontendKind;
  const use = a.subject ? a.title : 'this workflow';
  const actionA = userAction(a);
  const actionB = userAction(b);
  const actionC = userAction(c);
  const scope = f => cue(f.subject === 'sign-in' ? 'sign' : f.subject);
  const validation = catalogue.features.find(f => f.validation);
  const failure = c.action === 'read' ? 'the expected information does not appear' :
    c.action === 'remove' ? 'an item remains visible after the user tries to remove it' :
      'the user sees no confirmation after completing the action';
  const firstCheck = concept('diagnostic', 'Names one reasonable check after the stated symptom and explains how the result narrows the fault.',
    [c.facts.frontend,c.facts.request,c.facts.backend,c.facts.operation],
    ['check whether the browser sent a request', 'inspect the API response', 'check the database operation']);
  const std = INTENT_CONTRACTS.standard;
  const choices = [
    brief(a,'purpose','Explain a useful outcome',
      knownPurpose ? 'What problem does this application solve for the people who use it?' :
        a.subject ? 'Why would someone open this application to ' + actionA + '?' : 'What can someone accomplish using this application?',
      [{...concept('purpose', knownPurpose || 'Describes a plausible user goal consistent with ' + use + '.', [a.facts.frontend,a.request || a.facts.request],
        ['explains a real user need or outcome addressed by this workflow']),
        ...(knownPurpose && {providerDescription:'Describes a plausible user goal consistent with ' + use + '.'})}],
      [...std.purpose.cues, ...(!knownPurpose ? scope(a) : [])]),
    brief(b,'demonstration','Describe a concrete first demonstration',
      b.subject ? 'If I wanted to ' + actionB + ', what would you show me first?' :
        'If someone were using your application for the first time, what would you show them first?',
      [concept('usage','Describes a concrete user action in a demonstration' + inContext(b) + '.', [b.facts.frontend,b.facts.request],
        ['identifies the first screen, form, or button action to begin the task'])],
      [...std.demonstration.cues, ...scope(b)]),
    brief(a,'interface','Explain what the browser interface is responsible for',
      'When someone wants to ' + actionA + ', what does ' + browser + ' handle in the browser?',
      [concept('frontend', browser + ' presents the interface and handles the observed interaction.', [a.facts.frontend],
        ['the client displays the screen and handles the user interaction'])],
      [...std.interface.cues, ...scope(a)]),
    b.facts.jsonResponse ? brief(b,'api-response','Explain what the Express API sends back to the browser on a linked response path',
      'What does the server send back to the browser after a request to ' + actionB + '?',
      [concept('backend','The linked Express handler returns its response as structured JSON.',[b.facts.backend,b.facts.jsonResponse],
        ['the server returns structured response data to the client','the API responds with JSON data'])],
      [...std['api-response'].cues, ...scope(b)]) :
      brief(b,'api-responsibility','Explain the API responsibility once a request arrives',
      'What does the server handle when it receives a request to ' + actionB + '?',
      [concept('backend','The Express handler processes the browser request for this workflow.', [b.facts.backend,b.facts.request],
        ['the API handles the request on the server'])],
      [...std['api-responsibility'].cues, ...scope(b)]),
    brief(c,'trace','Trace one workflow from user action through the API to the server',
      'How does a request to ' + actionC + ' get from the user’s screen to the server through the API?',
      [
        concept('ui','Identifies the user interaction that starts this workflow.', [c.facts.frontend], ['clicking a button, submitting a form, or loading the page triggers the call']),
        concept('request','Describes how the browser sends the request to the API.', [c.facts.request], ['the client sends an HTTP request to the API endpoint']),
        concept('backend','Identifies the server handling of the request.', [c.facts.backend], ['the matching Express handler processes the incoming request' + (c.facts.middlewareCount ? ' after middleware checks' : '')]),
      ], [...std.trace.cues, ...scope(c)]),
    brief(a,'visible-outcome','Describe a plausible visible result of a successful workflow',
      'What should the user see after their request to ' + actionA + ' succeeds?',
      [concept('result','Describes a visible result consistent with the linked action and any observed response. Equivalent interface behavior is acceptable.',
        [a.facts.frontend,a.facts.operation,a.facts.response].filter(Boolean),
        ['the interface updates rendered data, shows confirmation, or navigates after the API succeeds'])],
      [...std['visible-outcome'].cues, ...scope(a)]),
    validation ? brief(validation,'input-check','Explain why the observed input validation runs on the server',
      'Why does the server check the input' + inContext(validation) + ' before processing the request?',
      [concept('separation','Explains that server-side validation checks submitted data before processing independently of browser behavior.', validation.validation,
        ['requests may bypass client checks', 'apply the same input rules to every request'])],
      [...std['input-check'].cues, ...scope(validation)]) :
      brief(b,'data-boundary','Explain a practical reason for keeping database access behind the server',
        'Why keep database access on the server' + inContext(b) + '?',
        [concept('separation','Explains one practical reason why the server handles the observed database operation.',
          [b.facts.backend,b.facts.operation], ['a single place to check requests', 'the browser does not need direct database access'])],
        [...std['data-boundary'].cues, ...scope(b)]),
    brief(c,'persistence','Explain what the linked database operation does',
      'What happens in the database during ' + (c.subject ? (c.subject === 'sign-in' ? 'sign-in' : 'the workflow for ' + c.noun) : 'this workflow') + '?',
      [concept('data','The linked database operation is to ' + c.facts.operationDescription + '.', [c.facts.operation],
        ['an equivalent explanation of the observed database operation'])],
      [...std.persistence.cues, ...scope(c)]),
    brief(c,'diagnose','Propose and justify one first check for a plausible failure',
      'Suppose someone tries to ' + actionC + (c.action==='read' ? ', but the expected information does not appear.' :
        c.action==='remove' ? ', but the item stays visible.' : ', but no confirmation appears.') + ' What would you check first, and why?',
      [firstCheck], [...std.diagnose.cues, ...scope(c)],
      {scenario:failure, instruction:'State the symptom and ask which check the participant would make first and why. Include both the first check and its justification in a single question.'}),
    brief(b,'change','Propose one small, useful interface change for a failed request',
      'If a request to ' + actionB + ' fails, what would you change so the user knows what to do next?',
      [concept('feedback','Proposes feasible, useful feedback or recovery in the interface for a failed request.', [b.facts.frontend,b.facts.request,b.facts.backend],
        ['show an actionable error', 'offer a retry after displaying what failed', 'keep the user’s input and explain the next step'])],
      [...std.change.cues, ...scope(b)], {scenario:'the request fails'}),
  ];
  return choices.map((choice,index) => ({...choice, sequence:index+1, criterionId:DOMAINS[Math.floor(index/2)],
    difficulty:index < 3 ? 'BASIC' : 'PRACTICAL'}));
}

function limitedBlueprint(catalogue) {
  const f = catalogue.features[0];
  const browser = f.facts.frontendKind || 'React';
  const subjectText = f.subject ? f.noun : 'the observed application modules';
  const topicCheck = cue(f.subject);
  const lim = INTENT_CONTRACTS.limited;
  const items = [
    brief(f, 'purpose', 'Describe what the partially observed application aims to support',
      f.subject ? 'From the modules available for ' + subjectText + ', what user task is this application designed to support?'
        : 'From the source files analyzed, what user task is this application intended to support?',
      [concept('purpose', 'Explains the intended user goal based on the observed modules without claiming unverified runtime links.', [f.facts.frontend, f.facts.request])],
      [...lim.purpose.cues, ...topicCheck]),
    brief(f, 'interface', 'Explain the role of the observed browser components or API layer',
      'What does ' + browser + ' handle in the observed frontend components?',
      [concept('frontend', browser + ' renders the observed UI components and initiates requests.', [f.facts.frontend],
        ['renders the user interface and triggers client interactions'])],
      [...lim.interface.cues]),
    brief(f, 'api-responsibility', 'Explain how the observed backend handlers or routes process requests',
      'How are requests or data operations organized in the observed server code?',
      [concept('backend', 'Describes the observed server route handlers or data access modules.', [f.facts.backend, f.facts.operation].filter(Boolean),
        ['handles incoming HTTP requests and coordinates server logic'])],
      [...lim['api-responsibility'].cues]),
    brief(f, 'data-boundary', 'Explain why static links remain partial and where missing integration lives',
      'Which parts connect the client requests to the server or database in the project, and why could some links be incomplete?',
      [concept('separation', 'Identifies how the client URL configuration, API routes, or database calls connect at runtime.',
        [f.facts.request, f.facts.backend, f.facts.operation].filter(Boolean),
        ['environment URL or proxy configuration connects client and server'])],
      [...lim['data-boundary'].cues]),
    brief(f, 'change', 'Explain one concrete diagnostic or integration improvement',
      'If a request in this project fails or stays disconnected at runtime, what would you check first and how would you report the error?',
      [concept('feedback', 'Proposes a reasonable diagnostic check and user-visible error feedback.', [f.facts.frontend, f.facts.backend].filter(Boolean),
        ['inspect the request URL and server route, then display a clear error message'])],
      [...lim.change.cues])
  ];
  return items.map((choice, index) => ({
    ...choice,
    sequence: index + 1,
    criterionId: DOMAINS[index],
    difficulty: index < 2 ? 'BASIC' : 'PRACTICAL'
  }));
}

module.exports = { blueprint, limitedBlueprint, INTENT_CONTRACTS, formatIntentRules };
