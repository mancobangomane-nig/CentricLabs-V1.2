# CentricLabs SME Suite — Data Model & Persistence Inventory (`v1.2` Baseline)

**Sources:** `/src/types/index.ts`, `/server/repo.ts`, `/src/context/AppContext.tsx`, `/src/components/CookieBanner.tsx`.

---

## 1. Root Persistence Schema (`DatabaseSchema` in `${DATA_DIR:-.data}/store.json`)

```json
{
  "users": "StoredUserRecord[]",
  "tenants": "Record<tenantId, TenantWorkspace>",
  "uploads": "Record<uploadId, StoredUploadRecord>",
  "deletionRequests": "PlatformDeletionQueueItem[] (capped 2,000)",
  "idempotency": "Record<compositeKey, IdempotencyRecord> (24h TTL, soft-pruned >1,000)",
  "resetTokens": "Record<sha256TokenHash, OneTimeTokenRecord> (1h expiry)",
  "verificationTokens": "Record<sha256TokenHash, OneTimeTokenRecord> (24h expiry)"
}
```

Current workspace baseline (`/.data/store.json`): initialized empty schema (`users: []`, `tenants: {}`, `uploads: {}`, `deletionRequests: []`, `idempotency: {}`, `resetTokens: {}`, `verificationTokens: {}`). No production or customer data present.

---

## 2. Server-Only Records (`/server/repo.ts`)

| Entity | Key Fields | Sensitivity & Lifecycle Notes |
| --- | --- | --- |
| `StoredUserRecord` | `id` (`usr-*`), `tenantId`, `name`, `email`, `passwordHash` (`salt:scryptHex`), `role` (`owner\|staff\|accountant`), `title`, `phone`, `active`, `mustChangePassword?`, `emailVerified`, `tokenVersion`, `consent?` (`UserConsentRecord`) | Never serialized directly to clients; stripped via `toAuthUser`. `tokenVersion` invalidates sessions globally for that user. |
| `StoredUploadRecord` | `id` (`upl-<uuid>`), `tenantId`, `uploadedByUserId`, `purpose` (`hr-doc\|receipt\|product-photo\|logo`), `mimeType`, `originalName`, `diskFileName`, `sizeBytes`, `encrypted?`, `createdAt` | Binary bytes stored in `${DATA_DIR}/uploads/<diskFileName>` (`0600`), encrypted with `CLENC1` + AES-256-GCM when `DATA_ENCRYPTION_KEY` is valid. |
| `PlatformDeletionQueueItem` | `DataDeletionRequest` + `tenantId`, `companyName` | Cross-tenant operator queue at DB root; capped at 2,000 newest entries. |
| `IdempotencyRecord` | `key`, `tenantId`, `method`, `path`, `statusCode`, `body`, `createdAt` | Keyed by `${tenantId}:${method}:${reqPath}:${key}`; expires after 24 h on read or when total keys exceed 1,000. |
| `OneTimeTokenRecord` | `tokenHash` (SHA-256 hex), `userId`, `expiresAt` | Single-use deletion on consume; unredeemed expired tokens are not pruned periodically. |

---

## 3. Tenant Workspace & Domain Entities (`TenantWorkspace` & `/src/types/index.ts`)

