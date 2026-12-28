/**
 * @file src/services/IntakeEngine/Tier1.LexicalClassifier.js
 * @description AST-driven Lexical Intake Classifier for MERN/MEAN JS/TS repositories.
 */

const parser = require('@babel/parser');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// --- Signal Weights: Tuned to minimize false positives ---
const BACKEND_PACKAGES = new Set([
  'express', 'mongoose', 'mongodb', 'sequelize', 'pg', 'mysql2',
  'jsonwebtoken', 'bcrypt', 'bcryptjs', 'multer', 'cors', 'helmet',
  'body-parser', 'dotenv', 'redis', 'socket.io', 'nodemailer', 'passport',
  'express-validator', 'morgan', 'compression', 'crypto', 'http', 'https',
]);

const FRONTEND_PACKAGES = new Set([
  'react', 'react-dom', 'react-router-dom', 'redux', 'react-redux',
  '@reduxjs/toolkit', 'zustand', 'vue', 'angular', '@angular/core',
  'next', 'gatsby', 'styled-components', '@mui/material', 'antd', 'axios'
]);

const TEST_FILE_PATTERN =
  /(?:^|\/)(?:__tests__|__mocks__|tests?|specs?|e2e)\/.*\.(?:js|jsx|ts|tsx|mjs|cjs)$/i;
const TEST_FILENAME_PATTERN =
  /\.(?:test|spec|e2e)\.(?:js|jsx|ts|tsx|mjs|cjs)$/i;

const isTestFilePath = (filePath) => {
  const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  return TEST_FILE_PATTERN.test(normalized) || TEST_FILENAME_PATTERN.test(normalized);
};

const hashFileContent = (content) => {
  return crypto.createHash('sha256').update(content).digest('hex');
};

const parseFile = (code) => {
  try {
    return parser.parse(code, {
      sourceType: 'unambiguous',
      plugins: [
        'jsx',
        'typescript',
        'classProperties',
        'optionalChaining',
        'nullishCoalescingOperator',
        'decorators-legacy'
      ],
      errorRecovery: true,
    });
  } catch {
    return null;
  }
};

const walkAST = (node, visitor) => {
  if (!node || typeof node !== 'object') return;
  visitor(node);
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (Array.isArray(child)) {
      child.forEach((c) => walkAST(c, visitor));
    } else if (child && typeof child === 'object' && child.type) {
      walkAST(child, visitor);
    }
  }
};

const extractPackageName = (specifier) => {
  if (!specifier || typeof specifier !== 'string') return '';
  if (specifier.startsWith('@')) {
    return specifier.split('/').slice(0, 2).join('/');
  }
  return specifier.split('/')[0];
};

const extractSignals = (ast) => {
  const requires = new Set();
  const imports = new Set();
  let hasJSX = false;
  let hasAngularDecorators = false;

  walkAST(ast, (node) => {
    if (
      node.type === 'CallExpression' &&
      node.callee?.name === 'require' &&
      node.arguments?.[0]?.type === 'StringLiteral'
    ) {
      requires.add(extractPackageName(node.arguments[0].value));
    }
    if (node.type === 'ImportDeclaration' && node.source?.value) {
      imports.add(extractPackageName(node.source.value));
    }
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') {
      hasJSX = true;
    }
    if (node.type === 'Decorator' && node.expression?.type === 'CallExpression') {
      const name = node.expression.callee.name;
      if (['Component', 'Injectable', 'NgModule'].includes(name)) {
        hasAngularDecorators = true;
      }
    }
  });

  return { requires, imports, hasJSX, hasAngularDecorators };
};

const getLanguage = (ext, hasJSX) => {
  if (ext === '.ts') return hasJSX ? 'tsx' : 'typescript';
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') return hasJSX ? 'jsx' : 'javascript';
  if (ext === '.jsx') return 'jsx';
  if (ext === '.tsx') return 'tsx';
  return 'unknown';
};

