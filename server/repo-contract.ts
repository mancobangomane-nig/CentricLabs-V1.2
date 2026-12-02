import type {
  ActiveSessionInfo,
  AuditLogEntry,
  BusinessSettings,
  Customer,
  DataDeletionRequest,
  EmailMessage,
  Expense,
  GoodsReceivedNote,
  HRDocument,
  HRReminder,
  InventoryLocation,
  LeaveRequest,
  Product,
  PurchaseOrder,
  QuoteInvoice,
  StaffMember,
  StockAdjustmentRequest,
  StockMovement,
  Stocktake,
  Supplier,
  TeamAccessUser,
  TimeEntry,
  UploadPurpose,
  UserConsentRecord,
  UserRole,
} from '../src/types/index.ts';

export interface StoredUserRecord {
  id: string;
  uid?: string;
  tenantId: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  title: string;
  phone: string;
  active: boolean;
  mustChangePassword?: boolean;
  emailVerified: boolean;
  tokenVersion: number;
  mfaEnabled?: boolean;
  mfaPendingSecretEnc?: string;
  mfaSecretEnc?: string;
  mfaLastStep?: number;
  mfaBackupCodeHashes?: string[];
  consent?: UserConsentRecord;
}

export interface SessionRecord {
  id: string;
  userId: string;
  tenantId: string;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
  revokedAt?: string;
}

export interface StoredUploadRecord {
  id: string;
  tenantId: string;
  uploadedByUserId: string;
  purpose: UploadPurpose;
  mimeType: string;
  originalName: string;
  diskFileName: string;
  storageKey?: string;
  sizeBytes: number;
  sha256?: string;
  encrypted?: boolean;
  retentionUntil?: string;
  createdAt: string;
}

export interface PlatformDeletionQueueItem extends DataDeletionRequest {
  tenantId: string;
  companyName: string;
}

export interface IdempotencyRecord {
  key: string;
  tenantId: string;
  method: string;
  path: string;
  statusCode: number;
  body: unknown;
  createdAt: number;
}

export interface OneTimeTokenRecord {
  tokenHash: string;
  userId: string;
  expiresAt: number;
}

export interface TenantWorkspace {
  tenantId: string;
  locations?: InventoryLocation[];
  products: Product[];
  stockMovements: StockMovement[];
  suppliers?: Supplier[];
  purchaseOrders?: PurchaseOrder[];
  goodsReceivedNotes?: GoodsReceivedNote[];
  stocktakes?: Stocktake[];
  stockAdjustments?: StockAdjustmentRequest[];
  customers: Customer[];
  documents: QuoteInvoice[];
  expenses: Expense[];
  staff: StaffMember[];
  timeEntries: TimeEntry[];
  leaveRequests: LeaveRequest[];
  hrDocs: HRDocument[];
  hrReminders: HRReminder[];
  emailMessages: EmailMessage[];
  settings: BusinessSettings;
  teamAccess: TeamAccessUser[];
  deletionRequests?: DataDeletionRequest[];
  auditLog?: AuditLogEntry[];
  lastSynced: string;
}

export interface DatabaseSchema {
  users: StoredUserRecord[];
  tenants: Record<string, TenantWorkspace>;
  uploads: Record<string, StoredUploadRecord>;
  sessions: Record<string, SessionRecord>;
  deletionRequests: PlatformDeletionQueueItem[];
  idempotency: Record<string, IdempotencyRecord>;
  resetTokens: Record<string, OneTimeTokenRecord>;
  verificationTokens: Record<string, OneTimeTokenRecord>;
}

export interface PaginationQuery {
  page?: number;
  limit?: number;
  q?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface RotateEncryptionResult {
  ok: boolean;
  error?: string;
  keyId?: string;
  rotatedFieldsCount?: number;
  rotatedUploadsCount?: number;
}

export interface AppRepository {
  readonly backendName: 'postgres' | 'json';
  getUploadQuotaBytes(): number;
  getUploadQuotaFiles(): number;

  // Users & Auth
  findUserByEmail(email: string): Promise<StoredUserRecord | undefined>;
  findUserById(userId: string): Promise<StoredUserRecord | undefined>;
  findUserByFirebaseUid(uid: string): Promise<StoredUserRecord | undefined>;
  listTenantUsers(tenantId: string): Promise<StoredUserRecord[]>;
  createUserAccount(input: {
    name: string;
    email: string;
    passwordHash: string;
    companyName: string;
    phone: string;
    emailVerified: boolean;
    consent?: UserConsentRecord;
  }): Promise<StoredUserRecord>;
  upsertFirebaseUser(input: {
    uid: string;
    email: string;
    name: string;
    emailVerified: boolean;
    companyName?: string;
  }): Promise<{ user: StoredUserRecord; isNewWorkspace: boolean }>;
  updateUserRecord(
    userId: string,
    updater: (user: StoredUserRecord) => StoredUserRecord
  ): Promise<StoredUserRecord | null>;
  bumpUserTokenVersion(userId: string): Promise<void>;
  updateUserConsent(
    userId: string,
    params: {
      marketingOptIn: boolean;
      policyVersion: string;
      ip?: string;
      userAgent?: string;
      acceptPolicy?: boolean;
    }
  ): Promise<UserConsentRecord | null>;

  // Sessions
  createUserSession(params: {
    userId: string;
    tenantId: string;
    ip: string;
    userAgent: string;
  }): Promise<SessionRecord>;
  getActiveSession(sessionId: string): Promise<SessionRecord | null>;
  touchUserSession(sessionId: string): Promise<SessionRecord | null>;
  listUserSessions(userId: string, currentSessionId?: string): Promise<ActiveSessionInfo[]>;
  revokeSessionById(sessionId: string, expectedUserId?: string): Promise<boolean>;
  revokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<number>;