| Collection / Field | Entity Shape | Key Invariants & Notes |
| --- | --- | --- |
| `products: Product[]` | `id` (`prd-*`), `sku` (`SKU-0001`), `barcode` (validated EAN-13 or `''`), `name`, `category`, `price`, `cost`, `quantity`, `lowStockLevel`, `isService?`, `photoUrl?` | Services default `quantity: 99`, `lowStockLevel: 0` and bypass physical stock checks. |
| `stockMovements: StockMovement[]` | `id` (`mov-*`), `productId`, `productName`, `type` (`in\|out\|adjustment`), `quantityChange`, `reason`, `date` (SAST), `recordedBy` | Prepend-ordered audit trail for opening stock, manual adjustments, invoice sends, quote conversions, voids, and restocking credit notes. |
| `customers: Customer[]` | `id` (`cus-*`), `name`, `company`, `phone` (normalized `+27`), `email`, `address?`, `vatNumber?`, `notes`, `createdAt` (SAST) | `notes` stripped (`''`) in `accountant` serialization. On POPIA erasure, record is removed while invoices retain anonymised text. |
| `documents: QuoteInvoice[]` | `id` (`doc-*`), `type` (`quote\|invoice\|credit_note`), `number`, `customerId`, snapshots (`customerName`, `customerCompany`, `customerPhone`, `customerAddress?`, `customerVatNumber?`), `issueDate`, `dueDate`, `items: LineItem[]`, `vatEnabled`, `discountPercent`, `status`, `payments?: DocumentPayment[]`, `paymentMethod?`, `paidAt?`, `notes?`, `convertedFromQuoteId?`, `voidReason?`, `voidedAt?`, `voidedBy?`, `creditForDocumentId?`, `creditForNumber?` | `Overdue` and `Expired` statuses are **derived dynamically** in `serializeWorkspaceForRole`, never persisted. Embedded `LineItem` (`id`, `productId?`, `description`, `quantity`, `unitPrice`, `costPrice`, `discountPercent?`). `DocumentPayment` (`id`, `amount`, `method`, `date`, `reference?`, `recordedBy`). |
| `expenses: Expense[]` | `id` (`exp-*`), `date`, `category` (`Rent\|Stock\|Fuel\|Data\|Salaries\|Marketing`), `supplier`, `description`, `amount` (incl. VAT), `vatAmount?`, `paid`, `receiptName?`, `receiptDataUrl?` | Stripped completely (`[]`) for `staff`. `Stock` category excluded from Accrual P&L Operating Expenses to prevent COGS double counting. |
| `staff: StaffMember[]` | `id` (`stf-*`), `name`, `role`, `phone`, `email`, `startDate`, `leaveBalance`, `sickLeaveUsed?`, `familyLeaveUsed?`, `clockedIn`, `clockInTime?`, `hoursWorkedToday`, `hoursWorkedWeek?`, `probationEndDate?`, `contractRenewalDate?` | Clock and usage metrics are recomputed on read by `computeStaffMetrics` from `timeEntries` and approved `leaveRequests`. Linked to user login **by matching lowercase email** (`serializeWorkspaceForRole`). |
| `timeEntries: TimeEntry[]` | `id` (`te-*`), `staffId`, `date` (SAST), `clockIn` (ISO), `clockOut?` (ISO), `durationHours?` | Append-only clock sessions; open sessions (`!clockOut`) drive live elapsed today/week hours. |
| `leaveRequests: LeaveRequest[]` | `id` (`lv-*`), `staffId`, `staffName`, `type` (`Annual\|Sick\|Family Responsibility`), `startDate`, `endDate`, `days` (SA working days), `reason`, `status` (`Pending\|Approved\|Declined`) | `reason` may contain POPIA special personal info (health). Scoped to `owner` (all) or `staff` (own records only). |
| `hrDocs: HRDocument[]` | `id` (`hrd-*`), `staffId`, `staffName`, `docType` (`ID Copy\|Employment Contract\|Payslip`), `fileName`, `uploadedAt`, `fileSize`, `fileDataUrl?` | Owner-only (`[]` for `staff`/`accountant`). |
| `hrReminders: HRReminder[]` | `id`, `staffId`, `staffName`, `title`, `dueDate`, `type` (`Contract Renewal\|Probation Review`), `completed` | Owner-only (`[]` for `staff`/`accountant`). |
| `emailMessages: EmailMessage[]` | `id` (`em-*`), `customerId`, `toEmail`, `subject`, `body`, `direction`, `timestamp` (SAST), `templateTag?`, `attachmentLabel?`, `status?` (`queued\|sent\|failed\|logged-only`), `providerError?`, `sentBy?` | Hidden from `accountant`. Deleted per customer upon POPIA customer erasure. |
| `settings: BusinessSettings` | `companyName`, `tradingAs`, `vatNumber`, `regNumber`, `address`, `phone`, `email`, `vatEnabledByDefault`, `currency` (`'ZAR'`), `bankName`, `accountName`, `accountNumber` (encrypted if key set; masked for non-owners), `branchCode`, `accountType`, `logoUrl?`, `plan` (`starter\|growth\|pro`), prefixes (`INV`/`QUO`/`CN`), counters (`nextInvoiceNumber`, `nextQuoteNumber`, `nextCreditNoteNumber`), `allowBackorder?`, `onboardingCompleted?` | `onboardingCompleted` is recomputed on serialization (`companyName`, `address`, `bankName`, `accountNumber`, `branchCode` non-empty). |
| `teamAccess: TeamAccessUser[]` | `id`, `name`, `email`, `role`, `active`, `mustChangePassword?`, `emailVerified?` | Owner-only. Mirrors `StoredUserRecord` subset for the tenant. |
| `deletionRequests: DataDeletionRequest[]` | `id`, `reference` (`DEL-NNNN`), `requestedByUserId`, `requestedByName`, `requestedByEmail`, `scope`, `targetLabel`, `reason`, `status`, `createdAt` | Scoped to owner (all tenant requests) or requesting user only. |
| `auditLog: AuditLogEntry[]` | `id` (`aud-*`), `timestamp` (UTC ISO), `actorUserId?`, `actorEmail?`, `actorName?`, `action`, `entityType`, `entityId?`, `details?`, `ip?` | Capped at 1,000 entries stored per tenant; serializer returns newest 100 (`GET /api/audit-logs` returns up to 1,000). Owner-only. |

