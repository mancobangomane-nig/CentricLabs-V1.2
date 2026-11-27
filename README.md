# CentricLabs SME Suite

**South African SME Operations & Compliance Platform**  
Operated by **Ngomane Investment Group (Pty) Ltd** (Germiston, Gauteng, South Africa, 1401 · `info@ngomanewealth.co.za` · `+27 (0) 81 268 3954`).

---

## Overview

CentricLabs SME Suite helps South African small and medium businesses manage quotes, SARS-compliant Tax Invoices, credit notes, partial payments, stock movements, expenses (with input VAT separation), BCEA timekeeping & leave, HR document storage, email logs, and POPIA data governance.

- **Stack:** React 19, Vite, Tailwind CSS v4 (self-hosted `@fontsource/*` fonts), Express 4, TypeScript (`strict: true`), `pdfkit`, `nodemailer`, Vitest + Supertest.
- **Locale & Currency:** `en-ZA` / South African Rand (`ZAR`, `15%` VAT), SAST (`Africa/Johannesburg`) calendar & clock dates, South African public holiday calendar (`src/data/saHolidays.ts`).

---

## Environment Variables

Copy `.env.example` to `.env` before deploying or seeding locally.

| Variable | Required in Prod | Default | Description |
| --- | --- | --- | --- |
| `NODE_ENV` | Yes (`production`) | `development` | Enables strict security checks, production CSP (`script-src 'self'`), and static bundle serving from `dist/`. |
| `PORT` | No | `3000` | HTTP listening port. |
| `SESSION_SECRET` | **Yes (≥ 32 chars)** | Random (dev only) | HMAC-SHA256 signing key for `cl_session` cookies. Server refuses to start in production if unset or shorter than 32 chars. |
| `DATA_DIR` | Recommended | `.data` | Persistent volume directory storing `store.json`, `uploads/`, and rolling `backups/`. |
| `DATA_ENCRYPTION_KEY` | Recommended | Unset | 64-char hex (or 32-byte base64) key enabling AES-256-GCM encryption at rest for uploaded files and saved bank account numbers. |
| `SEED_DEMO` | No | `false` | Set `true` ONLY in local/staging demo environments to seed the example tenant and display the demo quick-fill card on sign-in. |
| `INITIAL_ADMIN_PASSWORD` | No | Random generated | Optional password applied when seeding demo accounts (`SEED_DEMO=true`). Never commit real credentials. |
| `COOKIE_SAMESITE` | No | `lax` | Use `lax` on standard origins. Set `none` (with `Secure; Partitioned`) only for cross-origin iframe previews such as AI Studio. |
| `FRAME_ANCESTORS` | No | `'self'` | Space/comma-separated origins allowed in CSP `frame-ancestors`. |
| `APP_URL` | Recommended | `http://localhost:3000` | Canonical HTTPS application origin used for verification/reset links and CSRF origin allowlist. |
| `ALLOWED_ORIGINS` | No | — | Additional trusted origins allowed for mutating API requests. |
| `TRUST_PROXY_HOPS` | No | `1` | Express `trust proxy` hop count for accurate client IP extraction (`req.ip`) behind reverse proxies. |
| `MAIL_PROVIDER` | No | Unconfigured | `smtp` or `resend`. Leave unset if email delivery is not configured (UI falls back honestly to `mailto:` + manual log). |
| `MAIL_FROM` | If mailer enabled | — | Sender address for verification, password reset, and customer emails. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE` | If `MAIL_PROVIDER=smtp` | `587` | SMTP server credentials. |
| `RESEND_API_KEY` | If `MAIL_PROVIDER=resend` | — | Resend transactional email API key. |

---

## Development, Build, Test & Start

```bash
# Development server (Express + Vite HMR middlewares on port 3000)
npm run dev

# Run strict TypeScript check + Vitest unit & Supertest API test suite
npm run lint
npm test

# Production build (Vite client bundle -> dist/, esbuild server bundle -> dist-server/server.js)
npm run build

