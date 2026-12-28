# CodeDNA Local Runtime & Deployment Modes

CodeDNA is intentionally shipped as a **local evaluator workstation prototype** — it is **not** deployed as a public multi-tenant cloud service.

## 1. Runtime Modes

| Mode | Trigger | Origins & Auth | External AI / Signing |
|---|---|---|---|
| **Defense / Local Preview (Active)** | `node server/defense.cjs start` (`NODE_ENV=development`, `CODEDNA_PROFILE=defense`) | Loopback (`127.0.0.1:5181` UI, `:5011` API) | External LLM opt-in per privacy tier; local MongoDB `codedna_defense*` + external `CODEDNA_REPORT_KEY_DIR` |
| **Test** | Jest (`NODE_ENV=test`) | Ephemeral Express app | Ephemeral `MongoMemoryServer`; mocked HTTP transports |
| **Production (Intentionally Disabled)** | `NODE_ENV=production` | Strict `CLIENT_URL` CORS; participant origin returns `null` | Background jobs, external LLM adapters, and report signing disabled fail-closed until institutional hardening is implemented |

## 2. Why Production Mode Is Gated
Before any institutional multi-user rollout, the following controls must be completed outside this FYP prototype:
1. Separate HTTPS origins for evaluator workspace vs. isolated participant examination windows.
2. Encrypted temporary ZIP staging storage at rest (current local mode `0700` folders are deleted after parsing, not encrypted at rest).
3. Disabled public self-registration, short-TTL revocable staff tokens, and secret-vault/KMS key management.
4. Containerized CI builds, managed job queues, and automated backups.
