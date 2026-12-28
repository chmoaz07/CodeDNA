const traverse = require('@babel/traverse').default;
const { VISITOR_KEYS } = require('@babel/types');
const { tokenKind } = require('../ProjectQuality/privacy');

const patterns = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi,
  /\b(?:[a-z][a-z0-9+.-]{0,24}):\/\/[^\s"'@/\\]+:[^\s"'@/\\]+@/gi,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi,
  /\b(?:AIza[\w-]{35}|github_pat_[\w]+|gh[pousr]_[\w]+|(?:sk|rk)_(?:live|test)_[\w-]{12,}|sk-[\w-]{16,}|xox[aboprs]-[\w-]{12,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b/g,
  /\beyJ[\w-]{5,}\.[\w-]{4,}\.[\w-]{4,}\b/g,
  /[?&](?:api[_-]?key|access[_-]?token|password|secret|signature|sig|token)=[^\s&#"'<>]+/gi,
  /[a-z0-9][a-z0-9.!#$%&'*+/=?^_{}|~-]{0,63}@[a-z0-9.-]{1,252}\.[a-z]{2,63}\b/gi,
  /(?:\+\d{1,3}[ -])?(?:\(\d{3}\)[ -]?|\d{3}[ -])\d{3}[ -]\d{4}\b/g,
  /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g
];

const sensitiveName = name => typeof name === 'string' &&
  /(?:password|passwd|passphrase|pwd|secret|privatekey|signingkey|encryptionkey|apikey|accesskey|token|authorization|cookie|pin|otp|credential|connectionstring|databaseurl|mongouri|ssn|socialsecuritynumber|creditcardnumber|cardnumber)(?:value|hash|header|code|s)?$/i
    .test(name.replace(/[^a-z0-9]/gi, ''));
const label = node => node?.type === 'Identifier' || node?.type === 'JSXIdentifier' ? node.name :
  node?.type === 'StringLiteral' ? node.value : node?.type === 'MemberExpression' ? label(node.property) : null;

function sensitiveLiteral(value) {
  return tokenKind(value) || patterns.some(pattern => {
    pattern.lastIndex = 0;
    return pattern.test(value);
  }) || (/^[A-Za-z0-9+/_=-]{24,}$/.test(value) && /[a-z]/.test(value) && /[0-9]/.test(value) &&
    (/[A-Z]/.test(value) || value.length >= 40));
}

function redactSource(unit, language) {
  const source = unit.text;
  const spans = [];
  const add = (start, end) => {
    if (Number.isInteger(start) && Number.isInteger(end) && end > start) spans.push([start, end]);
  };
  for (const matcher of patterns) {
    matcher.lastIndex = 0;
    for (const match of source.matchAll(matcher)) add(match.index, match.index + match[0].length);
  }

  if (language === 'html') {
    if (/<\s*script\b/i.test(source)) return null;
    for (const match of source.matchAll(/<!--[\s\S]*?(?:-->|$)/g)) {
      add(match.index + 4, match.index + match[0].length - (match[0].endsWith('-->') ? 3 : 0));
    }
    for (const match of source.matchAll(/([\w-]{1,120})\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g)) {
      if (!sensitiveName(match[1]) && !/^(?:value|content)$/i.test(match[1])) continue;
      const start = match.index + match[0].lastIndexOf(match[2]);
      const quoted = /^["']/.test(match[2]);
      add(start + Number(quoted), start + match[2].length - Number(quoted));
    }
  } else {
    for (const comment of unit.ast.comments || []) add(comment.start + 2, comment.end - (comment.type === 'CommentBlock' ? 2 : 0));
    const seen = new WeakSet();
    function mark(site) {
      const node = site?.node;
      if (!node || seen.has(node)) return;
      seen.add(node);
      if (site.isStringLiteral() || site.isDirectiveLiteral()) return add(node.start + 1, node.end - 1);
      if (/^(?:Numeric|BigInt|Decimal|RegExp|Boolean|Null)Literal$/.test(node.type) || site.isTemplateElement() || site.isJSXText())
        return add(node.start, node.end);
      if (site.isIdentifier() && site.isReferencedIdentifier()) {
        const binding = site.scope.getBinding(node.name);
        if (binding?.path.isVariableDeclarator()) {
          mark(binding.path.get('init'));
          for (const assignment of binding.constantViolations) if (assignment.isAssignmentExpression()) mark(assignment.get('right'));
        }
        return;
      }
      for (const key of VISITOR_KEYS[node.type] || []) {
        if (key === 'key' || key === 'id' || key === 'params') continue;
        const children = site.get(key);
        if (Array.isArray(children)) children.forEach(mark);
        else mark(children);
      }
    }
    traverse(unit.ast, {
      enter(site) {
        const { node } = site;
        if (site.isStringLiteral() || site.isDirectiveLiteral() || site.isTemplateElement() || site.isJSXText()) {
          const value = node.value?.cooked ?? node.value?.raw ?? node.value;
          if (typeof value === 'string' && sensitiveLiteral(value)) mark(site);
        }
        if (site.isVariableDeclarator() && sensitiveName(label(node.id))) mark(site.get('init'));
        if (site.isAssignmentExpression() && sensitiveName(label(node.left))) mark(site.get('right'));
        if ((site.isObjectProperty() || site.isClassProperty() || site.isJSXAttribute()) &&
            sensitiveName(label(node.key || node.name))) mark(site.get('value'));
        if (site.isCallExpression()) {
          const method = label(node.callee);
          if (method === 'createHmac' || (['sign', 'verify'].includes(method) && /^(?:jwt|jsonwebtoken)$/.test(label(node.callee.object) || '')))
            mark(site.get('arguments')[1]);
        }
      }
    });
  }

  let end = 0;
  const components = [];
  let redactions = 0;
  for (const [from, to] of spans.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
    if (to <= end) continue;
    const start = Math.max(end, from);
    components.push(source.slice(end, start), source.slice(start, to).replace(/[^\r\n\t]/g, '*'));
    end = to;
    redactions++;
  }
  components.push(source.slice(end));
  return { text: components.join(''), redactions };
}

module.exports = { redactSource };
