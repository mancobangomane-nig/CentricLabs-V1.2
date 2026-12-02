# CentricLabs SME Suite — Business Logic, Financial & Compliance Inventory (`v1.2` Baseline)

---

## 1. End-to-End Business Workflows

### 1.1 Workspace Onboarding & Settings (`SettingsPage.tsx`, `DashboardPage.tsx`, `server/permissions.ts:221-229`)
- **Rule:** New workspaces created via `/api/auth/signup` start blank (`onboardingCompleted: false`).
- **Readiness Gate:** `isWorkspaceOnboardingReady` requires non-empty `companyName`, `address`, `bankName`, `accountNumber`, and `branchCode`. Sending an `invoice` (`status: 'Sent'`, `POST /api/documents/:id/send`, or quote conversion) is blocked with HTTP `400` until onboarding is ready.
- **Subscription Tier (`Settings → Plan`):** Informational tier selector (`starter`, `growth`, `pro`). Honest banner states online card/PayFast billing is not yet active; no charges are processed and no limits are enforced.

### 1.2 Customers & Debtors (`CustomersPage.tsx`, `server.ts:961-1096`)
- **Validation & Deduplication:** Required `name` + SA phone (`+27 ...` normalization); optional email, physical `address`, 10-digit SA `vatNumber` (`4XXXXXXXXX`), and `notes`. Duplicate phone digits or emails emit non-blocking `warnings[]` returned and surfaced via toast.
- **Customer Metrics Bug:** `CustomersPage.tsx:63-73` sums invoice `billed` and `owed` using floating-point addition and does **not** subtract issued `credit_note` amounts (`creditForDocumentId`) from customer `owed`/`billed` balances.

### 1.3 Products, Barcodes & Stock Control (`StockPage.tsx`, `server.ts:1099-1238`, `1339-1391`)
- **Catalog Rules:** Sequential SKU generation (`SKU-NNNN`) unless user supplies custom SKU (note: custom SKU uniqueness is not checked). Optional EAN-13 barcode check-digit validation (`isValidEAN13`). Service items (`isService: true`) bypass physical stock deduction and reorder alerts.
- **Stock Ledger & Oversell:**
  - Opening stock (`> 0`), manual adjustments (`in`/`out`/`adjustment`), sending/converting invoices (`out`), voiding non-draft invoices (`in`), and restocking credit notes (`in`) all write `StockMovement` entries.
  - Negative resultant stock returns `409` unless `allowBackorder: true` is passed by an `owner` (`canPerform(role, 'backorder', 'create')`).
  - **Gap:** `StockPage.tsx:105-106` uses `Number(pQty) || 0`, and there is no product edit or archive/delete workflow.

### 1.4 Quotes, Tax Invoices, Payments, Voiding & Credit Notes (`QuoteInvoiceBuilder.tsx`, `DocumentModal.tsx`, `PaymentModal.tsx`, `server.ts:1241-2138`)
- **Creation & Editing:**
  - Catalog lines lock `costPrice` to `prod.cost` server-side (`server.ts:1314`).
  - `staff` cannot override catalog `unitPrice` (`403`) and are capped at `15%` line & document discounts (`server/permissions.ts:118-120`); `owner` can override unit prices (logged to `auditLog` as `document.price_override`) and apply up to `100%` line / `50%` document discounts.
  - Drafts (`status: 'Draft'`) can be edited (`PATCH /api/documents/:id`) and do not deduct stock until `POST /api/documents/:id/send`.
- **Dynamic Statuses (`server/permissions.ts:124-151`):** `Voided`, `Converted`, `Paid`, and `credit_note` preserve persisted state; active invoices derive `Overdue` when `dueDate < todayISO (SAST)` and quotes derive `Expired` when `dueDate < todayISO`.
- **Quote Conversion:** Rejects `Draft`, `Converted`, and `Voided` quotes. Expired quotes return `409 { requiresExpiredConfirm: true }` until user confirms (`ConfirmDialog` → `confirmExpired: true`). Creates a `Sent` invoice (+14 days SAST due date) and deducts stock.
- **Partial & Full Payments:** Invoices in `Sent | Overdue | Partially Paid` accept incremental `DocumentPayment` entries (`Cash | EFT | Card | SnapScan | Yoco | PayFast`) up to `balanceDue`. Status transitions to `Partially Paid` or `Paid` (`paidAt` recorded).
- **Voiding & Credit Notes (Owner-only):**
  - Voiding requires a ≥3-char `reason`, keeps the sequential document number in the SARS audit trail, and restores stock on non-draft invoices. **Gap:** Voiding does not guard against or warn on already-recorded payments or linked credit notes.
  - Credit Notes (`CN-NNN`) copy invoice line items, optionally restock catalog items, and decrement COGS/sales/VAT in `ReportsPage.tsx`. **Critical Accounting Bugs:**
    1. Multiple full credit notes can be issued against the same invoice (`POST /api/documents/:id/credit-note` has no cap or prior-credit-note check).
    2. Credit notes are **not netted** against invoice `balanceDue`, Dashboard `outstandingBalance`/`overdueBalance`, or Customers `owed` metrics.

