# Testing & Verification Summary (`v3.1.0`)

Verification keeps **deterministic automated tests**, **build checks**, **browser journeys**, and **bounded live LLM checks** strictly separated.

## 1. Canonical Frozen Release Results (`b76f702`)

| Check | Result | Notes |
|---|---|---|
| Maintained backend Jest suites | **`50/50` suites, `356/356` tests PASS** | `53.876 s`, isolated `MongoMemoryServer`, zero live LLM calls |
| Bundled MERN benchmark fixtures | **`2/2` suites, `6/6` tests PASS** | `0.549 s`, static `clean-mern-shop` fixtures |
| Frontend production build (`Vite 8.4.1`) | **PASS (`2.23 s`)** | Clean exit `0` |
| Disposable 5Q Chrome participant journey | **PASS (`AWAITING_COMPLETION`, 5 ans.)** | Local UI/DB flow check (not a live AI eval or PDF export) |
| Bounded free-tier Gemini 3.5 Flash-Lite run | **`4/6` validated, `2/6` fail-closed rejected** | `73,182` tokens, `$0.00` spend, `0` retries — **not** universal accuracy % |
| Three.js DNA helix integrity | **`0`-line diff** | Preserved verbatim (`client/src/components/DNAHelixCanvas.jsx`) |

## 2. Running Tests in a Clean Public Clone

```bash
# Backend unit, contract & API integration suites (offline MongoMemoryServer)
npm test --prefix server -- --runInBand

# Bundled benchmark fixture tests separately
cd server && npx jest --testPathPattern="src/tests/fixtures/.*\.test\.js$" --runInBand

# Frontend production bundle build
npm run build --prefix client
```

### Public-Repository Verification Result
In clean public staging (excluding private university thesis drafts, `verify_docs.mjs`, and archived phase folders):
- `npm ci --prefix client` + `vite build` (`v8.4.1`): **PASS (`2.59 s`)**
- `npm ci --prefix server`: **PASS**
- `48/48` standalone maintained suites: **`335/335` PASS** (`72.931 s`)
- `2/2` fixture suites (`clean-mern-shop`): **`6/6` PASS** (`0.719 s`)
- `2/2` partially repo-coupled suites (`phase1-hardening.test.js` & `phase5b-f-semantic-viva.test.js`): **`19/21` PASS** (`2` individual tests skipped because they require private `verify_docs.mjs` / archived `run-regression.sanitized.cjs`)
- **Total standalone passing tests in public clone:** **`360/362`** (`0` failures).
