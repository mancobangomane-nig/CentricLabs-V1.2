# CentricLabs SME Suite — Master Remediation Tracker (`v1.2` → `v1.3`)

This tracker catalogs only **verified issues and gaps** found during Phase 0 inspection of baseline `baseline-v1.2` (`065c29e`), preserving all working security and business controls already present in v1.2.

---

## Priority Legend
- **P0 (Blocker / High):** Data correctness, customer-facing defect, security exposure, or broken core workflow.
- **P1 (Medium):** Operational completeness, auditability, robustness, or SA compliance edge cases.
- **P2 (Low / Enhancement):** Developer hygiene, UX polish, test breadth, or long-horizon maintenance.

---

## 1. Security & Data Protection (`Phase 1` Target — COMPLETED)

| ID | Sev | Status | Location | Issue Description | Implemented Remediation |
| --- | --- | --- | --- | --- | --- |
| `REM-SEC-01` | P0 | **DONE** | `/public/assets/aistudio/*` | Internal AI fix-prompt Markdown & unreferenced JPEG reside inside `/public/` and are served publicly over HTTP. | Removed unreferenced `/public/assets/aistudio/` files so internal docs/prompts are never exposed by the static server. |
| `REM-SEC-02` | P0 | **DONE** | `server.ts`, `server/permissions.ts`, `DocumentModal.tsx` | PDF generation and email PDF attachments triggered by `staff` embed masked `settings.accountNumber` (`*******3847`), rendering broken EFT details on customer invoices. | Added `getPdfSettings()` so server-side customer invoice/quote PDFs & email attachments use the decrypted unmasked bank account while keeping `GET /api/workspace`, `GET /api/privacy/export`, and Settings masked for `staff` & `accountant`. |
| `REM-SEC-03` | P0 | **DONE** | `server/security.ts`, `server/repo.ts`, `server.ts` | Invalid `DATA_ENCRYPTION_KEY` format silently disables encryption (`returns null`); full `store.json` is plaintext JSON when key is set. | Enforced mandatory `DATA_ENCRYPTION_KEY` in production (`validateSecurityConfiguration`), fail-fast on malformed keys in all envs, AES-256-GCM full store (`CLSTORE1`) + backups + `CLENC2` uploads + field encryption, explicit `DecryptionError`, and key rotation (`POST /api/admin/rotate-encryption-key` + `DATA_ENCRYPTION_KEY_PREVIOUS`). |
| `REM-SEC-04` | P1 | **DONE** | `server.ts`, `server/repo.ts`, `ReportsPage.tsx` | Audit log omits customer/product/stock/expense/leave/HR/email mutations, exports, and sensitive `hr-doc` downloads. | Emitted SHA-256 hash-chained, redacted (`redactSensitiveText`) audit events across all auth, MFA, session, customer, product, stock, document, expense, leave, HR upload/access, email, CSV/POPIA export, and key-rotation operations. |
| `REM-SEC-05` | P1 | **DONE** | `server.ts` routes | Missing `checkIdempotency` / `sendWithIdempotency` on `PATCH /api/documents/:id`, `POST /api/documents/:id/send`, `PUT /api/customers/:id`, `POST /api/leave/:id/decide`, `PATCH /api/expenses/:id/toggle-paid`, `PUT /api/settings`, etc. | Wired `checkIdempotency` / `sendWithIdempotency` consistently across all mutating endpoints. |
| `REM-SEC-06` | P1 | **DONE** | `server/security.ts`, `server.ts` | Broad `.run.app` preview origin matching; rate limiter did not reset `lockCount` after valid auth. | Scoped AI Studio origin matching strictly to `^https://ais-(dev\|pre)-[a-z0-9-]+...run\.app$`, restricted `frame-ancestors`, and added `limiter.reset(...)` after valid login/MFA verification. |
| `REM-SEC-07` | P1 | **DONE** | `server/repo.ts` | Expired tokens/sessions accumulated; `deleteTenantWorkspace` left orphans; removed staff HR uploads waited 24h for cleanup. | Pruned expired tokens/sessions/idempotency records on load/save, purged all tenant artifacts in `deleteTenantWorkspace`, and deleted removed team members' HR upload blobs immediately in `deleteUserAccountById`. |
| `REM-SEC-08` | P2 | **DONE** | `DocumentModal.tsx`, `HRLitePage.tsx`, `ExpensesPage.tsx`, `AppContext.tsx` | Direct `<a href="/api/...">` downloads navigate the tab to raw JSON on 401/403 errors. | Replaced protected download links with `downloadProtectedFile()` Blob fetches with loading/error toasts and automatic 401 session cleanup. |