### 1.5 Expenses & Accounting Reports (`ExpensesPage.tsx`, `ReportsPage.tsx`)
- **Expenses:** Supports categories `Rent`, `Stock`, `Fuel`, `Data`, `Salaries`, `Marketing`, optional `vatAmount <= amount` (input VAT), `paid` toggle, and uploaded `receipt` attachments (`owner` uploads; `owner` + `accountant` read).
- **P&L & VAT Summary (`ReportsPage.tsx`):**
  - Accrual basis, ex-VAT: `Net Sales = Invoices(afterDiscount) - CreditNotes(afterDiscount)`; `COGS = Invoices(totalCost) - CreditNotes(totalCost)`; `Operating Expenses = Expenses(category !== 'Stock', amount - vatAmount)`.
  - 2-month SA VAT working summary (`Jan-Feb` .. `Nov-Dec`) computes taxable sales, output VAT, input VAT, net VAT payable, and exports CSV with explicit non-VAT201 working-aid disclaimer.
  - **Defect:** `ReportsPage.tsx`, `DashboardPage.tsx`, and `ExpensesPage.tsx` sum multi-document Rands via JS float `+=` instead of integer cents (`roundHalfUpCents` / `centsToRands`).

### 1.6 Staff Timekeeping, BCEA Leave & HR Vault (`StaffLeavePage.tsx`, `HRLitePage.tsx`)
- **Timekeeping (`server.ts:2213-2265`):** Real `TimeEntry` intervals (`clockIn` / `clockOut` ISO timestamps mapped to SAST date). `computeStaffMetrics` sums today and Monday–today SAST weekly hours dynamically (including elapsed open shifts).
- **BCEA Leave (`server.ts:2267-2397`):** Computes inclusive SA working days via `countSAWorkingDays` (weekends + `src/data/saHolidays.ts` 2026–2027). Rejects 0-working-day ranges (`400`), overlapping `Pending`/`Approved` requests (`409`), and Annual requests exceeding `leaveBalance` at both submission and approval.
  - **Gaps:** `saHolidays.ts` covers **2026–2027 only** (2028+ public holidays are missing); Sick (30d/36m) and Family Responsibility (3d/yr) BCEA entitlements are tracked (`sickLeaveUsed`, `familyLeaveUsed`) for display but not hard-capped on request; invited team users have no `StaffMember` creation flow.
- **HR Vault (`HRLitePage.tsx`):** Owner-only repository for `ID Copy`, `Employment Contract`, `Payslip` uploads (`purpose: 'hr-doc'`) plus `Contract Renewal` / `Probation Review` checklists.

### 1.7 Email Centre & Offline Queue (`EmailCentrePage.tsx`, `AppContext.tsx`)
- **Email (`POST /api/email`):** Uses `mailer` (SMTP or Resend) when configured with real server-generated PDFKit attachments; blocks customers lacking a valid email. When unconfigured, UI provides `mailto:` launch + explicit `Log as sent manually` (`status: 'logged-only'`).
- **Offline Sync (`AppContext.tsx`):** Queues failed/offline mutations per user in `localStorage` with client `X-Idempotency-Key`, replays sequentially on `Sync Now` or `online` event, halts on first error, and surfaces `Retry` / `Discard` in Dashboard `Sync Issues` panel.

---

## 2. Financial Calculations Audit

| Function / Location | Formula & Precision | Status |
| --- | --- | --- |
| `roundHalfUpCents` (`shared/money.ts:9-14`) | `sign * Math.round((Math.abs(amount) + 1e-9) * 100)` | Sound (verified via 12 unit tests) |
| `calcLineTotalsCents` (`shared/money.ts:24-38`) | `gross = Math.round(qty * unitCents)`; `lineDisc = Math.round(gross * discPct/100)`; `net = gross - lineDisc` | Sound |
| `calcDocumentTotals` (`shared/money.ts:40-72`) | Sums line `netCents` & `costCents`; applies doc `discountPercent`; computes `SA_VAT_RATE (0.15)` on `afterDiscountCents` | Sound |
| `getDocumentBalance` (`shared/money.ts:86-100`) | `balanceCents = max(0, totalCents - sum(payments))` (fallback `Paid` → full total if legacy empty `payments`) | **Gap:** ignores credit notes (`creditForDocumentId`) |
| `formatZAR` (`shared/money.ts:107-129`) | `Intl.NumberFormat('en-US').formatToParts` with `' '` group separator & `.` decimal | Deterministic across ICU builds |
| Dashboard/Reports/Customers aggregations | Sum `calcDocumentTotals(d).total`, `balanceDue`, `amount - vatAmount` using float `+=` | **Gap:** should aggregate in integer cents before converting to Rands |

