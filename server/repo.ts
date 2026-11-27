import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  decryptBufferIfNeeded,
  encryptBufferIfEnabled,
  encryptSensitiveValue,
  hashOneTimeToken,
  hashPasswordSync,
} from './security.ts';
import { getTodayISO, nowSASTTime, offsetDateISO } from '../shared/dates.ts';
import { mailer } from './mailer.ts';
import type {
  AuditLogEntry,
  BusinessSettings,
  DataDeletionRequest,
  EmailMessage,
  Expense,
  HRDocument,
  HRReminder,
  LeaveRequest,
  Product,
  QuoteInvoice,
  StaffMember,
  StockMovement,
  TeamAccessUser,
  TimeEntry,
  UploadPurpose,
  UserConsentRecord,
  UserRole,
} from '../src/types/index.ts';

export interface StoredUserRecord {
  id: string;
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
  consent?: UserConsentRecord;
}

export interface StoredUploadRecord {
  id: string;
  tenantId: string;
  uploadedByUserId: string;
  purpose: UploadPurpose;
  mimeType: string;
  originalName: string;
  diskFileName: string;
  sizeBytes: number;
  encrypted?: boolean;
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
  products: Product[];
  stockMovements: StockMovement[];
  customers: import('../src/types/index.ts').Customer[];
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
  deletionRequests: PlatformDeletionQueueItem[];
  idempotency: Record<string, IdempotencyRecord>;
  resetTokens: Record<string, OneTimeTokenRecord>;
  verificationTokens: Record<string, OneTimeTokenRecord>;
}

export interface Repository {
  getUploadQuotaBytes(): number;
  getUploadQuotaFiles(): number;
  flushWritesSync(): void;
  resetCacheForTests(): void;
}

const TENANT_QUOTA_BYTES = 100 * 1024 * 1024; // 100 MB
const TENANT_QUOTA_FILES = 500;
const MAX_BACKUPS = 20;
const BACKUP_INTERVAL_MS = 15 * 60 * 1000;
const UPLOAD_REF_REGEX = /^\/api\/uploads\/(upl-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

function resolveDataDir(): string {
  const configured = (process.env.DATA_DIR || '.data').trim();
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

function getPaths() {
  const dataDir = resolveDataDir();
  return {
    dataDir,
    uploadsDir: path.join(dataDir, 'uploads'),
    backupsDir: path.join(dataDir, 'backups'),
    storePath: path.join(dataDir, 'store.json'),
  };
}

let storageWarningPrinted = false;
function ensureStorageDirs() {
  const { dataDir, uploadsDir, backupsDir } = getPaths();
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true, mode: 0o700 });

  if (!storageWarningPrinted && process.env.NODE_ENV === 'production' && !process.env.DATA_DIR) {
    storageWarningPrinted = true;
    console.warn(
      `[storage warning] DATA_DIR is unset in production; writing to ${dataDir}. Mount a persistent volume and set DATA_DIR to avoid losing data on container restart.`
    );
  }
}

