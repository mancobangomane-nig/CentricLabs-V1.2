# CentricLabs SME Suite — Baseline Architecture (`v1.2`)

**Operator:** Ngomane Investment Group (Pty) Ltd (Germiston, Gauteng, South Africa)  
**Target Market:** South African SMEs (`ZAR`, `15%` VAT, `Africa/Johannesburg` / SAST, `en-ZA`)  
**Baseline Git Tag:** `baseline-v1.2` (`065c29e`)  
**Audit Date:** 2026-12-01

---

## 1. System Topology

CentricLabs SME Suite is a single-process modular monolith written in strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), combining an Express 4 REST/file server and a React 19 + Vite + Tailwind CSS v4 Single Page Application (SPA).

```
┌─────────────────────────────────────────────────────────────────────────┐
│ Browser (React 19 SPA, Hash Routing #/<page>/<id>, Self-Hosted Fonts)  │
│  ├── src/App.tsx, src/pages/*, src/components/*                         │
│  ├── src/context/AppContext.tsx (State, Offline Queue, API Client)      │
│  ├── shared/* (Client/Server Money, SAST Dates, SA Validators)          │
│  └── Browser Storage: HttpOnly cookie cl_session + localStorage queue   │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ HTTPS / Same-Origin JSON + Cookies
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Node.js / Express 4 Server (server.ts, port 3000)                       │
│  ├── Dev: Vite middlewareMode (vite.config.ts, HMR disabled via env)    │
│  ├── Prod: dist/ static assets + SPA fallback (dist-server/server.js)   │
│  ├── Security Middleware: compression, Request-ID, CSP, CSRF, Scrub, RL │
│  ├── server/permissions.ts (RBAC Matrix & Role-Scoped Serialization)    │
│  ├── server/security.ts (scrypt, HMAC cookies, AES-256-GCM, magic bytes)│
│  ├── server/pdf.ts (PDFKit A4 Invoice / Quote / Credit Note generator)  │
│  ├── server/mailer.ts (SMTP via Nodemailer or Resend HTTP API)          │
│  └── server/repo.ts (+ barrel server/store.ts)                          │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Serialized ~50ms Coalesced Atomic Writes
                                ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ Local Persistence (${DATA_DIR:-.data})                                  │
│  ├── store.json (users, tenants, uploads index, POPIA queue, tokens)    │
│  ├── uploads/upl-<uuid>.<ext> (raw or CLENC1 AES-256-GCM encrypted)     │
│  └── backups/store-<timestamp>.json (up to 20 rolling snapshots)        │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Repository Module Map

### 2.1 Root & Configuration
| File | Purpose |
| --- | --- |
| `/package.json` | ESM package `centriclabs-sme-suite` v1.0.0; scripts `dev`, `start`, `build`, `preview`, `clean`, `test`, `lint`. |
| `/tsconfig.json` | TypeScript 7.0.2 (`strict: true`, `noUncheckedIndexedAccess: true`, `moduleResolution: "bundler"`, includes `src`, `server`, `shared`, `tests`, `server.ts`). |
| `/vite.config.ts` | Vite 8 + React plugin + `@tailwindcss/vite` v4; vendor chunking; port `3000`; env-controlled `DISABLE_HMR`. |
| `/index.html` | HTML5 entry (`lang="en-ZA"`), metadata tags, favicon `/logo.svg`, mounts `/src/main.tsx`. |
| `/metadata.json` | Applet manifest (no AI capability flags). |
| `/.env.example` | Environment template covering runtime, secrets, storage, demo seeding, proxy hops, and mailer config. |
| `/.gitignore` | Excludes `node_modules/`, `dist/`, `dist-server/`, `.data/`, `.env*`, and logs from Git history. |

### 2.2 Backend (`/server.ts`, `/server/*`)
| Module | Lines | Responsibility |
| --- | --- | --- |
| `/server.ts` | 3,200 | Express app factory (`createApp`), startup (`startServer`), security headers/CSP, CSRF, rate limiters, `requireAuth`, idempotency helpers, 31+ `/api/*` handlers, PDF/upload streaming, Vite dev or `dist/` prod static serving. |
| `/server/security.ts` | 517 | `SESSION_SECRET` prod validation, optional AES-256-GCM (`DATA_ENCRYPTION_KEY`) field & buffer crypto, async `scrypt` password hashing + dummy timing check, HMAC-SHA256 `cl_session` cookie signing/verification (2h idle, 8h absolute), IP + secondary rate limiter with exponential lockout & pruning, prototype-pollution scrubber (`scrubObject`), strict base64 & magic-byte upload validator. |
| `/server/permissions.ts` | 301 | Explicit `ROLE_MATRIX` (`owner`, `staff`, `accountant`), upload purpose authorization (`canAccessUploadPurpose`, `canUploadForPurpose`), price/discount override caps, derived document statuses (`Overdue`, `Expired`), dynamic staff clock/leave metrics, bank masking, workspace role serializer (`serializeWorkspaceForRole`). |
| `/server/repo.ts` | 1,230 | JSON-file persistence repository, `loadDb` with `.corrupt-<ts>.json` preservation and hard-fail, atomic `.tmp` + rename writes coalesced every 50 ms, `SIGINT`/`SIGTERM` flush, rolling backups (every 20 writes or 15 min, max 20), demo seed generator (`SEED_DEMO=true`), tenant/user CRUD, upload quota & orphan cleanup, POPIA central queue, anonymisation, idempotency cache, one-time tokens. |
| `/server/store.ts` | 44 | Re-export barrel over `/server/repo.ts` for backwards-compatible imports. |
| `/server/pdf.ts` | 161 | PDFKit A4 document renderer (`Tax Invoice` / `Invoice` / `Quotation` / `Credit Note`), line-item table pagination, ZAR totals/balances. |
| `/server/mailer.ts` | 140 | `EnvMailer` implementing SMTP (`nodemailer`) and Resend HTTP API (`fetch`), with explicit unconfigured fallback reporting. |

### 2.3 Shared Domain Modules (`/shared/*`)
| Module | Lines | Responsibility |
| --- | --- | --- |
| `/shared/money.ts` | 143 | `SA_VAT_RATE = 0.15`, half-up integer cent rounding (`roundHalfUpCents`, `centsToRands`, `roundMoney`), line & document total calculators (`calcLineTotalsCents`, `calcDocumentTotals`, `getDocumentBalance`), deterministic `formatZAR` (`R 12 450.00`) & `formatShortZAR` using `Intl.NumberFormat('en-US').formatToParts`. |
| `/shared/dates.ts` | 127 | `Africa/Johannesburg` SAST date/time formatters (`getTodayISO`, `nowSASTTime`, `nowSASTTimestamp`, `offsetDateISO`, `getSAWeekStartISO`), leap-year/calendar validation (`isValidCalendarISODate`), display formatting (`dd MMM yyyy`), SA working day counter excluding weekends and `SA_PUBLIC_HOLIDAYS`. |
| `/shared/validators.ts` | 198 | Unified password policy (`PASSWORD_MIN_LENGTH=10`, max 128, common-password denylist) + strength estimator, non-mangling control-char text sanitizers (`sanitizeText`, `sanitizeMultilineText`), strict `parseBoundedNumber`, SA VAT/CIPC Reg/Phone/Branch/Bank/EAN-13 validators, CSV formula-injection neutraliser (`escapeCsvCell`). |

### 2.4 Frontend (`/src/*`)
| Area | Files | Responsibility |
| --- | --- | --- |
| Entry & Styles | `main.tsx`, `index.css` | Self-hosted `@fontsource/dm-sans`, `plus-jakarta-sans`, `jetbrains-mono`; Tailwind v4 `@theme` palette (`#231F1B` ink, `#A0431C` brick, `#F4F1EA` paper); `@media print` `#print-area` isolation. |
| Shell & State | `App.tsx`, `context/AppContext.tsx`, `types/index.ts` | Hash routing (`#/<page>/<param>`), focus-on-route-change (`<h1>`), permanent `aria-live` polite/assertive toast region, offline queue persisted per user (`cl_offline_queue_<userId>`) with sequential replay & conflict surfacing, `ForcePasswordChangeModal`, `PolicyReconsentModal`, navigation drawer + mobile safe-area tab bar. |
| Auth & Legal | `LoginScreen.tsx`, `CookieBanner.tsx`, `LegalModal.tsx`, `data/legalPolicies.ts` | Sign in, create workspace, email verification & password reset hash flows, conditional demo quick-fill card, cookie consent (`cl_cookie_consent`), POPIA/ECTA legal modal viewer (`POLICY_VERSION = '2026-11-v2'`). |
| Core Components | `Modal.tsx`, `ConfirmDialog.tsx`, `ErrorBoundary.tsx`, `QuoteInvoiceBuilder.tsx`, `DocumentModal.tsx`, `PaymentModal.tsx`, `Charts.tsx`, `BrandLogo.tsx`, `BackdropSlides.tsx` | Accessible `<Modal>` with focus trap & background `inert`, confirmation prompts with optional reason, line-item builder (catalog + custom), A4 print/PDF preview, partial payment capture, SVG charts with accessible "View as table" toggles. |
| Feature Pages | `DashboardPage`, `QuotesInvoicesPage`, `CustomersPage`, `StockPage`, `ExpensesPage`, `ReportsPage`, `StaffLeavePage`, `HRLitePage`, `EmailCentrePage`, `SettingsPage`, `LegalPrivacyPage` | 11 role-scoped feature views with responsive mobile card + sticky desktop table layouts, search, sorting, and pagination (25/50/100). |
| Utilities & Data | `utils/format.ts`, `data/saHolidays.ts` | Re-exports shared money/date formatters, browser CSV export with `escapeCsvCell`, 2026–2027 South African statutory holidays + BCEA entitlement constants. |

### 2.5 Build, Assets & Tests
- **Public assets (`/public/`):** `/public/logo.svg`, `/public/assets/backgrounds/jhb-{hillbrow,rail,sandton,skyline}.jpg`, plus leftover unreferenced preview prompt artifacts in `/public/assets/aistudio/` (`centriclabs-ai-studio-fix-prompt_d078e78c.md`, `ffe589bb-1c7f-1a2f-3de1-37494df7df02_f72af210.jpg`).
- **Tests (`/tests/`):** `money-date-validators.test.ts` (12 unit tests) and `api-security-business.test.ts` (9 Supertest + Vitest integration tests).

---

## 3. Dependency & Vulnerability Assessment

Checked on `2026-12-01` against `bun.lock` (276 resolved packages) via `bun audit v1.4.4`:
- **Result:** `No vulnerabilities found (checked 276 packages) [222.00ms]`.
- **Packaging Note:** `package-lock.json` is absent; `bun.lock` is the active lockfile. Note that `package.json` still holds `@types/*`, `vitest`, and `supertest` under `dependencies` rather than `devDependencies`, and `typescript` is pinned to `^7.0.2`.

---

## 4. Backup, Version Control & Rollback Strategy

1. **Git Version-Controlled Baseline:**
   - Local Git repository initialized with `.gitignore` excluding `.data/`, `.env`, `node_modules/`, `dist/`, and `dist-server/`.
   - Exact pre-remediation application state committed at `065c29e` and permanently tagged **`baseline-v1.2`**.
   - **Code Rollback Command:** `git checkout baseline-v1.2` (or `git reset --hard baseline-v1.2` for a branch reset, after backing up `.data/`).
2. **Runtime Data Backup & Restore (`server/repo.ts`):**
   - Runtime files reside under `${DATA_DIR:-.data}` (`store.json`, `uploads/`, `backups/`).
   - Every 20 writes or 15 minutes (`rotateBackupIfNeeded`), `store.json` is copied to `${DATA_DIR}/backups/store-<ISO-timestamp>.json` (rolling window of 20).
   - Corrupt startup files are preserved intact as `store.corrupt-<ISO-timestamp>.json` and startup aborts safely.
   - **Pre-Phase Data Snapshot Procedure:** Before any production migration or upgrade, stop the server cleanly (triggering `flushWritesSync`), copy `${DATA_DIR}/store.json` and `${DATA_DIR}/uploads/` to an off-host encrypted backup, then deploy. Restore by stopping the server, restoring the verified snapshot (`chmod 600 store.json`), and restarting while verifying `/healthz`.
3. **Architectural Scalability Boundary:**
   - Single-process JSON persistence (`server/repo.ts`) uses in-memory caching (`dbCache`) and local disk I/O; horizontal multi-instance deployment is unsupported until the `Repository` interface is migrated to SQLite/PostgreSQL.
