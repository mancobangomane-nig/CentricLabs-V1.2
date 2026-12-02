import { getDocumentBalance } from '../shared/money.ts';
import { getSAWeekStartISO, getTodayISO } from '../shared/dates.ts';
import { isValidSAVatNumber } from '../shared/validators.ts';
import { decryptSensitiveValue } from './security.ts';
import type {
  BusinessSettings,
  Customer,
  DocumentStatus,
  LeaveRequest,
  QuoteInvoice,
  StaffMember,
  TimeEntry,
  UploadPurpose,
  UserRole,
} from '../src/types/index.ts';
import type { TenantWorkspace } from './repo.ts';

export type Resource =
  | 'workspace'
  | 'customers'
  | 'customer_notes'
  | 'products'
  | 'stock_adjust'
  | 'stock_approvals'
  | 'locations'
  | 'suppliers'
  | 'purchase_orders'
  | 'grns'
  | 'stocktakes'
  | 'documents'
  | 'document_void'
  | 'credit_note'
  | 'payments'
  | 'payment_reversal'
  | 'expenses'
  | 'expense_approve'
  | 'staff'
  | 'leave'
  | 'leave_decide'
  | 'hr'
  | 'email'
  | 'settings'
  | 'security'
  | 'team'
  | 'audit'
  | 'backorder';

export type Action = 'read' | 'read_own' | 'create' | 'update' | 'delete' | 'export';

const ROLE_MATRIX: Record<UserRole, Partial<Record<Resource, readonly Action[]>>> = {
  owner: {
    workspace: ['read'],
    customers: ['read', 'create', 'update', 'delete'],
    customer_notes: ['read', 'update'],
    products: ['read', 'create', 'update'],
    stock_adjust: ['create'],
    stock_approvals: ['read', 'update'],
    locations: ['read', 'create', 'update'],
    suppliers: ['read', 'create', 'update'],
    purchase_orders: ['read', 'create', 'update'],
    grns: ['read', 'create'],
    stocktakes: ['read', 'create', 'update'],
    documents: ['read', 'create', 'update'],
    document_void: ['create'],
    credit_note: ['create'],
    payments: ['create'],
    payment_reversal: ['create'],
    expenses: ['read', 'create', 'update'],
    expense_approve: ['update'],
    staff: ['read', 'create', 'update'],
    leave: ['read', 'create'],
    leave_decide: ['update'],
    hr: ['read', 'create', 'update'],
    email: ['read', 'create'],
    settings: ['read', 'update'],
    security: ['read', 'update'],
    team: ['read', 'create', 'update', 'delete'],
    audit: ['read', 'export'],
    backorder: ['create'],
  },
  staff: {
    workspace: ['read'],
    customers: ['read', 'create', 'update'],
    customer_notes: ['read', 'update'],
    products: ['read', 'create', 'update'],
    stock_adjust: ['create'],
    locations: ['read'],
    suppliers: ['read'],
    purchase_orders: ['read', 'create'],
    grns: ['read', 'create'],
    stocktakes: ['read', 'create'],
    documents: ['read', 'create', 'update'],
    payments: ['create'],
    staff: ['read_own', 'update'],
    leave: ['read_own', 'create'],
    email: ['read', 'create'],
    settings: ['read'],
  },
  accountant: {
    workspace: ['read'],
    customers: ['read'],
    products: ['read'],
    stock_approvals: ['read'],
    locations: ['read'],
    suppliers: ['read'],
    purchase_orders: ['read'],
    grns: ['read'],
    stocktakes: ['read'],
    documents: ['read', 'export'],
    expenses: ['read', 'export'],
    settings: ['read'],
  },
};

export function canPerform(role: UserRole, resource: Resource, action: Action): boolean {
  const allowed = ROLE_MATRIX[role]?.[resource];
  return Array.isArray(allowed) && allowed.includes(action);
}

export function canAccessUploadPurpose(role: UserRole, purpose: UploadPurpose): boolean {
  if (role === 'owner') return true;
  if (role === 'staff') {
    return purpose === 'product-photo' || purpose === 'logo';
  }
  if (role === 'accountant') {
    return purpose === 'receipt' || purpose === 'product-photo' || purpose === 'logo';
  }
  return false;
}