export function createExampleTradersWorkspace(tenantId = 'tenant-example-traders'): TenantWorkspace {
  const today = getTodayISO();
  return {
    tenantId,
    products: [
      { id: 'prd-1', sku: 'SKU-0001', barcode: '6009880123018', name: 'EcoFlow 1024Wh Portable Power Station', category: 'Solar & Backup', price: 14999, cost: 11200, quantity: 4, lowStockLevel: 5 },
      { id: 'prd-2', sku: 'SKU-0002', barcode: '6009880123025', name: '550W Monocrystalline Solar Panel', category: 'Solar & Backup', price: 2450, cost: 1780, quantity: 18, lowStockLevel: 6 },
      { id: 'prd-3', sku: 'SKU-0003', barcode: '6009880123032', name: 'Ellies Surge Protector Multi-Plug 6-Way', category: 'Electrical', price: 349, cost: 210, quantity: 3, lowStockLevel: 10 },
      { id: 'prd-4', sku: 'SKU-0004', barcode: '6009880123049', name: 'Typek A4 Copy Paper Box (5 Reams)', category: 'Office Supplies', price: 420, cost: 310, quantity: 42, lowStockLevel: 15 },
      { id: 'prd-5', sku: 'SKU-0005', barcode: '6009880123056', name: 'Brother TN-2355 Toner Cartridge', category: 'Office Supplies', price: 980, cost: 640, quantity: 2, lowStockLevel: 5 },
      { id: 'prd-6', sku: 'SKU-0006', barcode: '6009880123063', name: 'Bosch 18V Cordless Drill Kit', category: 'Hardware & Tools', price: 2890, cost: 2050, quantity: 9, lowStockLevel: 4 },
      { id: 'prd-7', sku: 'SKU-0007', barcode: '6009880123070', name: 'Makita 115mm Angle Grinder', category: 'Hardware & Tools', price: 1650, cost: 1180, quantity: 11, lowStockLevel: 4 },
      { id: 'prd-8', sku: 'SKU-0008', barcode: '6009880123087', name: '20L Heavy-Duty Industrial Degreaser', category: 'Cleaning & Consumables', price: 590, cost: 340, quantity: 16, lowStockLevel: 5 },
      { id: 'prd-9', sku: 'SKU-0009', barcode: '6009880123094', name: '24000mAh Magnetic Power Bank', category: 'Electronics', price: 699, cost: 410, quantity: 22, lowStockLevel: 8 },
      { id: 'prd-10', sku: 'SKU-0010', barcode: '6009880123108', name: 'LTE Dual-SIM Backup Router', category: 'Connectivity', price: 1490, cost: 990, quantity: 6, lowStockLevel: 5 },
      { id: 'prd-11', sku: 'SKU-0011', barcode: '', name: 'On-Site Inverter Installation & COC', category: 'Services', price: 3500, cost: 1200, quantity: 99, lowStockLevel: 0, isService: true },
      { id: 'prd-12', sku: 'SKU-0012', barcode: '', name: 'Annual Office Equipment Service Call', category: 'Services', price: 1250, cost: 400, quantity: 99, lowStockLevel: 0, isService: true },
    ],
    stockMovements: [
      { id: 'mov-1', productId: 'prd-1', productName: 'EcoFlow 1024Wh Portable Power Station', type: 'out', quantityChange: -2, reason: 'Invoiced Sale (INV-006)', date: offsetDateISO(-2), recordedBy: 'Lerato Mokoena' },
      { id: 'mov-2', productId: 'prd-4', productName: 'Typek A4 Copy Paper Box (5 Reams)', type: 'in', quantityChange: 30, reason: 'Supplier Delivery (Mondi)', date: offsetDateISO(-4), recordedBy: 'Sipho Dlamini' },
      { id: 'mov-3', productId: 'prd-3', productName: 'Ellies Surge Protector Multi-Plug 6-Way', type: 'adjustment', quantityChange: -1, reason: 'Damaged / Write-off', date: offsetDateISO(-6), recordedBy: 'Sipho Dlamini' },
    ],
    customers: [
      { id: 'cus-1', name: 'Dr. Bongani Khumalo', company: 'Pretoria East Dental Studio', phone: '+27 82 441 9021', email: 'admin@ptadental.co.za', address: '112 Lynnwood Rd, Pretoria, 0081', vatNumber: '4120192831', notes: 'Prefers EFT with POP sent via Email.', createdAt: '2024-02-12' },
      { id: 'cus-2', name: 'Pieter van der Merwe', company: 'Van der Merwe Logistics', phone: '+27 83 309 4418', email: 'pieter@vdmlogistics.co.za', address: '18 Industrial Rd, Germiston, 1401', vatNumber: '4290184722', notes: 'Orders stationery & hardware monthly.', createdAt: '2024-03-04' },
      { id: 'cus-3', name: 'Nomsa Mabena', company: 'Mabena Civil Projects', phone: '+27 72 618 3390', email: 'nomsa@mabenacivil.co.za', address: '45 Centurion Ave, Centurion, 0157', vatNumber: '4330198823', notes: 'Collects tools early morning.', createdAt: '2024-04-19' },
      { id: 'cus-4', name: 'Ruan Botha', company: 'Tshwane Print & Sign', phone: '+27 84 512 7703', email: 'ruan@tshwaneprint.co.za', address: '84 Burnett St, Hatfield, 0083', vatNumber: '4410992811', notes: 'Bulk Typek paper & Brother toners.', createdAt: '2024-05-08' },
      { id: 'cus-5', name: 'Zanele Nkosi', company: 'Mamelodi Community Pharmacy', phone: '+27 76 884 1205', email: 'accounts@mamelodipharma.co.za', address: '22 Tsamaya Rd, Mamelodi, 0122', notes: 'Needs reliable backup power.', createdAt: '2024-06-14' },
    ],
    documents: [
      {
        id: 'doc-inv-1', type: 'invoice', number: 'INV-001', customerId: 'cus-1', customerName: 'Dr. Bongani Khumalo',
        customerCompany: 'Pretoria East Dental Studio', customerPhone: '+27 82 441 9021', customerAddress: '112 Lynnwood Rd, Pretoria, 0081', customerVatNumber: '4120192831',
        issueDate: offsetDateISO(-26), dueDate: offsetDateISO(-12), vatEnabled: true, discountPercent: 0, status: 'Paid',
        payments: [{ id: 'pay-1', amount: 21273.85, method: 'EFT', date: offsetDateISO(-20), reference: 'INV-001', recordedBy: 'Thabo Ngomane' }],
        paymentMethod: 'EFT', paidAt: offsetDateISO(-20),
        items: [
          { id: 'li-1', productId: 'prd-1', description: 'EcoFlow 1024Wh Portable Power Station', quantity: 1, unitPrice: 14999, costPrice: 11200 },
          { id: 'li-2', productId: 'prd-11', description: 'On-Site Inverter Installation & COC', quantity: 1, unitPrice: 3500, costPrice: 1200 },
        ],
      },
      {
        id: 'doc-inv-2', type: 'invoice', number: 'INV-002', customerId: 'cus-4', customerName: 'Ruan Botha',
        customerCompany: 'Tshwane Print & Sign', customerPhone: '+27 84 512 7703', customerAddress: '84 Burnett St, Hatfield, 0083', customerVatNumber: '4410992811',
        issueDate: offsetDateISO(-21), dueDate: offsetDateISO(-7), vatEnabled: true, discountPercent: 5, status: 'Sent',
        notes: 'Follow up via Email — 7 days overdue.',
        items: [
          { id: 'li-3', productId: 'prd-4', description: 'Typek A4 Copy Paper Box (5 Reams)', quantity: 12, unitPrice: 420, costPrice: 310 },
          { id: 'li-4', productId: 'prd-5', description: 'Brother TN-2355 Toner Cartridge', quantity: 4, unitPrice: 980, costPrice: 640 },
        ],
      },
      {
        id: 'doc-inv-3', type: 'invoice', number: 'INV-003', customerId: 'cus-2', customerName: 'Pieter van der Merwe',
        customerCompany: 'Van der Merwe Logistics', customerPhone: '+27 83 309 4418', customerAddress: '18 Industrial Rd, Germiston, 1401', customerVatNumber: '4290184722',
        issueDate: today, dueDate: offsetDateISO(14), vatEnabled: true, discountPercent: 0, status: 'Sent',
        items: [
          { id: 'li-5', productId: 'prd-6', description: 'Bosch 18V Cordless Drill Kit', quantity: 2, unitPrice: 2890, costPrice: 2050 },
          { id: 'li-6', productId: 'prd-7', description: 'Makita 115mm Angle Grinder', quantity: 2, unitPrice: 1650, costPrice: 1180 },
        ],
      },
      {
        id: 'doc-quo-1', type: 'quote', number: 'QUO-001', customerId: 'cus-5', customerName: 'Zanele Nkosi',
        customerCompany: 'Mamelodi Community Pharmacy', customerPhone: '+27 76 884 1205', customerAddress: '22 Tsamaya Rd, Mamelodi, 0122',
        issueDate: offsetDateISO(-3), dueDate: offsetDateISO(11), vatEnabled: true, discountPercent: 0, status: 'Sent',
        items: [
          { id: 'li-7', productId: 'prd-1', description: 'EcoFlow 1024Wh Portable Power Station', quantity: 1, unitPrice: 14999, costPrice: 11200 },
          { id: 'li-8', productId: 'prd-2', description: '550W Monocrystalline Solar Panel', quantity: 2, unitPrice: 2450, costPrice: 1780 },
        ],
      },
    ],
    expenses: [
      { id: 'exp-1', date: offsetDateISO(-18), category: 'Rent', supplier: 'Hatfield Property Trust', description: 'Showroom & Storeroom Rent', amount: 14500, vatAmount: 1891.3, paid: true },
      { id: 'exp-2', date: offsetDateISO(-12), category: 'Stock', supplier: 'Mustek Depot', description: 'EcoFlow & LTE Router Stock Replenishment', amount: 18400, vatAmount: 2400, paid: false },
      { id: 'exp-3', date: offsetDateISO(-7), category: 'Fuel', supplier: 'Engen Service Station', description: 'Delivery Bakkie Diesel', amount: 1850, vatAmount: 0, paid: true },
      { id: 'exp-4', date: offsetDateISO(-3), category: 'Data', supplier: 'Vodacom Business SA', description: 'Fibre + Failover LTE Data', amount: 1299, vatAmount: 169.43, paid: true },
    ],
    staff: [
      { id: 'stf-1', name: 'Thabo Ngomane', role: 'Owner / Managing Director', phone: '+27 82 555 0101', email: 'owner@centriclabs.co.za', startDate: '2021-03-01', leaveBalance: 18, clockedIn: false, hoursWorkedToday: 0 },
      { id: 'stf-2', name: 'Lerato Mokoena', role: 'Sales & Counter Lead', phone: '+27 83 412 8890', email: 'sales@centriclabs.co.za', startDate: '2022-06-15', leaveBalance: 14, clockedIn: false, hoursWorkedToday: 0, contractRenewalDate: offsetDateISO(18) },
      { id: 'stf-3', name: 'Sipho Dlamini', role: 'Stock & Dispatch Coordinator', phone: '+27 72 901 3342', email: 'sipho@exampletraders.co.za', startDate: '2023-02-01', leaveBalance: 11, clockedIn: false, hoursWorkedToday: 0 },
    ],
    timeEntries: [],
    leaveRequests: [
      { id: 'lv-1', staffId: 'stf-3', staffName: 'Sipho Dlamini', type: 'Sick', startDate: today, endDate: today, days: 1, reason: 'Medical consultation', status: 'Approved' },
      { id: 'lv-2', staffId: 'stf-2', staffName: 'Lerato Mokoena', type: 'Annual', startDate: offsetDateISO(5), endDate: offsetDateISO(7), days: 3, reason: 'Annual leave', status: 'Pending' },
    ],
    hrDocs: [
      { id: 'hrd-1', staffId: 'stf-2', staffName: 'Lerato Mokoena', docType: 'Employment Contract', fileName: 'Lerato_Mokoena_Contract.pdf', uploadedAt: '2025-06-15', fileSize: '420 KB' },
    ],
    hrReminders: [
      { id: 'hrr-1', staffId: 'stf-2', staffName: 'Lerato Mokoena', title: 'Annual Employment Contract Renewal', dueDate: offsetDateISO(18), type: 'Contract Renewal', completed: false },
    ],
    emailMessages: [
      {
        id: 'em-1', customerId: 'cus-4', toEmail: 'ruan@tshwaneprint.co.za',
        subject: 'Payment Reminder: INV-002',
        body: 'Dear Ruan,\n\nFriendly reminder regarding Tax Invoice INV-002. Please forward proof of payment once EFT is processed.\n\nKind regards,\nExample Traders (Pty) Ltd',
        direction: 'outbound', timestamp: `${offsetDateISO(-1)} 09:15`, templateTag: 'Overdue Reminder', status: 'logged-only', sentBy: 'Thabo Ngomane',
      },
    ],
    settings: {
      companyName: 'Example Traders (Pty) Ltd',
      tradingAs: 'Example Traders',
      vatNumber: '4190284751',
      regNumber: '2021/482910/07',
      address: '428 Pretorius Street, Hatfield, Pretoria, 0083',
      phone: '+27 12 342 8810',
      email: 'orders@exampletraders.co.za',
      vatEnabledByDefault: true,
      currency: 'ZAR',
      bankName: 'First National Bank (FNB)',
      accountName: 'Example Traders (Pty) Ltd',
      accountNumber: encryptSensitiveValue('62849103847'),
      branchCode: '250655',
      accountType: 'Gold Business Cheque',
      plan: 'growth',
      invoicePrefix: 'INV',
      quotePrefix: 'QUO',
      creditNotePrefix: 'CN',
      nextInvoiceNumber: 4,
      nextQuoteNumber: 2,
      nextCreditNoteNumber: 1,
      allowBackorder: false,
      onboardingCompleted: true,
    },
    teamAccess: [
      { id: 'usr-owner', name: 'Thabo Ngomane', email: 'owner@centriclabs.co.za', role: 'owner', active: true, emailVerified: true },
      { id: 'usr-staff', name: 'Lerato Mokoena', email: 'sales@centriclabs.co.za', role: 'staff', active: true, emailVerified: true },
      { id: 'usr-acc', name: 'Priya Naidoo', email: 'accounts@centriclabs.co.za', role: 'accountant', active: true, emailVerified: true },
    ],
    deletionRequests: [],
    auditLog: [],
    lastSynced: nowSASTTime(),
  };
}

