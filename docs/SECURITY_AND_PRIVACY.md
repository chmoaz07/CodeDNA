# CodeDNA Security & Privacy Model

## 1. Implemented Defenses

| Threat Area | Safeguard |
|---|---|
| Untrusted Code Execution | Uploaded repositories and unit tests are never executed or `npm install`ed. Parsing runs inside an isolated Worker thread (`env: {}`, `192 MB` heap). |
| Archive Attacks (`Zip Slip`, Bombs) | `yauzl` validates compressed/uncompressed limits (`50 MiB`), entry count, traversal paths, symlinks, encrypted flags, path collisions, expansion ratios, and CRC-32 checksums before parsing. |
| SSRF on GitHub Intake | Canonical regex accepts only `https://github.com/owner/repo`, disables HTTP redirects (`redirect: manual`), enforces timeouts and byte caps. |
| Role Escalation & Ownership | Exactly two authenticated staff roles (`evaluator`, `admin`). Bcrypt cost-12 password hashing, JWT verification with live `isActive` check, `restrictTo(role)`, and `owner`-scoped database queries. |
| Participant Session Isolation | Expiring single-use 16-char handoff codes stored solely as SHA-256 hashes (`handoffHash`). Exchanged for `httpOnly; sameSite: strict` cookies scoped to `/api/v3/viva/session` with `Origin`, `Sec-Fetch-Site`, and `X-CodeDNA-Viva: 1` guards; zero workspace JWTs or future questions exposed. |
| Secret Leakage to Logs/LLMs | `.env*` values and secret literals are stripped before persistence, UI display, PDF export, or LLM calls. Winston logs and Express error middleware recursively redact credentials and sensitive headers. |
| PDF Export Injection | Puppeteer launches headless Chrome with strict CSP-locked HTML, inline SVG bars, and zero untrusted script execution. |
| Legacy Report Integrity | Historical numerical exports (`v3reportexports`) stay immutable and read-only, verifiable via RFC 8785 JCS + Ed25519 without exposing private `.keys/`. |

## 2. Three-Tier Privacy Classification

| Classification | Free-Tier Cloud LLM (`Gemini` / `Groq`) | Paid / ZDR or Loopback Local LLM | Consent |
|---|---|---|---|
| `SYNTHETIC_TEST` | Permitted (allowlisted demo fixtures) | Permitted | Explicit opt-in (`CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS=enabled` for answers) |
| `PUBLIC_AUTHORIZED` | Permitted (public AST facts & plan) | Permitted | Explicit public-repo confirmation at submission |
| `AUTHORIZED_EVALUATION` (private student work) | **Blocked fail-closed** | Permitted only with explicit opt-in (`CODEDNA_ALLOW_ORDINARY_AI=enabled`) | Intake authorization + participant consent per viva session |

## 3. Known Security Boundaries
- Temporary ZIP staging directories use restricted OS permissions (mode `0700`) and are deleted after parsing, but are **not encrypted at rest**.
- Local defense mode runs on loopback HTTP (`127.0.0.1`); institutional multi-user hosting requires TLS, separate subdomains, and disabled self-registration.
- Static security checks (`SEC-01..05`) surface observable patterns only and **cannot certify** an application as secure.
