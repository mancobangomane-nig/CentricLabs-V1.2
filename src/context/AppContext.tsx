import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  AuditLogEntry,
  AuthUser,
  BusinessSettings,
  Customer,
  DataDeletionRequest,
  EmailMessage,
  Expense,
  HRDocument,
  HRReminder,
  LeaveRequest,
  PageId,
  PaymentMethod,
  Product,
  QuoteInvoice,
  StaffMember,
  StockMovement,
  TeamAccessUser,
  UploadPurpose,
  UserConsentRecord,
  UserRole,
} from '../types';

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
}

export interface ServerMeta {
  demo: boolean;
  mailConfigured: boolean;
  policyVersion: string;
  encryptionAtRest: boolean;
}

export type ActionResult<T = void> =
  | { ok: true; data: T; warnings?: string[] }
  | { ok: false; error: string; status?: number; requiresExpiredConfirm?: boolean };

interface WorkspaceState {
  products: Product[];
  stockMovements: StockMovement[];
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
  allowBackorder: false,
  onboardingCompleted: false,
};

const EMPTY_WORKSPACE: WorkspaceState = {
  products: [],
  stockMovements: [],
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

interface QueuedRequest {
  id: string;
  label: string;
  url: string;
  method: string;
  body?: unknown;
  idempotencyKey: string;
  error?: string;
}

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

function getQueueStorageKey(userId: string): string {
  return `cl_offline_queue_${userId}`;
}

function loadOfflineQueue(userId: string): QueuedRequest[] {
  try {
    const raw = localStorage.getItem(getQueueStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(userId: string, queue: QueuedRequest[]): void {
  try {
    if (queue.length === 0) {
      localStorage.removeItem(getQueueStorageKey(userId));
    } else {
      localStorage.setItem(getQueueStorageKey(userId), JSON.stringify(queue));
    }
  } catch {
    // ignore quota errors
  }
}

async function apiJson<T>(
  url: string,
  options?: { method?: string; body?: unknown; idempotencyKey?: string }
): Promise<{ ok: boolean; status: number; data?: T; error?: string; retryAfterSeconds?: number; requiresExpiredConfirm?: boolean }> {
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

  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number }>;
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
  pendingSyncCount: number;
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

  addProduct: (p: Omit<Product, 'id'>) => Promise<ActionResult<Product>>;
  adjustStock: (
    productId: string,
    delta: number,
    type: 'in' | 'out' | 'adjustment',
    reason: string,
    allowBackorder?: boolean
  ) => Promise<ActionResult>;

  createDocument: (
    doc: Omit<QuoteInvoice, 'id' | 'number'> & { allowBackorder?: boolean }
  ) => Promise<ActionResult<QuoteInvoice>>;
  updateDocument: (
    docId: string,
    updates: Partial<QuoteInvoice>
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
    reference?: string
  ) => Promise<ActionResult<QuoteInvoice>>;
  voidDocument: (docId: string, reason: string) => Promise<ActionResult<QuoteInvoice>>;
  createCreditNote: (
    docId: string,
    reason: string,
    restockItems: boolean
  ) => Promise<ActionResult<QuoteInvoice>>;

  addExpense: (exp: Omit<Expense, 'id'>) => Promise<ActionResult<Expense>>;
  toggleExpensePaid: (expId: string) => Promise<ActionResult>;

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

  // Load persisted per-user offline queue when user logs in
  useEffect(() => {
    if (!user?.id) {
      setOfflineQueue([]);
      return;
    }
    setOfflineQueue(loadOfflineQueue(user.id));
  }, [user?.id]);

  // Persist offline queue changes
  useEffect(() => {
    if (!user?.id) return;
    saveOfflineQueue(user.id, offlineQueue);
  }, [user?.id, offlineQueue]);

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
      const queued: QueuedRequest = {
        id: makeUuid(),
        label: options?.offlineLabel || `${method} ${url}`,
        url,
        method,
        body,
        idempotencyKey: idemKey,
      };
      setOfflineQueue((q) => [...q, queued]);
      notify('Saved to offline queue — press Sync Now when back online.', 'info');
      return { ok: false, error: 'Offline: queued for sync.' };
    }

    const res = await apiJson<T>(url, { method, body, idempotencyKey: idemKey });
    if (!res.ok) {
      const errMsg = res.error || 'Action denied or failed.';
      notify(errMsg, 'error');
      if (res.status === 401) {
        setUser(null);
        setState(EMPTY_WORKSPACE);
      }
      return {
        ok: false,
        error: errMsg,
        status: res.status,
        requiresExpiredConfirm: res.requiresExpiredConfirm,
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

  const syncNow = async () => {
    if (isOffline) {
      notify('Still offline — queued changes remain safely saved in your browser.', 'warning');
      return;
    }

    let remaining = [...offlineQueue];
    let syncedCount = 0;

    while (remaining.length > 0) {
      const head = remaining[0]!;
      const res = await apiJson(head.url, {
        method: head.method,
        body: head.body,
        idempotencyKey: head.idempotencyKey,
      });
      if (!res.ok) {
        remaining[0] = { ...head, error: res.error || 'Server rejected this queued change.' };
        setOfflineQueue(remaining);
        notify(`Sync paused on "${head.label}": ${remaining[0].error}`, 'error');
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
  };

  const discardQueuedItem = (id: string) => {
    setOfflineQueue((prev) => prev.filter((item) => item.id !== id));
    notify('Removed failed item from offline queue.', 'info');
  };

  const login = async (email: string, password: string) => {
    const res = await apiJson<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if (!res.ok || !res.data?.user) {
      return {
        ok: false,
        error: res.error || 'Unable to sign in.',
        retryAfterSeconds: res.retryAfterSeconds,
      };
    }
    setUser(res.data.user);
    const ws = await refreshWorkspace();
    if (!ws.ok) {
      return { ok: false, error: ws.error || 'Signed in, but could not load workspace.' };
    }
    return { ok: true };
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
    await apiJson('/api/auth/logout', { method: 'POST' });
    if (uid) saveOfflineQueue(uid, []);
    setOfflineQueue([]);
    setUser(null);
    setState(EMPTY_WORKSPACE);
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

  const addProduct = async (p: Omit<Product, 'id'>): Promise<ActionResult<Product>> => {
    const res = await mutateApi<{ product: Product }>('/api/products', 'POST', p, {
      successMsg: `Product ${p.name} added.`,
      offlineLabel: `Add product: ${p.name}`,
    });
    if (!res.ok) return res;
    return { ok: true, data: res.data.product };
  };

  const adjustStock = async (
    productId: string,
    delta: number,
    type: 'in' | 'out' | 'adjustment',
    reason: string,
    allowBackorder?: boolean
  ): Promise<ActionResult> => {
    const res = await mutateApi(
      `/api/products/${encodeURIComponent(productId)}/adjust`,
      'POST',
      { delta, type, reason, allowBackorder },
      {
        successMsg: 'Stock level updated.',
        offlineLabel: `Stock adjustment (${delta >= 0 ? `+${delta}` : delta})`,
      }
    );
    return res.ok ? { ok: true, data: undefined } : res;
  };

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
    reference?: string
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/pay`,
      'POST',
      { amount, method, reference },
      {
        successMsg: `Payment of R ${amount.toFixed(2)} recorded via ${method}.`,
        offlineLabel: `Payment via ${method}`,
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.document };
  };

  const voidDocument = async (docId: string, reason: string): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ document: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/void`,
      'POST',
      { reason },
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
    reason: string,
    restockItems: boolean
  ): Promise<ActionResult<QuoteInvoice>> => {
    const res = await mutateApi<{ creditNote: QuoteInvoice }>(
      `/api/documents/${encodeURIComponent(docId)}/credit-note`,
      'POST',
      { reason, restockItems },
      {
        successMsg: 'Credit note issued.',
        offlineLabel: 'Issue credit note',
      }
    );
    if (!res.ok) return res;
    return { ok: true, data: res.data.creditNote };
  };

  const addExpense = async (exp: Omit<Expense, 'id'>): Promise<ActionResult<Expense>> => {
    const res = await mutateApi<{ expense: Expense }>('/api/expenses', 'POST', exp, {
      successMsg: `Expense (${exp.category}) recorded.`,
      offlineLabel: `Add expense: ${exp.supplier}`,
    });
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
      if (user?.id) saveOfflineQueue(user.id, []);
      setOfflineQueue([]);
      setUser(null);
      setState(EMPTY_WORKSPACE);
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
    .map((q) => ({ id: q.id, label: q.label, error: q.error! }));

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
        pendingSyncCount: offlineQueue.length,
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
        addProduct,
        adjustStock,
        createDocument,
        updateDocument,
        sendDocument,
        convertQuoteToInvoice,
        recordPayment,
        voidDocument,
        createCreditNote,
        addExpense,
        toggleExpensePaid,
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