export function createBlankWorkspace(tenantId: string, companyName: string, ownerUser: StoredUserRecord): TenantWorkspace {
  return {
    tenantId,
    products: [],
    stockMovements: [],
    customers: [],
    documents: [],
    expenses: [],
    staff: [
      {
        id: `stf-${crypto.randomUUID()}`,
        name: ownerUser.name,
        role: 'Owner / Managing Director',
        phone: ownerUser.phone || '',
        email: ownerUser.email,
        startDate: getTodayISO(),
        leaveBalance: 15,
        clockedIn: false,
        hoursWorkedToday: 0,
      },
    ],
    timeEntries: [],
    leaveRequests: [],
    hrDocs: [],
    hrReminders: [],
    emailMessages: [],
    settings: {
      companyName,
      tradingAs: companyName,
      vatNumber: '',
      regNumber: '',
      address: '',
      phone: ownerUser.phone || '',
      email: ownerUser.email,
      vatEnabledByDefault: false,
      currency: 'ZAR',
      bankName: '',
      accountName: companyName,
      accountNumber: '',
      branchCode: '',
      accountType: 'Business Cheque',
      logoUrl: undefined,
      plan: 'starter',
      invoicePrefix: 'INV',
      quotePrefix: 'QUO',
      creditNotePrefix: 'CN',
      nextInvoiceNumber: 1,
      nextQuoteNumber: 1,
      nextCreditNoteNumber: 1,
      allowBackorder: false,
      onboardingCompleted: false,
    },
    teamAccess: [
      {
        id: ownerUser.id,
        name: ownerUser.name,
        email: ownerUser.email,
        role: 'owner',
        active: true,
        emailVerified: ownerUser.emailVerified,
      },
    ],
    deletionRequests: [],
    auditLog: [],
    lastSynced: nowSASTTime(),
  };
}

