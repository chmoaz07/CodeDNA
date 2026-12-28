/**
 * src/services/StructuralEngine/ArtifactForensics.js
 * Analyzes static codebase files for non-semantic "crime scene" clues.
 * Performs ZIP timestamp clustering, package.json audit, styling consistency checks, and orphan identification.
 */
const fs = require('fs')
const path = require('path')
const AdmZip = require('adm-zip')
const { stripSourceExtension, resolveProjectRelative } = require('../../utils/pathSanitizer')
const { isTestFilePath } = require('../IntakeEngine/Tier1.LexicalClassifier')

class ArtifactForensics {
  /**
   * Run all snapshot diagnostics.
   * @param {string} extractionDir Path to extracted codebase
   * @param {string} uploadedFilePath Path to original zip file
   * @param {Array} fileAnalyses Extracted file data from StructuralEngine
   */
  runDiagnostics(extractionDir, uploadedFilePath, fileAnalyses, declaredDepsFromDb = null) {
    const timestampClustering = this._auditZipTimestamps(uploadedFilePath)
    const dependencyAudit = this._auditDependencies(extractionDir, fileAnalyses, declaredDepsFromDb)
    const styleInconsistencies = this._auditStyleInconsistencies(fileAnalyses)
    const orphanedFiles = this._auditOrphanFiles(fileAnalyses)

    // Calculate overall anomaly score (average of non-zero indicators)
    const scores = [
      timestampClustering.anomalyScore,
      dependencyAudit.anomalyScore,
      styleInconsistencies.anomalyScore,
      orphanedFiles.length > 0 ? 50 : 0
    ]
    const overallAnomalyScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)