---

## 2. Business Logic, Accounting & Financial Integrity (`Phase 2` Target — COMPLETED)

| ID | Sev | Status | Location | Issue Description | Implemented Remediation |
| --- | --- | --- | --- | --- | --- |
| `REM-BIZ-01` | P0 | **DONE** | `server.ts`, `shared/money.ts`, `DashboardPage.tsx`, `CustomersPage.tsx`, `ReportsPage.tsx`, `QuotesInvoicesPage.tsx` | Credit notes do **not** reduce invoice `balanceDue`, Dashboard receivables/overdue totals, or Customer owed balances; multiple full credit notes could be issued against one invoice. | Implemented full/partial/line-item credit notes (`POST /api/documents/:id/credit-note`), cumulative & line-qty caps, duplicate/double-restock rejection (`409`), refund tracking, `getInvoiceCreditSummary`, and net-credit `getDocumentBalance` across UI, PDFs, & reconciliation. |
| `REM-BIZ-02` | P0 | **DONE** | `server/repo.ts`, `server.ts`, `StaffLeavePage.tsx` | Invited team members (`POST /api/team`) are added to `db.users` & `ws.teamAccess` but **not** `ws.staff`; invited `staff` users could not clock in or request leave. | Auto-created linked `StaffMember` record on non-accountant team invite (`addTeamUserToTenant`) and added owner-only `POST /api/staff` + Add Staff Profile modal in `StaffLeavePage.tsx`. |
| `REM-BIZ-03` | P1 | **DONE** | `ReportsPage.tsx`, `DashboardPage.tsx`, `ExpensesPage.tsx`, `CustomersPage.tsx`, `shared/money.ts` | Multi-document currency sums use floating-point addition (`+=`) instead of integer-cent accumulation. | Switched all report, dashboard, customer, reconciliation, valuation, and expense KPI sums to integer cents (`sumCents`, `roundHalfUpCents`, `centsToRands`) with 4-tier VAT treatment breakdown. |
| `REM-BIZ-04` | P1 | **DONE** | `server.ts`, `SettingsPage.tsx` | `PUT /api/settings` ignores `creditNotePrefix` / `nextCreditNoteNumber`; document numbers and SKUs lacked collision enforcement. | Added `creditNotePrefix`/`nextCreditNoteNumber`, `valuationMethod`, & `materialAdjustmentThreshold` in Settings API/UI; added `allocateUniqueSeqNumber` & `409` duplicate custom SKU enforcement. |
| `REM-BIZ-05` | P1 | **DONE** | `server.ts`, `DocumentModal.tsx` | Voiding an invoice did not check recorded payments/credit notes and unconditionally restored inventory. | Required explicit void dispositions (`cancelled` never auto-restocks; `not_dispatched`/`goods_returned`/`partial_returned` control restock; active payments/credit notes guarded with `409`). |
| `REM-BIZ-06` | P2 | **DONE** | `server.ts`, `StockPage.tsx`, `ExpensesPage.tsx`, `QuoteInvoiceBuilder.tsx` | Missing product/inventory edit, multi-location transfer, PO/GRN receiving, stocktake, adjustment approval, and expense approval workflows. | Implemented immutable issued documents, optimistic-lock `PUT /api/products/:id`, multi-warehouse transfers, Suppliers + PO + GRN (weighted avg/FIFO), Stocktakes, material adjustment approvals, payment duplicate/reversal controls, and expense approval gates. |