function getEmptyDatabase(): DatabaseSchema {
  return {
    users: [],
    tenants: {},
    uploads: {},
    deletionRequests: [],
    idempotency: {},
    resetTokens: {},
    verificationTokens: {},
  };
}

function getInitialSeedDatabase(): DatabaseSchema {
  if (process.env.SEED_DEMO !== 'true') {
    return getEmptyDatabase();
  }

  const envPw = (process.env.INITIAL_ADMIN_PASSWORD || '').trim();
  const makePassword = (label: string, email: string): string => {
    if (envPw) return envPw;
    const generated = `Cl-${crypto.randomBytes(12).toString('base64url')}!1`;
    console.log(`[SEED_DEMO] Generated password for ${label} (${email}): ${generated}`);
    return generated;
  };

  const tenantId = 'tenant-example-traders';
  const ownerPw = makePassword('owner', 'owner@centriclabs.co.za');
  const staffPw = makePassword('staff', 'sales@centriclabs.co.za');
  const accPw = makePassword('accountant', 'accounts@centriclabs.co.za');

  return {
    users: [
      {
        id: 'usr-owner',
        tenantId,
        name: 'Thabo Ngomane',
        email: 'owner@centriclabs.co.za',
        passwordHash: hashPasswordSync(ownerPw),
        role: 'owner',
        title: 'Owner / Managing Director',
        phone: '+27 82 555 0101',
        active: true,
        emailVerified: true,
        tokenVersion: 1,
      },
      {
        id: 'usr-staff',
        tenantId,
        name: 'Lerato Mokoena',
        email: 'sales@centriclabs.co.za',
        passwordHash: hashPasswordSync(staffPw),
        role: 'staff',
        title: 'Sales & Counter Lead',
        phone: '+27 83 412 8890',
        active: true,
        emailVerified: true,
        tokenVersion: 1,
      },
      {
        id: 'usr-acc',
        tenantId,
        name: 'Priya Naidoo',
        email: 'accounts@centriclabs.co.za',
        passwordHash: hashPasswordSync(accPw),
        role: 'accountant',
        title: 'Accountant (View-only)',
        phone: '+27 82 339 7741',
        active: true,
        emailVerified: true,
        tokenVersion: 1,
      },
    ],
    tenants: {
      [tenantId]: createExampleTradersWorkspace(tenantId),
    },
    uploads: {},
    deletionRequests: [],
    idempotency: {},
    resetTokens: {},
    verificationTokens: {},
  };
}

let dbCache: DatabaseSchema | null = null;
let writeTimer: NodeJS.Timeout | null = null;
let dirty = false;
let writeCount = 0;
let lastBackupAt = 0;
let isWriting = false;

function normalizeLoadedDb(parsed: Partial<DatabaseSchema>): DatabaseSchema {
  return {
    users: (parsed.users || []).map((u) => ({
      ...u,
      active: u.active !== false,
      emailVerified: u.emailVerified !== false,
      tokenVersion: typeof u.tokenVersion === 'number' ? u.tokenVersion : 1,
    })),
    tenants: Object.fromEntries(
      Object.entries(parsed.tenants || {}).map(([tid, ws]) => [
        tid,
        {
          ...ws,
          timeEntries: ws.timeEntries || [],
          auditLog: ws.auditLog || [],
          deletionRequests: ws.deletionRequests || [],
        },
      ])
    ),
    uploads: parsed.uploads || {},
    deletionRequests: parsed.deletionRequests || [],
    idempotency: parsed.idempotency || {},
    resetTokens: parsed.resetTokens || {},
    verificationTokens: parsed.verificationTokens || {},
  };
}

function rotateBackupIfNeeded(storePath: string, backupsDir: string): void {
  const now = Date.now();
  if (!fs.existsSync(storePath)) return;
  if (writeCount % 20 !== 0 && now - lastBackupAt < BACKUP_INTERVAL_MS) return;
  lastBackupAt = now;

  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupFile = path.join(backupsDir, `store-${stamp}.json`);
    fs.copyFileSync(storePath, backupFile);
    const existing = fs
      .readdirSync(backupsDir)
      .filter((f) => f.startsWith('store-') && f.endsWith('.json'))
      .sort();
    while (existing.length > MAX_BACKUPS) {
      const oldest = existing.shift();
      if (oldest) {
        fs.unlinkSync(path.join(backupsDir, oldest));
      }
    }
  } catch (err) {
    console.error('[backup error]', err);
  }
}