export function canUploadForPurpose(role: UserRole, purpose: UploadPurpose): boolean {
  if (role === 'owner') return true;
  if (role === 'staff') return purpose === 'product-photo';
  return false;
}

export interface PriceOverridePolicy {
  canOverrideUnitPrice: boolean;
  maxLineDiscountPercent: number;
  maxDocumentDiscountPercent: number;
}

export function getPriceOverridePolicy(role: UserRole): PriceOverridePolicy {
  if (role === 'owner') {
    return { canOverrideUnitPrice: true, maxLineDiscountPercent: 100, maxDocumentDiscountPercent: 50 };
  }
  if (role === 'staff') {
    return { canOverrideUnitPrice: false, maxLineDiscountPercent: 15, maxDocumentDiscountPercent: 15 };
  }
  return { canOverrideUnitPrice: false, maxLineDiscountPercent: 0, maxDocumentDiscountPercent: 0 };
}

export function deriveDocumentStatus(
  doc: QuoteInvoice,
  todayISO: string,
  allDocuments?: readonly QuoteInvoice[]
): DocumentStatus {
  if (doc.status === 'Voided' || doc.status === 'Converted') {
    return doc.status;
  }
  if (doc.type === 'credit_note') {
    return doc.status;
  }
  if (doc.type === 'quote') {
    if ((doc.status === 'Draft' || doc.status === 'Sent') && doc.dueDate < todayISO) {
      return 'Expired';
    }
    return doc.status;
  }
  // Invoice
  if (doc.status === 'Draft') return 'Draft';
  const bal = getDocumentBalance(doc, allDocuments);
  if (bal.balanceCents <= 0 && (bal.totalCents > 0 || bal.creditedCents > 0)) {
    return 'Paid';
  }
  if (doc.dueDate < todayISO) {
    return 'Overdue';
  }
  if (bal.paidCents > 0 || bal.creditedCents > 0) {
    return 'Partially Paid';
  }
  return 'Sent';
}

export function computeStaffMetrics(
  staff: StaffMember[],
  timeEntries: TimeEntry[] | undefined,
  leaveRequests: LeaveRequest[],
  now: Date = new Date()
): StaffMember[] {
  const todayISO = getTodayISO(now);
  const weekStartISO = getSAWeekStartISO(now);
  const entries = timeEntries || [];

  return staff.map((member) => {
    const memberEntries = entries.filter((e) => e.staffId === member.id);
    const activeEntry = memberEntries.find((e) => !e.clockOut);

    let todayHours = 0;
    let weekHours = 0;

    for (const entry of memberEntries) {
      if (entry.date < weekStartISO && entry.date !== todayISO) continue;
      let dur = entry.durationHours || 0;
      if (!entry.clockOut) {
        const startMs = Date.parse(entry.clockIn);
        if (Number.isFinite(startMs)) {
          dur = Math.max(0, (now.getTime() - startMs) / 3_600_000);
        }
      }
      if (entry.date === todayISO) {
        todayHours += dur;
      }
      if (entry.date >= weekStartISO && entry.date <= todayISO) {
        weekHours += dur;
      }
    }

    const approvedLeave = leaveRequests.filter((r) => r.staffId === member.id && r.status === 'Approved');
    const sickUsed = approvedLeave.filter((r) => r.type === 'Sick').reduce((s, r) => s + r.days, 0);
    const familyUsed = approvedLeave
      .filter((r) => r.type === 'Family Responsibility')
      .reduce((s, r) => s + r.days, 0);

    const activeClockTime = activeEntry
      ? new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Africa/Johannesburg',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(activeEntry.clockIn))
      : undefined;

    return {
      ...member,
      clockedIn: Boolean(activeEntry),
      clockInTime: activeClockTime,
      hoursWorkedToday: Number(todayHours.toFixed(2)),
      hoursWorkedWeek: Number(weekHours.toFixed(2)),
      sickLeaveUsed: sickUsed,
      familyLeaveUsed: familyUsed,
    };
  });
}

