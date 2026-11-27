# CentricLabs SME Suite — AI Studio Fix Prompt

**How to use:** Paste the **MASTER RULES** block first, then paste ONE phase at a time (Phase 1 → 5). Wait for each phase to finish and verify the checklist at the end of that phase before pasting the next. Do not paste everything at once; the output will get truncated and files will be half-rewritten.

---

## MASTER RULES (paste this first, every time)

You are a senior full-stack engineer fixing an existing app: **CentricLabs SME Suite** (React 19 + Vite + Tailwind v4 + Express 4 + TypeScript, single JSON-file store, South African SME operations: quotes, invoices, stock, expenses, staff leave, HR, email, ZAR, 15% VAT, POPIA).

Rules you must follow without exception:

1. **Output COMPLETE files.** Rewrite every file you touch in full. No diffs, no "rest unchanged", no `// ...existing code`, no partial patches. If a file is touched, I get the whole file.
2. **Do not change what is not listed.** Keep the stack, the folder structure, the brand (navy `#1A2B4A`, teal `#1B7A7A`), the roles (`owner`, `staff`, `accountant`), `en-ZA` / ZAR formatting, and every working feature. No new UI libraries unless a task explicitly says so.
3. **Server is the source of truth.** Never trust client-supplied prices, costs, totals, roles, tenant IDs, dates, or statuses.
4. **No invented data.** No fake numbers, fake emails, fake hours, fake barcodes, fake attachments, fake "sent" states. If a capability is not real, label it honestly or remove it.
5. **Every task below has an ID** (S1, L4, U7…). At the end of each phase, output a table: `ID | status (done / partial / skipped) | files changed | one-line note`. If you skip or only partly do something, say so. Do not claim "done" for anything you did not do.
6. After finishing a phase, re-read your own output against the phase checklist and fix anything that fails before replying.
7. Money: use integer cents or round half-up to 2 decimals at the line level. Never display or store raw float artefacts.
8. TypeScript must compile. Enable `"strict": true` (done in Phase 5; until then, write strict-clean code anyway).

Reply "ready" and wait for Phase 1.

---

## PHASE 1 — SECURITY & DATA SAFETY (blockers; do these first)

**S1 — Remove the known-credential backdoor.**
`server/store.ts` seeds three accounts with the default password `password123` (`INITIAL_ADMIN_PASSWORD || 'password123'`), and `LoginScreen.tsx` lists those emails as clickable "Available Test Accounts". Anyone who opens the login page can log in as Owner.
- Seed the demo tenant ONLY when `SEED_DEMO=true`. Never default the password. If `SEED_DEMO=true` and no `INITIAL_ADMIN_PASSWORD` is set, generate a random password per account and print it once to the server console.
- Show the "Test Accounts" panel on the login screen only when the server reports demo mode via a public `GET /api/meta` (`{ demo: boolean }`). In production it must not render at all.
- Add `INITIAL_ADMIN_PASSWORD`, `SEED_DEMO`, `NODE_ENV`, `DATA_DIR`, `COOKIE_SAMESITE`, `FRAME_ANCESTORS` to `.env.example` with comments.

**S2 — Stop the database wipe on a corrupt file.**
`loadDb()` catches any parse error, falls back to a fresh seed, then `saveDb()` OVERWRITES the real `store.json`. One bad byte = every customer's data gone and the demo passwords back.
- On parse/shape failure: copy the bad file to `store.corrupt-<ISO timestamp>.json`, log a loud error, and **throw / refuse to start**. Never overwrite.
- Keep the atomic temp-file + rename write. Add a rolling backup: before each Nth write (or every 15 min), copy `store.json` to `backups/store-<timestamp>.json`, keep the last 20.
- Make the data directory configurable via `DATA_DIR` (default `.data`). Log a warning at startup when it looks ephemeral (e.g. inside a container with no mounted volume).
- Replace the "sync-write the whole DB on every request" pattern with a serialized write queue (coalesce writes within ~50 ms, flush on `SIGTERM`/`SIGINT`).
- Put all persistence behind a small repository interface (`server/repo.ts`) so the JSON file can later be swapped for SQLite/Postgres without touching routes. Do not add a database now.