---

## 4. Browser Persistence (`localStorage` & Cookies)

| Key / Cookie | Scope | Format / Contents | Retention / Clearing |
| --- | --- | --- | --- |
| `cl_session` cookie | All authenticated sessions | `encodeURIComponent(base64url(SessionPayload) + '.' + hmacSha256)` (`HttpOnly`) | 2 h idle / 8 h absolute / cleared on logout or `tokenVersion` mismatch |
| `cl_cookie_consent` (`localStorage`) | Browser-wide (`CookieBanner.tsx`) | `{ essential: true, preferences: boolean, savedAt: ISO, version: string }` | Persistent until cleared by user |
| `cl_offline_queue_<userId>` (`localStorage`) | Per authenticated user (`AppContext.tsx`) | JSON array of `QueuedRequest { id, label, url, method, body, idempotencyKey, error? }` | Removed on explicit `logout()`, discard, or successful sequential replay |

---

## 5. Persistence Operations & Failure Semantics (`/server/repo.ts`)

1. **Read & Cache (`loadDb`):** Loads once into module-level `dbCache`. If `store.json` is missing, seeds empty DB (or demo DB when `SEED_DEMO=true`). If `store.json` fails JSON parsing or `{ users[], tenants{} }` shape checks, copies raw file to `store.corrupt-<ISO>.json` and throws to abort startup (`server.ts:3145`).
2. **Coalesced Atomic Write (`scheduleSave` → `performAtomicDiskWrite`):** Schedules a `50 ms` unref'd timer (`writeTimer`), increments `writeCount`, rotates backup if `writeCount % 20 === 0` or `>= 15 min` elapsed (retaining newest 20 in `backups/`), writes formatted JSON (`mode: 0o600`) to `store.json.<uuid>.tmp`, and atomically renames over `store.json`. Registered `SIGINT` and `SIGTERM` hooks invoke `flushWritesSync()`.
3. **Observed Data-Model Gaps:**
   - Adding a team member (`POST /api/team` → `addTeamUserToTenant`) does **not** create a `StaffMember` row in `ws.staff`, leaving invited `staff` accounts without a staff/leave profile unless seeded.
   - `creditNotePrefix` and `nextCreditNoteNumber` exist in `BusinessSettings` (`repo.ts:338-341`), but `PUT /api/settings` ignores both fields.
   - `db.users[].email` is globally unique across all tenants (`findUserByEmail`), preventing the same email address from belonging to two separate SME workspaces.
   - Unexpired/expired entries in `resetTokens` and `verificationTokens` lack background/write pruning; `deleteTenantWorkspace` does not purge `idempotency` or token maps.