---

## 3. South African Regulatory & POPIA Compliance (`Phase 3` Target)

| ID | Sev | Location | Issue Description | Planned Remediation |
| --- | --- | --- | --- | --- |
| `REM-CMP-01` | P1 | `src/data/legalPolicies.ts:15-16` | Operator CIPC registration number and Information Regulator IO registration reference are marked pending verification. | Retain prominent pre-launch compliance checklist gate; update fields strictly upon operator verification + legal sign-off. |
| `REM-CMP-02` | P1 | `src/data/saHolidays.ts` | SA public holidays cover `2026–2027` only; leave ranges in `2028+` will omit public holidays. `countSAWorkingDays` loop caps at 400 days silently. | Extend `SA_PUBLIC_HOLIDAYS` (2026–2030+ under Public Holidays Act 36 of 1994, including Sunday-Monday observed rules) and reject >365-day single leave spans cleanly. |
| `REM-CMP-03` | P1 | `LegalPrivacyPage.tsx:128`, `server.ts:2267-2350` | `acceptedPrivacyAt` displays browser local timezone instead of SAST; Sick (30d/36m) & Family Responsibility (3d/yr) BCEA caps are informational rather than warned/enforced on leave approval. | Format all UI consent/audit timestamps explicitly in `Africa/Johannesburg` (`SAST`), and surface BCEA cycle entitlement warnings on Sick/Family leave submission & approval. |

---

## 4. PDF Generation, UI/UX & Accessibility (`Phase 4` Target)

| ID | Sev | Location | Issue Description | Planned Remediation |
| --- | --- | --- | --- | --- |
| `REM-UI-01` | P1 | `server/pdf.ts` | (**DONE in Phase 2.6**) Fixed dynamic multi-page overflow before totals/notes, added `payments[]`, credit-note allocation block, uploaded logo embedding, and CentricLabs `#231F1B`/`#A0431C` palette. | Completed in Phase 2; verify snapshot/PDF layout regressions in Phase 4 polish. |
| `REM-UI-02` | P2 | `AppContext.tsx`, `QuotesInvoicesPage.tsx`, `DocumentModal.tsx` | Direct deep-links like `#/invoices/INV-007` or `#/quotes-invoices/doc-123` open correctly only where `routeParam` is handled; verify all 11 pages support clean URL sync, consistent `dd MMM yyyy · SAST` timestamps, and full keyboard/a11y polish. | Audit all route params, contrast tokens, and form inline field-level `aria-describedby` bindings across all 11 pages. |

---

## 5. Architecture, Dependencies & Test Coverage (`Phase 5` Target)

| ID | Sev | Location | Issue Description | Planned Remediation |
| --- | --- | --- | --- | --- |
| `REM-ARC-01` | P1 | `package.json`, `bun.lock` | `@types/*`, `vitest`, `supertest` live in runtime `dependencies` instead of `devDependencies`; `package-lock.json` is absent alongside `bun.lock`. | Move build/test/type-only packages to `devDependencies` safely (while respecting environment package rules) and verify clean production install/build. |
| `REM-ARC-02` | P1 | `server/repo.ts:113-118`, `444-567` | `Repository` interface in `repo.ts` only declares 4 utility methods while routes import ~25 module functions directly, coupling route handlers to sync JSON globals and `dbCache`. | Formalize the full `Repository` interface & dependency injection in `createApp(repo)` to enable clean PostgreSQL/SQLite backend swapping and isolated parallel tests. |
| `REM-TST-01` | P1 | `tests/*` | Baseline covers 21 tests, but lacks systematic full role × route matrix coverage (all 31+ endpoints × 4 auth states), PDF generation tests, credit-note/void accounting tests, forgot/reset password tests, and email delivery tests. | Expand Vitest + Supertest suite to cover the complete role × endpoint permission matrix, multi-tenant isolation, credit note & payment invariants, PDF generation, token expiry/pruning, and staff onboarding/clocking edge cases. |
