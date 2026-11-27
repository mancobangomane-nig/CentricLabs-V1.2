import { calcDocumentTotals, getDocumentPaymentsTotalCents } from '../shared/money.ts';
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
  | 'documents'
  | 'document_void'
  | 'credit_note'
  | 'payments'
  | 'expenses'
  | 'staff'
  | 'leave'
  | 'leave_decide'
  | 'hr'
  | 'email'
  | 'settings'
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
    documents: ['read', 'create', 'update'],
    document_void: ['create'],
    credit_note: ['create'],
    payments: ['create'],
    expenses: ['read', 'create', 'update'],
    staff: ['read', 'create', 'update'],
    leave: ['read', 'create'],
    leave_decide: ['update'],
    hr: ['read', 'create', 'update'],
    email: ['read', 'create'],
    settings: ['read', 'update'],
    team: ['read', 'create', 'update', 'delete'],
    audit: ['read'],
    backorder: ['create'],
  },
  staff: {
    workspace: ['read'],
    customers: ['read', 'create', 'update'],
    customer_notes: ['read', 'update'],
    products: ['read', 'create', 'update'],
    stock_adjust: ['create'],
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

export function deriveDocumentStatus(doc: QuoteInvoice, todayISO: string): DocumentStatus {
  if (doc.status === 'Voided' || doc.status === 'Converted' || doc.status === 'Paid') {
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
  const totalCents = calcDocumentTotals(doc).totalCents;
  const paidCents = getDocumentPaymentsTotalCents(doc);
  if (paidCents >= totalCents && totalCents > 0) {
    return 'Paid';
  }
  if (doc.dueDate < todayISO) {
    return 'Overdue';
  }
  if (paidCents > 0) {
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

export function maskBankAccountNumber(raw: string): string {
  const plain = decryptSensitiveValue(raw);
  if (!plain) return '';
  if (plain.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, plain.length - 4))}${plain.slice(-4)}`;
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
  return Boolean(vatEnabled && isValidSAVatNumber(settings.vatNumber));
}

export function serializeSettingsForRole(settings: BusinessSettings, role: UserRole): BusinessSettings {
  const decryptedAccount = decryptSensitiveValue(settings.accountNumber);
  return {
    ...settings,
    accountNumber: role === 'owner' ? decryptedAccount : maskBankAccountNumber(decryptedAccount),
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
    status: deriveDocumentStatus(d, todayISO),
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

  return {
    products: ws.products,
    stockMovements: auth.role === 'accountant' ? [] : ws.stockMovements,
    customers,
    documents,
    expenses: auth.role === 'staff' ? [] : ws.expenses,
    staff,
    leaveRequests,
    hrDocs: auth.role === 'owner' ? ws.hrDocs : [],
    hrReminders: auth.role === 'owner' ? ws.hrReminders : [],
    emailMessages: auth.role === 'accountant' ? [] : ws.emailMessages,
    settings: serializeSettingsForRole(ws.settings, auth.role),
    teamAccess: auth.role === 'owner' ? ws.teamAccess : [],
    deletionRequests,
    auditLog: auth.role === 'owner' ? (ws.auditLog || []).slice(0, 100) : [],
    lastSynced: ws.lastSynced,
  };
}
