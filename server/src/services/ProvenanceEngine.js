/**
 * @file src/services/ProvenanceEngine.js
 * @description Analyzes repository history, maps authorship, and provides evidence confidence.
 */
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const util = require('util');
const logger = require('../utils/logger');

const execFileAsync = util.promisify(execFile);

class ProvenanceEngine {
  constructor() {}

  /**
   * Validates if a given URL is a supported Git provider.
   * @param {string} urlStr
   * @returns {boolean}
   */
  isValidGitUrl(urlStr) {
    return typeof urlStr === 'string' && urlStr === urlStr.trim() &&
      /^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/i.test(urlStr) &&
      !urlStr.endsWith('.');
  }

  /**
   * Clones a repository securely into a target directory.
   * Uses --depth 100 to get recent history without unbounded cloning.
   * @param {string} gitUrl 
   * @param {string} targetDir 
   */
  async cloneRepository(gitUrl, targetDir) {
    if (!this.isValidGitUrl(gitUrl)) {
      throw new Error('Invalid or unsupported Git URL provided.');
    }

    logger.info('[ProvenanceEngine] Cloning approved GitHub repository.');
    const env = {};
    for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP']) {
      if (process.env[name]) env[name] = process.env[name];
    }
    const emptyConfig = process.platform === 'win32' ? 'NUL' : '/dev/null';
    Object.assign(env, {
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: emptyConfig,
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: 'https',
    });
    try {
      await execFileAsync('git', [
        '-c', 'http.followRedirects=false', '-c', 'credential.helper=',
        'clone', '--depth', '100', '--no-tags', '--single-branch', '--',
        gitUrl, targetDir
      ], { env, timeout: 120000, windowsHide: true });
    } catch {
      throw new Error('The GitHub repository could not be cloned. Use the current public repository URL.');
    }
  }

  /**
   * Analyzes provenance of a cloned repository.
   * @param {string} targetDir 
   * @param {string} userEmail The authenticated user's email for identity matching.
   * @returns {Object} Provenance metadata
   */
  async analyzeProvenance(targetDir, userEmail) {
    const provenance = {
      sourceType: 'git',
      repositoryUrl: null,
      branch: null,
      headCommit: null,
      commitCount: 0,
      activeDevelopmentDays: 0,
      authorship: [],
      evidenceConfidence: {
        score: 0,
        explanation: '',
        status: 'Repository History Observed'
      }
    };

    try {
      // 1. Get Repo URL
      const { stdout: urlOut } = await execFileAsync('git', ['config', '--get', 'remote.origin.url'], { cwd: targetDir });
      provenance.repositoryUrl = urlOut.trim();

      // 2. Get Branch
      const { stdout: branchOut } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: targetDir });
      provenance.branch = branchOut.trim();

      // 3. Get HEAD commit
      const { stdout: headOut } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: targetDir });
      provenance.headCommit = headOut.trim();

      // 4. Get Commit count
      const { stdout: countOut } = await execFileAsync('git', ['rev-list', '--count', 'HEAD'], { cwd: targetDir });
      provenance.commitCount = parseInt(countOut.trim(), 10) || 0;

      // 5. Active development period
      const { stdout: datesOut } = await execFileAsync('git', ['log', '--format=%at'], { cwd: targetDir });
      const timestamps = datesOut.trim().split('\n').filter(Boolean).map(t => parseInt(t, 10));
      if (timestamps.length > 1) {
        const oldest = Math.min(...timestamps);
        const newest = Math.max(...timestamps);
        provenance.activeDevelopmentDays = Math.ceil((newest - oldest) / (60 * 60 * 24));
      }

      // 6. Authorship and churn (git shortlog -sn --email)
      const { stdout: authorOut } = await execFileAsync('git', ['log', '--format=%aN\t%aE'], { cwd: targetDir });
      const commits = authorOut.trim().split('\n').filter(Boolean);
      
      const authorMap = new Map();
      let matchFound = false;

      for (const line of commits) {
        const [name, email] = line.split('\t');
        const key = email.toLowerCase();
        
        if (!authorMap.has(key)) {
          const isVerified = (key === userEmail?.toLowerCase());
          if (isVerified) matchFound = true;
          
          authorMap.set(key, {
            author: name,
            email: key,
            commitCount: 0,
            additions: 0,
            deletions: 0,
            isVerified
          });
        }
        authorMap.get(key).commitCount++;
      }

      // Prefix author lines explicitly so filenames containing '@' (e.g. '@types/', 'logo@2x.png') never misattribute churn
      const { stdout: numstatOut } = await execFileAsync('git', ['log', '--format=CODEDNA_AUTHOR:%aE', '--numstat'], { cwd: targetDir });

      let currentAuthorEmail = null;
      for (const rawLine of numstatOut.trim().split('\n')) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('CODEDNA_AUTHOR:')) {
          currentAuthorEmail = line.slice('CODEDNA_AUTHOR:'.length).trim().toLowerCase();
        } else {
          const parts = rawLine.split('\t');
          if (parts.length >= 2 && currentAuthorEmail && authorMap.has(currentAuthorEmail)) {
            const authorData = authorMap.get(currentAuthorEmail);
            authorData.additions += parseInt(parts[0], 10) || 0;
            authorData.deletions += parseInt(parts[1], 10) || 0;
          }
        }
      }

      provenance.authorship = Array.from(authorMap.values());

      // 7. Evidence Confidence
      if (matchFound) {
        provenance.evidenceConfidence.status = 'Provider Identity Matched';
        provenance.evidenceConfidence.score = 80;
        provenance.evidenceConfidence.explanation = `Git metadata was observed and candidate email (${userEmail}) matched the commit history. Note: Git email can be spoofed; consider this strong but not cryptographic proof.`;
      } else {
        provenance.evidenceConfidence.status = 'Repository History Observed';
        provenance.evidenceConfidence.score = 30;
        provenance.evidenceConfidence.explanation = userEmail
          ? `Git metadata was observed, but the candidate email (${userEmail}) did not match any commit emails. Identity remains unverified.`
          : 'Git repository commit history verified; enter candidate Git email at upload for automatic author-email matching.';
      }

      if (provenance.commitCount < 3) {
        provenance.evidenceConfidence.score = Math.max(10, provenance.evidenceConfidence.score - 40);
        provenance.evidenceConfidence.explanation += " History is suspiciously short (<3 commits).";
      }
      
      // If we had OAuth mapping to commits (e.g. verified commit signature), we would set to "Candidate Authorship Verified".
      // But we don't have OAuth configured in this env yet, so we leave it at matched.

    } catch (err) {
      logger.error(`[ProvenanceEngine] Failed to analyze git repository: ${err.message}`);
      provenance.evidenceConfidence.status = 'No History';
      provenance.evidenceConfidence.explanation = `Failed to read git repository: ${err.message}`;
    }

    return provenance;
  }
}

module.exports = new ProvenanceEngine();