    return {
      timestampClustering,
      dependencyAudit,
      styleInconsistencies,
      orphanedFiles,
      overallAnomalyScore
    }
  }

  // ── 1. ZIP entry timestamp clustering detector ──────────────────────────────
  _auditZipTimestamps(uploadedFilePath) {
    if (!uploadedFilePath || !fs.existsSync(uploadedFilePath)) {
      return { isAnomaly: false, anomalyScore: 0, details: 'ZIP archive not found.' }
    }

    try {
      const zip = new AdmZip(uploadedFilePath)
      const entries = zip.getEntries()

      const jsEntries = entries.filter(
        (e) => !e.isDirectory && (e.entryName.endsWith('.js') || e.entryName.endsWith('.mjs'))
      )

      if (jsEntries.length === 0) {
        return { isAnomaly: false, anomalyScore: 0, details: 'No source files found in ZIP.' }
      }

      const timestamps = jsEntries.map((e) => e.header.time ? new Date(e.time).getTime() : 0).filter(t => t > 0)
      if (timestamps.length < 3) {
        return { isAnomaly: false, anomalyScore: 0, details: 'Too few source files to analyze timestamps.' }
      }

      timestamps.sort((a, b) => a - b)
      const spanMs = timestamps[timestamps.length - 1] - timestamps[0]
      const spanMinutes = spanMs / (1000 * 60)

      let isAnomaly = false;
      let anomalyScore = 0;
      let details = 'File modification times are organically spread over time.'

      if (spanMinutes < 5) {
        isAnomaly = true
        anomalyScore = 90
        details = `All files (${jsEntries.length} modules) have identical or highly clustered modification timestamps within a 5-minute window. This is typical of a download, checkout, or bulk extraction.`
      } else {
        // Detect sliding clusters (files modified within 2 mins of each other)
        let maxClusterSize = 0
        for (let i = 0; i < timestamps.length; i++) {
          let count = 0
          for (let j = i; j < timestamps.length; j++) {
            if (timestamps[j] - timestamps[i] <= 120000) {
              count++
            } else {
              break
            }
          }
          if (count > maxClusterSize) maxClusterSize = count
        }

        const clusterRatio = maxClusterSize / timestamps.length
        if (clusterRatio >= 0.70) {
          isAnomaly = true
          anomalyScore = Math.round(clusterRatio * 85)
          details = `${Math.round(clusterRatio * 100)}% of project files were modified within 2 minutes of each other, indicating a bulk copy-paste insertion.`
        }
      }

      return {
        isAnomaly,
        anomalyScore,
        details,
        spanMinutes: parseFloat(spanMinutes.toFixed(2))
      }

    } catch (err) {
      console.warn(`[ArtifactForensics] ZIP timestamp audit failed: ${err.message}`)
      return { isAnomaly: false, anomalyScore: 0, details: `Audit error: ${err.message}` }
    }
  }

  _auditDependencies(extractionDir, fileAnalyses, declaredDepsFromDb = null) {
    let dependencies = [];

    if (declaredDepsFromDb && Array.isArray(declaredDepsFromDb)) {
      dependencies = declaredDepsFromDb;
    } else {
      if (!extractionDir) {
        return { unusedDependencies: [], anomalyScore: 0, details: 'No package.json source found.' }
      }
      const packageJsonPath = path.join(extractionDir, 'package.json')
      if (!fs.existsSync(packageJsonPath)) {
        return { unusedDependencies: [], anomalyScore: 0, details: 'No package.json file found.' }
      }
      try {
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
        dependencies = Object.keys(pkg.dependencies || {})
      } catch (err) {
        return { unusedDependencies: [], anomalyScore: 0, details: `Audit error: ${err.message}` }
      }
    }

    if (dependencies.length === 0) {
      return { unusedDependencies: [], anomalyScore: 0, details: 'No declared dependencies found.' }
    }

    const importedPackages = new Set()
    fileAnalyses.forEach((fa) => {
      if (fa.imports && Array.isArray(fa.imports)) {
        fa.imports.forEach((imp) => {
          if (imp && !imp.startsWith('.')) {
            const parts = imp.split('/')
            const packageName = imp.startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
            importedPackages.add(packageName)
          }
        })
      }
    })

    const ignoreList = new Set(['dotenv', 'nodemon', 'cross-env', 'ts-node', 'typescript', 'pm2', 'rimraf'])
    const unusedDependencies = dependencies.filter(
      (dep) => !importedPackages.has(dep) && !ignoreList.has(dep)
    )

    const ratio = unusedDependencies.length / dependencies.length
    const anomalyScore = Math.round(ratio * 100)

    return {
      unusedDependencies,
      anomalyScore,
      details: unusedDependencies.length > 0 
        ? `Found ${unusedDependencies.length} declared packages that are never imported inside application code.`
        : 'All declared dependencies are used.'
    }
  }

  // ── 3. File style inconsistencies ──────────────────────────────────────────
  _auditStyleInconsistencies(fileAnalyses) {
    const quoteCounts = { single: 0, double: 0 }
    const indentCounts = { tab: 0, space: 0 }
    const namingCounts = { camel: 0, snake: 0 }

    fileAnalyses.forEach((fa) => {
      if (fa.functions && Array.isArray(fa.functions)) {
        fa.functions.forEach((f) => {
          if (f.quoteStyle && f.quoteStyle !== 'neutral') quoteCounts[f.quoteStyle]++
          indentCounts[f.hasTabIndent ? 'tab' : 'space']++
          if (f.namingStyle) namingCounts[f.namingStyle]++
        })
      }
    })

    const domQuote = quoteCounts.single >= quoteCounts.double ? 'single' : 'double'
    const domIndent = indentCounts.tab >= indentCounts.space ? 'tab' : 'space'
    const domNaming = namingCounts.camel >= namingCounts.snake ? 'camel' : 'snake'

    let quoteMismatch = 0
    let indentMismatch = 0
    let namingMismatch = 0
    let filesWithFunctions = 0

    fileAnalyses.forEach((fa) => {
      if (fa.functions && fa.functions.length > 0) {
        filesWithFunctions++
        const fileQuotes = { single: 0, double: 0 }
        let fileTabs = 0
        let fileSpaces = 0
        const fileNaming = { camel: 0, snake: 0 }

        fa.functions.forEach((f) => {
          if (f.quoteStyle && f.quoteStyle !== 'neutral') fileQuotes[f.quoteStyle]++
          if (f.hasTabIndent) fileTabs++; else fileSpaces++
          if (f.namingStyle) fileNaming[f.namingStyle]++
        })

        const fileDomQuote = fileQuotes.single >= fileQuotes.double ? 'single' : 'double'
        const fileDomIndent = fileTabs >= fileSpaces ? 'tab' : 'space'
        const fileDomNaming = fileNaming.camel >= fileNaming.snake ? 'camel' : 'snake'

        if (fileDomQuote !== domQuote) quoteMismatch++
        if (fileDomIndent !== domIndent) indentMismatch++
        if (fileDomNaming !== domNaming) namingMismatch++
      }
    })

    const quoteMismatchRatio = filesWithFunctions > 0 ? (quoteMismatch / filesWithFunctions) : 0
    const indentMismatchRatio = filesWithFunctions > 0 ? (indentMismatch / filesWithFunctions) : 0
    const namingMismatchRatio = filesWithFunctions > 0 ? (namingMismatch / filesWithFunctions) : 0

    const score = Math.round(((quoteMismatchRatio + indentMismatchRatio + namingMismatchRatio) / 3) * 100)

    return {
      anomalyScore: score,
      quoteMismatchCount: quoteMismatch,
      indentMismatchCount: indentMismatch,
      namingMismatchCount: namingMismatch,
      details: score > 20
        ? `Stylistic styling shifts detected. ${quoteMismatch} files use mismatched quotes, and ${indentMismatch} files use mismatched indent styles.`
        : 'Stylistic consistency is high.'
    }
  }

  // ── 4. Orphaned files scanner ──────────────────────────────────────────────
  _auditOrphanFiles(fileAnalyses) {
    const importedPaths = new Set();
    const ENTRY_POINTS = new Set([
      'server.js',
      'app.js',
      'app.ts',
      'index.js',
      'main.js',
      'main.ts',
      'main.jsx',
      'main.tsx',
      'index.jsx',
      'index.tsx',
      'seeder.js',
      'seed.js',
    ]);
    const CONFIG_WHITELIST = new Set([
      'readme.md',
      'license',
      'yarn.lock',
      'package-lock.json',
      '.gitignore',
      'nodemon.json',
      'vite.config.js',
      'tailwind.config.js',
      'postcss.config.js',
      'jest.config.js',
      'eslint.config.js',
      'eslint.config.mjs',
      'env.js',
      'setuptests.js',
      'reportwebvitals.js',
    ]);

    fileAnalyses.forEach((fa) => {
      if (fa.imports && Array.isArray(fa.imports)) {
        fa.imports.forEach((imp) => {
          if (imp && imp.startsWith('.')) {
            const resolved = resolveProjectRelative(fa.filePath, imp).toLowerCase();
            if (resolved) {
              importedPaths.add(resolved);
              importedPaths.add(`${resolved}/index`);
            }
          }
        });
      }
    });

    const orphaned = [];
    fileAnalyses.forEach((fa) => {
      const normalizedPath = String(fa.filePath || '').replace(/\\/g, '/');
      if (isTestFilePath(normalizedPath)) return;

      const filename = path.posix.basename(normalizedPath);
      const lowerFilename = filename.toLowerCase();
      const isEntryPoint = ENTRY_POINTS.has(lowerFilename);
      const isWhitelisted = CONFIG_WHITELIST.has(lowerFilename);
      const normalizedTarget = stripSourceExtension(normalizedPath).toLowerCase();

      if (!isEntryPoint && !isWhitelisted && !importedPaths.has(normalizedTarget)) {
        orphaned.push(filename);
      }
    });

    return orphaned;
  }
}

module.exports = ArtifactForensics
