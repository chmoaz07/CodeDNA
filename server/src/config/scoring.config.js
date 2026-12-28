/**
 * scoring.config.js
 * Centralized ISO/IEC 5055:2021 code health weights and configurable evaluator rubric presets.
 */

module.exports = {
  version: 'v2.0.0-iso5055',

  iso5055: {
    standard: 'ISO/IEC 5055:2021',
    weights: {
      maintainability: 0.40, // Code Structure & Cleanliness
      reliability: 0.30,     // Crash & Error Safety
      security: 0.30         // Security Hygiene
    }
  },

  rubricPresets: {
    genai_viva: {
      id: 'genai_viva',
      label: 'GenAI-Era Viva Focus',
      codeHealthWeight: 0.30,
      vivaWeight: 0.70,
      citation: 'Recommended for AI-assisted development era (2024-2026 CS assessment literature)'
    },
    balanced_capstone: {
      id: 'balanced_capstone',
      label: 'Balanced FYP Capstone',
      codeHealthWeight: 0.50,
      vivaWeight: 0.50,
      citation: 'Standard balanced implementation & defense evaluation split'
    },
    code_heavy_audit: {
      id: 'code_heavy_audit',
      label: 'Engineering Audit Focus',
      codeHealthWeight: 0.60,
      vivaWeight: 0.40,
      citation: 'Code-first technical review split for hiring/engineering audits'
    }
  },

  evidenceConfidence: {
    penalties: {
      missingGitHistory: -15,
      missingViva: -45,
      missingTests: -10
    }
  },

  SOLO_LEVELS: {
    1: { level: 1, label: 'Pre-structural', minScore: 0, maxScore: 20, liveClickScore: 15, description: 'Cannot explain, guesses blindly, or gives generic unrelated AI buzzwords.' },
    2: { level: 2, label: 'Uni-structural', minScore: 21, maxScore: 45, liveClickScore: 35, description: 'Mentions one isolated file, library, or term without explaining how it works.' },
    3: { level: 3, label: 'Multi-structural', minScore: 46, maxScore: 70, liveClickScore: 60, description: 'Lists multiple files or steps correctly, but does not explain how they connect or why.' },
    4: { level: 4, label: 'Relational', minScore: 71, maxScore: 88, liveClickScore: 82, description: 'Clearly explains end-to-end flow, cause-and-effect, and how frontend, API, and database work together.' },
    5: { level: 5, label: 'Extended Abstract', minScore: 89, maxScore: 100, liveClickScore: 96, description: 'Demonstrates deep ownership — explains trade-offs, failure/edge cases, and accurately predicts "what-if" changes.' }
  },

  roleFit: {
    frontend: {
      architecture: 0.2,
      comprehension: 0.3,
      implementation: 0.5
    },
    backend: {
      architecture: 0.4,
      reliability: 0.3,
      security: 0.3
    },
    fullStack: {
      architecture: 0.3,
      maintainability: 0.2,
      implementation: 0.3,
      diagnosis: 0.2
    },
    testing: {
      testingAbility: 0.6,
      reliability: 0.4
    },
    security: {
      security: 0.7,
      architecture: 0.3
    }
  }
};
