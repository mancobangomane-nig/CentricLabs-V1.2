# CentricLabs SME Suite — HTTP API Inventory (`v1.2` Baseline)

**Server Entry:** `/server.ts` (Express 4, `trust proxy` via `TRUST_PROXY_HOPS`, JSON limit `100kb` default / `3.5mb` on `/api/uploads`).  
**Global `/api` Pipeline (`server.ts:234-372`):** `compression()` → `X-Request-Id` & safe request logging → Security headers + CSP + `Cache-Control: no-store, private` → JSON parser → `scrubObject` → CSRF Origin/`Sec-Fetch-Site` gate on mutating methods → `apiLimiter` (240 req/min/IP).

---

## 1. Health & Public Metadata

| Method & Path | Line | Auth | Rate Limit | Request / Params | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `GET /healthz` | `460` | Public | None (outside `/api`) | — | `200` `{ ok: true, status: 'healthy', timestamp }` |
| `GET /api/meta` | `464` | Public | `apiLimiter` | — | `200` `{ demo, mailConfigured, policyVersion, encryptionAtRest }` |

---

## 2. Authentication & Account Lifecycle (`/api/auth/*`)

| Method & Path | Line | Auth | Rate / CSRF / Idem | Request Body | Response / Behaviour |
| --- | --- | --- | --- | --- | --- |
| `GET /api/auth/me` | `474` | `requireAuth` | `apiLimiter` | — | `200` `{ user: AuthUser }` (re-checks active user & `tokenVersion`) |
| `POST /api/auth/login` | `484` | Public | `loginLimiter` (25 IP, 8 email / 15m + backoff), CSRF | `{ email, password }` | Sets `cl_session` HttpOnly cookie; `200` `{ user }`; `401` / `403` (inactive/unverified) |
| `POST /api/auth/signup` | `562` | Public | `signupTeamLimiter` (10 / 15m), CSRF | `{ name, companyName, phone?, email, password, acceptedTerms, acceptedPrivacy, marketingOptIn? }` | Creates owner + blank tenant; sets cookie or sends verification email (`201`); `409` duplicate email |
| `POST /api/auth/verify-email` | `670` | Public | `apiLimiter`, CSRF | `{ token }` | Consumes SHA-256 hashed verification token; `200` `{ ok, message }` |
| `POST /api/auth/logout` | `693` | Optional cookie | `apiLimiter`, CSRF | — | Bumps `tokenVersion` server-side + clears `cl_session` cookie; `200` `{ ok: true }` |
| `POST /api/auth/change-password` | `715` | `requireAuth` | `apiLimiter`, CSRF | `{ currentPassword, newPassword }` | Verifies current password, clears `mustChangePassword`, bumps `tokenVersion`, re-issues cookie; `200` `{ ok, user }` |
| `POST /api/auth/forgot-password` | `775` | Public | `forgotPasswordLimiter` (6 IP, 4 email / 15m), CSRF | `{ email }` | `503` if mailer unconfigured; else creates 1 h reset token & returns non-enumerating `200` |
| `POST /api/auth/reset-password` | `818` | Public | `apiLimiter`, CSRF | `{ token, newPassword }` | Consumes reset token, updates password, verifies email, bumps `tokenVersion`; `200` |

---

## 3. Workspace Snapshot & File Uploads

| Method & Path | Line | Auth & RBAC (`server/permissions.ts`) | CSRF / Idem | Request / Params | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `GET /api/workspace` | `859` | `requireAuth` (All roles) | — | — | `200` Role-scoped `serializeWorkspaceForRole(ws, req.auth)` |
| `POST /api/uploads` | `869` | `requireAuth` + `canUploadForPurpose` (`owner`: all; `staff`: `product-photo` only; `accountant`: none) | CSRF, `3.5mb` JSON, No Idem | `{ purpose, fileName, mimeType, dataBase64 }` | Strict base64 (≤2 MB), magic-byte verified PNG/JPG/WEBP/PDF, tenant quota (`100 MB` / `500` files), optional AES-256-GCM; `201` `{ upload }` |
| `GET /api/uploads/:id` | `924` | `requireAuth` + `canAccessUploadPurpose` (`hr-doc`: owner; `receipt`: owner/accountant; `product-photo`/`logo`: all) | — | Param `id` (`upl-<uuid>`) | Decrypts if encrypted; `CSP: sandbox`, `nosniff`, `attachment` (PDF) or `inline` (images) |

---

## 4. Customers & CRM (`/api/customers*`)

| Method & Path | Line | Auth & RBAC | CSRF / Idem | Request Body | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `POST /api/customers` | `961` | `customers:create` (`owner`, `staff`) | CSRF, `checkIdempotency` | `{ name, company?, phone, email?, address?, vatNumber?, notes? }` | Normalizes SA phone, validates email/VAT, computes duplicate email/phone `warnings[]`; `201` `{ customer, warnings }` |
| `PUT /api/customers/:id` | `1025` | `customers:update` (`owner`, `staff`) | CSRF, **No Idem** | Partial `{ name, company, phone, email, address, vatNumber, notes }` | Allows clearing `company`; returns duplicate `warnings[]`; `200` `{ customer, warnings }` |

