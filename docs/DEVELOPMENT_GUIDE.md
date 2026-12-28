# CodeDNA Development & Local Setup Guide

Portable instructions for installing, configuring, running, testing, and troubleshooting CodeDNA on a local workstation.

## 1. Prerequisites
- **Node.js `24.x`** and `npm`
- **MongoDB Community Server `7.x`** (`mongod`)
- **Google Chrome** (or Puppeteer-bundled Chromium) for on-demand A4 PDF export
- *(Optional)* **Google Gemini** API key or **Groq** API key — not required for offline static analysis, 5Q formative plans, or manual evaluator review.

## 2. Install Dependencies
```bash
npm ci --prefix server
npm ci --prefix client
```
- On Windows PowerShell where script execution is disabled, run `npm.cmd ci --prefix server` and `npm.cmd ci --prefix client`.
- To reuse an installed Chrome binary without downloading Chromium, set `PUPPETEER_SKIP_DOWNLOAD=true` during install and set `PUPPETEER_EXECUTABLE_PATH` in your external `.env` file.
- **Never** run `npm install` on submitted student/project repositories.

## 3. Configure Isolated Local Environment
Use `server/.env.defense.example` as your starting template and store the populated file **outside** the repository (e.g., `%LOCALAPPDATA%\CodeDNA\defense\defense.env` on Windows or `~/.config/codedna/defense.env` on macOS/Linux):

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | Yes | Express backend loopback port (default `5011`) |
| `CLIENT_URL` | Yes | Frontend loopback URL (default `http://127.0.0.1:5181`) |
| `CODEDNA_VIVA_PARTICIPANT_ORIGIN` | Yes | Origin allowed for `/participant.html` (matches `CLIENT_URL` in local defense mode) |
| `MONGO_URI` | Yes | Loopback MongoDB URI whose DB name starts with `codedna_defense` (e.g. `mongodb://127.0.0.1:27029/codedna_defense`) |
| `JWT_SECRET` | Yes | Random secret string (`>= 32` bytes) |
| `CODEDNA_REPORT_KEY_DIR` | Yes | External writable folder for Ed25519 legacy verification keys |
| `GEMINI_API_KEY` / `CODEDNA_REASONING_GEMINI` | Optional | Primary LLM API (`gemini-3.5-flash-lite`) for authorized public/synthetic inputs |
| `GROQ_API_KEY` / `CODEDNA_REASONING_GROQ` | Optional | Optional secondary LLM API (`openai/gpt-oss-120b`) |
| `CODEDNA_LOCAL_LLM` / `CODEDNA_LOCAL_LLM_URL` | Optional | Optional OpenAI-compatible loopback local model (`127.0.0.1` / `localhost` only) |
| `CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS` | Optional | Must be `enabled` to allow external LLM grading on synthetic demo answers |
| `CODEDNA_ALLOW_ORDINARY_AI` | Optional | Leave `disabled` unless paid/ZDR institutional authorization is in place |

## 4. Start MongoDB & Launch CodeDNA
Terminal 1 (MongoDB):
```powershell
# Windows PowerShell
$db = Join-Path $env:LOCALAPPDATA 'CodeDNA\defense\mongo'
New-Item -ItemType Directory -Force -Path $db | Out-Null
mongod --bind_ip 127.0.0.1 --port 27029 --dbpath $db
```

Terminal 2 (CodeDNA):
```powershell
$env:CODEDNA_DEFENSE_CONFIG = Join-Path $env:LOCALAPPDATA 'CodeDNA\defense\defense.env'
node server/defense.cjs provision   # First run prints one-time passwords for evaluator & admin
node server/defense.cjs start --no-open
```
Verify:
- App UI: `http://127.0.0.1:5181/login`
- Health: `http://127.0.0.1:5181/api/health` (`"version": "3.1.0"`)
- Readiness: `http://127.0.0.1:5181/api/ready` (`"ready": true, "profile": "defense"`)

Stop cleanly:
```powershell
node server/defense.cjs stop
```
Windows shortcuts `scripts\START_CODEDNA.bat` and `scripts\STOP_CODEDNA.bat` wrap the same commands.

## 5. Synthetic Demo Archive
A clean synthetic MERN fixture (`shoppulse-campus-demo`, zero real user data or secrets) is included at `docs/evidence/demo-backup/codedna-synthetic-mern-demo.zip` for testing uploads and offline analysis.

## 6. Troubleshooting
- **Port already in use (`5011` / `5181`):** Run `node server/defense.cjs stop`, or choose free matched ports in `defense.env`.
- **MongoDB connection timeout (`4500ms`):** Ensure `mongod` is listening on `127.0.0.1:27029` before launching `defense.cjs`.
- **PDF export returns `503`:** Confirm Google Chrome is installed and set `PUPPETEER_EXECUTABLE_PATH` in `defense.env` if Chrome lives in a custom path.
- **External AI disabled/fallback shown:** Expected when keys are unset, source is private, or free-tier quota/validation fails closed. Static analysis and manual viva review work offline.
- **Windows PowerShell `npm.ps1 cannot be loaded`:** Use `npm.cmd` and `npx.cmd`.