**S3 — Session handling.**
Currently the signed token is both set as an HttpOnly cookie AND returned in the login JSON AND stored in `sessionStorage` and sent as a Bearer header. That defeats HttpOnly: any XSS can read it.
- Cookie only. Remove `token` from login/signup responses, delete `TOKEN_STORAGE_KEY`/`sessionStorage`/`Authorization` handling from `AppContext.tsx`.
- `SameSite=Lax; Secure; HttpOnly` by default. Allow `COOKIE_SAMESITE=none` (with `Secure; Partitioned`) only when explicitly set via env, for AI Studio iframe preview.
- Require `SESSION_SECRET` (≥32 chars) when `NODE_ENV=production`; exit with a clear error if missing. Remove the random runtime fallback in production (it logs every user out on every restart and breaks multi-instance deploys).
- Add a per-user `tokenVersion` in the user record and in the token payload. Bump it on logout, password change, role change, and account deletion. `requireAuth` must reject mismatched versions. Logout must actually invalidate the session server-side.
- Add an idle timeout in addition to the 8 h absolute expiry (sliding refresh is fine).

**S4 — CSRF.**
Origin is only checked when an `Origin` header is present. Enforce for `POST/PUT/PATCH/DELETE`: require `Origin` (or `Sec-Fetch-Site: same-origin`) to match the allowlist; reject otherwise. Remove the "allow whatever the `Host` header says" origin.

**S5 — Rate limiting & brute force.**
- `createRateLimiter` reads the raw first `X-Forwarded-For` value, which any client can spoof, so rotating that header bypasses every limit. Use `req.ip` (with `trust proxy` correctly configured, make the proxy hop count an env var `TRUST_PROXY_HOPS`).
- Limits per IP **and** per account email, independently. Add exponential backoff / temporary lockout after repeated failures, and return `Retry-After`.
- Prune expired buckets on an interval (the Map grows forever today).
- Use async `crypto.scrypt` (promisified), not `scryptSync` (it blocks the event loop; combined with the spoofable limiter it is a trivial DoS).
- Login for an unknown email returns before any hashing, which leaks account existence via timing. Always run a dummy hash comparison.
- Apply a stricter limiter to `/api/auth/signup` and `/api/team`.

**S6 — Password & account lifecycle (currently missing entirely).**
- One password policy everywhere: min 10 chars, max 128, reject top-common passwords (small built-in list is fine). Login currently accepts length ≥4 while signup requires 8: align validation messages.
- Add `POST /api/auth/change-password` (current password required, bumps `tokenVersion`) and a Settings → "Security" tab UI for it.
- Team members created by an owner get a temp password: add `mustChangePassword` and force a change-password screen on first login.
- Add `POST /api/team/:id/reset-password` (owner only → new temp password + `mustChangePassword`), `PATCH /api/team/:id/active` (deactivate/reactivate; deactivated users cannot log in) and `DELETE /api/team/:id` (cannot remove the last owner). The `active` field exists in `TeamAccessUser` but nothing uses it.
- Email verification and forgot-password need an email provider. Create `server/mailer.ts` with an interface and an env-driven SMTP/Resend implementation (`MAIL_*` env vars). If unconfigured, the UI must say "email not configured" rather than pretend. Wire forgot-password + email verification to it.
- Signup currently lets anyone register any email without verification, and the global unique-email rule lets someone squat another person's address (including via owner-created team users). Require verified email before the account can be used once the mailer is configured.