---

## 5. Products & Inventory (`/api/products*`)

| Method & Path | Line | Auth & RBAC | CSRF / Idem | Request Body | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `POST /api/products` | `1099` | `products:create` (`owner`, `staff`) | CSRF, `checkIdempotency` | `{ name, category?, price, cost, quantity, lowStockLevel, isService?, barcode?, sku?, photoUrl? }` | Validates EAN-13 if non-empty; sequential `SKU-NNNN`; creates opening `StockMovement`; `201` `{ product }` |
| `POST /api/products/:id/adjust` | `1176` | `stock_adjust:create` (`owner`, `staff`), `backorder:create` (`owner` only) | CSRF, `checkIdempotency` | `{ delta, type: 'in'\|'out'\|'adjustment', reason?, allowBackorder? }` | Rejects services (`400`) & negative stock without owner backorder (`409`); writes `StockMovement`; `200` `{ ok, product, movement }` |

---

## 6. Quotes, Invoices, Payments, Credit Notes & PDFs (`/api/documents*`)

| Method & Path | Line | Auth & RBAC | CSRF / Idem | Request Body | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `POST /api/documents` | `1445` | `documents:create` (`owner`, `staff`); `backorder:create` (`owner`); price override policy | CSRF, `checkIdempotency` | `{ type: 'quote'\|'invoice', status?: 'Draft'\|'Sent', customerId, issueDate, dueDate, vatEnabled, discountPercent, notes?, allowBackorder?, items[] }` | Resolves catalog costs server-side, enforces SARS ≥ R 5 000 recipient VAT+address + supplier onboarding/VAT, deducts stock on `Sent` invoice, increments sequence counters; `201` `{ document }` |
| `PATCH /api/documents/:id` | `1582` | `documents:update` (`owner`, `staff`) | CSRF, **No Idem** | Same fields as create | `Draft` status only (`409` otherwise); recalculates lines & SARS compliance; `200` `{ document }` |
| `POST /api/documents/:id/send` | `1663` | `documents:update` (`owner`, `staff`), `backorder:create` (`owner`) | CSRF, **No Idem** | `{ allowBackorder? }` | Transitions `Draft` → `Sent`; checks SARS/onboarding & deducts stock + writes `StockMovement` for invoices; appends audit log; `200` `{ document }` |
| `POST /api/documents/:id/convert` | `1740` | `documents:create` (`owner`, `staff`), `backorder:create` (`owner`) | CSRF, `checkIdempotency` | `{ confirmExpired?, allowBackorder? }` | Converts `Sent` (or confirmed `Expired`) quote → `Sent` invoice (+14d due date), deducts stock, marks quote `Converted`; `201` `{ invoice }` |
| `POST /api/documents/:id/pay` | `1845` | `payments:create` (`owner`, `staff`) | CSRF, `checkIdempotency` | `{ method, amount?, reference? }` | Invoices in `Sent\|Overdue\|Partially Paid` only; caps at `balanceDue`; appends `DocumentPayment`; transitions to `Partially Paid` or `Paid`; logs audit; `200` |
| `POST /api/documents/:id/void` | `1935` | `document_void:create` (`owner` only) | CSRF, `checkIdempotency` | `{ reason }` (≥3 chars) | Marks `Voided`, preserves doc number, restores stock for non-draft invoices + writes `StockMovement`, logs audit; `200` |
| `POST /api/documents/:id/credit-note` | `2016` | `credit_note:create` (`owner` only) | CSRF, `checkIdempotency` | `{ reason?, restockItems? }` | Issues `CN-NNN` for active invoice, optionally restocks all invoice line products, logs audit; `201` `{ creditNote }` |
| `GET /api/documents/:id/pdf` | `2117` | `documents:read` (`owner`, `staff`, `accountant`) | — | Param `id` | Generates PDFKit A4 buffer (`application/pdf`, `attachment`) using role-serialized settings (`accountNumber` masked for non-owners) |

---

## 7. Expenses, Staff Clock/Leave, HR Vault & Email

