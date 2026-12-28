const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const ProvenanceEngine = require('../services/ProvenanceEngine');

describe('ProvenanceEngine (Phase 4)', () => {
  let tempDir;

  const removeDirForce = (targetDir) => {
    if (!targetDir || !fs.existsSync(targetDir)) return;
    try {
      fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (err) {
      if (process.platform === 'win32') {
        execSync(`cmd /c rmdir /s /q "${targetDir}"`, { stdio: 'ignore' });
      } else {
        throw err;
      }
    }
  };

  beforeAll(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codedna-prov-'));

    // Initialize deterministic Git repo
    execSync('git init', { cwd: tempDir });
    execSync('git config user.email "test@example.com"', { cwd: tempDir });
    execSync('git config user.name "Test User"', { cwd: tempDir });
    execSync('git remote add origin https://github.com/test/repo.git', { cwd: tempDir });

    // Create a commit
    fs.writeFileSync(path.join(tempDir, 'test.js'), 'console.log("hello");');
    execSync('git add test.js', { cwd: tempDir });
    execSync('git commit -m "Initial commit"', { cwd: tempDir });
  });

  afterAll(() => {
    removeDirForce(tempDir);
  });

  it('should only accept HTTPS GitHub repository URLs', () => {
    expect(ProvenanceEngine.isValidGitUrl('https://github.com/user/repo.git')).toBe(true);
    expect(ProvenanceEngine.isValidGitUrl('https://gitlab.com/user/repo')).toBe(false);
    expect(ProvenanceEngine.isValidGitUrl('https://bitbucket.org/user/repo.git')).toBe(false);
    
    // SSRF and malicious URL prevention
    expect(ProvenanceEngine.isValidGitUrl('http://github.com/user/repo.git')).toBe(false); // No HTTP
    expect(ProvenanceEngine.isValidGitUrl('https://evil.com/user/repo.git')).toBe(false); // Not allowed
    expect(ProvenanceEngine.isValidGitUrl('https://github.com/user/repo; rm -rf /')).toBe(false); // Command injection
  });

  it('should analyze provenance correctly for a local fixture', async () => {
    const userEmail = 'test@example.com';
    const result = await ProvenanceEngine.analyzeProvenance(tempDir, userEmail);
    
    expect(result.sourceType).toBe('git');
    expect(result.repositoryUrl).toBe('https://github.com/test/repo.git');
    expect(result.commitCount).toBe(1);
    expect(result.authorship.length).toBe(1);
    expect(result.authorship[0].email).toBe('test@example.com');
    expect(result.authorship[0].isVerified).toBe(true); // Matches authenticated user

    expect(result.evidenceConfidence.status).toBe('Provider Identity Matched');
  });

  it('should flag unverified authorship if emails do not match', async () => {
    const userEmail = 'other@example.com';
    const result = await ProvenanceEngine.analyzeProvenance(tempDir, userEmail);
    
    expect(result.authorship[0].isVerified).toBe(false);
    expect(result.evidenceConfidence.status).toBe('Repository History Observed');
  });
});