**S7 — Security headers & CSP.**
- Production CSP must NOT contain `'unsafe-eval'` or `'unsafe-inline'` for scripts (Vite's production build doesn't need them; keep them only when `NODE_ENV !== 'production'` for HMR).
- `frame-ancestors`: default `'self'`. The `https://*.google.com` wildcard allows clickjacking from any Google subdomain. Read allowed ancestors from `FRAME_ANCESTORS` env; allow AI Studio only in non-production.
- Add `Cache-Control: no-store` to every `/api` response (workspace data contains PII). Add long-cache `immutable` to hashed `/assets/*`.
- Add `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `X-Frame-Options` fallback is not needed if CSP is correct.
- **Self-host the three fonts** (DM Sans, Plus Jakarta Sans, JetBrains Mono) and remove the Google Fonts `<link>` tags + CSP allowances. Loading from Google sends every user's IP to Google, which is a POPIA cross-border/operator disclosure issue you are not currently making.
- Global JSON body limit 100 kb; only the upload route gets ~3.5 MB.

**S8 — Authorization & PII leakage (the role filter is too loose).**
`GET /api/workspace` hands `staff` role users: every employee's phone/email/leave balance, **every leave request including reasons** (e.g. "Flu — medical certificate", "Child clinic appointment" = health data, POPIA special personal information), all email threads, and the company's full bank account details.
- Create `server/permissions.ts`: one explicit role × resource × action matrix. All routes and the workspace serializer use it. No role checks scattered in handlers.
- `staff`: receives only their OWN staff record and OWN leave requests (no reasons of others), no bank account number (show last 4 only), customers/products/documents/email as today.
- `accountant`: read-only on documents, expenses, products, reports; no customer notes (already stripped), no staff, no HR, no email.
- `owner`: everything.
- Add a `purpose` field to upload records (`hr-doc | receipt | product-photo | logo`). `GET /api/uploads/:id` must enforce purpose-based roles (HR docs owner-only; receipts owner+accountant; photos/logo any tenant user). Today any authenticated tenant user can fetch any upload they know the id of.
- Attached upload URLs (`photoUrl`, `receiptDataUrl`, `fileDataUrl`, `logoUrl`) are only checked with `startsWith('/api/uploads/')`. Validate against `^/api/uploads/upl-[0-9a-f-]{36}$`, confirm the upload exists, belongs to the same tenant, and has the right `purpose`. `logoUrl` currently accepts ANY `/assets/...` path.
- Per-tenant upload quota (e.g. 100 MB / 500 files) and a cleanup job for orphaned uploads. Serve non-image files with `Content-Disposition: attachment` and `Content-Security-Policy: sandbox`. Validate base64 strictly (regex + length) instead of relying on `Buffer.from` not throwing (it never throws).
- Add a write-only **audit log** per tenant (`auditLog[]`: who, what, entity, when, IP). Log: logins/failures, role changes, user create/deactivate, payments, voids, deletions, exports, settings changes. Owner-only read endpoint + a simple table on the Privacy/Settings page.

**S9 — Input validation (replace the fake sanitizer).**
`sanitizeText` mangles legitimate data (`<` → `‹`, so "R&D <5 days" and company names are corrupted) and is bypassable (`javajavascript:script:` survives the non-recursive `replace`). React already escapes output.
- Replace with: type check → trim → strip control chars → max length. No `<>` mangling, no `javascript:` hacks. Keep escaping at output.
- `parseBoundedNumber` treats `''`, `null`, `[]`, `false` as `0` (`Number('')===0`). Reject everything that isn't a finite number or a non-empty numeric string. Round money to 2 dp.
- `isValidISODate` is regex-only: `2026-13-45` passes. Parse as a real calendar date; require `dueDate >= issueDate`.
- Validate SA-specific fields: VAT number (10 digits, starts with 4), company reg (`YYYY/NNNNNN/NN`), SA phone, branch code (6 digits), bank account (digits, 6–16).
- `downloadCSV` in `utils/format.ts` is open to **CSV formula injection** (customer names starting with `=`, `+`, `-`, `@` execute in Excel). Prefix those cells with `'` and also neutralise tab/CR.
- Customer create/update: dedupe on email/phone with a warning; PUT must be able to clear `company`.

**S10 — Deletion & POPIA flows are incomplete or wrong.**
- Deleting your account when you are the only user deletes the user but leaves the entire tenant workspace (all PII) orphaned in the DB forever. Sole-user account deletion must also delete the workspace (with the same confirmation), or be blocked with a clear message.
- `deleteCustomerRecord` removes the customer and emails but leaves invoices/quotes with the customer's name and phone. Because SA tax law requires keeping invoices ~5 years, do this properly: anonymise PII on non-retained records, keep invoice financials, and show the user exactly what was erased vs retained and why. Update the privacy copy to match.
- `deleteUserAccountById` leaves the matching `staff[]` HR record (with email/phone) behind.
- Deletion requests ("Pending Review") are stored inside the **tenant's own workspace**: the platform operator never sees them, so the "we acknowledge within 1 business day" promise can't be kept. Add a platform-level `deletionRequests` queue at the DB root, log to console, and (when mailer is configured) email the Information Officer.
- `GET /api/privacy/export` omits `hrDocs`, `hrReminders`, `emailMessages`, `teamAccess`, uploads index and audit log, and gives `staff`/`accountant` users nothing about their own staff/leave records. Make it a complete POPIA s23 export per role.