function performAtomicDiskWrite(db: DatabaseSchema): void {
  const { storePath, backupsDir } = getPaths();
  ensureStorageDirs();
  writeCount += 1;
  rotateBackupIfNeeded(storePath, backupsDir);
  const tmpPath = `${storePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
}

export function flushWritesSync(): void {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (!dirty || !dbCache) return;
  dirty = false;
  performAtomicDiskWrite(dbCache);
}

function scheduleSave(db: DatabaseSchema): void {
  dbCache = db;
  dirty = true;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    if (isWriting || !dirty || !dbCache) return;
    isWriting = true;
    try {
      dirty = false;
      performAtomicDiskWrite(dbCache);
    } finally {
      isWriting = false;
    }
  }, 50);
  writeTimer.unref();
}

export function resetCacheForTests(): void {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  dirty = false;
  dbCache = null;
}

function registerShutdownFlush() {
  const onExit = () => {
    try {
      flushWritesSync();
    } catch (err) {
      console.error('[shutdown flush error]', err);
    }
  };
  process.once('SIGTERM', () => {
    onExit();
    process.exit(0);
  });
  process.once('SIGINT', () => {
    onExit();
    process.exit(0);
  });
}
registerShutdownFlush();

export function loadDb(): DatabaseSchema {
  if (dbCache) return dbCache;
  ensureStorageDirs();
  const { storePath, dataDir } = getPaths();

  if (fs.existsSync(storePath)) {
    const raw = fs.readFileSync(storePath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const corruptPath = path.join(dataDir, `store.corrupt-${stamp}.json`);
      fs.copyFileSync(storePath, corruptPath);
      console.error(
        `CRITICAL: ${storePath} contains invalid JSON. Preserved corrupt file at ${corruptPath}. Refusing to overwrite database.`
      );
      throw err instanceof Error ? err : new Error('Corrupt store.json');
    }

    const obj = parsed as Partial<DatabaseSchema>;
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.users) || !obj.tenants || typeof obj.tenants !== 'object') {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const corruptPath = path.join(dataDir, `store.corrupt-${stamp}.json`);
      fs.copyFileSync(storePath, corruptPath);
      console.error(
        `CRITICAL: ${storePath} failed schema validation. Preserved corrupt file at ${corruptPath}. Refusing to overwrite database.`
      );
      throw new Error('Invalid store.json structure');
    }

    dbCache = normalizeLoadedDb(obj);
    return dbCache;
  }

  dbCache = getInitialSeedDatabase();
  performAtomicDiskWrite(dbCache);
  return dbCache;
}

export const jsonRepo: Repository = {
  getUploadQuotaBytes: () => TENANT_QUOTA_BYTES,
  getUploadQuotaFiles: () => TENANT_QUOTA_FILES,
  flushWritesSync,
  resetCacheForTests,
};

// User & Auth Queries
export function findUserByEmail(email: string): StoredUserRecord | undefined {
  const db = loadDb();
  const normalized = email.trim().toLowerCase();
  return db.users.find((u) => u.email.toLowerCase() === normalized);
}

export function findUserById(userId: string): StoredUserRecord | undefined {
  const db = loadDb();
  return db.users.find((u) => u.id === userId);
}

export function listTenantUsers(tenantId: string): StoredUserRecord[] {
  const db = loadDb();
  return db.users.filter((u) => u.tenantId === tenantId);
}

export function createUserAccount(input: {
  name: string;
  email: string;
  passwordHash: string;
  companyName: string;
  phone: string;
  emailVerified: boolean;
  consent?: UserConsentRecord;
}): StoredUserRecord {
  const db = loadDb();
  const userId = `usr-${crypto.randomUUID()}`;
  const tenantId = `tenant-${crypto.randomUUID()}`;
  const newUser: StoredUserRecord = {
    id: userId,
    tenantId,
    name: input.name,
    email: input.email.toLowerCase(),
    passwordHash: input.passwordHash,
    role: 'owner',
    title: 'Owner / Managing Director',
    phone: input.phone,
    active: true,
    emailVerified: input.emailVerified,
    tokenVersion: 1,
    consent: input.consent,
  };
  db.users.push(newUser);
  db.tenants[tenantId] = createBlankWorkspace(tenantId, input.companyName, newUser);
  scheduleSave(db);
  return newUser;
}

export function updateUserRecord(
  userId: string,
  updater: (user: StoredUserRecord) => StoredUserRecord
): StoredUserRecord | null {
  const db = loadDb();
  const idx = db.users.findIndex((u) => u.id === userId);
  if (idx === -1) return null;
  const updated = updater(db.users[idx]!);
  db.users[idx] = updated;
  const ws = db.tenants[updated.tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.map((t) =>
      t.id === updated.id
        ? {
            ...t,
            role: updated.role,
            active: updated.active,
            mustChangePassword: updated.mustChangePassword,
            emailVerified: updated.emailVerified,
          }
        : t
    );
  }
  scheduleSave(db);
  return updated;
}

export function bumpUserTokenVersion(userId: string): void {
  updateUserRecord(userId, (u) => ({ ...u, tokenVersion: (u.tokenVersion || 1) + 1 }));
}

export function getTenantWorkspace(tenantId: string): TenantWorkspace | null {
  const db = loadDb();
  return db.tenants[tenantId] || null;
}

export function updateTenantWorkspace(
  tenantId: string,
  updater: (ws: TenantWorkspace) => TenantWorkspace
): TenantWorkspace | null {
  const db = loadDb();
  const existing = db.tenants[tenantId];
  if (!existing) return null;
  const updated = updater(existing);
  updated.lastSynced = nowSASTTime();
  db.tenants[tenantId] = updated;
  scheduleSave(db);
  return updated;
}

export function appendAuditLog(
  tenantId: string,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): void {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return;
  const logEntry: AuditLogEntry = {
    id: `aud-${crypto.randomUUID()}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  ws.auditLog = [logEntry, ...(ws.auditLog || [])].slice(0, 1000);
  scheduleSave(db);
}

