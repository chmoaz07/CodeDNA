# CodeDNA System Architecture (`v3.1.0`)

CodeDNA is structured as a modular client–server monolith designed for transparent, locally hosted evaluation of JavaScript and TypeScript **MERN** and **MEAN** repositories.

## 1. High-Level Topology

```mermaid
flowchart LR
  UI["Evaluator & Admin SPA (React 18 + Vite 8)"] -->|"Bearer JWT"| API["Express 4 API Gateway (server/src/app.js)"]
  PUI["Isolated Participant Window (/participant.html)"] -->|"httpOnly codedna_viva cookie +\nX-CodeDNA-Viva: 1 + Origin check"| API
  API -->|"Worker Thread (env: {}, 192 MB heap)"| AST["Babel AST Analyzer + 19 Rules"]
  AST --> DB[("MongoDB 7 / Mongoose 8")]
  API --> VIVA["Viva Engine + Developer DNA Classifier"]
  VIVA --> DB
  VIVA -->|"Redacted public/synthetic only"| PROV["LLM Provider Adapters (Gemini / Groq / Local)"]
  API --> PDF["Puppeteer On-Demand A4 PDF Exporter"]
```

## 2. Logical Modules (`M1–M5`)

| Module | Key Source Locations | Responsibilities |
|---|---|---|
| **M1 — Identity & Governance** | `server/src/app.js`, `server/defense.cjs`, `controllers/auth.controller.js`, `middleware/auth.middleware.js`, `controllers/admin.controller.js` | Two authenticated staff roles (`evaluator`, `admin`), bcrypt cost-12 hashing, JWT RBAC, account lifecycle, and aggregate telemetry without private answers. |
| **M2 — Inert Intake & Static Analysis** | `routes/intelligence.routes.js`, `services/ProjectIntelligence/*`, `services/ProjectQuality/*` | Streaming `yauzl` ZIP validation, read-only public GitHub tarball fetch, `@babel/parser` worker isolation, UI–API–DB flow linking (incl. React Context, classic Redux thunks, Angular `HttpClient`), and 19 deterministic rules. |
| **M3 — Privacy-Gated LLM Reasoning** | `services/Reasoning/*`, `services/providers/{gemini,groq}.js`, `utils/modelPrivacy.js` | Secret redaction, fail-closed privacy classification (`PUBLIC_AUTHORIZED`, `SYNTHETIC_TEST`, `AUTHORIZED_EVALUATION`), JSON schema validation, evidence-ID checks, and overclaim blocking. |
| **M4 — Supervised Viva & Developer DNA** | `routes/v3Viva.routes.js`, `services/VivaV3/*`, `services/Diagnostic/profile.js` | Configurable 5–20Q plans (plus 5Q formative pathway), teacher-authored questions, expiring 16-char handoff codes, isolated `/participant.html` exam, EN/Roman Urdu capture, and contradiction-preserving rollup. |
| **M5 — Reporting & Historical Archive** | `routes/v3Reports.routes.js`, `services/Reports/*` | On-demand CSP-locked Puppeteer A4 PDFs with inline SVG bars (`HTTP 409 SNAPSHOT_MISMATCH` guard) and read-only RFC 8785 + Ed25519 verification for legacy `v3reportexports`. |

## 3. Data Persistence (MongoDB 7 — 8 Collections Total)

- **Active v3.1 collections (`5`):** `users`, `intelligencejobs`, `v3assessments`, `v3participantassessments`, `qualityapprovalrevisions`.
- **Historical read-only archive (`1`):** `v3reportexports` (legacy Ed25519-signed numerical reports preserved read-only).
- **Empty legacy v2 compatibility (`2`):** `auditreports`, `assessmentsessions`.
- Heavy and sensitive fields (`password`, `result`, `quality`, `sourceEvidence`, `handoffHash`, `sessionHash`, `reportHistory[]`) carry `select: false` projections. Diagnostic PDFs are streamed on demand and are **not** persisted in MongoDB.

## 4. Assessment Model
The active `v3.1.0` runtime uses **qualitative assessment** — **Project DNA** (five descriptive engineering areas) and **Developer DNA** (`DU-01..05` domains with mutually exclusive outcome counters summing strictly to `N`). Compulsory 50:50 numeric marking was retired prior to this release; historical numeric reports remain read-only inside `v3reportexports`.
