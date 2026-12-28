<div align="center">

# CodeDNA

### Intelligent Software Project & Developer Competency Assessment Platform

**Understand projects. Assess competencies. Empower evaluators.**

An evaluator-operated Final Year Project (FYP) workbench combining **inert AST static analysis**, **evidence-checked LLM assistance**, **isolated individual viva examinations**, and **explainable diagnostic PDF reporting** for JavaScript and TypeScript **MERN** and **MEAN** repositories.

![React 18](https://img.shields.io/badge/React-18.3-61DAFB?logo=react&logoColor=0A192F)
![Vite 8](https://img.shields.io/badge/Vite-8.1-646CFF?logo=vite&logoColor=white)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)
![Express 4](https://img.shields.io/badge/Express-4.22-000000?logo=express&logoColor=white)
![MongoDB 7](https://img.shields.io/badge/MongoDB-7-47A248?logo=mongodb&logoColor=white)
![Babel AST](https://img.shields.io/badge/AST-%40babel%2Fparser-F9DC3E?logo=babel&logoColor=black)
![Puppeteer](https://img.shields.io/badge/PDF-Puppeteer-40B5A4?logo=puppeteer&logoColor=white)
![Status](https://img.shields.io/badge/Release-v3.1.0%20(Local%20Prototype)-3746B7)

<br />

<img src="docs/images/landing-dna-helix.png" alt="CodeDNA landing page with interactive Three.js particle DNA helix" width="900" />

</div>

---

> **Academic Scope Notice:** CodeDNA is a locally hosted university Final Year Project prototype designed to **assist human evaluators** — it is **not** deployed publicly, does **not** issue official university marks, and is **not** a plagiarism detector, AI authorship detector, security certifier, or proprietary trained ML model.

---

## Project Overview

Evaluating undergraduate full-stack web projects during short demonstrations is hard. Working UI screens often hide swallowed errors, missing authorization middleware, unvalidated inputs, or tightly coupled code. At the same time, starter templates and AI coding assistants make polished screens easy to assemble without proving that each student understands the request flow, middleware, or database query behind a feature.

**CodeDNA separates two distinct questions:**

1. **Project DNA (What is in the codebase?)** — Inert Babel AST parsing reconstructs UI–API–DB flows and evaluates **19 deterministic engineering rules** across five descriptive areas (*Architecture & Integration*, *Code Maintainability*, *Reliability*, *Security Patterns*, and *Testing & Readiness*).
2. **Developer DNA (What does the individual student understand?)** — Each participant completes an isolated, project-grounded oral/written viva (**5–20 questions**, English or Roman Urdu) in a locked examination window, producing qualitative, **contradiction-preserving** competency profiles where human evaluators retain final authority.

Submitted project code is **never executed**, and repository dependencies are **never installed**.

---

## Core Features

### Inert Project Intake & Static Intelligence
- **ZIP archive upload** (up to 50 MiB) with streaming `yauzl` checks blocking path traversal, symlinks, encrypted entries, normalized path collisions, extreme expansion ratios, and CRC-32 mismatches.
- **Public GitHub repository intake** (`https://github.com/owner/repo`) using canonical URL validation, `redirect: manual`, timeouts, and byte caps — completely separate from LLM calls.
- **MERN & MEAN static analysis** across JavaScript, JSX, TypeScript, and TSX using `@babel/parser` inside an isolated worker (`env: {}`, 192 MB heap cap).
- **Cross-layer architecture extraction** tracing React (`fetch`/`axios`, Context helpers, classic React-Redux `connect()` thunks), Angular `HttpClient`, Express routers and middleware chains, and Mongoose queries — honestly tagged *Resolved*, *Partially Resolved*, or *Unresolved*.
- **19 deterministic engineering rules** (`ARC-01..03`, `MNT-01..03`, `REL-01..04`, `SEC-01..05`, `VER-01..04`) grouped into five descriptive **Project DNA** areas with read-only redacted Monaco source excerpts.

### Privacy-Gated LLM Reasoning & Viva Engine
- **Fail-closed privacy gate** stripping `.env*` secrets before any prompt is constructed. Free-tier external LLM calls (**Google Gemini** primary; **Groq** optional) run only for `PUBLIC_AUTHORIZED` and `SYNTHETIC_TEST` sources; private student work stays local or requires explicit paid/ZDR authorization plus consent.
- **Source-grounded project summaries** (*What this project does*) validated deterministically against real evidence IDs and disallowed overclaim checks (e.g., blocking unsupported `"in real time"` or `"log in securely"` phrasing).
- **Configurable 5–20 question vivas** (default `10`) across five competency domains (`DU-01..DU-05`), optional **teacher-authored questions**, and a separate non-standardized **5-question formative pathway** for partial snapshots or offline runs.
- **Isolated supervised participant window** (`/participant.html`) unlocked via an expiring single-use 16-character handoff code exchanged for a scoped `httpOnly; sameSite: strict` cookie (`/api/v3/viva/session`) with zero access to evaluator routes.
- **Semantic answer assessment** supporting **English and Roman Urdu**, explicit skips (zero invented study tips), verbatim quote matching, and **contradiction-preserving Developer DNA** (*Mixed understanding — misconception noted*; mutually exclusive counters summing strictly to `N`).

### Diagnostics, Governance & Reporting
- **On-demand A4 diagnostic PDFs** streamed via headless Chrome/Puppeteer using CSP-locked HTML and inline SVG coverage bars with strict `HTTP 409 SNAPSHOT_MISMATCH` binding (no diagnostic PDFs stored in MongoDB).
- **Read-only legacy verification** preserving historical Ed25519-signed reports (`v3reportexports`) verifiable against RFC 8785 canonical digests.
- **Two authenticated staff roles only** (`evaluator` and `admin`). Administrators manage staff accounts and inspect aggregate platform telemetry without accessing private student answers.

---

## Technology Stack

| Layer | Technologies (Verified from `package.json`) |
|---|---|
| **Frontend Workbench** | React `18.3.1`, React Router `7.18.1`, Vite `8.1.1`, Tailwind CSS `3.4.19`, Zustand `5.0.14`, Framer Motion, Lucide Icons |
| **Visualization & Code Viewer** | Three.js `0.168.0` (DNA particle helix), React Flow (`@xyflow/react` `12.11.2`) + dagre `0.8.5`, Monaco Editor `0.58.0` |
| **Backend & Security** | Node.js `24`, Express `4.22.3`, Helmet `7.1.0`, `express-rate-limit`, `bcryptjs`, JWT (`jsonwebtoken`), CORS, Winston |
| **Database** | MongoDB `7` (WiredTiger), Mongoose `8.4.3` |
| **Static Analysis & Intake** | `@babel/parser` `7.24.0`, `@babel/traverse` `7.23.2`, `yauzl` `3.4.0`, `multer` `2.2.0` |
| **LLM Integration (Optional)** | Google Gemini API (`@google/genai` `2.17.1`, `gemini-3.5-flash-lite`), optional Groq OpenAI-compatible API (`openai/gpt-oss-120b`), optional loopback local LLM |
| **PDF & Integrity** | Puppeteer `25.3.0` (headless Chrome), Node `crypto` (SHA-256, Ed25519), `canonicalize` `2.1.0` (RFC 8785 JCS) |
| **Testing** | Jest `29.7.0`, Supertest `7.2.2`, `mongodb-memory-server` `11.2.0` |

---

## System Architecture

```mermaid
flowchart LR
  subgraph Client["Local Browser (127.0.0.1:5181)"]
    UI["Evaluator & Admin SPA\n(React 18 + Vite 8)"]
    PUI["Isolated Participant Window\n(/participant.html)"]
  end

  subgraph Backend["Express 4 API Gateway (127.0.0.1:5011)"]
    MW["Helmet · CORS · Rate Limits\nJWT RBAC · Viva Cookie Guard"]
    AST["Inert Worker: @babel/parser\nFlow Linker + 19 Rules"]
    GATE["Secret Redaction &\nFail-Closed Privacy Gate"]
    VIVA["Viva Engine & Contradiction-\nPreserving Developer DNA"]
    PDF["Puppeteer A4 PDF Exporter\n(CSP-Locked HTML + Inline SVG)"]
  end

  DB[("MongoDB 7\n(127.0.0.1:27029)")]
  GH["Public GitHub\n(Read-Only HTTPS Tarball)"]
  LLM["External LLM API\n(Gemini Primary / Groq Opt.)"]

  UI -->|"Bearer JWT"| MW
  PUI -->|"httpOnly Cookie +\nX-CodeDNA-Viva: 1"| MW
  MW --> AST
  MW --> VIVA
  MW --> PDF
  AST --> DB
  VIVA --> DB
  MW -->|"Repo Intake Only"| GH
  VIVA --> GATE
  GATE -->|"Public/Synthetic\nRedacted Facts Only"| LLM
```

- **Local Trust Boundary:** All primary processing runs on loopback (`127.0.0.1`).
- **Two Separate Outbound Paths:** (1) read-only public GitHub tarball retrieval (zero LLM calls) and (2) redacted, privacy-gated external LLM inference for authorized public/synthetic inputs.
- **Snapshot Integrity:** Immutable SHA-256 `snapshotId` digests bind static analysis results, viva plans, and diagnostic PDFs together.

---

## Application Screenshots

All screenshots show **public GitHub repositories** or **synthetic demo records** with no personal credentials or private student data.

| Evaluator Overview Dashboard | Project Understanding (`Overview`) |
| :---: | :---: |
| <img src="docs/images/evaluator-dashboard.png" alt="Evaluator Overview Dashboard" width="440" /> | <img src="docs/images/project-overview-understanding.png" alt="Project Workspace Overview showing plain-English summary and provenance strip" width="440" /> |
| **Architecture Workflow Explorer** | **Project DNA (5 Engineering Areas)** |
| <img src="docs/images/architecture-explorer.png" alt="Interactive React Flow architecture workflow explorer" width="440" /> | <img src="docs/images/project-dna-quality.png" alt="Project DNA descriptive summary across five engineering areas" width="440" /> |
| **Developer DNA (Synthetic Demo Profile)** | **Global Reports Library** |
| <img src="docs/images/developer-dna-summary.png" alt="Tabbed Developer DNA competency profile preserving contradictions" width="440" /> | <img src="docs/images/reports-library.png" alt="Global Reports Library showing Project DNA, Developer DNA, and Historical signed tabs" width="440" /> |

---

## Repository Structure

```text
CodeDNA/
├── client/                  # React 18 + Vite 8 workbench & isolated /participant.html app
├── server/                  # Express 4 API, Babel AST engine, 19 rules, viva & PDF services
│   ├── src/                 # Modular M1–M5 backend services, routes, models, middleware & tests
│   ├── defense.cjs          # Isolated loopback launcher (provision / start / stop)
│   ├── .env.example         # Development environment template (placeholders only)
│   └── .env.defense.example # Isolated local defense profile template (placeholders only)
├── scripts/
│   ├── START_CODEDNA.bat    # Windows one-click launcher
│   └── STOP_CODEDNA.bat     # Windows clean shutdown script
├── docs/                    # Curated public technical documentation & README screenshots
│   ├── images/              # Sanitized application screenshots
│   └── evidence/demo-backup/codedna-synthetic-mern-demo.zip # Synthetic MERN demo fixture
├── .env.example             # Root environment variable overview (placeholders only)
├── .gitattributes
├── .gitignore
└── README.md
```

---

## Installation and Local Setup

### Prerequisites
- **Node.js** `24.x` (with `npm`)
- **MongoDB Community Server** (`mongod` `7.x`)
- **Google Chrome** (or Puppeteer-bundled Chromium) for on-demand A4 PDF export
- *(Optional)* A **Google Gemini** or **Groq** API key — **not required** for offline static analysis, 19-rule inspection, 5Q local formative vivas, or manual evaluator review.

### 1. Clone and Install Dependencies
```bash
git clone https://github.com/chmoaz07/CodeDNA.git
cd CodeDNA
npm ci --prefix server
npm ci --prefix client
```
> On Windows PowerShell with script execution restricted, use `npm.cmd ci --prefix server` and `npm.cmd ci --prefix client`.  
> If reusing an existing Chrome binary, set `PUPPETEER_SKIP_DOWNLOAD=true` during install and configure `PUPPETEER_EXECUTABLE_PATH` in your local environment file.

### 2. Start Isolated Local MongoDB (Separate Terminal)

**Windows (PowerShell):**
```powershell
$mongoDir = Join-Path $env:LOCALAPPDATA 'CodeDNA\defense\mongo'
New-Item -ItemType Directory -Force -Path $mongoDir | Out-Null
mongod --bind_ip 127.0.0.1 --port 27029 --dbpath $mongoDir
```

**macOS / Linux (Bash):**
```bash
mkdir -p "$HOME/.local/share/codedna/mongo"
mongod --bind_ip 127.0.0.1 --port 27029 --dbpath "$HOME/.local/share/codedna/mongo"
```

### 3. Configure Environment Variables (Outside Git)
Copy `server/.env.defense.example` to a private file **outside** the repository (for example, `defense.env`), then fill in:
- `PORT=5011`
- `CLIENT_URL=http://127.0.0.1:5181`
- `CODEDNA_VIVA_PARTICIPANT_ORIGIN=http://127.0.0.1:5181`
- `MONGO_URI=mongodb://127.0.0.1:27029/codedna_defense` *(database name must start with `codedna_defense`)*
- `JWT_SECRET=` *(random string, minimum 32 bytes)*
- `CODEDNA_REPORT_KEY_DIR=` *(external writable folder for Ed25519 legacy verification keys)*
- Leave `CODEDNA_REASONING_GEMINI=disabled` and `CODEDNA_REASONING_GROQ=disabled` for default offline mode — or enable explicitly with your own key for authorized public/synthetic projects.

### 4. Provision Staff Accounts (First Run) & Launch

**Windows (PowerShell):**
```powershell
$env:CODEDNA_DEFENSE_CONFIG = Join-Path $env:LOCALAPPDATA 'CodeDNA\defense\defense.env'
node server/defense.cjs provision   # Prints one-time generated passwords for evaluator & admin
node server/defense.cjs start --no-open
```

**macOS / Linux (Bash):**
```bash
export CODEDNA_DEFENSE_CONFIG="$HOME/.config/codedna/defense.env"
node server/defense.cjs provision
node server/defense.cjs start --no-open
```

- **Web App:** `http://127.0.0.1:5181/login`
- **API Health:** `http://127.0.0.1:5181/api/health` (`"version": "3.1.0"`)
- **Readiness:** `http://127.0.0.1:5181/api/ready` (`"ready": true, "profile": "defense"`)
- **Stop cleanly:** `node server/defense.cjs stop` (or run `scripts\STOP_CODEDNA.bat` on Windows).

See [`docs/DEVELOPMENT_GUIDE.md`](docs/DEVELOPMENT_GUIDE.md) for troubleshooting and synthetic demo generation.

---

## Testing & Verification

```bash
# Backend Jest suite (uses ephemeral MongoMemoryServer — zero live API calls)
npm test --prefix server -- --runInBand

# Bundled MERN benchmark fixture tests (2 suites / 6 tests)
cd server && npx jest --testPathPattern="src/tests/fixtures/.*\.test\.js$" --runInBand

# Frontend production build (Vite)
npm run build --prefix client
```

- **Canonical frozen release (`b76f702`):** `50/50` maintained Jest suites (`356/356` tests PASS, `53.876 s`), `2/2` benchmark fixture suites (`6/6` tests PASS, `0.549 s`), Vite `8.4.1` build (`2.23 s`).
- **Clean public-release verification:** `npm ci` + Vite `8.4.1` build (`2.59 s`), `48/48` fully standalone suites (`335/335`), `2/2` partial suites (`19/21` — only `2` tests requiring private excluded files skipped), and `2/2` fixture suites (`6/6`) = **`360/362` standalone tests PASS**. Details in [`docs/TESTING_AND_VERIFICATION.md`](docs/TESTING_AND_VERIFICATION.md).

---

## Hybrid AI & Assessment Honesty

| Component | Powered By | Role |
|---|---|---|
| Parsing, Flow Linking, 19 Rules, Validation, Accounting, PDF Guard | **Deterministic Code** (`@babel/parser`, Express, MongoDB) | Mechanical accuracy, privacy checks, evidence IDs, and snapshot parity |
| Plain-English Summaries, Viva Drafting, Semantic Feedback | **External LLM API** (optional: Gemini / Groq / loopback local) | Natural-language reasoning over redacted public/synthetic evidence only |
| Final Academic Decisions & Official Marks | **Human Evaluator** | Explicit approval, override, and official university grading |

**Explicit Non-Goals:** CodeDNA does **not** detect plagiarism, prove personal authorship, detect AI-written code, certify application security, run uploaded code, or replace human teachers. Earlier experimental CLI providers and compulsory 50:50 numeric marking were retired before the `v3.1` freeze in favor of qualitative **Project DNA** and **Developer DNA** profiles.

---

## Documentation

- [`docs/README.md`](docs/README.md) — Curated documentation index
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Modular architecture, routes & data models
- [`docs/DEVELOPMENT_GUIDE.md`](docs/DEVELOPMENT_GUIDE.md) — Setup, synthetic demos & troubleshooting
- [`docs/LOCAL_DEPLOYMENT.md`](docs/LOCAL_DEPLOYMENT.md) — Environment modes & local runtime lifecycle
- [`docs/AI_AND_STATIC_ANALYSIS.md`](docs/AI_AND_STATIC_ANALYSIS.md) — Hybrid AST + LLM methodology
- [`docs/SECURITY_AND_PRIVACY.md`](docs/SECURITY_AND_PRIVACY.md) — Inertness, privacy tiers & threat controls
- [`docs/CAPABILITIES_AND_LIMITATIONS.md`](docs/CAPABILITIES_AND_LIMITATIONS.md) — Current features & honest limits
- [`docs/TESTING_AND_VERIFICATION.md`](docs/TESTING_AND_VERIFICATION.md) — Verification results & suite boundaries
- [`docs/USER_WORKFLOW.md`](docs/USER_WORKFLOW.md) — Evaluator, Participant & Admin workflows

---

## Academic Context & Attribution

Developed as a Final Year Project (BS Computer Science, Session 2023–2027) at **COMSATS University Islamabad, Vehari Campus** — Author: **Moaz Saeed (`@chmoaz07`)**.  
Third-party packages retain their respective open-source licenses (`package.json` / `package-lock.json`). *No repository-wide open-source license has been granted yet; please contact the repository owner regarding reuse.*
