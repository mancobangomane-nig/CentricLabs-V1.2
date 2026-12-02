import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  ActiveSessionInfo,
  AuditLogEntry,
  AuthUser,
  BusinessSettings,
  Customer,
  DataDeletionRequest,
  DeliveryStatus,
  EmailMessage,
  Expense,
  GoodsReceivedNote,
  HRDocument,
  HRReminder,
  InventoryLocation,
  LeaveRequest,
  PageId,
  PaymentMethod,
  Product,
  PurchaseOrder,
  QuoteInvoice,
  StaffMember,
  StockAdjustmentRequest,
  StockMovement,
  Stocktake,
  Supplier,
  TeamAccessUser,
  UploadPurpose,
  UserConsentRecord,
  UserRole,
  VoidDisposition,
} from '../types';
import {
  clearAllOfflineQueues,
  clearOfflineQueueForIdentity,
  computeOperationFingerprint,
  loadEncryptedOfflineQueue,
  OFFLINE_QUEUE_TTL_MS,
  OfflineItemStatus,
  QueuedRequest,
  saveEncryptedOfflineQueue,
} from '../utils/offlineStore';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

export interface SyncIssue {
  id: string;
  label: string;
  error: string;
  status: OfflineItemStatus;
  attempts: number;
}

export type OfflineSyncState = 'online' | 'offline' | 'queued' | 'syncing' | 'attention';

export interface ServerMeta {
  demo: boolean;
  mailConfigured: boolean;
  policyVersion: string;
  encryptionAtRest: boolean;
  encryption?: {
    enabled: boolean;
    mandatory: boolean;
    activeKeyId: string | null;
  };
}

export type ActionResult<T = void> =
  | { ok: true; data: T; warnings?: string[] }
  | {
      ok: false;
      error: string;
      status?: number;
      requiresExpiredConfirm?: boolean;
      requiresDuplicateConfirm?: boolean;
      hasActivePayments?: boolean;
      currentVersion?: number;
    };

export interface ReconciliationSummary {
  summary: {
    totalInvoiced: number;
    totalCredited: number;
    netReceivable: number;
    totalCollected: number;
    totalReversed: number;
    totalRefunded: number;
    outstanding: number;
  };
  rows: Array<{
    documentId: string;
    number: string;
    issueDate: string;
    dueDate: string;
    customerName: string;
    status: string;
    total: number;
    creditedAmount: number;
    netTotal: number;
    paidAmount: number;
    reversedAmount: number;
    refundedAmount: number;
    balanceDue: number;
    paymentCount: number;
    creditNoteCount: number;
  }>;
}

export interface InventoryValuationReport {
  method: 'weighted_average' | 'fifo';
  totalValuation: number;
  totalValuationCents: number;
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    quantity: number;
    weightedAvgCost: number;
    valuationAmount: number;
    valuationCents: number;
    fifoLotCount: number;
  }>;
}