export function addTeamUserToTenant(
  tenantId: string,
  input: { name: string; email: string; role: UserRole; passwordHash: string; emailVerified: boolean }
): TeamAccessUser {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) throw new Error('Workspace not found');
  const userId = `usr-${crypto.randomUUID()}`;
  const titleMap: Record<UserRole, string> = {
    owner: 'Owner / Admin',
    staff: 'Staff / Sales',
    accountant: 'Accountant (View-only)',
  };
  db.users.push({
    id: userId,
    tenantId,
    name: input.name,
    email: input.email.toLowerCase(),
    passwordHash: input.passwordHash,
    role: input.role,
    title: titleMap[input.role],
    phone: '',
    active: true,
    mustChangePassword: true,
    emailVerified: input.emailVerified,
    tokenVersion: 1,
  });
  const member: TeamAccessUser = {
    id: userId,
    name: input.name,
    email: input.email.toLowerCase(),
    role: input.role,
    active: true,
    mustChangePassword: true,
    emailVerified: input.emailVerified,
  };
  ws.teamAccess.push(member);
  scheduleSave(db);
  return member;
}

export function updateTeamMemberRole(tenantId: string, targetUserId: string, role: UserRole): boolean {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return false;
  const teamEntry = ws.teamAccess.find((u) => u.id === targetUserId);
  const authEntry = db.users.find((u) => u.id === targetUserId && u.tenantId === tenantId);
  if (!teamEntry || !authEntry) return false;
  teamEntry.role = role;
  authEntry.role = role;
  authEntry.title =
    role === 'owner' ? 'Owner / Admin' : role === 'staff' ? 'Staff / Sales' : 'Accountant (View-only)';
  authEntry.tokenVersion = (authEntry.tokenVersion || 1) + 1;
  scheduleSave(db);
  return true;
}

export function setTeamMemberActive(
  tenantId: string,
  targetUserId: string,
  active: boolean
): { ok: boolean; error?: string } {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return { ok: false, error: 'Workspace not found.' };
  const authEntry = db.users.find((u) => u.id === targetUserId && u.tenantId === tenantId);
  const teamEntry = ws.teamAccess.find((t) => t.id === targetUserId);
  if (!authEntry || !teamEntry) return { ok: false, error: 'Team member not found.' };
  if (!active && authEntry.role === 'owner') {
    const activeOwners = db.users.filter(
      (u) => u.tenantId === tenantId && u.role === 'owner' && u.active !== false && u.id !== targetUserId
    );
    if (activeOwners.length === 0) {
      return { ok: false, error: 'Cannot deactivate the last active Owner.' };
    }
  }
  authEntry.active = active;
  teamEntry.active = active;
  authEntry.tokenVersion = (authEntry.tokenVersion || 1) + 1;
  scheduleSave(db);
  return { ok: true };
}

export function removeTeamMember(
  tenantId: string,
  targetUserId: string
): { ok: boolean; error?: string } {
  const result = deleteUserAccountById(targetUserId, tenantId);
  return result;
}

// Uploads with purpose, per-tenant quota, encryption at rest, and orphan cleanup
export function getTenantUploadUsage(tenantId: string): { count: number; totalBytes: number } {
  const db = loadDb();
  let count = 0;
  let totalBytes = 0;
  for (const rec of Object.values(db.uploads)) {
    if (rec.tenantId === tenantId) {
      count += 1;
      totalBytes += rec.sizeBytes;
    }
  }
  return { count, totalBytes };
}

export function saveUploadedFile(params: {
  tenantId: string;
  userId: string;
  purpose: UploadPurpose;
  mimeType: string;
  ext: string;
  originalName: string;
  buffer: Buffer;
}): { ok: true; record: StoredUploadRecord } | { ok: false; error: string } {
  const db = loadDb();
  ensureStorageDirs();
  const { uploadsDir } = getPaths();

  const usage = getTenantUploadUsage(params.tenantId);
  if (usage.count >= TENANT_QUOTA_FILES) {
    return { ok: false, error: `Workspace file quota exceeded (max ${TENANT_QUOTA_FILES} files).` };
  }
  if (usage.totalBytes + params.buffer.length > TENANT_QUOTA_BYTES) {
    return { ok: false, error: 'Workspace upload storage quota (100 MB) exceeded.' };
  }

  const id = `upl-${crypto.randomUUID()}`;
  const diskFileName = `${id}.${params.ext}`;
  const targetPath = path.join(uploadsDir, diskFileName);
  const { data, encrypted } = encryptBufferIfEnabled(params.buffer);
  fs.writeFileSync(targetPath, data, { mode: 0o600 });

  const record: StoredUploadRecord = {
    id,
    tenantId: params.tenantId,
    uploadedByUserId: params.userId,
    purpose: params.purpose,
    mimeType: params.mimeType,
    originalName: params.originalName,
    diskFileName,
    sizeBytes: params.buffer.length,
    encrypted,
    createdAt: new Date().toISOString(),
  };
  db.uploads[id] = record;
  scheduleSave(db);
  return { ok: true, record };
}