  // Workspace & ACID Transactions
  getTenantWorkspace(tenantId: string): Promise<TenantWorkspace | null>;
  updateTenantWorkspace(
    tenantId: string,
    updater: (ws: TenantWorkspace) => TenantWorkspace
  ): Promise<TenantWorkspace | null>;
  runTenantTransaction<T>(
    tenantId: string,
    fn: (wsDraft: TenantWorkspace) => T
  ): Promise<T | null>;
  appendAuditLog(
    tenantId: string,
    entry: Omit<AuditLogEntry, 'id' | 'timestamp' | 'integrityHash'>
  ): Promise<void>;

  // Filtered & Paginated Collection Queries (Phase 3.4 Performance)
  queryTenantDocuments(
    tenantId: string,
    opts: PaginationQuery & { type?: string; status?: string; customerId?: string }
  ): Promise<PaginatedResult<QuoteInvoice>>;
  queryTenantCustomers(
    tenantId: string,
    opts: PaginationQuery
  ): Promise<PaginatedResult<Customer>>;
  queryTenantProducts(
    tenantId: string,
    opts: PaginationQuery & { category?: string; lowStockOnly?: boolean }
  ): Promise<PaginatedResult<Product>>;
  queryTenantStockMovements(
    tenantId: string,
    opts: PaginationQuery & { productId?: string; type?: string }
  ): Promise<PaginatedResult<StockMovement>>;
  queryTenantAuditLogs(
    tenantId: string,
    opts: PaginationQuery & { action?: string }
  ): Promise<PaginatedResult<AuditLogEntry>>;

  // Team
  addTeamUserToTenant(
    tenantId: string,
    input: {
      name: string;
      email: string;
      role: UserRole;
      passwordHash: string;
      emailVerified: boolean;
    }
  ): Promise<TeamAccessUser>;
  updateTeamMemberRole(tenantId: string, targetUserId: string, role: UserRole): Promise<boolean>;
  setTeamMemberActive(
    tenantId: string,
    targetUserId: string,
    active: boolean
  ): Promise<{ ok: boolean; error?: string }>;
  removeTeamMember(
    tenantId: string,
    targetUserId: string
  ): Promise<{ ok: boolean; error?: string }>;

  // Private Object Storage & Uploads
  getTenantUploadUsage(tenantId: string): Promise<{ count: number; totalBytes: number }>;
  saveUploadedFile(params: {
    tenantId: string;
    userId: string;
    purpose: UploadPurpose;
    mimeType: string;
    ext: string;
    originalName: string;
    buffer: Buffer;
  }): Promise<{ ok: true; record: StoredUploadRecord } | { ok: false; error: string }>;
  findUploadById(uploadId: string): Promise<StoredUploadRecord | undefined>;
  getUploadForTenant(
    uploadId: string,
    tenantId: string
  ): Promise<{ record: StoredUploadRecord; buffer: Buffer } | null>;
  getUploadBySignedUrl(
    uploadId: string,
    expRaw: string,
    sigRaw: string
  ): Promise<
    | { ok: true; record: StoredUploadRecord; buffer: Buffer }
    | { ok: false; status: number; error: string }
  >;
  createSignedUploadUrl(
    uploadId: string,
    tenantId: string,
    ttlSeconds?: number
  ): Promise<{ url: string; expiresAt: string; exp: number } | null>;
  validateUploadReference(
    url: unknown,
    tenantId: string,
    expectedPurpose: UploadPurpose
  ): Promise<string | undefined>;
  cleanupOrphanedUploads(tenantId: string, maxAgeMs?: number): Promise<number>;
  listUploadsForTenant(tenantId: string): Promise<StoredUploadRecord[]>;

  // POPIA & Erasure
  addDeletionRequest(
    tenantId: string,
    reqInput: Omit<DataDeletionRequest, 'id' | 'reference' | 'createdAt'>
  ): Promise<DataDeletionRequest | null>;
  anonymizeOrDeleteCustomerRecord(
    tenantId: string,
    customerId: string
  ): Promise<{ ok: boolean; retainedFinancialDocCount: number }>;
  deleteUserAccountById(
    userId: string,
    tenantId: string
  ): Promise<{ ok: boolean; workspaceDeleted?: boolean; error?: string }>;
  deleteTenantWorkspace(tenantId: string): Promise<boolean>;

  // Idempotency & Tokens
  getIdempotentResponse(
    tenantId: string,
    method: string,
    reqPath: string,
    key: string
  ): Promise<IdempotencyRecord | null>;
  saveIdempotentResponse(
    tenantId: string,
    method: string,
    reqPath: string,
    key: string,
    statusCode: number,
    body: unknown
  ): Promise<void>;
  createPasswordResetToken(userId: string): Promise<string>;
  consumePasswordResetToken(rawToken: string): Promise<StoredUserRecord | null>;
  createEmailVerificationToken(userId: string): Promise<string>;
  consumeEmailVerificationToken(rawToken: string): Promise<StoredUserRecord | null>;

  // Lifecycle, Rotation, Backup & Health
  rotateEncryptionKeys(targetTenantId?: string): Promise<RotateEncryptionResult>;
  exportSnapshotForBackup(): Promise<DatabaseSchema>;
  checkHealth(): Promise<{
    ok: boolean;
    backend: 'postgres' | 'json';
    latencyMs: number;
    error?: string;
  }>;
  close(): Promise<void>;
}