| Method & Path | Line | Auth & RBAC | CSRF / Idem | Request Body | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `POST /api/expenses` | `2141` | `expenses:create` (`owner`) | CSRF, `checkIdempotency` | `{ date?, category, supplier, description?, amount, vatAmount?, paid?, receiptName?, receiptDataUrl? }` | Validates `vatAmount <= amount` and `receipt` upload ref; `201` `{ expense }` |
| `PATCH /api/expenses/:id/toggle-paid` | `2192` | `expenses:update` (`owner`) | CSRF, **No Idem** | — | Flips `expense.paid`; `200` `{ ok, paid }` |
| `POST /api/staff/:id/clock` | `2213` | `staff:read` (`owner`) or `staff:read_own` (`staff` own email only) | CSRF, **No Idem** | — | Opens `TimeEntry` (SAST date + ISO timestamp) or closes active entry computing `durationHours`; `200` `{ ok }` |
| `POST /api/leave` | `2267` | `leave:read` (`owner`) or `leave:read_own` (`staff` own profile) | CSRF, `checkIdempotency` | `{ staffId, type, startDate, endDate, reason? }` | Server-computes `countSAWorkingDays`, rejects 0 working days (`400`), overlapping non-declined dates (`409`), and annual excess (`400`); `201` `{ leaveRequest }` |
| `POST /api/leave/:id/decide` | `2352` | `leave_decide:update` (`owner` only) | CSRF, **No Idem** | `{ decision: 'Approved'\|'Declined' }` | Checks `Pending` status (`409`) & remaining annual leave balance on approval (`400`), deducts `leaveBalance`; `200` `{ ok }` |
| `POST /api/hr/documents` | `2400` | `hr:create` (`owner` only) | CSRF, `checkIdempotency` | `{ staffId, docType, fileName?, fileSize?, fileDataUrl }` | Validates `hr-doc` upload ref & staff member; `201` `{ hrDoc }` |
| `POST /api/hr/reminders/:id/toggle` | `2442` | `hr:update` (`owner` only) | CSRF, **No Idem** | — | Flips `completed` boolean on `HRReminder`; `200` `{ ok }` |
| `POST /api/email` | `2456` | `email:create` (`owner`, `staff`) | CSRF, `checkIdempotency` | `{ customerId, subject, body, templateTag?, attachmentDocId?, logManual? }` | Blocks missing/invalid customer email (`400`), generates real PDF attachment if `attachmentDocId` given; sends via `mailer` or logs `logged-only` (`503` if unconfigured & `!logManual`); `201` / `502` |

---

## 8. Settings, Team, Audit Logs & POPIA Privacy

| Method & Path | Line | Auth & RBAC | CSRF / Idem | Request Body | Response / Notes |
| --- | --- | --- | --- | --- | --- |
| `PUT /api/settings` | `2560` | `settings:update` (`owner` only) | CSRF, **No Idem** | Business, VAT, SA phone/reg/VAT, bank/branch/account (`DATA_ENCRYPTION_KEY`), `logoUrl`, prefixes, forward-only `nextInvoiceNumber`/`nextQuoteNumber`, `plan`, `allowBackorder` | Encrypts `accountNumber`, audits `settings.updated`; `200` `{ settings }` |
| `POST /api/team` | `2706` | `team:create` (`owner` only) | `signupTeamLimiter`, CSRF, **No Idem** | `{ name, email, role, tempPassword }` | Creates verified user with `mustChangePassword: true` + audits; `409` email exists; `201` `{ member }` |
| `PATCH /api/team/:id/role` | `2753` | `team:update` (`owner` only) | CSRF, **No Idem** | `{ role }` | Cannot self-downgrade Owner; bumps target `tokenVersion`; audits; `200` |
| `POST /api/team/:id/reset-password` | `2786` | `team:update` (`owner` only) | CSRF, **No Idem** | `{ tempPassword }` | Sets `mustChangePassword: true`, bumps target `tokenVersion`, audits; `200` |
| `PATCH /api/team/:id/active` | `2823` | `team:update` (`owner` only) | CSRF, **No Idem** | `{ active: boolean }` | Cannot self-deactivate or deactivate last Owner; bumps `tokenVersion`, audits; `200` |
| `DELETE /api/team/:id` | `2854` | `team:delete` (`owner` only) | CSRF, **No Idem** | — | Cannot self-delete or delete last Owner; removes user & matching `staff[]` HR records, audits; `200` |
| `GET /api/audit-logs` | `2882` | `audit:read` (`owner` only) | — | — | `200` `{ auditLog }` (up to 1,000 stored entries) |
| `PATCH /api/privacy/consent` | `2892` | `requireAuth` (Any user) | CSRF, **No Idem** | `{ marketingOptIn, acceptPolicy? }` | Records `POLICY_VERSION`, IP, User-Agent, timestamps; `200` `{ consent, user }` |
| `GET /api/privacy/export` | `2910` | `requireAuth` (Any user) | — | — | POPIA s23 role-scoped JSON export + `uploadsIndex`; audits `popia.data_exported`; `200` |
| `POST /api/privacy/deletion-request` | `2956` | `requireAuth` (Owner required for `customer-record` / `entire-workspace`) | CSRF, **No Idem** | `{ scope, customerId?, reason?, confirmed, executeNow?, password? }` | Queues to tenant + central `db.deletionRequests` + IO email if configured; if `executeNow` + valid password: anonymises customer docs / deletes sole-user workspace / deletes workspace; `200` or `201` |

---

## 9. Fallback Handlers (`server.ts:3127-3181`)

- `USE /api` → `404` `{ error: 'API endpoint not found.' }`
- Non-API `GET *` (production): returns `404` for requests with file extensions (`/\.[a-zA-Z0-9]{1,8}$/`), otherwise serves `dist/index.html` with `Cache-Control: no-cache`.