---

## 3. File Upload & Download Operations Audit

1. **Upload (`POST /api/uploads`):** JSON base64 ≤ 2 MB, strict regex + padding check, magic-byte validation (`PNG`, `JPEG`, `WEBP`, `%PDF-`), role × purpose gate (`owner`: all 4; `staff`: `product-photo` only; `accountant`: none), 100 MB / 500 file tenant quota, optional `CLENC1` AES-256-GCM disk write (`0600`), 24 h orphan cleanup.
2. **Upload Download (`GET /api/uploads/:id`):** Tenant check, role × purpose read check (`hr-doc` owner-only; `receipt` owner+accountant; `product-photo`/`logo` all), `nosniff`, `CSP: sandbox`, `attachment` for PDFs, `inline` for images.
3. **PDF Generation & Download (`GET /api/documents/:id/pdf`, `server/pdf.ts`):**
   - Renders A4 PDFKit buffer with legal heading (`Tax Invoice` iff `vatEnabled && isValidSAVatNumber(settings.vatNumber)` else `Invoice`, `Quotation`, `Credit Note`).
   - **Defects in `server/pdf.ts`:**
     1. Uses masked `settings.accountNumber` when downloaded/emailed by `staff` (`server.ts:2131, 2489`).
     2. `summaryY = Math.min(730, tableY + 12)` (`server/pdf.ts:118`) does not paginate if `tableY` approaches `700+`, risking text overlap/overflow on long tables.
     3. Omits `settings.logoUrl` image and `doc.payments[]` payment history (unlike `DocumentModal.tsx`).
     4. Uses `#1A2B4A` / `#156363` palette instead of CentricLabs `#231F1B` / `#A0431C`.
4. **CSV Downloads (`src/utils/format.ts`, `ReportsPage.tsx`, `QuotesInvoicesPage.tsx`):** UTF-8 BOM + `escapeCsvCell` neutralizing Excel/Calc formulas (`=`, `+`, `-`, `@`, `\t`, `\r`).

---

## 4. Legal, Privacy & SARS Compliance Audit (`/src/data/legalPolicies.ts`, `/src/components/CookieBanner.tsx`, `/src/pages/LegalPrivacyPage.tsx`)

| Legal / Policy Area | Current Implementation vs. Disclosures |
| --- | --- |
| **POPIA Responsible Party & IO** (`legalPolicies.ts:11-25`) | Names `Ngomane Investment Group (Pty) Ltd` & IO `Elly Ngomane`, email `info@ngomanewealth.co.za`. **Explicitly flags** `registrationNumber: 'CIPC Reg. Pending / Verify Before Go-Live'` and IO regulator reference as pending human/legal sign-off. |
| **Special Personal Info** (`legalPolicies.ts:131`) | Accurately discloses leave reasons (health/BCEA) are owner-scoped; `staff` see own only; `accountant` has 0 access. |
| **Font / Third-Party Tracking** (`legalPolicies.ts:40-77, 137`) | Accurately states zero Google Fonts CDN / analytics / ad pixels; fonts self-hosted via `@fontsource/*`. |
| **Encryption & Storage** (`legalPolicies.ts:142-146`) | Accurately states encryption at rest applies to `accountNumber` & uploads **when `DATA_ENCRYPTION_KEY` is configured** (and UI reports actual status via `GET /api/meta`). Note: rest of `store.json` is unencrypted on disk. |
| **POPIA Deletion vs. SARS 5-Year Rule** (`legalPolicies.ts:149-154`, `server.ts:2956-3124`) | Matches implementation: customer CRM + emails deleted while financial invoices anonymised (`Erased Customer (SARS Tax Retention)`); sole-user deletion deletes entire workspace; platform queue alerts Information Officer. |
| **Consent Versioning** (`server.ts:150, 2892`) | Records `POLICY_VERSION` (`2026-11-v2`), IP, User-Agent, timestamp; `PolicyReconsentModal` forces acknowledgement if stored consent version drifts. |
| **SARS Tax Invoice Rules (`server.ts:1393-1442`)** | Blocks VAT unless valid supplier VAT (`4XXXXXXXXX`); blocks `Tax Invoice` heading otherwise; requires recipient physical address + VAT no. on VAT invoices `>= R 5 000`; adds client warnings/blocks. **Caveat:** Professional South African tax/legal sign-off required before asserting statutory compliance. |