const classifyFile = async (filePath, extractionDir) => {
  const ext = path.extname(filePath).toLowerCase();
  const normalizedRelPath = path.relative(extractionDir, filePath).replace(/\\/g, '/').replace(/^\.\//, '');
  const relativePath = normalizedRelPath;
  
  let content = '';
  let size = 0;
  try {
    const stat = await fs.promises.stat(filePath);
    size = stat.size;
    content = await fs.promises.readFile(filePath, 'utf-8');
  } catch (err) {
    return {
      relativePath,
      language: 'unknown',
      framework: 'unknown',
      layer: 'unsupported',
      sourceHash: '',
      size: 0,
      parseStatus: 'failed',
      exclusionReason: 'File read error'
    };
  }

  const sourceHash = hashFileContent(content);

  // Enforce test-file classification strictly against normalized POSIX relativePath BEFORE lexical scoring
  if (isTestFilePath(normalizedRelPath)) {
    return {
      relativePath: normalizedRelPath,
      language: getLanguage(ext, false),
      framework: 'unknown',
      layer: 'test',
      sourceHash,
      size,
      parseStatus: 'success',
      exclusionReason: null
    };
  }

  // Exclude unsupported extensions (keep .mjs and .cjs JS modules parseable)
  if (!['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs'].includes(ext)) {
    return {
      relativePath: normalizedRelPath,
      language: 'unknown',
      framework: 'none',
      layer: 'configuration', // json, md are config/docs usually
      sourceHash,
      size,
      parseStatus: 'skipped',
      exclusionReason: `Unsupported extension ${ext}`
    };
  }

  const ast = parseFile(content);
  if (!ast) {
    return {
      relativePath,
      language: getLanguage(ext, false),
      framework: 'unknown',
      layer: 'unsupported',
      sourceHash,
      size,
      parseStatus: 'failed',
      exclusionReason: 'Syntax error or binary'
    };
  }

  const { requires, imports, hasJSX, hasAngularDecorators } = extractSignals(ast);
  const allImports = new Set([...requires, ...imports]);
  const language = getLanguage(ext, hasJSX);

  let framework = 'none';
  if (hasJSX || allImports.has('react')) framework = 'react';
  else if (hasAngularDecorators || allImports.has('@angular/core')) framework = 'angular';
  else if (allImports.has('express')) framework = 'express';
  else if (allImports.has('mongoose')) framework = 'mongoose';
  else if (allImports.has('next')) framework = 'react'; // Next.js

  let backendScore = 0;
  let frontendScore = 0;

  for (const pkg of allImports) {
    if (BACKEND_PACKAGES.has(pkg)) backendScore += 2;
    if (FRONTEND_PACKAGES.has(pkg)) frontendScore += 2;
  }
  if (hasJSX || hasAngularDecorators) frontendScore += 5;

  let layer = 'shared';
  if (backendScore > frontendScore && backendScore > 0) layer = 'backend';
  else if (frontendScore > backendScore && frontendScore > 0) layer = 'frontend';
  else if (backendScore === 0 && frontendScore === 0) {
    // Check root-anchored and nested path heuristics
    if (/(?:^|[\/\\])(client|frontend|components|views|pages)(?:[\/\\]|$)/i.test(normalizedRelPath)) layer = 'frontend';
    else if (/(?:^|[\/\\])(server|backend|routes|controllers|models)(?:[\/\\]|$)/i.test(normalizedRelPath)) layer = 'backend';
    else layer = 'ambiguous';
  } else {
    layer = 'ambiguous';
  }

  return {
    relativePath,
    language,
    framework,
    layer,
    sourceHash,
    size,
    parseStatus: 'success',
    exclusionReason: null
  };
};

const classifyAll = async (filePaths, extractionDir) => {
  const results = [];
  for (const filePath of filePaths) {
    results.push(await classifyFile(filePath, extractionDir));
  }
  return results;
};

module.exports = { classifyAll, classifyFile, extractPackageName, TEST_FILE_PATTERN, TEST_FILENAME_PATTERN, isTestFilePath };
