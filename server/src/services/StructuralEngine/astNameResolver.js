/**
 * server/src/services/StructuralEngine/astNameResolver.js
 * Resolves meaningful function names from Babel AST nodes to eliminate 'anonymous' labels.
 */
const path = require('path');

const findEnclosingClassName = (startPath) => {
  let anc = startPath;
  for (let i = 0; i < 6 && anc; i++) {
    const pNode = anc.node || anc;
    if (pNode && (pNode.type === 'ClassDeclaration' || pNode.type === 'ClassExpression')) {
      if (pNode.id && pNode.id.name) {
        return pNode.id.name;
      }
    }
    anc = anc.parentPath || (anc.parent ? { node: anc.parent } : null);
  }
  return null;
};

/**
 * Resolves the name of a function node from its declaration, assignment, export, or enclosing construct.
 *
 * @param {object} pathNode - Babel AST NodePath or Node
 * @param {string} [filePath] - Path of the source file for handler fallback
 * @returns {string} The resolved function name
 */
function resolveAstFunctionName(pathNode, filePath = '') {
  if (!pathNode) {
    const baseName = filePath ? path.basename(filePath) : 'module.js';
    return `[Handler] ${baseName}:1`;
  }

  // Support either NodePath (has .node) or raw Node
  const node = pathNode.node || pathNode;
  const loc = node.loc;
  const startLine = loc?.start?.line ?? 1;
  const baseName = filePath ? path.basename(filePath) : 'module.js';

  // 1. Direct identifier on function declaration/expression
  if (node.id && node.id.name) {
    return node.id.name;
  }

  // 2. ClassMethod or ObjectMethod key
  if (node.key && (node.key.name || node.key.value)) {
    const methodName = node.key.name || String(node.key.value);
    if (node.type === 'ClassMethod') {
      const parentStart = pathNode.parentPath || (pathNode.parent ? { node: pathNode.parent } : null);
      const className = findEnclosingClassName(parentStart);
      return className ? `${className}.${methodName}` : methodName;
    }
    return methodName;
  }

  // If we only have a raw Node without path traversal capabilities, return fallback
  if (!pathNode.parentPath && !pathNode.parent) {
    return `[Handler] ${baseName}:${startLine}`;
  }

  // 3. Ascend parent hierarchy (up to 6 tiers to cross higher-order wrappers like asyncHandler, createAsyncThunk, React.memo)
  let curr = pathNode;
  for (let i = 0; i < 6 && curr; i++) {
    const parent = curr.parentPath || (curr.parent ? { node: curr.parent } : null);
    if (!parent || !parent.node) break;

    const pNode = parent.node;

    // ClassProperty / PropertyDefinition: login = async (req, res) => {} inside class UserCtrl
    if (
      parent.isClassProperty?.() ||
      parent.isPropertyDefinition?.() ||
      pNode.type === 'ClassProperty' ||
      pNode.type === 'PropertyDefinition'
    ) {
      const propKey = pNode.key?.name || (pNode.key?.value != null ? String(pNode.key.value) : null);
      if (propKey) {
        const className = findEnclosingClassName(parent);
        return className ? `${className}.${propKey}` : propKey;
      }
    }

    // ExportDefaultDeclaration: export default function() {} / export default () => {}
    if (parent.isExportDefaultDeclaration?.() || pNode.type === 'ExportDefaultDeclaration') {
      return pNode.declaration?.id?.name || 'DefaultExport';
    }

    // VariableDeclarator: const handleremove = async () => {}
    if (parent.isVariableDeclarator?.() || pNode.type === 'VariableDeclarator') {
      if (pNode.id && pNode.id.name) {
        return pNode.id.name;
      }
    }

    // AssignmentExpression: obj.method = function() {} / exports.foo = () => {}
    if (parent.isAssignmentExpression?.() || pNode.type === 'AssignmentExpression') {
      const left = pNode.left;
      const assignedName = left?.property?.name || left?.name;
      if (assignedName) return assignedName;
    }

    // ObjectProperty: { increment: (state) => {} } (Redux createSlice reducers, object methods)
    if (parent.isObjectProperty?.() || pNode.type === 'ObjectProperty') {
      const propKey = pNode.key?.name || pNode.key?.value;
      if (propKey) return String(propKey);
    }

    // Route CallExpression: app.get('/api/products', (req, res) => {})
    if (parent.isCallExpression?.() || pNode.type === 'CallExpression') {
      const callee = pNode.callee;
      if (callee && callee.type === 'MemberExpression') {
        const method = callee.property?.name;
        if (['get', 'post', 'put', 'delete', 'patch', 'use'].includes(method)) {
          const firstArg = pNode.arguments?.[0];
          if (firstArg && (firstArg.type === 'StringLiteral' || firstArg.type === 'Literal')) {
            return `[${method.toUpperCase()}] ${firstArg.value}`;
          }
          if (firstArg && firstArg.type === 'TemplateLiteral') {
            const quasis = firstArg.quasis.map((q) => q.value.raw).join('*');
            return `[${method.toUpperCase()}] ${quasis}`;
          }
          return `[${method.toUpperCase()}] Route`;
        }
      }
    }

    curr = parent;
  }

  // 4. Default fallback: [Handler] file.js:line
  return `[Handler] ${baseName}:${startLine}`;
}

module.exports = {
  resolveAstFunctionName
};
