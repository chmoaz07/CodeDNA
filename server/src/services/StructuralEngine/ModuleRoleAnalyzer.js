/**
 * @file src/services/StructuralEngine/ModuleRoleAnalyzer.js
 * @description Analyzes AST to determine specific modular responsibilities
 * like React Components, Angular Services, Express Routes, Mongoose Models, etc.
 */

const IAnalyzer = require('./IAnalyzer');
const traverse = require('@babel/traverse').default;

class ModuleRoleAnalyzer extends IAnalyzer {
  constructor() {
    super('ModuleRoleAnalyzer');
  }

  analyze(ast, filePath, rawCode) {
    const roles = new Set();
    const metrics = {
      jsxElementsCount: 0,
      apiCallsCount: 0,
      stateHooksCount: 0,
      routeDefinitionsCount: 0,
      dbQueriesCount: 0,
    };
    
    traverse(ast, {
      JSXElement() {
        metrics.jsxElementsCount++;
        roles.add('react_component');
      },
      Decorator(path) {
        if (path.node.expression?.type === 'CallExpression') {
          const name = path.node.expression.callee.name;
          if (name === 'Component') roles.add('angular_component');
          if (name === 'Injectable') roles.add('angular_service');
          if (name === 'NgModule') roles.add('angular_module');
        }
      },
      CallExpression(path) {
        const callee = path.node.callee;
        
        // API Calls (fetch, axios)
        if (callee.type === 'Identifier' && callee.name === 'fetch') {
          metrics.apiCallsCount++;
          roles.add('api_client');
        }
        if (callee.type === 'MemberExpression' && callee.object?.name === 'axios') {
          metrics.apiCallsCount++;
          roles.add('api_client');
        }

        // React Hooks (useState, useReducer)
        if (callee.type === 'Identifier' && (callee.name === 'useState' || callee.name === 'useReducer')) {
          metrics.stateHooksCount++;
          roles.add('state_management');
        }

        // Express Routes
        if (callee.type === 'MemberExpression') {
          const objName = callee.object?.name || '';
          const propName = callee.property?.name || '';
          if (['get', 'post', 'put', 'delete', 'patch', 'use'].includes(propName) && 
              (objName === 'app' || objName === 'router' || objName === 'Router')) {
            metrics.routeDefinitionsCount++;
            roles.add('api_route');
          }
          
          // Mongoose Queries
          if (['find', 'findOne', 'findById', 'create', 'update', 'deleteMany', 'aggregate'].includes(propName)) {
            metrics.dbQueriesCount++;
            roles.add('database_access');
          }
        }
      }
    });

    const detectedRoles = Array.from(roles);
    if (detectedRoles.length === 0) {
      detectedRoles.push('utility');
    }

    return {
      analyzerName: this.name,
      roles: detectedRoles,
      metrics,
      violations: [] // Could add specific violations later (e.g. state management in an API route)
    };
  }
}

module.exports = ModuleRoleAnalyzer;