interface WorkspaceState {
  products: Product[];
  stockMovements: StockMovement[];
  locations: InventoryLocation[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  goodsReceivedNotes: GoodsReceivedNote[];
  stocktakes: Stocktake[];
  stockAdjustments: StockAdjustmentRequest[];
  customers: Customer[];
  documents: QuoteInvoice[];
  expenses: Expense[];
  staff: StaffMember[];
  leaveRequests: LeaveRequest[];
  hrDocs: HRDocument[];
  hrReminders: HRReminder[];
  emailMessages: EmailMessage[];
  settings: BusinessSettings;
  teamAccess: TeamAccessUser[];
  deletionRequests: DataDeletionRequest[];
  auditLog: AuditLogEntry[];
  lastSynced: string;
}

const EMPTY_SETTINGS: BusinessSettings = {
  companyName: '',
  tradingAs: '',
  vatRegistered: false,
  vatNumber: '',
  regNumber: '',
  address: '',
  phone: '',
  email: '',
  vatEnabledByDefault: false,
  currency: 'ZAR',
  bankName: '',
  accountName: '',
  accountNumber: '',
  branchCode: '',
  accountType: 'Business Cheque',
  plan: 'starter',
  invoicePrefix: 'INV',
  quotePrefix: 'QUO',
  creditNotePrefix: 'CN',
  nextInvoiceNumber: 1,
  nextQuoteNumber: 1,
  nextCreditNoteNumber: 1,
  nextPoNumber: 1,
  nextGrnNumber: 1,
  nextStocktakeNumber: 1,
  allowBackorder: false,
  valuationMethod: 'weighted_average',
  materialAdjustmentThreshold: 5000,
  onboardingCompleted: false,
};

const EMPTY_WORKSPACE: WorkspaceState = {
  products: [],
  stockMovements: [],
  locations: [],
  suppliers: [],
  purchaseOrders: [],
  goodsReceivedNotes: [],
  stocktakes: [],
  stockAdjustments: [],
  customers: [],
  documents: [],
  expenses: [],
  staff: [],
  leaveRequests: [],
  hrDocs: [],
  hrReminders: [],
  emailMessages: [],
  settings: EMPTY_SETTINGS,
  teamAccess: [],
  deletionRequests: [],
  auditLog: [],
  lastSynced: '—',
};

const PAGE_TITLES: Record<PageId, string> = {
  dashboard: 'Dashboard',
  'quotes-invoices': 'Quotes & Invoices',
  customers: 'Customers',
  stock: 'Stock & Inventory',
  expenses: 'Expenses',
  'staff-leave': 'Staff & Leave',
  'hr-lite': 'HR & Contracts',
  reports: 'Reports & VAT',
  email: 'Email Centre',
  settings: 'Settings',
  privacy: 'Privacy & Legal',
};

const VALID_PAGES = new Set<PageId>([
  'dashboard',
  'quotes-invoices',
  'customers',
  'stock',
  'expenses',
  'staff-leave',
  'hr-lite',
  'reports',
  'email',
  'settings',
  'privacy',
]);

function parseHashRoute(): { page: PageId; param: string | null } {
  if (typeof window === 'undefined') return { page: 'dashboard', param: null };
  const raw = window.location.hash.replace(/^#\/?/, '');
  if (!raw) return { page: 'dashboard', param: null };
  const [pathOnly] = raw.split('?');
  const parts = (pathOnly || '').split('/').filter(Boolean);
  let segment = (parts[0] || 'dashboard').toLowerCase();
  if (segment === 'invoices' || segment === 'quotes') segment = 'quotes-invoices';
  const page: PageId = VALID_PAGES.has(segment as PageId) ? (segment as PageId) : 'dashboard';
  const param = parts[1] ? decodeURIComponent(parts[1]) : null;
  return { page, param };
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function apiJson<T>(
  url: string,
  options?: { method?: string; body?: unknown; idempotencyKey?: string }
): Promise<{
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  retryAfterSeconds?: number;
  requiresExpiredConfirm?: boolean;
  requiresDuplicateConfirm?: boolean;
  hasActivePayments?: boolean;
  currentVersion?: number;
}> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options?.idempotencyKey) headers['X-Idempotency-Key'] = options.idempotencyKey;

  try {
    const res = await fetch(url, {
      method: options?.method || 'GET',
      credentials: 'include',
      headers: Object.keys(headers).length ? headers : undefined,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    let payload: Record<string, unknown> = {};
    try {
      payload = await res.json();
    } catch {
      // ignore non-json
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: typeof payload.error === 'string' ? payload.error : `Request failed (HTTP ${res.status})`,
        retryAfterSeconds: typeof payload.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined,
        requiresExpiredConfirm: payload.requiresExpiredConfirm === true,
        requiresDuplicateConfirm: payload.requiresDuplicateConfirm === true,
        hasActivePayments: payload.hasActivePayments === true,
        currentVersion: typeof payload.currentVersion === 'number' ? payload.currentVersion : undefined,
      };
    }
    return { ok: true, status: res.status, data: payload as T };
  } catch {
    return {
      ok: false,
      status: 0,
      error: 'Network connection error. Please check connectivity and try again.',
    };
  }
}

interface AppContextValue extends WorkspaceState {
  meta: ServerMeta;
  user: AuthUser | null;
  authLoading: boolean;
  workspaceLoading: boolean;
  workspaceError: string | null;
  retryWorkspace: () => Promise<void>;

  activePage: PageId;
  routeParam: string | null;
  setActivePage: (page: PageId, param?: string | null) => void;

  login: (
    email: string,
    password: string
  ) => Promise<{
    ok: boolean;
    mfaRequired?: boolean;
    mfaChallengeToken?: string;
    error?: string;
    retryAfterSeconds?: number;
  }>;
  verifyMfaLogin: (
    mfaChallengeToken: string,
    code: string
  ) => Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number }>;
  setupMfa: () => Promise<ActionResult<{ secret: string; otpauthUri: string }>>;
  enableMfa: (currentPassword: string, code: string) => Promise<ActionResult<{ backupCodes: string[] }>>;
  disableMfa: (currentPassword: string, code: string) => Promise<ActionResult>;
  listSessions: () => Promise<ActionResult<ActiveSessionInfo[]>>;
  revokeSession: (sessionId: string) => Promise<ActionResult<{ signedOut?: boolean }>>;
  revokeOtherSessions: () => Promise<ActionResult<{ revokedCount: number }>>;
  rotateEncryptionKey: () => Promise<
    ActionResult<{ keyId: string; rotatedFieldsCount: number; rotatedUploadsCount: number }>
  >;
  resetTeamMfa: (userId: string) => Promise<ActionResult>;
  logAuditExport: (reportType: string, rowCount: number) => Promise<void>;
  downloadProtectedFile: (url: string, fallbackName?: string) => Promise<void>;
  signup: (input: {
    name: string;
    companyName: string;
    phone: string;
    email: string;
    password: string;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
    marketingOptIn: boolean;
  }) => Promise<{ ok: boolean; error?: string; requiresVerification?: boolean; message?: string }>;
  forgotPassword: (email: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  resetPassword: (token: string, newPassword: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  verifyEmailToken: (token: string) => Promise<{ ok: boolean; message?: string; error?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<ActionResult>;
  logout: () => Promise<void>;

  // Offline & Sync
  isBrowserOnline: boolean;
  offlineSimMode: boolean;
  setOfflineSimMode: (val: boolean) => void;
  isOffline: boolean;
  offlineSyncState: OfflineSyncState;
  pendingSyncCount: number;
  expiredQueueCount: number;
  syncIssues: SyncIssue[];
  syncNow: () => Promise<void>;
  discardQueuedItem: (id: string) => void;

  // Toasts
  toasts: ToastItem[];
  notify: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  pauseToast: (id: string) => void;
  resumeToast: (id: string) => void;

  // Permissions
  isOwner: boolean;
  isStaff: boolean;
  isAccountant: boolean;
  canWrite: boolean;
  canManageOperations: boolean;

  // Upload helper
  uploadFile: (
    file: File,
    purpose: UploadPurpose
  ) => Promise<ActionResult<{ url: string; fileName: string; sizeLabel: string }>>;

  // Domain Actions (all return structured ActionResult)
  addCustomer: (c: Omit<Customer, 'id' | 'createdAt'>) => Promise<ActionResult<Customer>>;
  updateCustomer: (c: Customer) => Promise<ActionResult<Customer>>;

  createLocation: (payload: { code: string; name: string; address?: string; isDefault?: boolean }) => Promise<ActionResult<InventoryLocation>>;
  addProduct: (p: Omit<Product, 'id'> & { locationId?: string }) => Promise<ActionResult<Product>>;
  updateProduct: (
    id: string,
    updates: Partial<Product> & { expectedVersion?: number }
  ) => Promise<ActionResult<Product>>;
  adjustStock: (
    productId: string,
    delta: number,
    type: 'in' | 'out' | 'adjustment',
    reason: string,
    allowBackorder?: boolean,
    options?: { locationId?: string; expectedVersion?: number; approveImmediately?: boolean }
  ) => Promise<ActionResult<{ pendingApproval?: boolean; adjustmentRequest?: StockAdjustmentRequest }>>;
  decideStockAdjustment: (
    id: string,
    decision: 'Approved' | 'Declined',
    note?: string
  ) => Promise<ActionResult>;
  transferStock: (
    productId: string,
    fromLocationId: string,
    toLocationId: string,
    quantity: number,
    reason?: string
  ) => Promise<ActionResult>;
  addSupplier: (s: Omit<Supplier, 'id' | 'active' | 'createdAt'>) => Promise<ActionResult<Supplier>>;
  updateSupplier: (s: Supplier) => Promise<ActionResult<Supplier>>;
  createPurchaseOrder: (payload: {
    supplierId: string;
    locationId?: string;
    expectedDate?: string;
    notes?: string;
    items: Array<{ productId: string; quantityOrdered: number; unitCost?: number }>;
  }) => Promise<ActionResult<PurchaseOrder>>;
  receivePurchaseOrder: (
    poId: string,
    payload?: {
      locationId?: string;
      notes?: string;
      items?: Array<{ poItemId: string; quantityReceived: number; unitCost?: number }>;
    }
  ) => Promise<ActionResult<{ purchaseOrder: PurchaseOrder; grn: GoodsReceivedNote }>>;
  createStocktake: (payload: {
    locationId?: string;
    applyVariances?: boolean;
    notes?: string;
    items: Array<{ productId: string; countedQty: number }>;
  }) => Promise<ActionResult<Stocktake>>;
  fetchInventoryValuation: () => Promise<ActionResult<InventoryValuationReport>>;
  fetchReconciliation: () => Promise<ActionResult<ReconciliationSummary>>;

  createDocument: (
    doc: Omit<QuoteInvoice, 'id' | 'number'> & { allowBackorder?: boolean }
  ) => Promise<ActionResult<QuoteInvoice>>;
  updateDocument: (
    docId: string,
    updates: Partial<QuoteInvoice>
  ) => Promise<ActionResult<QuoteInvoice>>;
  updateDocumentDelivery: (
    docId: string,
    deliveryStatus: DeliveryStatus
  ) => Promise<ActionResult<QuoteInvoice>>;
  sendDocument: (docId: string, allowBackorder?: boolean) => Promise<ActionResult<QuoteInvoice>>;
  convertQuoteToInvoice: (
    quoteId: string,
    options?: { confirmExpired?: boolean; allowBackorder?: boolean }
  ) => Promise<ActionResult<QuoteInvoice>>;
  recordPayment: (
    docId: string,
    amount: number,
    method: PaymentMethod,
    reference?: string,
    options?: { date?: string; allowDuplicate?: boolean }
  ) => Promise<ActionResult<QuoteInvoice>>;
  reversePayment: (
    docId: string,
    paymentId: string,
    payload: {
      mode: 'reversal' | 'refund';
      reason: string;
      amount?: number;
      method?: PaymentMethod;
      reference?: string;
    }
  ) => Promise<ActionResult<QuoteInvoice>>;
  voidDocument: (
    docId: string,
    reason: string,
    options?: {
      disposition?: VoidDisposition;
      reversePayments?: boolean;
      partialReturnLines?: Array<{ lineId: string; quantity: number }>;
    }
  ) => Promise<ActionResult<QuoteInvoice>>;
  createCreditNote: (
    docId: string,
    input:
      | string
      | {
          kind?: 'full' | 'partial' | 'line_item';
          reason: string;
          restockItems?: boolean;
          items?: Array<{ sourceLineId: string; quantity: number; restockQty?: number }>;
          amount?: number;
          refundMethod?: PaymentMethod;
          refundReference?: string;
          refundAmount?: number;
          refundDate?: string;
        },
    legacyRestockItems?: boolean
  ) => Promise<ActionResult<QuoteInvoice>>;

  addExpense: (exp: Omit<Expense, 'id'> & { submitForApproval?: boolean }) => Promise<ActionResult<Expense>>;
  approveExpense: (expId: string, decision: 'Approved' | 'Declined', reason?: string) => Promise<ActionResult<Expense>>;
  toggleExpensePaid: (expId: string) => Promise<ActionResult>;

  addStaffMember: (payload: {
    name: string;
    role: string;
    phone?: string;
    email: string;
    startDate?: string;
    leaveBalance?: number;
  }) => Promise<ActionResult<StaffMember>>;
  toggleClockIn: (staffId: string) => Promise<ActionResult>;
  addLeaveRequest: (req: Omit<LeaveRequest, 'id' | 'status'>) => Promise<ActionResult<LeaveRequest>>;
  decideLeaveRequest: (reqId: string, decision: 'Approved' | 'Declined') => Promise<ActionResult>;

  addHRDocument: (doc: Omit<HRDocument, 'id' | 'uploadedAt'>) => Promise<ActionResult<HRDocument>>;
  toggleHRReminder: (remId: string) => Promise<ActionResult>;

  sendEmailMessage: (input: {
    customerId: string;
    subject: string;
    body: string;
    templateTag?: string;
    attachmentDocId?: string;
    logManual?: boolean;
  }) => Promise<ActionResult<EmailMessage>>;

  updateSettings: (partial: Partial<BusinessSettings>) => Promise<ActionResult<BusinessSettings>>;
  updateTeamRole: (userId: string, role: UserRole) => Promise<ActionResult>;
  addTeamMember: (name: string, email: string, role: UserRole, tempPassword: string) => Promise<ActionResult>;
  resetTeamPassword: (userId: string, tempPassword: string) => Promise<ActionResult>;
  setTeamActive: (userId: string, active: boolean) => Promise<ActionResult>;
  deleteTeamMember: (userId: string) => Promise<ActionResult>;

  updateMarketingConsent: (marketingOptIn: boolean) => Promise<boolean>;
  acceptUpdatedPolicies: () => Promise<ActionResult>;
  exportMyData: () => Promise<void>;
  submitDeletionRequest: (input: {
    scope: 'my-account' | 'entire-workspace' | 'customer-record';
    customerId?: string;
    reason: string;
    confirmed: boolean;
    executeNow: boolean;
    password?: string;
  }) => Promise<{
    ok: boolean;
    executed?: boolean;
    signedOut?: boolean;
    retainedFinancialDocCount?: number;
    reference?: string;
    error?: string;
  }>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const initialRoute = parseHashRoute();
  const [meta, setMeta] = useState<ServerMeta>({
    demo: false,
    mailConfigured: false,
    policyVersion: '2026-11-v2',
    encryptionAtRest: false,
  });
  const [state, setState] = useState<WorkspaceState>(EMPTY_WORKSPACE);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [workspaceLoading, setWorkspaceLoading] = useState<boolean>(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const [activePage, setActivePageState] = useState<PageId>(initialRoute.page);
  const [routeParam, setRouteParam] = useState<string | null>(initialRoute.param);

  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineSimMode, setOfflineSimMode] = useState<boolean>(false);
  const [offlineQueue, setOfflineQueue] = useState<QueuedRequest[]>([]);
  const [queueLoadedForScope, setQueueLoadedForScope] = useState<string | null>(null);
  const [expiredQueueCount, setExpiredQueueCount] = useState<number>(0);
  const [syncInFlight, setSyncInFlight] = useState<boolean>(false);
  const syncLockRef = useRef<boolean>(false);
  const wasOfflineRef = useRef<boolean>(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const isOffline = !isBrowserOnline || offlineSimMode;

  const setActivePage = useCallback((page: PageId, param: string | null = null) => {
    setActivePageState(page);
    setRouteParam(param);
    const nextHash = param ? `#/${page}/${encodeURIComponent(param)}` : `#/${page}`;
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
  }, []);

  // Sync URL hash back/forward navigation & document title
  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute();
      setActivePageState(parsed.page);
      setRouteParam(parsed.param);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const pageTitle = PAGE_TITLES[activePage] || 'CentricLabs SME Suite';
    document.title = user
      ? `${pageTitle} · ${state.settings.companyName || 'CentricLabs SME Suite'}`
      : 'CentricLabs SME Suite · South African SME Operations';
  }, [activePage, user, state.settings.companyName]);

  // Toast helpers with pause-on-hover and tone-based lifetimes
  const scheduleToastDismiss = useCallback((id: string, tone: ToastTone) => {
    const existing = toastTimers.current.get(id);
    if (existing) clearTimeout(existing);
    const duration = tone === 'error' ? 8500 : tone === 'warning' ? 6000 : 3800;
    const timer = setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      toastTimers.current.delete(id);
    }, duration);
    toastTimers.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existing = toastTimers.current.get(id);
    if (existing) {
      clearTimeout(existing);
      toastTimers.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pauseToast = useCallback((id: string) => {
    const existing = toastTimers.current.get(id);
    if (existing) {
      clearTimeout(existing);
      toastTimers.current.delete(id);
    }
  }, []);

  const resumeToast = useCallback(
    (id: string) => {
      const target = toasts.find((t) => t.id === id);
      if (target) scheduleToastDismiss(id, target.tone);
    },
    [toasts, scheduleToastDismiss]
  );

  const notify = useCallback(
    (message: string, tone: ToastTone = 'success') => {
      const id = `tst-${makeUuid()}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      scheduleToastDismiss(id, tone);
    },
    [scheduleToastDismiss]
  );

  const refreshWorkspace = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setWorkspaceLoading(true);
    setWorkspaceError(null);
    const res = await apiJson<WorkspaceState>('/api/workspace');
    setWorkspaceLoading(false);
    if (res.ok && res.data) {
      setState(res.data);
      return { ok: true };
    }
    if (res.status === 401) {
      setUser(null);
      setState(EMPTY_WORKSPACE);
    }
    const err = res.error || 'Could not load workspace.';
    setWorkspaceError(err);
    return { ok: false, error: err };
  }, []);

  const retryWorkspace = useCallback(async () => {
    await refreshWorkspace();
  }, [refreshWorkspace]);

  // Network listeners
  useEffect(() => {
    const onOnline = () => setIsBrowserOnline(true);
    const onOffline = () => setIsBrowserOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load persisted encrypted IndexedDB queue scoped strictly to tenantId + userId
  useEffect(() => {
    if (!user?.id || !user?.tenantId) {
      setOfflineQueue([]);
      setQueueLoadedForScope(null);
      setExpiredQueueCount(0);
      return;
    }
    const scope = `${user.tenantId}:${user.id}`;
    let active = true;
    void loadEncryptedOfflineQueue(user.tenantId, user.id).then(({ items, expiredCount }) => {
      if (!active) return;
      setOfflineQueue(items);
      setExpiredQueueCount(expiredCount);
      setQueueLoadedForScope(scope);
      if (expiredCount > 0) {
        notify(`${expiredCount} offline queued item(s) expired after 24 hours and were removed.`, 'warning');
      }
    });
    return () => {
      active = false;
    };
  }, [user?.id, user?.tenantId, notify]);

  // Persist offline queue changes into encrypted IndexedDB
  useEffect(() => {
    if (!user?.id || !user?.tenantId) return;
    const scope = `${user.tenantId}:${user.id}`;
    if (queueLoadedForScope !== scope) return;
    void saveEncryptedOfflineQueue(user.tenantId, user.id, offlineQueue);
  }, [user?.id, user?.tenantId, offlineQueue, queueLoadedForScope]);

  // Boot: load /api/meta + check session
  useEffect(() => {
    let active = true;
    (async () => {
      const [metaRes, meRes] = await Promise.all([
        apiJson<ServerMeta>('/api/meta'),
        apiJson<{ user: AuthUser }>('/api/auth/me'),
      ]);
      if (!active) return;
      if (metaRes.ok && metaRes.data) {
        setMeta(metaRes.data);
      }
      if (meRes.ok && meRes.data?.user) {
        setUser(meRes.data.user);
        setAuthLoading(false);
        void refreshWorkspace();
      } else {
        setUser(null);
        setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshWorkspace]);

  const clearAuthenticatedSessionState = useCallback(async () => {
    await clearAllOfflineQueues();
    setOfflineQueue([]);
    setQueueLoadedForScope(null);
    setExpiredQueueCount(0);
    setUser(null);
    setState(EMPTY_WORKSPACE);
  }, []);

  const mutateApi = async <T,>(
    url: string,
    method: string,
    body?: unknown,
    options?: {
      successMsg?: string;
      offlineLabel?: string;
      queueable?: boolean;
    }
  ): Promise<ActionResult<T>> => {
    const idemKey = makeUuid();
    if (isOffline) {
      if (options?.queueable === false) {
        const msg = 'This action requires an active server connection.';
        notify(msg, 'error');
        return { ok: false, error: msg };
      }
      if (!user?.id || !user?.tenantId) {
        return { ok: false, error: 'Authentication required to queue offline actions.' };
      }
      const fingerprint = computeOperationFingerprint(method, url, body);
      const alreadyQueued = offlineQueue.some(
        (item) => item.fingerprint === fingerprint && (item.status === 'pending' || item.status === 'retrying')
      );
      if (alreadyQueued) {
        const msg = 'This exact action is already saved in your encrypted offline queue.';
        notify(msg, 'warning');
        return { ok: false, error: msg };
      }

      const now = Date.now();
      const queued: QueuedRequest = {
        id: makeUuid(),
        label: options?.offlineLabel || `${method} ${url}`,
        url,
        method,
        body,
        idempotencyKey: idemKey,
        fingerprint,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + OFFLINE_QUEUE_TTL_MS).toISOString(),
        attempts: 0,
        status: 'pending',
      };
      setOfflineQueue((q) => [...q, queued]);
      notify('Saved to encrypted offline queue — syncs when online.', 'info');
      return { ok: false, error: 'Offline: queued for sync.' };
    }

    const res = await apiJson<T>(url, { method, body, idempotencyKey: idemKey });
    if (!res.ok) {
      const errMsg = res.error || 'Action denied or failed.';
      notify(errMsg, 'error');
      if (res.status === 401) {
        void clearAuthenticatedSessionState();
      }
      return {
        ok: false,
        error: errMsg,
        status: res.status,
        requiresExpiredConfirm: res.requiresExpiredConfirm,
        requiresDuplicateConfirm: res.requiresDuplicateConfirm,
        hasActivePayments: res.hasActivePayments,
        currentVersion: res.currentVersion,
      };
    }

    await refreshWorkspace();
    const payload = res.data as T & { warnings?: string[] };
    const warnings = Array.isArray(payload?.warnings) ? payload.warnings : undefined;
    if (options?.successMsg) {
      notify(options.successMsg, 'success');
    }
    if (warnings && warnings.length > 0) {
      notify(warnings[0]!, 'warning');
    }
    return { ok: true, data: res.data as T, warnings };
  };

  const syncNow = useCallback(async () => {
    if (syncLockRef.current) return;
    if (isOffline) {
      notify('Still offline — queued changes remain encrypted in your browser.', 'warning');
      return;
    }

    syncLockRef.current = true;
    setSyncInFlight(true);
    try {
      const nowMs = Date.now();
      const activeItems = offlineQueue.filter((item) => {
        const expMs = Date.parse(item.expiresAt);
        return !Number.isFinite(expMs) || expMs > nowMs;
      });
      if (activeItems.length !== offlineQueue.length) {
        const dropped = offlineQueue.length - activeItems.length;
        notify(`${dropped} expired offline queue entry removed (older than 24 hours).`, 'warning');
      }

      let remaining = [...activeItems];
      let syncedCount = 0;

      while (remaining.length > 0) {
        const head = remaining[0]!;
        const res = await apiJson(head.url, {
          method: head.method,
          body: head.body,
          idempotencyKey: head.idempotencyKey,
        });
        if (!res.ok) {
          if (res.status === 401) {
            await clearAuthenticatedSessionState();
            notify('Session expired during offline sync. Please sign in again.', 'error');
            return;
          }
          const isConflictOrValidation = res.status === 409 || res.status === 400 || res.status === 403 || res.status === 404;
          const nextStatus: OfflineItemStatus = isConflictOrValidation ? 'conflict' : 'retrying';
          remaining[0] = {
            ...head,
            attempts: (head.attempts || 0) + 1,
            lastAttemptAt: new Date().toISOString(),
            status: nextStatus,
            error: res.error || 'Server rejected this queued change.',
          };
          setOfflineQueue(remaining);
          notify(
            isConflictOrValidation
              ? `Conflict on "${head.label}": ${remaining[0].error}`
              : `Sync paused on "${head.label}" (will retry): ${remaining[0].error}`,
            'error'
          );
          await refreshWorkspace();
          return;
        }
        remaining = remaining.slice(1);
        syncedCount += 1;
      }

      setOfflineQueue([]);
      await refreshWorkspace();
      notify(
        syncedCount > 0 ? `Synced ${syncedCount} queued change(s) cleanly.` : 'Workspace synced with server.',
        'success'
      );
    } finally {
      syncLockRef.current = false;
      setSyncInFlight(false);
    }
  }, [isOffline, offlineQueue, notify, refreshWorkspace, clearAuthenticatedSessionState]);

  // Automatically recover pending (non-conflict) offline items when connection returns
  useEffect(() => {
    const cameBackOnline = wasOfflineRef.current && !isOffline;
    wasOfflineRef.current = isOffline;
    if (!cameBackOnline || !user?.id || offlineQueue.length === 0) return;
    const hasHardConflict = offlineQueue.some((item) => item.status === 'conflict' || item.status === 'failed');
    if (!hasHardConflict) {
      void syncNow();
    }
  }, [isOffline, user?.id, offlineQueue, syncNow]);

  const discardQueuedItem = (id: string) => {
    setOfflineQueue((prev) => prev.filter((item) => item.id !== id));
    notify('Removed item from encrypted offline queue.', 'info');
  };

  const login = async (email: string, password: string) => {
    const res = await apiJson<{ user?: AuthUser; mfaRequired?: boolean; mfaChallengeToken?: string }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if (!res.ok) {
      return {
        ok: false,
        error: res.error || 'Unable to sign in.',
        retryAfterSeconds: res.retryAfterSeconds,
      };
    }
    if (res.data?.mfaRequired && res.data.mfaChallengeToken) {
      return {
        ok: false,
        mfaRequired: true,
        mfaChallengeToken: res.data.mfaChallengeToken,
      };
    }
    if (!res.data?.user) {
      return { ok: false, error: 'Unable to sign in.' };
    }
    setUser(res.data.user);
    const ws = await refreshWorkspace();
    if (!ws.ok) {
      return { ok: false, error: ws.error || 'Signed in, but could not load workspace.' };
    }
    return { ok: true };
  };

  const verifyMfaLogin = async (mfaChallengeToken: string, code: string) => {
    const res = await apiJson<{ user: AuthUser }>('/api/auth/mfa/verify-login', {
      method: 'POST',
      body: { mfaChallengeToken, code },
    });
    if (!res.ok || !res.data?.user) {
      return {
        ok: false,
        error: res.error || 'Invalid authenticator or recovery code.',
        retryAfterSeconds: res.retryAfterSeconds,
      };
    }
    setUser(res.data.user);
    const ws = await refreshWorkspace();
    if (!ws.ok) {
      return { ok: false, error: ws.error || 'Verified MFA, but could not load workspace.' };
    }
    return { ok: true };
  };

  const setupMfa = async (): Promise<ActionResult<{ secret: string; otpauthUri: string }>> => {
    const res = await apiJson<{ secret: string; otpauthUri: string }>('/api/auth/mfa/setup', {
      method: 'POST',
      body: {},
    });
    if (!res.ok || !res.data) {
      const err = res.error || 'Could not initiate authenticator setup.';
      notify(err, 'error');
      return { ok: false, error: err };
    }
    return { ok: true, data: res.data };
  };

  const enableMfa = async (
    currentPassword: string,
    code: string
  ): Promise<ActionResult<{ backupCodes: string[] }>> => {
    const res = await apiJson<{ ok: boolean; user: AuthUser; backupCodes: string[] }>('/api/auth/mfa/enable', {
      method: 'POST',
      body: { currentPassword, code },
    });
    if (!res.ok || !res.data) {
      const err = res.error || 'Could not enable two-factor authentication.';
      notify(err, 'error');
      return { ok: false, error: err };
    }
    setUser(res.data.user);
    await refreshWorkspace();
    notify('Two-factor authentication enabled.', 'success');
    return { ok: true, data: { backupCodes: res.data.backupCodes || [] } };
  };

  const disableMfa = async (currentPassword: string, code: string): Promise<ActionResult> => {
    const res = await apiJson<{ ok: boolean; user: AuthUser }>('/api/auth/mfa/disable', {
      method: 'POST',
      body: { currentPassword, code },
    });
    if (!res.ok || !res.data) {
      const err = res.error || 'Could not disable two-factor authentication.';
      notify(err, 'error');
      return { ok: false, error: err };
    }
    setUser(res.data.user);
    await refreshWorkspace();
    notify('Two-factor authentication disabled.', 'info');
    return { ok: true, data: undefined };
  };

  const listSessions = async (): Promise<ActionResult<ActiveSessionInfo[]>> => {
    const res = await apiJson<{ sessions: ActiveSessionInfo[] }>('/api/auth/sessions');
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error || 'Could not load active sessions.' };
    }
    return { ok: true, data: res.data.sessions || [] };
  };

  const revokeSession = async (sessionId: string): Promise<ActionResult<{ signedOut?: boolean }>> => {
    const res = await apiJson<{ ok: boolean; signedOut?: boolean }>(
      `/api/auth/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      const err = res.error || 'Could not revoke session.';
      notify(err, 'error');
      return { ok: false, error: err };
    }
    if (res.data?.signedOut) {
      await clearAuthenticatedSessionState();
      setActivePage('dashboard');
      notify('Current session revoked.', 'info');
      return { ok: true, data: { signedOut: true } };
    }
    notify('Session revoked cleanly.', 'success');
    return { ok: true, data: { signedOut: false } };
  };

  const revokeOtherSessions = async (): Promise<ActionResult<{ revokedCount: number }>> => {
    const res = await apiJson<{ ok: boolean; revokedCount: number }>('/api/auth/sessions/revoke-others', {
      method: 'POST',
      body: {},
    });
    if (!res.ok || !res.data) {
      const err = res.error || 'Could not revoke other sessions.';
      notify(err, 'error');
      return { ok: false, error: err };
    }
    notify(`Signed out ${res.data.revokedCount} other session(s).`, 'success');
    return { ok: true, data: { revokedCount: res.data.revokedCount } };
  };

  const rotateEncryptionKey = async (): Promise<
    ActionResult<{ keyId: string; rotatedFieldsCount: number; rotatedUploadsCount: number }>
  > => {
    const res = await apiJson<{
      ok: boolean;
      keyId: string;
      rotatedFieldsCount: number;
      rotatedUploadsCount: number;
    }>('/api/admin/rotate-encryption-key', {
      method: 'POST',
      body: {},
    });
    if (!res.ok || !res.data) {
      const err = res.error || 'Could not rotate encryption key.';
      notify(err, 'error');
      return { ok: false, error: err };
    }
    const metaRes = await apiJson<ServerMeta>('/api/meta');
    if (metaRes.ok && metaRes.data) setMeta(metaRes.data);
    await refreshWorkspace();
    notify(`Workspace data re-encrypted under key "${res.data.keyId}".`, 'success');
    return {
      ok: true,
      data: {
        keyId: res.data.keyId,
        rotatedFieldsCount: res.data.rotatedFieldsCount || 0,
        rotatedUploadsCount: res.data.rotatedUploadsCount || 0,
      },
    };
  };

  const resetTeamMfa = async (userId: string): Promise<ActionResult> => {
    const res = await mutateApi(`/api/team/${encodeURIComponent(userId)}/reset-mfa`, 'POST', {}, {
      successMsg: 'Team member authenticator reset and active sessions revoked.',
      queueable: false,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const logAuditExport = async (reportType: string, rowCount: number) => {
    await apiJson('/api/audit-events/export', {
      method: 'POST',
      body: { reportType, rowCount },
    });
    void refreshWorkspace();
  };

  const downloadProtectedFile = async (url: string, fallbackName = 'download') => {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (!res.ok) {
        let errMsg = `Download failed (HTTP ${res.status})`;
        try {
          const body = (await res.json()) as { error?: string };
          if (typeof body.error === 'string') errMsg = body.error;
        } catch {
          // ignore non-json error response
        }
        if (res.status === 401) {
          await clearAuthenticatedSessionState();
        }
        notify(errMsg, 'error');
        return;
      }

      const disposition = res.headers.get('content-disposition') || '';
      const fileMatch = /filename="?([^";\r\n]+)"?/i.exec(disposition);
      const fileName = fileMatch?.[1] || fallbackName;
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
    } catch {
      notify('Unable to download file due to a network error.', 'error');
    }
  };

  const signup = async (input: {
    name: string;
    companyName: string;
    phone: string;
    email: string;
    password: string;
    acceptedTerms: boolean;
    acceptedPrivacy: boolean;
    marketingOptIn: boolean;
  }) => {
    const res = await apiJson<{ user?: AuthUser; requiresEmailVerification?: boolean; message?: string }>(
      '/api/auth/signup',
      {
        method: 'POST',
        body: input,
      }
    );
    if (!res.ok) {
      return { ok: false, error: res.error || 'Unable to create workspace.' };
    }
    if (res.data?.requiresEmailVerification) {
      return {
        ok: true,
        requiresVerification: true,
        message: res.data.message || 'Check your email to verify your account before signing in.',
      };
    }
    if (!res.data?.user) {
      return { ok: false, error: 'Unable to create workspace.' };
    }
    setUser(res.data.user);
    await refreshWorkspace();
    setActivePage('dashboard');
    return { ok: true };
  };

  const forgotPassword = async (email: string) => {
    const res = await apiJson<{ ok: boolean; message?: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    if (!res.ok) {
      return { ok: false, error: res.error || 'Could not process password reset request.' };
    }
    return { ok: true, message: res.data?.message || 'Reset instructions sent if account exists.' };
  };

  const resetPassword = async (token: string, newPassword: string) => {
    const res = await apiJson<{ ok: boolean; message?: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: { token, newPassword },
    });
    if (!res.ok) {
      return { ok: false, error: res.error || 'Could not reset password.' };
    }
    return { ok: true, message: res.data?.message || 'Password updated.' };
  };

  const verifyEmailToken = async (token: string) => {
    const res = await apiJson<{ ok: boolean; message?: string }>('/api/auth/verify-email', {
      method: 'POST',
      body: { token },
    });
    if (!res.ok) {
      return { ok: false, error: res.error || 'Could not verify email.' };
    }
    return { ok: true, message: res.data?.message || 'Email verified.' };
  };

  const changePassword = async (currentPassword: string, newPassword: string): Promise<ActionResult> => {
    const res = await apiJson<{ ok: boolean; user: AuthUser }>('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    if (!res.ok) {
      notify(res.error || 'Could not update password.', 'error');
      return { ok: false, error: res.error || 'Could not update password.' };
    }
    if (res.data?.user) setUser(res.data.user);
    notify('Password updated cleanly.', 'success');
    return { ok: true, data: undefined };
  };

  const logout = async () => {
    const uid = user?.id;
    const tid = user?.tenantId;
    await apiJson('/api/auth/logout', { method: 'POST' });
    if (tid && uid) {
      await clearOfflineQueueForIdentity(tid, uid);
    }
    await clearAuthenticatedSessionState();
    setWorkspaceError(null);
    setActivePage('dashboard');
  };

  const uploadFile = async (
    file: File,
    purpose: UploadPurpose
  ): Promise<ActionResult<{ url: string; fileName: string; sizeLabel: string }>> => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      const error = 'Only PNG, JPG, WEBP, or PDF files are allowed.';
      notify(error, 'error');
      return { ok: false, error };
    }
    if (file.size > 2 * 1024 * 1024) {
      const error = 'File exceeds 2 MB size limit.';
      notify(error, 'error');
      return { ok: false, error };
    }
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Read failed'));
      reader.readAsDataURL(file);
    });
    const res = await apiJson<{ upload: { id: string; url: string; fileName: string; sizeLabel: string } }>(
      '/api/uploads',
      {
        method: 'POST',
        body: {
          purpose,
          fileName: file.name,
          mimeType: file.type,
          dataBase64: base64,
        },
      }
    );
    if (!res.ok || !res.data?.upload) {
      const error = res.error || 'Upload rejected by server.';
      notify(error, 'error');
      return { ok: false, error };
    }
    return { ok: true, data: res.data.upload };
  };