export function getUploadForTenant(
  uploadId: string,
  tenantId: string
): { record: StoredUploadRecord; buffer: Buffer } | null {
  const db = loadDb();
  const { uploadsDir } = getPaths();
  const record = db.uploads[uploadId];
  if (!record || record.tenantId !== tenantId) return null;
  const resolved = path.resolve(uploadsDir, path.basename(record.diskFileName));
  if (!resolved.startsWith(uploadsDir + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  const raw = fs.readFileSync(resolved);
  const buffer = decryptBufferIfNeeded(raw, record.encrypted);
  return { record, buffer };
}

export function validateUploadReference(
  url: unknown,
  tenantId: string,
  expectedPurpose: UploadPurpose
): string | undefined {
  if (typeof url !== 'string' || !url.trim()) return undefined;
  const match = UPLOAD_REF_REGEX.exec(url.trim());
  if (!match) return undefined;
  const uploadId = match[1]!;
  const db = loadDb();
  const rec = db.uploads[uploadId];
  if (!rec || rec.tenantId !== tenantId || rec.purpose !== expectedPurpose) {
    return undefined;
  }
  return `/api/uploads/${uploadId}`;
}

export function cleanupOrphanedUploads(tenantId: string, maxAgeMs = 24 * 3600 * 1000): number {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return 0;
  const { uploadsDir } = getPaths();
  const referenced = new Set<string>();

  const collect = (u?: string) => {
    if (!u) return;
    const m = UPLOAD_REF_REGEX.exec(u);
    if (m?.[1]) referenced.add(m[1]);
  };
  collect(ws.settings.logoUrl);
  for (const p of ws.products) collect(p.photoUrl);
  for (const e of ws.expenses) collect(e.receiptDataUrl);
  for (const h of ws.hrDocs) collect(h.fileDataUrl);

  const now = Date.now();
  let removed = 0;
  for (const [id, rec] of Object.entries(db.uploads)) {
    if (rec.tenantId !== tenantId) continue;
    if (referenced.has(id)) continue;
    if (now - Date.parse(rec.createdAt) < maxAgeMs) continue;
    const resolved = path.resolve(uploadsDir, path.basename(rec.diskFileName));
    if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        // ignore
      }
    }
    delete db.uploads[id];
    removed += 1;
  }
  if (removed > 0) scheduleSave(db);
  return removed;
}

export function updateUserConsent(
  userId: string,
  params: { marketingOptIn: boolean; policyVersion: string; ip?: string; userAgent?: string; acceptPolicy?: boolean }
): UserConsentRecord | null {
  const db = loadDb();
  const user = db.users.find((u) => u.id === userId);
  if (!user) return null;
  const now = new Date().toISOString();
  const updated: UserConsentRecord = {
    acceptedTermsAt: params.acceptPolicy || !user.consent?.acceptedTermsAt ? now : user.consent.acceptedTermsAt,
    acceptedPrivacyAt: params.acceptPolicy || !user.consent?.acceptedPrivacyAt ? now : user.consent.acceptedPrivacyAt,
    policyVersion: params.acceptPolicy ? params.policyVersion : user.consent?.policyVersion || params.policyVersion,
    marketingOptIn: params.marketingOptIn,
    ip: params.ip || user.consent?.ip,
    userAgent: params.userAgent || user.consent?.userAgent,
  };
  user.consent = updated;
  scheduleSave(db);
  return updated;
}

export function addDeletionRequest(
  tenantId: string,
  reqInput: Omit<DataDeletionRequest, 'id' | 'reference' | 'createdAt'>
): DataDeletionRequest | null {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return null;
  const list = ws.deletionRequests || [];
  const nextNum = String(db.deletionRequests.length + list.length + 1).padStart(4, '0');
  const created: DataDeletionRequest = {
    ...reqInput,
    id: `del-${crypto.randomUUID()}`,
    reference: `DEL-${nextNum}`,
    createdAt: new Date().toISOString(),
  };
  ws.deletionRequests = [created, ...list];
  db.deletionRequests = [
    {
      ...created,
      tenantId,
      companyName: ws.settings.companyName,
    },
    ...db.deletionRequests,
  ].slice(0, 2000);
  scheduleSave(db);

  console.info(
    `[POPIA DELETION QUEUE] ${created.reference} | tenant=${tenantId} (${ws.settings.companyName}) | scope=${created.scope} | status=${created.status} | by=${created.requestedByEmail}`
  );

  const ioEmail = (process.env.INFORMATION_OFFICER_EMAIL || 'info@ngomanewealth.co.za').trim();
  if (mailer.isConfigured() && ioEmail) {
    void mailer.sendMail({
      to: ioEmail,
      subject: `[CentricLabs POPIA] Deletion Request ${created.reference} (${created.status})`,
      text: `Reference: ${created.reference}\nTenant: ${ws.settings.companyName} (${tenantId})\nScope: ${created.scope}\nTarget: ${created.targetLabel}\nRequested By: ${created.requestedByName} (${created.requestedByEmail})\nStatus: ${created.status}\nReason: ${created.reason}\nTimestamp: ${created.createdAt}`,
    });
  }

  return created;
}

/**
 * POPIA + SARS 5-year compliance: removes the customer CRM entry, emails, and PII on quotes/invoices
 * while retaining anonymised invoice financial amounts, dates, and tax figures.
 */
export function anonymizeOrDeleteCustomerRecord(
  tenantId: string,
  customerId: string
): { ok: boolean; retainedFinancialDocCount: number } {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return { ok: false, retainedFinancialDocCount: 0 };
  const exists = ws.customers.some((c) => c.id === customerId);
  if (!exists) return { ok: false, retainedFinancialDocCount: 0 };

  ws.customers = ws.customers.filter((c) => c.id !== customerId);
  ws.emailMessages = ws.emailMessages.filter((m) => m.customerId !== customerId);

  let retainedFinancialDocCount = 0;
  ws.documents = ws.documents.map((doc) => {
    if (doc.customerId !== customerId) return doc;
    retainedFinancialDocCount += 1;
    return {
      ...doc,
      customerName: 'Erased Customer (SARS Tax Retention)',
      customerCompany: 'Erased Customer Record',
      customerPhone: '',
      customerAddress: undefined,
      customerVatNumber: undefined,
      notes: undefined,
    };
  });

  scheduleSave(db);
  return { ok: true, retainedFinancialDocCount };
}