**Phase 1 checklist (verify before replying):**
- [ ] Production login page shows no test accounts and no default password exists anywhere in the code.
- [ ] A corrupted `store.json` causes a loud failure and a `.corrupt-` copy, never a reseed.
- [ ] No token in any JSON response, no `sessionStorage` anywhere.
- [ ] Spoofing `X-Forwarded-For` does not reset the limiter.
- [ ] A `staff` user's `/api/workspace` JSON contains no other person's leave reasons and no full bank account number.
- [ ] CSV export of a customer named `=HYPERLINK("http://x","y")` is neutral in Excel.

---

## PHASE 2 — BUSINESS LOGIC & DATA INTEGRITY (the numbers are currently wrong in places)

**L1 — Overdue invoices never become overdue.** Nothing in the server derives it; `Overdue` exists only in seed data. Compute `Overdue` in the workspace serializer: invoice `Sent` (or partially paid) with `dueDate < today` → `Overdue`. Quotes past their date → `Expired`. Do not persist derived statuses.

**L2 — Timezone.** The server uses local server time (UTC in containers) for "today" via `getFullYear()/getMonth()/getDate()`, so between 00:00–02:00 SAST every date is yesterday. Create one shared date helper that always uses `Africa/Johannesburg` (server and client), and use it everywhere (`todayISO`, `offsetDateISO`, clock times, timestamps).

**L3 — Remove fabricated revenue.** `DashboardPage.tsx` adds `getBaselineSalesSeries()` (a hard-coded 30-day pattern of fake sales) to the real invoice totals, so every real tenant's chart shows invented revenue. Delete `data/seedData.ts` and its use. Chart = real invoices only, with a proper empty state ("No sales in the last 30 days yet") and a CTA.

**L4 — Profit report double counts.** `ReportsPage.tsx`: `netProfit = sales − COGS(from invoice line costs) − ALL expenses`, but expenses include the `Stock` category (stock purchases), which is already reflected in COGS. Exclude `Stock` from operating expenses (or switch to a clearly-labelled cash basis, but do not mix). Label the basis on screen ("Accrual basis, ex-VAT"). Add optional `vatAmount` to expenses so input VAT can be separated from cost.

**L5 — Fabricated timesheets (labour-law liability).** `POST /api/staff/:id/clock` adds a hard-coded `+1.5` hours on every clock-out, `hoursWorkedToday` never resets, and `clockedIn` persists across days. Store real time entries `{ staffId, clockIn: ISO, clockOut: ISO }`, compute hours from them, reset daily, show weekly totals. Delete the `+1.5`. (BCEA requires accurate time/pay records.)

**L6 — Leave logic.** `days` is client-supplied and unrelated to the date range; balances clamp at 0 silently; no overlap check. Compute working days from the range (exclude weekends and SA public holidays; keep a `data/saHolidays.ts` list for 2026–2027), reject overlapping requests, reject annual leave exceeding balance at request AND approval time, and track Sick/Family Responsibility usage per cycle with their BCEA entitlements shown.

**L7 — Payments.** `POST /api/documents/:id/pay` accepts any invoice including **Drafts**, can be called repeatedly (overwrites `paidAt`/method), has no amount, no partial payments, no idempotency. Replace with `payments[]` on the invoice (`{ id, amount, method, date, reference, recordedBy }`), allow only `Sent/Overdue/Partially Paid`, status derives from the sum, reject overpayment, and require an idempotency key. Show outstanding balance everywhere "owed" is calculated.

**L8 — Documents can't be edited, sent or voided.** There are no endpoints for Draft→Sent, editing a draft, or voiding. Drafts are therefore dead data, and stock is only deducted if an invoice is created as `Sent`.
- `PATCH /api/documents/:id` (drafts only), `POST /api/documents/:id/send` (Draft→Sent; deducts stock then), `POST /api/documents/:id/void` (reason required; restores stock; keeps the number, never deletes), and credit notes (`CN-001`) against paid/sent invoices.
- Quote → invoice conversion must reject Drafts and expired quotes unless the user confirms.

