/**
 * @file src/services/StructuralEngine/IAnalyzer.js
 * @description Interface contract for all Structural Engine analyzers.
 *
 * DESIGN DECISION: We implement the Strategy Pattern here. Every analyzer
 * (Cyclomatic Complexity, Nesting Depth, DRY, etc.) implements this interface.
 * The StructuralEngine orchestrator calls `analyze(ast, filePath)` on each
 * strategy without knowing the internal details of any specific algorithm.
 *
 * Benefits:
 *  - Open/Closed Principle: Add new analyzers without modifying the orchestrator.
 *  - Testability: Each analyzer is independently unit-testable.
 *  - Academic credibility: This is production-grade OOP design.
 *
 * JavaScript doesn't have native interfaces, so we simulate one with a base class
 * that throws on unimplemented methods. TypeScript would enforce this at compile time.
 */

class IAnalyzer {
  /**
   * @param {string} name - Human-readable name of the analyzer
   */
  constructor(name) {
    if (new.target === IAnalyzer) {
      throw new Error('IAnalyzer is an abstract class and cannot be instantiated directly.');
    }
    this.name = name;
  }

  /**
   * Run the analysis on a parsed AST.
   * @param {Object} ast - Babel-parsed AST of a single file
   * @param {string} filePath - Path to the file (for reporting)
   * @param {string} rawCode - Original source code (for LOC counting, snippet extraction)
   * @returns {Object} Analysis result — shape varies by analyzer but MUST include `analyzerName`
   */
  analyze(ast, filePath, rawCode) {
    throw new Error(`${this.name}: analyze() method must be implemented.`);
  }
}

module.exports = IAnalyzer;
