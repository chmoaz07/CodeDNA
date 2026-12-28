# Hybrid Static Analysis & Privacy-Gated LLM Methodology

CodeDNA separates **deterministic static computation** from **bounded LLM natural-language assistance**, keeping **human evaluators** in control of official decisions.

## 1. Inert Static Analysis Pipeline (`@babel/parser`)
1. **Safe Archive / Repo Intake:** ZIP archives (`<= 50 MiB`, `yauzl` streaming checks) or canonical public GitHub tarballs (`redirect: manual`, zero LLM calls).
2. **AST Parsing:** Zero-environment Worker thread (`env: {}`, `192 MB` heap cap) parses JavaScript, JSX, TypeScript, and TSX files — never executing submitted code or installing `node_modules`.
3. **Cross-Layer Workflow Linking:** Connects React (`fetch`/`axios`, Context helpers, classic React-Redux `connect()` thunks), Angular `HttpClient`, Express routes/middleware, and Mongoose queries. Each flow is honestly tagged *Resolved*, *Partially Resolved*, or *Unresolved*.
4. **19 Deterministic Engineering Rules (Project DNA):**
   - **Architecture & Integration (`ARC-01..03`):** import cycles (SCC), UI–API–DB flow links, multi-role files.
   - **Code Maintainability (`MNT-01..03`):** bounded cyclomatic complexity, nesting depth, AST structural clones.
   - **Reliability (`REL-01..04`):** async error forwarding, catch handling, input validation checks.
   - **Security Patterns (`SEC-01..05`):** redacted secret patterns, auth/role checks, raw DB input predicates.
   - **Testing & Readiness (`VER-01..04`):** static test file counts, setup docs, environment key names.
5. **Snapshot Sealing:** An immutable SHA-256 `snapshotId` binds analysis findings, viva plans, and PDF exports together.

## 2. Privacy-Gated LLM Orchestration
- **Active Adapters:** Google Gemini (`providers/gemini.js`, default `gemini-3.5-flash-lite`), optional Groq (`providers/groq.js`, `openai/gpt-oss-120b`), and optional loopback OpenAI-compatible local LLM (`127.0.0.1` / `localhost` only).
- **Deterministic Validation Gate:** Every LLM response passes JSON schema checks, allowlisted real evidence-ID verification, unique question-stem checks, difficulty-balance checks, and overclaim blocking (rejecting unsupported phrasing like `"in real time"` or `"log in securely"`).
- **Fail-Closed Fallbacks:** Unauthorized, rate-limited (`429`), timed-out, or invalid LLM outputs revert cleanly to deterministic static explanations or a 5-question non-standardized formative pathway — never displaying a fake AI badge.

## 3. Contradiction-Preserving Developer DNA
- Configurable **5–20 questions** (default `10`) across five domains: `DU-01` Project Understanding, `DU-02` Architecture & Technologies, `DU-03` Functional Workflow, `DU-04` Implementation Understanding, and `DU-05` Problem-Solving & Modification.
- Accepts **English** and **Roman Urdu** answers plus explicit skips.
- Every question falls into exactly one mutually exclusive outcome bucket (counters sum strictly to `N`).
- Contradictions alongside demonstrated concepts stay visible as *Mixed understanding — misconception noted* rather than being averaged away. Skipped items bypass the LLM and emit zero invented study tips.
- Official academic grading always remains a human evaluator decision.