**L9 — Stock integrity.**
- Invoice creation and quote conversion deduct stock but write **no `stockMovements`** entries (only manual adjustments do), so the movement ledger and on-hand quantities diverge. Every deduction/restoration must write a movement with the document number as the reason.
- Insufficient stock is silently clamped (`Math.max(0, …)`), i.e. you can oversell with no trace. Reject with `409` and a clear message listing short items, unless an owner passes `allowBackorder: true`.
- Barcodes and SKUs are generated with `Math.random()` on both client (`StockPage.tsx`) and server. Random "barcodes" are not valid GS1 numbers. Generate sequential internal SKUs (`SKU-0001`) and leave barcode empty unless the user scans/enters one (validate EAN-13 check digit when entered).

**L10 — Never trust client prices.** `POST /api/documents` takes `unitPrice` and `costPrice` from the client. A staff user can send `costPrice: 0` to inflate margin or set arbitrary prices. When `productId` is given, take cost from the product record server-side; unit price defaults to the product price and may be overridden only within a permission/limit defined in `permissions.ts` (owner any, staff max X% off, logged to audit). Server computes and stores totals; client displays them.

**L11 — Money maths.** `calcDocumentTotals` does float math with no rounding, so VAT and totals will show cent errors. Single shared calc module used by server and client: round each line to 2 dp, VAT on the discounted subtotal rounded once, totals = sum of rounded parts. VAT rate comes from one constant/setting, not scattered `0.15`. Add unit tests for edge cases (R0.01 items, 50% discount, 3-decimal quantities).

**L12 — IDs and numbering.** `Date.now()` is used for IDs (`cus-…`, `doc-…`, `prd-…`, `lv-…`): two requests in the same millisecond collide. Use `crypto.randomUUID()`. Document numbering: per-tenant counters stored in settings (`nextInvoiceNumber`, `nextQuoteNumber`, configurable prefix), incremented atomically; numbers are never reused after a void.

**L13 — Offline queue is broken and dishonest.**
- The queue lives in React state: a refresh or tab close loses every queued change, but the Terms say changes are protected "until connectivity resumes". Persist it (IndexedDB or localStorage, per-user key, cleared on logout).
- Replay ignores failures and then clears the whole queue, silently losing anything the server rejected. Replay sequentially, stop on first failure, surface it in a "Sync issues" panel with Retry / Discard per item.
- No idempotency keys: a retry after a timeout creates duplicates. Add a client-generated `X-Idempotency-Key` per mutation; the server stores recent keys and returns the original result.
- A "simulate offline" toggle is exposed in the Dashboard UI to real users. Show it only when `import.meta.env.DEV` or demo mode.
- Queued writes against stale state (e.g. stock adjust) must be rebased by the server, not by the client.

**L14 — Mutations must not lie.**
`QuoteInvoiceBuilder.handleSave` calls `onClose()` even when `createDocument` returned `null` (failure), so a failed save destroys the user's whole form. `PaymentModal` and `DocumentModal` (convert/email) close before the request finishes. Every mutation function must return `{ ok, data, error }`; forms close only on success, keep their state on failure, show the error inline, and disable the submit button while pending (no double-submit; today there are **zero** busy/disabled guards on 8 of 9 pages, so double-clicking creates duplicate invoices).

**L15 — Email Centre is fake.** `POST /api/email` only appends a row to the database; nothing is sent. The UI toasts "Email sent & logged", attaches a fictitious `INV-001.pdf`, and falls back to `client@example.co.za` when the customer has no email.
- Use `server/mailer.ts` (Phase 1/S6) to send for real when configured; store `status: queued | sent | failed` with the provider error.
- When not configured: replace "Send" with "Open in my email app" (`mailto:` with subject/body prefilled) plus "Log as sent manually", and label rows "Drafted/Logged (not sent by CentricLabs)".
- Remove the `client@example.co.za` fallback; block sending when the customer has no email and prompt to add one.
- Attachments: either generate a real PDF server-side (e.g. `pdfkit`/`pdf-lib`, allowed for this task) and attach it, or remove all attachment claims.

**L16 — Billing is fake.** `Settings → Subscription` lets any owner switch between R499/R999/R1 999 plans for free with one click; nothing is charged and no limits are enforced, yet the Refund Policy talks about charges and 14-day refunds. Until a real gateway (PayFast) is integrated: relabel the tab "Plan (billing not yet active)", hide prices that imply a charge, and enforce nothing you don't actually enforce. If you integrate PayFast, do it server-side with signature verification of ITN callbacks.