# Start production server (requires NODE_ENV=production & SESSION_SECRET >= 32 chars)
npm start
```

Health probe: `GET /healthz` returns HTTP `200` (`{ ok: true, status: 'healthy', timestamp }`).

---

## Data Storage, Backups & Restore Procedure

- **Location:** `${DATA_DIR}/store.json`, `${DATA_DIR}/uploads/`, and `${DATA_DIR}/backups/store-<timestamp>.json`.
- **Atomic & Serialized Writes:** Mutations are coalesced (~50 ms) through a serialized write queue writing to a temporary file and renaming atomically, and flushed on `SIGINT`/`SIGTERM`.
- **Corruption Safety:** If `store.json` fails JSON parsing or schema validation on startup, the server copies the damaged file to `store.corrupt-<timestamp>.json` and refuses to start rather than overwriting customer data.
- **Rolling Backups:** Every 15 minutes (or every 25 writes), the store is snapshotted to `${DATA_DIR}/backups/`, retaining the newest 20 copies.
- **Restore Procedure:**
  1. Stop the running server process cleanly.
  2. Inspect `${DATA_DIR}/backups/` and select the latest verified `store-<timestamp>.json`.
  3. Copy it over `${DATA_DIR}/store.json` (preserving permissions `0600`).
  4. Restart the server and verify `/healthz` and workspace access.

---

## Role Matrix (`server/permissions.ts`)

| Capability | `owner` | `staff` | `accountant` |
| --- | --- | --- | --- |
| Customers (read / create / update) | Full | Full | Read-only (notes stripped) |
| Customers (anonymise / erase) | Yes | No | No |
| Products & stock adjustments | Yes (incl. backorder override) | Yes (no backorder override) | Read-only |
| Quotes & Invoices (create / edit Draft / send) | Yes (can override unit prices) | Yes (catalog prices only; ≤15% discount) | Read-only + CSV export |
| Void documents & issue Credit Notes | Yes | No | No |
| Record customer payments | Yes | Yes | No |
| Expenses (view / create / mark paid) | Yes | No | Read-only + CSV export |
| Staff attendance & leave requests | All staff | Own profile & own leave only | No access |
| Approve / decline leave & HR Vault | Yes | No | No |
| Email Centre | Yes | Yes | No access |
| Uploads access (`GET /api/uploads/:id`) | All purposes | `product-photo`, `logo` | `receipt`, `product-photo`, `logo` |
| Business Settings, Team Access & Audit Log | Yes | Settings masked (no secrets/audit) | Settings masked (no secrets/audit) |

---

## Security Model Summary

- **Sessions:** Cookie-only (`cl_session`, `HttpOnly`, `SameSite=Lax` default) signed with HMAC-SHA256, 2-hour sliding idle timeout, 8-hour absolute TTL, and per-user `tokenVersion` checked on every authenticated request (invalidated on logout, password change, reset, deactivation, or role change).
- **Passwords & Hashing:** Minimum 10 characters, max 128, checked against a common-password list; hashed with per-user 16-byte random salt and async `crypto.scrypt` + `crypto.timingSafeEqual` (dummy hash comparison on unknown emails).
- **CSRF & Headers:** All mutating `/api` requests verify `Origin` against the server allowlist or `Sec-Fetch-Site: same-origin` (never trusting `Host`). CSP forbids `'unsafe-inline'`/`'unsafe-eval'` scripts in production, sets `Cache-Control: no-store` on `/api`, and serves self-hosted fonts only.
- **Rate Limiting:** Dual-bucket IP (`req.ip` via `TRUST_PROXY_HOPS`) + account-email rate limiter with exponential lockout and `Retry-After`.
- **POPIA & SARS Retention:** Erasing a customer deletes their contact profile and email threads while anonymising invoice/quote financials retained for 5 years per the Tax Administration Act. Sole-user account deletion removes the entire workspace.

---

## Known Limitations

- **Single-Instance Persistence:** The JSON-file repository (`server/repo.ts`) uses an in-process write queue and local disk storage. Do not scale horizontally across multiple concurrent app instances against the same file. When migrating to SQLite or PostgreSQL, implement the `Repository` boundary in `server/repo.ts` without modifying HTTP route handlers.
- **Subscription Billing:** Plan selection in Settings is informational only (`PayFast` or card billing is not active yet).
- **Legal Sign-Off:** Policy wording in `src/data/legalPolicies.ts` reflects implemented technical controls and must be reviewed by a South African attorney / Information Officer prior to public launch.