  const isOwner = user?.role === 'owner';
  const isStaff = user?.role === 'staff';
  const isAccountant = user?.role === 'accountant';
  const canWrite = user?.role === 'owner' || user?.role === 'staff';
  const canManageOperations = user?.role === 'owner';

  const addCustomer = async (c: Omit<Customer, 'id' | 'createdAt'>): Promise<ActionResult<Customer>> => {
    const res = await mutateApi<{ customer: Customer; warnings?: string[] }>('/api/customers', 'POST', c, {
      successMsg: `Customer ${c.company || c.name} added.`,
      offlineLabel: `Add customer: ${c.name}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.customer, warnings: res.warnings };
  };

  const updateCustomer = async (c: Customer): Promise<ActionResult<Customer>> => {
    const res = await mutateApi<{ customer: Customer; warnings?: string[] }>(
      `/api/customers/${encodeURIComponent(c.id)}`,
      'PUT',
      c,
      {
        successMsg: `Updated ${c.company || c.name}.`,
        offlineLabel: `Update customer: ${c.name}`,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.customer, warnings: res.warnings };
  };

  const createLocation = async (payload: {
    code: string;
    name: string;
    address?: string;
    isDefault?: boolean;
  }): Promise<ActionResult<InventoryLocation>> => {
    const res = await mutateApi<{ location: InventoryLocation }>('/api/locations', 'POST', payload, {
      successMsg: `Warehouse location "${payload.name}" added.`,
      offlineLabel: `Add location: ${payload.code}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.location };
  };

  const addProduct = async (p: Omit<Product, 'id'> & { locationId?: string }): Promise<ActionResult<Product>> => {
    const res = await mutateApi<{ product: Product }>('/api/products', 'POST', p, {
      successMsg: `Product ${p.name} added.`,
      offlineLabel: `Add product: ${p.name}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.product };
  };

  const updateProduct = async (
    id: string,
    updates: Partial<Product> & { expectedVersion?: number }
  ): Promise<ActionResult<Product>> => {
    const res = await mutateApi<{ product: Product }>(
      `/api/products/${encodeURIComponent(id)}`,
      'PUT',
      updates,
      {
        successMsg: 'Product details updated.',
        offlineLabel: `Update product: ${updates.name || id}`,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.product };
  };

  const adjustStock = async (
    productId: string,
    delta: number,
    type: 'in' | 'out' | 'adjustment',
    reason: string,
    allowBackorder?: boolean,
    options?: { locationId?: string; expectedVersion?: number; approveImmediately?: boolean }
  ): Promise<ActionResult<{ pendingApproval?: boolean; adjustmentRequest?: StockAdjustmentRequest }>> => {
    const res = await mutateApi<{ pendingApproval?: boolean; adjustmentRequest?: StockAdjustmentRequest }>(
      `/api/products/${encodeURIComponent(productId)}/adjust`,
      'POST',
      {
        delta,
        type,
        reason,
        allowBackorder,
        locationId: options?.locationId,
        expectedVersion: options?.expectedVersion,
        approveImmediately: options?.approveImmediately,
      },
      {
        offlineLabel: `Stock adjustment (${delta >= 0 ? `+${delta}` : delta})`,
      }
    );
    if (!res.ok) return res;
    if (res.data.pendingApproval) {
      notify('Material stock adjustment submitted to Owner Approval Queue.', 'warning');
    } else {
      notify('Stock level updated.', 'success');
    }
    return { ok: true, data: res.data };
  };

  const decideStockAdjustment = async (
    id: string,
    decision: 'Approved' | 'Declined',
    note?: string
  ): Promise<ActionResult> => {
    const res = await mutateApi(
      `/api/stock-adjustments/${encodeURIComponent(id)}/decide`,
      'POST',
      { decision, note },
      {
        successMsg: `Stock adjustment ${decision.toLowerCase()}.`,
        queueable: false,
      }
    );
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const transferStock = async (
    productId: string,
    fromLocationId: string,
    toLocationId: string,
    quantity: number,
    reason?: string
  ): Promise<ActionResult> => {
    const res = await mutateApi(
      `/api/products/${encodeURIComponent(productId)}/transfer`,
      'POST',
      { fromLocationId, toLocationId, quantity, reason },
      {
        successMsg: `Transferred ${quantity} unit(s) cleanly.`,
        offlineLabel: `Transfer ${quantity} unit(s)`,
      }
    );
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const addSupplier = async (s: Omit<Supplier, 'id' | 'active' | 'createdAt'>): Promise<ActionResult<Supplier>> => {
    const res = await mutateApi<{ supplier: Supplier }>('/api/suppliers', 'POST', s, {
      successMsg: `Supplier ${s.name} added.`,
      offlineLabel: `Add supplier: ${s.name}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.supplier };
  };

  const updateSupplier = async (s: Supplier): Promise<ActionResult<Supplier>> => {
    const res = await mutateApi<{ supplier: Supplier }>(
      `/api/suppliers/${encodeURIComponent(s.id)}`,
      'PUT',
      s,
      {
        successMsg: `Updated supplier ${s.name}.`,
        offlineLabel: `Update supplier: ${s.name}`,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.supplier };
  };

  const createPurchaseOrder = async (payload: {
    supplierId: string;
    locationId?: string;
    expectedDate?: string;
    notes?: string;
    items: Array<{ productId: string; quantityOrdered: number; unitCost?: number }>;
  }): Promise<ActionResult<PurchaseOrder>> => {
    const res = await mutateApi<{ purchaseOrder: PurchaseOrder }>('/api/purchase-orders', 'POST', payload, {
      successMsg: 'Purchase Order issued.',
      offlineLabel: 'Create Purchase Order',
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.purchaseOrder };
  };

  const receivePurchaseOrder = async (
    poId: string,
    payload?: {
      locationId?: string;
      notes?: string;
      items?: Array<{ poItemId: string; quantityReceived: number; unitCost?: number }>;
    }
  ): Promise<ActionResult<{ purchaseOrder: PurchaseOrder; grn: GoodsReceivedNote }>> => {
    const res = await mutateApi<{ purchaseOrder: PurchaseOrder; grn: GoodsReceivedNote }>(
      `/api/purchase-orders/${encodeURIComponent(poId)}/receive`,
      'POST',
      payload || {},
      {
        successMsg: 'Goods Received Note posted and stock cost updated.',
        queueable: false,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data };
  };

  const createStocktake = async (payload: {
    locationId?: string;
    applyVariances?: boolean;
    notes?: string;
    items: Array<{ productId: string; countedQty: number }>;
  }): Promise<ActionResult<Stocktake>> => {
    const res = await mutateApi<{ stocktake: Stocktake }>('/api/stocktakes', 'POST', payload, {
      successMsg: payload.applyVariances !== false ? 'Stocktake posted and variances applied.' : 'Stocktake saved.',
      queueable: false,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.stocktake };
  };

  const fetchInventoryValuation = useCallback(async (): Promise<ActionResult<InventoryValuationReport>> => {
    const res = await apiJson<InventoryValuationReport>('/api/inventory/valuation');
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error || 'Could not load inventory valuation.', status: res.status };
    }
    return { ok: true, data: res.data };
  }, []);

  const fetchReconciliation = useCallback(async (): Promise<ActionResult<ReconciliationSummary>> => {
    const res = await apiJson<ReconciliationSummary>('/api/reconciliation');
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error || 'Could not load reconciliation ledger.', status: res.status };
    }
    return { ok: true, data: res.data };
  }, []);

  const createDocument = async (
    doc: Omit<QuoteInvoice, 'id' | 'number'> & { allowBackorder?: boolean }
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>('/api/documents', 'POST', doc, {
      successMsg: `${doc.type === 'quote' ? 'Quote' : 'Invoice'} ${doc.status === 'Draft' ? 'saved as draft' : 'issued'}.`,
      offlineLabel: `Create ${doc.type} for ${doc.customerName}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const updateDocument = async (
    docId: string,
    updates: Partial<QuoteInvoice>
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}`,
      'PATCH',
      updates,
      {
        successMsg: 'Draft updated.',
        offlineLabel: 'Update draft document',
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const updateDocumentDelivery = async (
    docId: string,
    deliveryStatus: DeliveryStatus
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/delivery`,
      'PATCH',
      { deliveryStatus },
      {
        successMsg: `Delivery status updated to "${deliveryStatus}".`,
        queueable: false,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const sendDocument = async (docId: string, allowBackorder?: boolean): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/send`,
      'POST',
      { allowBackorder },
      {
        successMsg: 'Document marked as Sent.',
        offlineLabel: 'Send draft document',
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const convertQuoteToInvoice = async (
    quoteId: string,
    options?: { confirmExpired?: boolean; allowBackorder?: boolean }
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ invoice: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(quoteId)}/convert`,
      'POST',
      options || {},
      {
        successMsg: 'Quote converted to invoice.',
        offlineLabel: 'Convert quote to invoice',
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.invoice };
  };

  const recordPayment = async (
    docId: string,
    amount: number,
    method: PaymentMethod,
    reference?: string,
    options?: { date?: string; allowDuplicate?: boolean }
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/pay`,
      'POST',
      {
        amount,
        method,
        reference,
        date: options?.date,
        allowDuplicate: options?.allowDuplicate,
      },
      {
        successMsg: `Payment of R ${amount.toFixed(2)} recorded via ${method}.`,
        offlineLabel: `Payment via ${method}`,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const reversePayment = async (
    docId: string,
    paymentId: string,
    payload: {
      mode: 'reversal' | 'refund';
      reason: string;
      amount?: number;
      method?: PaymentMethod;
      reference?: string;
    }
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/payments/${encodeURIComponent(paymentId)}/reverse`,
      'POST',
      payload,
      {
        successMsg: payload.mode === 'refund' ? 'Payment refund recorded.' : 'Payment reversed.',
        queueable: false,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const voidDocument = async (
    docId: string,
    reason: string,
    options?: {
      disposition?: VoidDisposition;
      reversePayments?: boolean;
      partialReturnLines?: Array<{ lineId: string; quantity: number }>;
    }
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/void`,
      'POST',
      {
        reason,
        disposition: options?.disposition || 'cancelled',
        reversePayments: options?.reversePayments,
        partialReturnLines: options?.partialReturnLines,
      },
      {
        successMsg: 'Document voided and number preserved in audit ledger.',
        offlineLabel: 'Void document',
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const createCreditNote = async (
    docId: string,
    input:
      | string
      | {
          kind?: 'full' | 'partial' | 'line_item';
          reason: string;
          restockItems?: boolean;
          items?: Array<{ sourceLineId: string; quantity: number; restockQty?: number }>;
          amount?: number;
          refundMethod?: PaymentMethod;
          refundReference?: string;
          refundAmount?: number;
          refundDate?: string;
        },
    legacyRestockItems?: boolean
  ): Promise<ActionResult<QuoteInvoice>> => {
    const body =
      typeof input === 'string'
        ? { kind: 'full', reason: input, restockItems: Boolean(legacyRestockItems) }
        : input;
    const res = await mutateApi<{ creditNote: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/credit-note`,
      'POST',
      body,
      {
        successMsg: 'Credit note issued.',
        offlineLabel: 'Issue credit note',
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.creditNote };
  };

  const addExpense = async (exp: Omit<Expense, 'id'> & { submitForApproval?: boolean }): Promise<ActionResult<Expense>> => {
    const res = await mutateApi<{ expense: Expense }>('/api/expenses', 'POST', exp, {
      successMsg: `Expense (${exp.category}) recorded.`,
      offlineLabel: `Add expense: ${exp.supplier}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.expense };
  };

  const approveExpense = async (
    expId: string,
    decision: 'Approved' | 'Declined',
    reason?: string
  ): Promise<ActionResult<Expense>> => {
    const res = await mutateApi<{ expense: Expense }>(
      `/api/expenses/${encodeURIComponent(expId)}/approve`,
      'PATCH',
      { decision, reason },
      {
        successMsg: `Expense ${decision.toLowerCase()}.`,
        queueable: false,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.expense };
  };

  const toggleExpensePaid = async (expId: string): Promise<ActionResult> => {
    const res = await mutateApi(`/api/expenses/${encodeURIComponent(expId)}/toggle-paid`, 'PATCH', {}, {
      successMsg: 'Expense payment status updated.',
      offlineLabel: 'Toggle expense paid status',
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const addStaffMember = async (payload: {
    name: string;
    role: string;
    phone?: string;
    email: string;
    startDate?: string;
    leaveBalance?: number;
  }): Promise<ActionResult<StaffMember>> => {
    const res = await mutateApi<{ staff: StaffMember }>('/api/staff', 'POST', payload, {
      successMsg: `Staff profile created for ${payload.name}.`,
      queueable: false,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.staff };
  };

  const toggleClockIn = async (staffId: string): Promise<ActionResult> => {
    const res = await mutateApi(`/api/staff/${encodeURIComponent(staffId)}/clock`, 'POST', {}, {
      successMsg: 'Attendance entry recorded.',
      offlineLabel: 'Clock in/out',
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const addLeaveRequest = async (req: Omit<LeaveRequest, 'id' | 'status'>): Promise<ActionResult<LeaveRequest>> => {
    const res = await mutateApi<{ leaveRequest: LeaveRequest }>('/api/leave', 'POST', req, {
      successMsg: 'Leave request submitted.',
      offlineLabel: 'Submit leave request',
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.leaveRequest };
  };

  const decideLeaveRequest = async (reqId: string, decision: 'Approved' | 'Declined'): Promise<ActionResult> => {
    const res = await mutateApi(`/api/leave/${encodeURIComponent(reqId)}/decide`, 'POST', { decision }, {
      successMsg: `Leave request ${decision.toLowerCase()}.`,
      offlineLabel: `${decision} leave request`,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const addHRDocument = async (doc: Omit<HRDocument, 'id' | 'uploadedAt'>): Promise<ActionResult<HRDocument>> => {
    const res = await mutateApi<{ hrDoc: HRDocument }>('/api/hr/documents', 'POST', doc, {
      successMsg: `${doc.docType} archived.`,
      queueable: false,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.hrDoc };
  };

  const toggleHRReminder = async (remId: string): Promise<ActionResult> => {
    const res = await mutateApi(`/api/hr/reminders/${encodeURIComponent(remId)}/toggle`, 'POST', {}, {
      successMsg: 'HR reminder updated.',
      offlineLabel: 'Toggle HR reminder',
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const sendEmailMessage = async (input: {
    customerId: string;
    subject: string;
    body: string;
    templateTag?: string;
    attachmentDocId?: string;
    logManual?: boolean;
  }): Promise<ActionResult<EmailMessage>> => {
    const res = await mutateApi<{ message: EmailMessage }>('/api/email', 'POST', input, {
      successMsg: input.logManual ? 'Email logged manually.' : 'Email sent & logged.',
      queueable: false,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.message };
  };

  const updateSettings = async (partial: Partial<BusinessSettings>): Promise<ActionResult<BusinessSettings>> => {
    const res = await mutateApi<{ settings: BusinessSettings }>('/api/settings', 'PUT', partial, {
      successMsg: 'Business settings saved.',
      queueable: false,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.settings };
  };

  const updateTeamRole = async (userId: string, role: UserRole): Promise<ActionResult> => {
    const res = await mutateApi(`/api/team/${encodeURIComponent(userId)}/role`, 'PATCH', { role }, {
      successMsg: 'User permissions updated.',
      queueable: false,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const addTeamMember = async (
    name: string,
    email: string,
    role: UserRole,
    tempPassword: string
  ): Promise<ActionResult> => {
    const res = await mutateApi('/api/team', 'POST', { name, email, role, tempPassword }, {
      successMsg: `Invited ${name}.`,
      queueable: false,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const resetTeamPassword = async (userId: string, tempPassword: string): Promise<ActionResult> => {
    const res = await mutateApi(`/api/team/${encodeURIComponent(userId)}/reset-password`, 'POST', { tempPassword }, {
      successMsg: 'Temporary password issued. User will be required to change it on next sign-in.',
      queueable: false,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const setTeamActive = async (userId: string, active: boolean): Promise<ActionResult> => {
    const res = await mutateApi(`/api/team/${encodeURIComponent(userId)}/active`, 'PATCH', { active }, {
      successMsg: active ? 'Team member reactivated.' : 'Team member deactivated.',
      queueable: false,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const deleteTeamMember = async (userId: string): Promise<ActionResult> => {
    const res = await mutateApi(`/api/team/${encodeURIComponent(userId)}`, 'DELETE', undefined, {
      successMsg: 'Team member removed.',
      queueable: false,
    });
    return res.ok ? { ok: true, data: undefined } : res;
  };

  const updateMarketingConsent = async (marketingOptIn: boolean) => {
    const res = await apiJson<{ consent: UserConsentRecord; user?: AuthUser }>('/api/privacy/consent', {
      method: 'PATCH',
      body: { marketingOptIn },
    });
    if (!res.ok || !res.data?.consent) {
      notify(res.error || 'Could not update consent preference.', 'error');
      return false;
    }
    setUser((prev) =>
      res.data?.user ? res.data.user : prev ? { ...prev, consent: res.data!.consent } : prev
    );
    notify(
      marketingOptIn
        ? 'Email update preference enabled.'
        : 'Marketing consent withdrawn — promotional emails disabled.',
      'success'
    );
    return true;
  };

  const acceptUpdatedPolicies = async (): Promise<ActionResult> => {
    const res = await apiJson<{ consent: UserConsentRecord; user?: AuthUser }>('/api/privacy/consent', {
      method: 'PATCH',
      body: { marketingOptIn: Boolean(user?.consent?.marketingOptIn), acceptPolicy: true },
    });
    if (!res.ok || !res.data?.user) {
      const error = res.error || 'Could not record policy acceptance.';
      notify(error, 'error');
      return { ok: false, error };
    }
    setUser(res.data.user);
    notify('Updated policy acceptance recorded.', 'success');
    return { ok: true, data: undefined };
  };

  const exportMyData = async () => {
    const res = await apiJson<Record<string, unknown>>('/api/privacy/export');
    if (!res.ok || !res.data) {
      notify(res.error || 'Could not export data.', 'error');
      return;
    }
    const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `centriclabs-popia-data-export.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('POPIA data export downloaded.', 'success');
  };

  const submitDeletionRequest = async (input: {
    scope: 'my-account' | 'entire-workspace' | 'customer-record';
    customerId?: string;
    reason: string;
    confirmed: boolean;
    executeNow: boolean;
    password?: string;
  }) => {
    const res = await apiJson<{
      ok: boolean;
      executed?: boolean;
      signedOut?: boolean;
      retainedFinancialDocCount?: number;
      request?: DataDeletionRequest;
    }>('/api/privacy/deletion-request', {
      method: 'POST',
      body: input,
    });
    if (!res.ok || !res.data) {
      return { ok: false, error: res.error || 'Unable to process deletion request.' };
    }
    if (res.data.signedOut) {
      if (user?.tenantId && user?.id) {
        await clearOfflineQueueForIdentity(user.tenantId, user.id);
      }
      await clearAuthenticatedSessionState();
      setActivePage('dashboard');
      return { ok: true, executed: true, signedOut: true };
    }
    await refreshWorkspace();
    notify(
      res.data.executed
        ? `Erasure completed (${res.data.request?.reference || 'Done'}).`
        : `Deletion request ${res.data.request?.reference || ''} queued for Information Officer review.`,
      'success'
    );
    return {
      ok: true,
      executed: res.data.executed,
      signedOut: false,
      retainedFinancialDocCount: res.data.retainedFinancialDocCount,
      reference: res.data.request?.reference,
    };
  };

  const syncIssues: SyncIssue[] = offlineQueue
    .filter((q) => Boolean(q.error))
    .map((q) => ({
      id: q.id,
      label: q.label,
      error: q.error!,
      status: q.status,
      attempts: q.attempts,
    }));

  const offlineSyncState: OfflineSyncState = syncInFlight
    ? 'syncing'
    : syncIssues.some((i) => i.status === 'conflict' || i.status === 'failed')
    ? 'attention'
    : isOffline
    ? 'offline'
    : offlineQueue.length > 0
    ? 'queued'
    : 'online';

  return (
    <AppContext.Provider
      value={{
        ...state,
        meta,
        user,
        authLoading,
        workspaceLoading,
        workspaceError,
        retryWorkspace,
        activePage,
        routeParam,
        setActivePage,
        login,
        verifyMfaLogin,
        setupMfa,
        enableMfa,
        disableMfa,
        listSessions,
        revokeSession,
        revokeOtherSessions,
        rotateEncryptionKey,
        resetTeamMfa,
        logAuditExport,
        downloadProtectedFile,
        signup,
        forgotPassword,
        resetPassword,
        verifyEmailToken,
        changePassword,
        logout,
        isBrowserOnline,
        offlineSimMode,
        setOfflineSimMode,
        isOffline,
        offlineSyncState,
        pendingSyncCount: offlineQueue.length,
        expiredQueueCount,
        syncIssues,
        syncNow,
        discardQueuedItem,
        toasts,
        notify,
        dismissToast,
        pauseToast,
        resumeToast,
        isOwner,
        isStaff,
        isAccountant,
        canWrite,
        canManageOperations,
        uploadFile,
        addCustomer,
        updateCustomer,
        createLocation,
        addProduct,
        updateProduct,
        adjustStock,
        decideStockAdjustment,
        transferStock,
        addSupplier,
        updateSupplier,
        createPurchaseOrder,
        receivePurchaseOrder,
        createStocktake,
        fetchInventoryValuation,
        fetchReconciliation,
        createDocument,
        updateDocument,
        updateDocumentDelivery,
        sendDocument,
        convertQuoteToInvoice,
        recordPayment,
        reversePayment,
        voidDocument,
        createCreditNote,
        addExpense,
        approveExpense,
        toggleExpensePaid,
        addStaffMember,
        toggleClockIn,
        addLeaveRequest,
        decideLeaveRequest,
        addHRDocument,
        toggleHRReminder,
        sendEmailMessage,
        updateSettings,
        updateTeamRole,
        addTeamMember,
        resetTeamPassword,
        setTeamActive,
        deleteTeamMember,
        updateMarketingConsent,
        acceptUpdatedPolicies,
        exportMyData,
        submitDeletionRequest,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
