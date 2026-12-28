# CodeDNA User Workflows

CodeDNA supports **two authenticated staff roles** (`evaluator` and `admin`) plus an **unauthenticated, isolated supervised participant window**.

## 1. Evaluator Workflow
1. **Sign In** at `http://127.0.0.1:5181/login` using an evaluator account.
2. **Submit Project** (*New project*): upload a MERN/MEAN ZIP (`<= 50 MiB`) or enter a canonical public GitHub URL (`https://github.com/owner/repo`). Static analysis runs inertly in the background.
3. **Inspect Project Workspace (6 Tabs):**
   - **Overview:** plain-English *What this project does* summary, main features, technology roles, and 6-chip provenance strip.
   - **Architecture:** interactive React Flow workflow graph distinguishing *Observed*, *Inferred*, *Partial*, and *Unresolved* links.
   - **Project Quality:** descriptive **Project DNA** summary across five engineering areas (no numeric penalties).
   - **Technical Analysis:** all 19 deterministic static rules (`Review first`, `All findings`, `Measurements`) with read-only redacted Monaco excerpts.
   - **Participants & Viva:** register students, configure **5–20Q** vivas (default `10`), optionally add teacher-authored questions, approve the plan, and issue a single-use 16-character handoff code.
   - **Reports:** download the on-demand **Project DNA** A4 PDF.
4. **Review Developer DNA:** after the participant locks the exam, open the 4-tab profile (*Competency summary*, *Questions & answers*, *Supplementary*, *Report*). Contradictions remain visible as *Mixed understanding — misconception noted*.
5. **Global Reports Library:** export **Project DNA** or **Developer DNA** PDFs on demand, or inspect read-only historical Ed25519-signed reports.

## 2. Supervised Participant Workflow (`/participant.html`)
1. Open the handoff link in an isolated/private browser window on the evaluator's device.
2. Enter the single-use 16-character code (exchanged for an `httpOnly` session cookie).
3. Review the dynamic `N`-question instructions (`INTRO`) and start the viva.
4. Answer each question in **English** or **Roman Urdu**, or explicitly **Skip** (unsubmitted drafts survive accidental tab refresh in per-tab `sessionStorage` and clear on submit/skip/exit).
5. Submit to lock the attempt (`AWAITING_COMPLETION`). Participants cannot access workspace routes, other students, or upcoming questions.

## 3. Administrator Workflow
1. Sign in with an `admin` account to view the single-navigation **Platform Administration** console.
2. Inspect aggregate platform telemetry (separating *Ready* invitations from *Active Examinations*), stack breakdown, and DB/key readiness.
3. Create, suspend, or reactivate evaluator accounts (self-suspension/deletion is blocked).
4. Moderate legacy `v2` records if present. Administrators **cannot** view private student answers, edit viva plans, or export diagnostic PDFs.