**L17 — Tenant onboarding defaults are wrong and risky.** `createBlankWorkspace` pre-fills: bank = FNB, branch code = `250655`, address = "Pretoria, South Africa", and a default logo image from the platform's own assets. A new company's invoices will show someone else's logo and a bank/branch they didn't choose. `PaymentModal` also hard-codes "Pretoria showroom cash drawer". Start blank, add a required **onboarding checklist** (company details, VAT status, banking, logo optional) and block "Send invoice" until company name, address and banking details exist.

**Phase 2 checklist:**
- [ ] A new tenant's dashboard shows R0 and an empty chart, not invented sales.
- [ ] Creating a Sent invoice writes stock movements; overselling returns 409.
- [ ] An invoice 1 day past due shows Overdue without any manual step.
- [ ] Double-clicking "Save invoice" creates exactly one invoice.
- [ ] Killing the network mid-save keeps the form open with an error.
- [ ] Clock in/out produces real durations; nothing adds a flat 1.5 h.

---

## PHASE 3 — SOUTH AFRICAN COMPLIANCE (tax invoice, VAT, POPIA copy)

(Have an attorney/accountant sign off; implement the mechanics correctly.)

**C1 — "Tax Invoice" only when it legally is one.** `DocumentModal` and the builder title every invoice "Tax Invoice" even when `vatEnabled` is false or the company has no VAT number. Rules:
- Label = "Tax Invoice" only if the supplier is VAT-registered (valid VAT number set) AND VAT is charged. Otherwise "Invoice".
- Enabling VAT requires a valid VAT number in Settings; block it otherwise.
- A SARS tax invoice must show: the words "Tax Invoice", supplier name/address/VAT no., a unique sequential number, date, recipient name/address (and recipient VAT no. for invoices ≥ R5 000), description, quantity, value excl. VAT, VAT amount, total. Add customer `address` and `vatNumber` fields and show/require them accordingly. Verify the exact current requirements against SARS guidance.

**C2 — VAT summary report.** Output VAT (from invoices/credit notes) vs input VAT (from expenses with `vatAmount`) per 2-month VAT period, exportable CSV. State plainly it is a working aid, not a VAT201 submission.

**C3 — Privacy policy accuracy.** Audit `src/data/legalPolicies.ts` against what the app really does after Phases 1–2 and correct anything false:
- Offline storage claim (must match the new persisted queue).
- Deletion vs the 5-year tax retention (matches the new anonymise-and-retain behaviour).
- Operators/sub-processors and cross-border transfer: disclose the actual hosting provider and any email/payment providers. Remove the Google Fonts entry after self-hosting.
- Encryption: do not imply encryption at rest. If you do not implement it, say what you do protect. Implement at-rest encryption for uploads and bank details if feasible (AES-256-GCM with a key from env `DATA_ENCRYPTION_KEY`).
- Health data in leave reasons = special personal information: add the lawful-basis note and the owner-only access rule.
- Refund/billing text must match L16.
- Consent record: store the policy version hash, IP, user-agent with the acceptance timestamp. Show users which version they accepted and re-prompt when the version changes.
- Operator contact email domain (`ngomanewealth.co.za`) differs from the brand domain: confirm or unify; add the operator's company registration number and Information Officer registration status.

**Phase 3 checklist:**
- [ ] A non-VAT company cannot produce a document titled "Tax Invoice".
- [ ] Invoices ≥ R5 000 require customer name, address and VAT number when VAT is charged.
- [ ] Every claim in the policies is true of the running app.

---

## PHASE 4 — UI / UX / ACCESSIBILITY

**U1 — Real routing.** Navigation is a `useState` page switcher: no URLs, the browser back button exits the app, refresh dumps you on the Dashboard, nothing can be bookmarked or shared. Add hash or history routing (`#/invoices`, `#/invoices/INV-007`, `#/customers/cus-…`), restore state on refresh, set `document.title` per page, move focus to the page `<h1>` on route change, and keep the mobile back gesture inside the app.

**U2 — Error boundaries and states.** There is no error boundary: any render exception is a white screen. Add a root boundary and per-page boundaries with a friendly fallback + "Reload". Add loading skeletons for the initial workspace fetch, an error + Retry state when `/api/workspace` fails, and proper empty states (icon, one sentence, primary CTA) on every list page.