export function deleteUserAccountById(
  userId: string,
  tenantId: string
): { ok: boolean; workspaceDeleted?: boolean; error?: string } {
  const db = loadDb();
  const target = db.users.find((u) => u.id === userId && u.tenantId === tenantId);
  if (!target) return { ok: false, error: 'User account not found.' };

  const tenantUsers = db.users.filter((u) => u.tenantId === tenantId);
  if (tenantUsers.length === 1) {
    // Sole user deleting their account also erases the workspace to avoid orphaned tenant PII
    deleteTenantWorkspace(tenantId);
    return { ok: true, workspaceDeleted: true };
  }

  const remainingOwners = tenantUsers.filter((u) => u.id !== userId && u.role === 'owner' && u.active !== false);
  if (target.role === 'owner' && remainingOwners.length === 0) {
    return {
      ok: false,
      error: 'Assign another active Owner before deleting your account, or choose "Erase Entire Workspace".',
    };
  }

  const targetEmail = target.email.toLowerCase();
  db.users = db.users.filter((u) => u.id !== userId);
  const ws = db.tenants[tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.filter((t) => t.id !== userId);
    const matchingStaffIds = new Set(
      ws.staff.filter((s) => s.email.toLowerCase() === targetEmail).map((s) => s.id)
    );
    ws.staff = ws.staff.filter((s) => s.email.toLowerCase() !== targetEmail);
    ws.leaveRequests = ws.leaveRequests.filter((l) => !matchingStaffIds.has(l.staffId));
    ws.timeEntries = ws.timeEntries.filter((te) => !matchingStaffIds.has(te.staffId));
    ws.hrDocs = ws.hrDocs.filter((h) => !matchingStaffIds.has(h.staffId));
    ws.hrReminders = ws.hrReminders.filter((hr) => !matchingStaffIds.has(hr.staffId));
  }
  scheduleSave(db);
  return { ok: true, workspaceDeleted: false };
}

export function deleteTenantWorkspace(tenantId: string): boolean {
  const db = loadDb();
  if (!db.tenants[tenantId]) return false;
  const { uploadsDir } = getPaths();

  for (const [uplId, rec] of Object.entries(db.uploads)) {
    if (rec.tenantId === tenantId) {
      const resolved = path.resolve(uploadsDir, path.basename(rec.diskFileName));
      if (resolved.startsWith(uploadsDir + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // ignore
        }
      }
      delete db.uploads[uplId];
    }
  }

  db.users = db.users.filter((u) => u.tenantId !== tenantId);
  delete db.tenants[tenantId];
  scheduleSave(db);
  return true;
}

// Idempotency key store (24h retention)
export function getIdempotentResponse(
  tenantId: string,
  method: string,
  reqPath: string,
  key: string
): IdempotencyRecord | null {
  const db = loadDb();
  const composite = `${tenantId}:${method}:${reqPath}:${key}`;
  const rec = db.idempotency[composite];
  if (!rec) return null;
  if (Date.now() - rec.createdAt > 24 * 3600 * 1000) {
    delete db.idempotency[composite];
    return null;
  }
  return rec;
}

export function saveIdempotentResponse(
  tenantId: string,
  method: string,
  reqPath: string,
  key: string,
  statusCode: number,
  body: unknown
): void {
  const db = loadDb();
  const composite = `${tenantId}:${method}:${reqPath}:${key}`;
  db.idempotency[composite] = {
    key,
    tenantId,
    method,
    path: reqPath,
    statusCode,
    body,
    createdAt: Date.now(),
  };
  // Prune old entries
  const keys = Object.keys(db.idempotency);
  if (keys.length > 1000) {
    const cutoff = Date.now() - 24 * 3600 * 1000;
    for (const k of keys) {
      if ((db.idempotency[k]?.createdAt || 0) < cutoff) {
        delete db.idempotency[k];
      }
    }
  }
  scheduleSave(db);
}

// One-time tokens (password reset & email verification)
export function createPasswordResetToken(userId: string): string {
  const db = loadDb();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashOneTimeToken(rawToken);
  db.resetTokens[tokenHash] = {
    tokenHash,
    userId,
    expiresAt: Date.now() + 60 * 60 * 1000, // 1 hour
  };
  scheduleSave(db);
  return rawToken;
}

export function consumePasswordResetToken(rawToken: string): StoredUserRecord | null {
  const db = loadDb();
  const tokenHash = hashOneTimeToken(rawToken);
  const rec = db.resetTokens[tokenHash];
  if (!rec) return null;
  delete db.resetTokens[tokenHash];
  scheduleSave(db);
  if (rec.expiresAt < Date.now()) return null;
  return db.users.find((u) => u.id === rec.userId) || null;
}

export function createEmailVerificationToken(userId: string): string {
  const db = loadDb();
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashOneTimeToken(rawToken);
  db.verificationTokens[tokenHash] = {
    tokenHash,
    userId,
    expiresAt: Date.now() + 24 * 60 * 60 * 1000, // 24 hours
  };
  scheduleSave(db);
  return rawToken;
}

export function consumeEmailVerificationToken(rawToken: string): StoredUserRecord | null {
  const db = loadDb();
  const tokenHash = hashOneTimeToken(rawToken);
  const rec = db.verificationTokens[tokenHash];
  if (!rec) return null;
  delete db.verificationTokens[tokenHash];
  if (rec.expiresAt < Date.now()) {
    scheduleSave(db);
    return null;
  }
  const user = db.users.find((u) => u.id === rec.userId);
  if (!user) return null;
  user.emailVerified = true;
  const ws = db.tenants[user.tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.map((t) => (t.id === user.id ? { ...t, emailVerified: true } : t));
  }
  scheduleSave(db);
  return user;
}

export function listUploadsForTenant(tenantId: string): StoredUploadRecord[] {
  const db = loadDb();
  return Object.values(db.uploads).filter((u) => u.tenantId === tenantId);
}