function maskPlainAccountNumber(plain: string): string {
  if (!plain) return '';
  if (plain.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, plain.length - 4))}${plain.slice(-4)}`;
}

export function maskBankAccountNumber(raw: string): string {
  return maskPlainAccountNumber(decryptSensitiveValue(raw));
}

export function isWorkspaceOnboardingReady(settings: BusinessSettings): boolean {
  return Boolean(
    settings.companyName.trim() &&
      settings.address.trim() &&
      settings.bankName.trim() &&
      decryptSensitiveValue(settings.accountNumber).trim() &&
      settings.branchCode.trim()
  );
}

export function isSupplierTaxInvoiceEligible(settings: BusinessSettings, vatEnabled: boolean): boolean {
  const registered = settings.vatRegistered !== false;
  return Boolean(registered && vatEnabled && isValidSAVatNumber(settings.vatNumber));
}

export function getPdfSettings(settings: BusinessSettings): BusinessSettings {
  return {
    ...settings,
    accountNumber: decryptSensitiveValue(settings.accountNumber),
  };
}

export function serializeSettingsForRole(settings: BusinessSettings, role: UserRole): BusinessSettings {
  const decryptedAccount = decryptSensitiveValue(settings.accountNumber);
  return {
    ...settings,
    accountNumber: role === 'owner' ? decryptedAccount : maskPlainAccountNumber(decryptedAccount),
    onboardingCompleted: isWorkspaceOnboardingReady(settings),
  };
}

export function serializeWorkspaceForRole(
  ws: TenantWorkspace,
  auth: { userId: string; role: UserRole; email: string }
) {
  const todayISO = getTodayISO();
  const documents = ws.documents.map((d) => ({
    ...d,
    status: deriveDocumentStatus(d, todayISO, ws.documents),
  }));

  const computedStaff = computeStaffMetrics(ws.staff, ws.timeEntries, ws.leaveRequests);
  const ownEmail = auth.email.toLowerCase();

  let customers: Customer[] = ws.customers;
  if (auth.role === 'accountant') {
    customers = ws.customers.map((c) => ({ ...c, notes: '' }));
  }

  let staff: StaffMember[] = [];
  if (auth.role === 'owner') {
    staff = computedStaff;
  } else if (auth.role === 'staff') {
    staff = computedStaff.filter((s) => s.email.toLowerCase() === ownEmail);
  }

  const ownStaffIds = new Set(staff.map((s) => s.id));
  const leaveRequests: LeaveRequest[] =
    auth.role === 'owner'
      ? ws.leaveRequests
      : auth.role === 'staff'
      ? ws.leaveRequests.filter((r) => ownStaffIds.has(r.staffId))
      : [];

  const allDeletionRequests = ws.deletionRequests || [];
  const deletionRequests =
    auth.role === 'owner'
      ? allDeletionRequests
      : allDeletionRequests.filter((r) => r.requestedByUserId === auth.userId);

  const sanitizedTeamAccess =
    auth.role === 'owner'
      ? ws.teamAccess.map((t) => ({
          id: t.id,
          name: t.name,
          email: t.email,
          role: t.role,
          active: t.active,
          mustChangePassword: Boolean(t.mustChangePassword),
          emailVerified: t.emailVerified !== false,
          mfaEnabled: Boolean(t.mfaEnabled),
        }))
      : [];

  return {
    locations: ws.locations || [],
    products: ws.products,
    stockMovements: auth.role === 'accountant' ? [] : ws.stockMovements,
    suppliers: ws.suppliers || [],
    purchaseOrders: ws.purchaseOrders || [],
    goodsReceivedNotes: ws.goodsReceivedNotes || [],
    stocktakes: ws.stocktakes || [],
    stockAdjustments: auth.role === 'staff' ? [] : (ws.stockAdjustments || []),
    customers,
    documents,
    expenses: auth.role === 'staff' ? [] : ws.expenses,
    staff,
    leaveRequests,
    hrDocs: auth.role === 'owner' ? ws.hrDocs : [],
    hrReminders: auth.role === 'owner' ? ws.hrReminders : [],
    emailMessages: auth.role === 'accountant' ? [] : ws.emailMessages,
    settings: serializeSettingsForRole(ws.settings, auth.role),
    teamAccess: sanitizedTeamAccess,
    deletionRequests,
    auditLog: auth.role === 'owner' ? (ws.auditLog || []).slice(0, 200) : [],
    lastSynced: ws.lastSynced,
  };
}