**U3 — Toasts are wrong.** `App.tsx` renders every toast with the same green check icon and navy style, even `tone: 'warning'` (errors show as success!). Add `success | info | warning | error` styles and icons. Mount the `aria-live` region permanently (a live region added at the same time as its content is often not announced), use `role="status"` for info/success and `role="alert"` for errors, keep errors on screen longer with a dismiss button, pause on hover.

**U4 — One shared `<Modal>`.** Builder, Document, Payment, Legal and others each re-implement Escape handling, and none that I read trap focus, restore focus, or lock background scroll. When two are open, one Escape closes both. Build `components/Modal.tsx`: focus trap, initial focus, return focus on close, scroll lock, top-most-only Escape, `aria-labelledby`, bottom-sheet behaviour on mobile, `inert` on the background. Replace all hand-rolled modals. Add `<ConfirmDialog>` and use it for: toggling expense paid/unpaid, declining/approving leave, voiding documents, clock-out, any deletion. Today there are no confirmations on state-flipping actions.

**U5 — Forms.**
- Labels aren't associated with inputs: across ~7 files there are ~45 `<label>` elements and `htmlFor` appears **zero** times outside Login/Settings/Privacy (the builder's labels are plain siblings). Use `useId()` and associate every control; mark required fields; add `inputMode`, `autoComplete`, `enterKeyHint`.
- Inline validation with `aria-invalid` + `aria-describedby`, an error summary at the top of long forms, and errors that stay until fixed.
- **Quantity bug:** `Math.max(1, Number(e.target.value))` snaps an emptied field straight back to `1`, so you can never clear the box and type a new number (typing `5` gives `15`). Keep the raw string in state, validate on blur.
- Inputs ≥16 px font on mobile (iOS zooms the page on focus below 16 px).

**U6 — Quote/Invoice builder is missing basics.**
- No editable unit price, no custom (free-text) line item, no line discount, no backdated issue date, no customer address/VAT number, no stock availability hint, no "save as draft then send" flow (L8). When there are no products, a new tenant can't create a single invoice. Add custom lines and per-line price/description editing (permission-gated per L10), a live "available: N" hint next to quantity, and low-stock warnings.
- Customer picker should be searchable (a `<select>` of hundreds of customers is unusable).

**U7 — Print/PDF.** `window.print()` is called from inside a fixed full-screen overlay, and the only print CSS is `.no-print { display:none }` on a few elements, so the page behind the modal can print too and long invoices get clipped. Write a real print stylesheet: print only the document canvas (`#print-area`), A4 portrait, 15 mm margins, `break-inside: avoid` on rows, repeat the table header, no shadows/backgrounds that waste ink. Do not call it "Save PDF" unless it genuinely produces one (use server-side PDF from L15 if built).

**U8 — Typography & touch targets.** The app is built almost entirely from `text-xs` (12 px) with a scattering of `text-[10px]`/`text-[11px]`. Body text must be 14–16 px; 12 px only for tertiary metadata; nothing under 12 px. Interactive targets ≥44×44 px on touch (many buttons are `py-1.5 text-xs` ≈ 28 px tall). Increase table row height on mobile.

**U9 — Responsive tables.** Convert wide tables to stacked cards below `md`, add sticky headers on desktop, column sorting, search, and pagination (25/50/100) so a few hundred rows don't render at once. Add `safe-area-inset-bottom` padding to the fixed mobile tab bar and to the toast container so they clear iPhone home bars.

**U10 — Login screen.**
- `role="tablist"` is used for the Sign in / Create workspace switch with no `tabpanel`, no `aria-controls`, no arrow-key support. Either implement tabs properly or use two plain buttons/links.
- Add "Forgot password?", live password-strength/requirements feedback, `autoFocus` on the first field, a visible lockout/Retry-After message, and generic error text that doesn't reveal whether an email exists.
- Show real stats/proof instead of unverifiable marketing claims ("Create quotes in under 60 seconds").

**U11 — Charts.** `Charts.tsx` gives each SVG an `aria-label` only. Add a "View as table" toggle (same data), pattern or label encoding so color isn't the only signal, and axis/legend text ≥12 px. Format currency with the shared formatter.

**U12 — Contrast & color.** Audit every `text-slate-400/500` on white or slate-50 (fails 4.5:1 for small text), disabled/placeholder text, and teal-on-white links. Fix to ≥4.5:1 (≥3:1 only for large text and non-text UI).

**U13 — Number & currency formatting.** `formatZAR` post-processes `toLocaleString('en-ZA')` output with `replace(/,/g, '.')`. It happens to work where the runtime's `en-ZA` data uses a decimal comma, and silently produces `12.450.00` on runtimes that fall back to en-US formatting. Replace with a deterministic formatter built from `Intl.NumberFormat(...).formatToParts` (or manual grouping) with unit tests. Pick ONE SA convention and apply it everywhere, including CSV export (no thousands separators in CSV).

**U14 — Copy and polish.** Remove the placeholder `Thabo Ngomane` / `Pretoria Solar Traders` examples if they appear as real defaults, sentence-case consistency, no dead buttons (audit every button has a handler and a result), consistent date format (`dd MMM yyyy`) and time zone label.

**Phase 4 checklist:**
- [ ] Refresh and back button keep you in place; deep links work.
- [ ] Keyboard-only: you can complete login → create customer → create invoice → record payment without a mouse, focus never lost.
- [ ] Failed actions show red errors, not green ticks.
- [ ] Printing an invoice prints only the invoice.
- [ ] Lighthouse accessibility ≥ 95 on login, dashboard, invoices, stock.

---

## PHASE 5 — BUILD, DEPLOY & HOUSEKEEPING

**B1 — Scripts are wrong.** `npm start` runs `node server.ts` with **no build step and no `NODE_ENV=production`**, so a naive deploy serves the Vite *dev* server (source files, source maps, HMR). `build` only builds the frontend. `clean` references a `server.js` that is never produced. Fix:
- `build`: `vite build && esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server/server.js`
- `start`: `NODE_ENV=production node dist-server/server.js`
- `dev`: `tsx server.ts`
- In production the server must fail fast if `dist/` is missing or `SESSION_SECRET` is unset, and must never mount Vite.
- SPA fallback: return `404` (not `index.html`) for requests whose path has a file extension.

**B2 — Dependencies and config.**
- Remove unused packages: `@google/genai`, `motion`, `autoprefixer` (Tailwind v4 doesn't need it): none are imported anywhere. Remove `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` from `metadata.json` and `GEMINI_API_KEY` from `.env.example`/README unless a real Gemini feature is added.
- Rename package from `react-example` to `centriclabs-sme-suite`.
- Delete unused assets (`public/assets/aistudio/c3432b71…jpg`, `1a762fef…jpg` aren't referenced). Replace the JPEG logo with an SVG/WebP and add `width`/`height` to prevent layout shift.
- `tsconfig.json`: set `"strict": true` (it is currently off, so `any` leaks everywhere), fix every resulting error, and add `"noUncheckedIndexedAccess": true` if the fallout is manageable. Include only `src`, `server`, `server.ts`.
- Add `compression` and request-ID logging; never log request bodies or PII. Add `GET /healthz`.

**B3 — Tests.** Add Vitest: unit tests for the shared money/VAT calc, formatters, date helpers (SAST boundary at 00:30), SA validators; and Supertest API tests for the **permission matrix** (every route × every role returns the expected 200/401/403), tenant isolation (user from tenant A cannot read/modify tenant B by id), idempotency, payments, stock deduction/oversell, and deletion flows. Add `npm test` and run it in `npm run lint`'s CI step.

**B4 — Docs.** Replace the boilerplate README: what it is, env vars table, run/build/deploy, data/backup location and restore procedure, role matrix, security model, known limitations (including "JSON file store is single-instance; migrate via `server/repo.ts`").

**Phase 5 checklist:**
- [ ] `npm run build && npm start` serves the built app with `NODE_ENV=production` and no Vite code in the response.
- [ ] `npm run lint` passes with `strict` on.
- [ ] `npm test` passes and includes the role × route matrix.
- [ ] No unused dependency or asset remains.

---

## FINAL AUDIT (paste after Phase 5)

Re-audit the whole codebase against every ID above (S1–S10, L1–L17, C1–C3, U1–U14, B1–B4). Output:
1. A table of every ID with status (done / partial / not done) and the file/line proving it.
2. Any NEW issue you introduced or discovered, with severity.
3. A list of anything that needs a human decision (legal wording, hosting, payment gateway, email provider).
Be harsh. Do not mark anything done that you have not verified by reading the final file.
