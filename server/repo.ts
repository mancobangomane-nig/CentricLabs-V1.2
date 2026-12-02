import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  DecryptionError,
  SESSION_ABSOLUTE_TTL_SECONDS,
  SESSION_IDLE_TTL_SECONDS,
  decryptSensitiveValue,
  decryptStoreSnapshotIfNeeded,
  encryptSensitiveValue,
  encryptStoreSnapshotIfEnabled,
  getEncryptionStatus,
  hashOneTimeToken,
  hashPasswordSync,
  needsSensitiveValueRotation,
  redactSensitiveText,
} from './security.ts';
import { objectStorage } from './storage.ts';
import { getTodayISO, nowSASTTime, offsetDateISO } from '../shared/dates.ts';
import { mailer } from './mailer.ts';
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
import type {
  AppRepository,
  DatabaseSchema,
  IdempotencyRecord,
  OneTimeTokenRecord,
  PaginatedResult,
  PaginationQuery,
  PlatformDeletionQueueItem,
  RotateEncryptionResult,
  SessionRecord,
  StoredUploadRecord,
  StoredUserRecord,
  TenantWorkspace,
} from './repo-contract.ts';

export type {
  AppRepository,
  DatabaseSchema,
  IdempotencyRecord,
  OneTimeTokenRecord,
  PaginatedResult,
  PaginationQuery,
  PlatformDeletionQueueItem,
  RotateEncryptionResult,
  SessionRecord,
  StoredUploadRecord,
  StoredUserRecord,
  TenantWorkspace,
};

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
    locations: [
      {
        id: 'loc-main',
        code: 'MAIN',
        name: 'Main Warehouse (Hatfield)',
        address: '428 Pretorius Street, Hatfield, Pretoria, 0083',
        isDefault: true,
      },
    ],
    products: [
      { id: 'prd-1', sku: 'SKU-0001', barcode: '6009880123018', name: 'EcoFlow 1024Wh Portable Power Station', category: 'Solar & Backup', price: 14999, cost: 11200, quantity: 4, lowStockLevel: 5, version: 1, locationStock: { 'loc-main': 4 }, fifoLots: [{ id: 'lot-init-1', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 4, unitCost: 11200, locationId: 'loc-main' }] },
      { id: 'prd-2', sku: 'SKU-0002', barcode: '6009880123025', name: '550W Monocrystalline Solar Panel', category: 'Solar & Backup', price: 2450, cost: 1780, quantity: 18, lowStockLevel: 6, version: 1, locationStock: { 'loc-main': 18 }, fifoLots: [{ id: 'lot-init-2', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 18, unitCost: 1780, locationId: 'loc-main' }] },
      { id: 'prd-3', sku: 'SKU-0003', barcode: '6009880123032', name: 'Ellies Surge Protector Multi-Plug 6-Way', category: 'Electrical', price: 349, cost: 210, quantity: 3, lowStockLevel: 10, version: 1, locationStock: { 'loc-main': 3 }, fifoLots: [{ id: 'lot-init-3', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 3, unitCost: 210, locationId: 'loc-main' }] },
      { id: 'prd-4', sku: 'SKU-0004', barcode: '6009880123049', name: 'Typek A4 Copy Paper Box (5 Reams)', category: 'Office Supplies', price: 420, cost: 310, quantity: 42, lowStockLevel: 15, version: 1, locationStock: { 'loc-main': 42 }, fifoLots: [{ id: 'lot-init-4', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 42, unitCost: 310, locationId: 'loc-main' }] },
      { id: 'prd-5', sku: 'SKU-0005', barcode: '6009880123056', name: 'Brother TN-2355 Toner Cartridge', category: 'Office Supplies', price: 980, cost: 640, quantity: 2, lowStockLevel: 5, version: 1, locationStock: { 'loc-main': 2 }, fifoLots: [{ id: 'lot-init-5', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 2, unitCost: 640, locationId: 'loc-main' }] },
      { id: 'prd-6', sku: 'SKU-0006', barcode: '6009880123063', name: 'Bosch 18V Cordless Drill Kit', category: 'Hardware & Tools', price: 2890, cost: 2050, quantity: 9, lowStockLevel: 4, version: 1, locationStock: { 'loc-main': 9 }, fifoLots: [{ id: 'lot-init-6', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 9, unitCost: 2050, locationId: 'loc-main' }] },
      { id: 'prd-7', sku: 'SKU-0007', barcode: '6009880123070', name: 'Makita 115mm Angle Grinder', category: 'Hardware & Tools', price: 1650, cost: 1180, quantity: 11, lowStockLevel: 4, version: 1, locationStock: { 'loc-main': 11 }, fifoLots: [{ id: 'lot-init-7', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 11, unitCost: 1180, locationId: 'loc-main' }] },
      { id: 'prd-8', sku: 'SKU-0008', barcode: '6009880123087', name: '20L Heavy-Duty Industrial Degreaser', category: 'Cleaning & Consumables', price: 590, cost: 340, quantity: 16, lowStockLevel: 5, version: 1, locationStock: { 'loc-main': 16 }, fifoLots: [{ id: 'lot-init-8', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 16, unitCost: 340, locationId: 'loc-main' }] },
      { id: 'prd-9', sku: 'SKU-0009', barcode: '6009880123094', name: '24000mAh Magnetic Power Bank', category: 'Electronics', price: 699, cost: 410, quantity: 22, lowStockLevel: 8, version: 1, locationStock: { 'loc-main': 22 }, fifoLots: [{ id: 'lot-init-9', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 22, unitCost: 410, locationId: 'loc-main' }] },
      { id: 'prd-10', sku: 'SKU-0010', barcode: '6009880123108', name: 'LTE Dual-SIM Backup Router', category: 'Connectivity', price: 1490, cost: 990, quantity: 6, lowStockLevel: 5, version: 1, locationStock: { 'loc-main': 6 }, fifoLots: [{ id: 'lot-init-10', date: offsetDateISO(-30), reference: 'OPENING', quantityRemaining: 6, unitCost: 990, locationId: 'loc-main' }] },
      { id: 'prd-11', sku: 'SKU-0011', barcode: '', name: 'On-Site Inverter Installation & COC', category: 'Services', price: 3500, cost: 1200, quantity: 99, lowStockLevel: 0, isService: true, version: 1 },
      { id: 'prd-12', sku: 'SKU-0012', barcode: '', name: 'Annual Office Equipment Service Call', category: 'Services', price: 1250, cost: 400, quantity: 99, lowStockLevel: 0, isService: true, version: 1 },
    ],
    stockMovements: [
      { id: 'mov-1', productId: 'prd-1', productName: 'EcoFlow 1024Wh Portable Power Station', type: 'out', quantityChange: -2, reason: 'Invoiced Sale (INV-006)', date: offsetDateISO(-2), recordedBy: 'Lerato Mokoena', locationId: 'loc-main', unitCost: 11200 },
      { id: 'mov-2', productId: 'prd-4', productName: 'Typek A4 Copy Paper Box (5 Reams)', type: 'in', quantityChange: 30, reason: 'Supplier Delivery (Mondi)', date: offsetDateISO(-4), recordedBy: 'Sipho Dlamini', locationId: 'loc-main', unitCost: 310 },
      { id: 'mov-3', productId: 'prd-3', productName: 'Ellies Surge Protector Multi-Plug 6-Way', type: 'adjustment', quantityChange: -1, reason: 'Damaged / Write-off', date: offsetDateISO(-6), recordedBy: 'Sipho Dlamini', locationId: 'loc-main', unitCost: 210 },
    ],
    suppliers: [
      { id: 'sup-1', name: 'Mustek Depot', contactName: 'Dumisani Ndlovu', email: 'orders@mustekdepot.co.za', phone: '+27 11 237 1000', address: '322 15th Rd, Midrand, 1685', vatNumber: '4210112233', paymentTermsDays: 30, active: true, createdAt: offsetDateISO(-60) },
      { id: 'sup-2', name: 'Mondi Paper Distributors', contactName: 'Annelize Pretorius', email: 'sales@mondidist.co.za', phone: '+27 12 804 5500', address: '14 Waltloo Ave, Pretoria, 0184', vatNumber: '4310998877', paymentTermsDays: 14, active: true, createdAt: offsetDateISO(-45) },
    ],
    purchaseOrders: [],
    goodsReceivedNotes: [],
    stocktakes: [],
    stockAdjustments: [],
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
      { id: 'exp-1', date: offsetDateISO(-18), category: 'Rent', supplier: 'Hatfield Property Trust', description: 'Showroom & Storeroom Rent', amount: 14500, vatAmount: 1891.3, vatTreatment: 'standard', paid: true, approvalStatus: 'Approved', approvedBy: 'Thabo Ngomane', approvedAt: offsetDateISO(-18) },
      { id: 'exp-2', date: offsetDateISO(-12), category: 'Stock', supplier: 'Mustek Depot', description: 'EcoFlow & LTE Router Stock Replenishment', amount: 18400, vatAmount: 2400, vatTreatment: 'standard', paid: false, approvalStatus: 'Approved', approvedBy: 'Thabo Ngomane', approvedAt: offsetDateISO(-12) },
      { id: 'exp-3', date: offsetDateISO(-7), category: 'Fuel', supplier: 'Engen Service Station', description: 'Delivery Bakkie Diesel', amount: 1850, vatAmount: 0, vatTreatment: 'zero_rated', paid: true, approvalStatus: 'Approved', approvedBy: 'Thabo Ngomane', approvedAt: offsetDateISO(-7) },
      { id: 'exp-4', date: offsetDateISO(-3), category: 'Data', supplier: 'Vodacom Business SA', description: 'Fibre + Failover LTE Data', amount: 1299, vatAmount: 169.43, vatTreatment: 'standard', paid: true, approvalStatus: 'Approved', approvedBy: 'Thabo Ngomane', approvedAt: offsetDateISO(-3) },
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
      vatRegistered: true,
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
      nextPoNumber: 1,
      nextGrnNumber: 1,
      nextStocktakeNumber: 1,
      allowBackorder: false,
      valuationMethod: 'weighted_average',
      materialAdjustmentThreshold: 5000,
      onboardingCompleted: true,
    },
    teamAccess: [
      { id: 'usr-owner', name: 'Thabo Ngomane', email: 'owner@centriclabs.co.za', role: 'owner', active: true, emailVerified: true, mfaEnabled: false },
      { id: 'usr-staff', name: 'Lerato Mokoena', email: 'sales@centriclabs.co.za', role: 'staff', active: true, emailVerified: true, mfaEnabled: false },
      { id: 'usr-acc', name: 'Priya Naidoo', email: 'accounts@centriclabs.co.za', role: 'accountant', active: true, emailVerified: true, mfaEnabled: false },
    ],
    deletionRequests: [],
    auditLog: [],
    lastSynced: nowSASTTime(),
  };
}

export function createBlankWorkspace(tenantId: string, companyName: string, ownerUser: StoredUserRecord): TenantWorkspace {
  return {
    tenantId,
    locations: [
      {
        id: 'loc-main',
        code: 'MAIN',
        name: 'Main Warehouse',
        isDefault: true,
      },
    ],
    products: [],
    stockMovements: [],
    suppliers: [],
    purchaseOrders: [],
    goodsReceivedNotes: [],
    stocktakes: [],
    stockAdjustments: [],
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
      vatRegistered: false,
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
      nextPoNumber: 1,
      nextGrnNumber: 1,
      nextStocktakeNumber: 1,
      allowBackorder: false,
      valuationMethod: 'weighted_average',
      materialAdjustmentThreshold: 5000,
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
        mfaEnabled: Boolean(ownerUser.mfaEnabled),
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
    sessions: {},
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
    sessions: {},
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

function pruneExpiredRecords(db: DatabaseSchema): void {
  const now = Date.now();
  const idempotencyCutoff = now - 24 * 3600 * 1000;
  for (const [k, rec] of Object.entries(db.idempotency)) {
    if (!rec || rec.createdAt < idempotencyCutoff) {
      delete db.idempotency[k];
    }
  }
  for (const [k, rec] of Object.entries(db.resetTokens)) {
    if (!rec || rec.expiresAt < now) {
      delete db.resetTokens[k];
    }
  }
  for (const [k, rec] of Object.entries(db.verificationTokens)) {
    if (!rec || rec.expiresAt < now) {
      delete db.verificationTokens[k];
    }
  }
  const revokedKeepCutoff = now - 24 * 3600 * 1000;
  for (const [sid, sess] of Object.entries(db.sessions)) {
    if (!sess) {
      delete db.sessions[sid];
      continue;
    }
    const expMs = Date.parse(sess.expiresAt);
    const revMs = sess.revokedAt ? Date.parse(sess.revokedAt) : NaN;
    if ((Number.isFinite(expMs) && expMs < now) || (Number.isFinite(revMs) && revMs < revokedKeepCutoff)) {
      delete db.sessions[sid];
    }
  }
}

function normalizeLoadedDb(parsed: Partial<DatabaseSchema>): DatabaseSchema {
  return {
    users: (parsed.users || []).map((u) => ({
      ...u,
      active: u.active !== false,
      emailVerified: u.emailVerified !== false,
      tokenVersion: typeof u.tokenVersion === 'number' ? u.tokenVersion : 1,
      mfaEnabled: Boolean(u.mfaEnabled),
    })),
    tenants: Object.fromEntries(
      Object.entries(parsed.tenants || {}).map(([tid, ws]) => {
        const defaultLoc: InventoryLocation = {
          id: 'loc-main',
          code: 'MAIN',
          name: 'Main Warehouse',
          isDefault: true,
        };
        const locations = Array.isArray(ws.locations) && ws.locations.length > 0 ? ws.locations : [defaultLoc];
        const primaryLocId = (locations.find((l) => l.isDefault) || locations[0])!.id;
        return [
          tid,
          {
            ...ws,
            locations,
            products: (ws.products || []).map((p) => ({
              ...p,
              version: typeof p.version === 'number' ? p.version : 1,
              locationStock: p.isService
                ? undefined
                : p.locationStock && Object.keys(p.locationStock).length > 0
                ? p.locationStock
                : { [primaryLocId]: p.quantity },
            })),
            documents: (ws.documents || []).map((d) => ({
              ...d,
              version: typeof d.version === 'number' ? d.version : 1,
            })),
            expenses: (ws.expenses || []).map((e) => ({
              ...e,
              approvalStatus: e.approvalStatus || 'Approved',
            })),
            suppliers: ws.suppliers || [],
            purchaseOrders: ws.purchaseOrders || [],
            goodsReceivedNotes: ws.goodsReceivedNotes || [],
            stocktakes: ws.stocktakes || [],
            stockAdjustments: ws.stockAdjustments || [],
            timeEntries: ws.timeEntries || [],
            auditLog: ws.auditLog || [],
            deletionRequests: ws.deletionRequests || [],
            settings: {
              ...ws.settings,
              vatRegistered:
                ws.settings.vatRegistered !== undefined
                  ? ws.settings.vatRegistered
                  : Boolean(ws.settings.vatNumber),
              valuationMethod: ws.settings.valuationMethod || 'weighted_average',
              materialAdjustmentThreshold: ws.settings.materialAdjustmentThreshold ?? 5000,
              nextPoNumber: ws.settings.nextPoNumber || 1,
              nextGrnNumber: ws.settings.nextGrnNumber || 1,
              nextStocktakeNumber: ws.settings.nextStocktakeNumber || 1,
            },
          },
        ];
      })
    ),
    uploads: parsed.uploads || {},
    sessions: parsed.sessions || {},
    deletionRequests: parsed.deletionRequests || [],
    idempotency: parsed.idempotency || {},
    resetTokens: parsed.resetTokens || {},
    verificationTokens: parsed.verificationTokens || {},
  };
}

function rotateBackupIfNeeded(storePath: string, backupsDir: string, force = false): void {
  const now = Date.now();
  if (!fs.existsSync(storePath)) return;
  if (!force && writeCount % 20 !== 0 && now - lastBackupAt < BACKUP_INTERVAL_MS) return;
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
  pruneExpiredRecords(db);
  writeCount += 1;
  rotateBackupIfNeeded(storePath, backupsDir);
  const plainJson = JSON.stringify(db, null, 2);
  const persisted = encryptStoreSnapshotIfEnabled(plainJson);
  const tmpPath = `${storePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, persisted, { encoding: 'utf8', mode: 0o600 });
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
      const plainJson = decryptStoreSnapshotIfNeeded(raw);
      parsed = JSON.parse(plainJson);
    } catch (err) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const corruptPath = path.join(dataDir, `store.corrupt-${stamp}.json`);
      fs.copyFileSync(storePath, corruptPath);
      console.error(
        `CRITICAL: ${storePath} could not be decrypted or parsed. Preserved snapshot at ${corruptPath}. Refusing to overwrite database.`
      );
      if (err instanceof DecryptionError) throw err;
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
    pruneExpiredRecords(dbCache);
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
            mfaEnabled: Boolean(updated.mfaEnabled),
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

// Server-side Session Registry & Revocation
export function createUserSession(params: {
  userId: string;
  tenantId: string;
  ip: string;
  userAgent: string;
}): SessionRecord {
  const db = loadDb();
  const now = Date.now();
  const id = `ses-${crypto.randomUUID()}`;
  const rec: SessionRecord = {
    id,
    userId: params.userId,
    tenantId: params.tenantId,
    createdAt: new Date(now).toISOString(),
    lastActivityAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_ABSOLUTE_TTL_SECONDS * 1000).toISOString(),
    ip: (params.ip || 'unknown').slice(0, 64),
    userAgent: (params.userAgent || 'Unknown browser').slice(0, 200),
  };
  db.sessions[id] = rec;
  scheduleSave(db);
  return rec;
}

export function getActiveSession(sessionId: string): SessionRecord | null {
  const db = loadDb();
  const rec = db.sessions[sessionId];
  if (!rec || rec.revokedAt) return null;
  const now = Date.now();
  const expMs = Date.parse(rec.expiresAt);
  const lastActMs = Date.parse(rec.lastActivityAt);
  if (Number.isFinite(expMs) && expMs <= now) {
    delete db.sessions[sessionId];
    scheduleSave(db);
    return null;
  }
  if (Number.isFinite(lastActMs) && now - lastActMs > SESSION_IDLE_TTL_SECONDS * 1000) {
    delete db.sessions[sessionId];
    scheduleSave(db);
    return null;
  }
  return rec;
}

export function touchUserSession(sessionId: string): SessionRecord | null {
  const rec = getActiveSession(sessionId);
  if (!rec) return null;
  const now = Date.now();
  const prevMs = Date.parse(rec.lastActivityAt);
  if (!Number.isFinite(prevMs) || now - prevMs >= 60_000) {
    const db = loadDb();
    rec.lastActivityAt = new Date(now).toISOString();
    db.sessions[sessionId] = rec;
    scheduleSave(db);
  }
  return rec;
}

export function listUserSessions(userId: string, currentSessionId?: string): ActiveSessionInfo[] {
  const db = loadDb();
  const now = Date.now();
  const results: ActiveSessionInfo[] = [];
  for (const rec of Object.values(db.sessions)) {
    if (rec.userId !== userId || rec.revokedAt) continue;
    const expMs = Date.parse(rec.expiresAt);
    const lastActMs = Date.parse(rec.lastActivityAt);
    if (Number.isFinite(expMs) && expMs <= now) continue;
    if (Number.isFinite(lastActMs) && now - lastActMs > SESSION_IDLE_TTL_SECONDS * 1000) continue;
    results.push({
      id: rec.id,
      createdAt: rec.createdAt,
      lastActivityAt: rec.lastActivityAt,
      expiresAt: rec.expiresAt,
      ip: rec.ip,
      userAgent: rec.userAgent,
      isCurrent: rec.id === currentSessionId,
    });
  }
  return results.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

export function revokeSessionById(sessionId: string, expectedUserId?: string): boolean {
  const db = loadDb();
  const rec = db.sessions[sessionId];
  if (!rec) return false;
  if (expectedUserId && rec.userId !== expectedUserId) return false;
  rec.revokedAt = new Date().toISOString();
  db.sessions[sessionId] = rec;
  scheduleSave(db);
  return true;
}

export function revokeAllUserSessions(userId: string, exceptSessionId?: string): number {
  const db = loadDb();
  const nowIso = new Date().toISOString();
  let count = 0;
  for (const [sid, rec] of Object.entries(db.sessions)) {
    if (rec.userId !== userId || rec.revokedAt) continue;
    if (exceptSessionId && sid === exceptSessionId) continue;
    rec.revokedAt = nowIso;
    db.sessions[sid] = rec;
    count += 1;
  }
  if (count > 0) scheduleSave(db);
  return count;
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

/**
 * Executes a multi-entity mutation against a cloned TenantWorkspace snapshot.
 * If `fn` throws any error, nothing is committed to db.tenants[tenantId].
 */
export function runTenantTransaction<T>(
  tenantId: string,
  fn: (wsDraft: TenantWorkspace) => T
): T | null {
  const db = loadDb();
  const existing = db.tenants[tenantId];
  if (!existing) return null;
  const draft = structuredClone(existing);
  const result = fn(draft);
  draft.lastSynced = nowSASTTime();
  db.tenants[tenantId] = draft;
  scheduleSave(db);
  return result;
}

export function appendAuditLog(
  tenantId: string,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp' | 'integrityHash'>
): void {
  const db = loadDb();
  const ws = db.tenants[tenantId];
  if (!ws) return;
  const id = `aud-${crypto.randomUUID()}`;
  const timestamp = new Date().toISOString();
  const details = entry.details ? redactSensitiveText(entry.details) : undefined;
  const prevHash = ws.auditLog?.[0]?.integrityHash || 'GENESIS';
  const integrityHash = crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        id,
        timestamp,
        prevHash,
        actorUserId: entry.actorUserId || '',
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId || '',
        details: details || '',
      })
    )
    .digest('hex');

  const logEntry: AuditLogEntry = {
    id,
    timestamp,
    ...entry,
    details,
    integrityHash,
  };
  ws.auditLog = [logEntry, ...(ws.auditLog || [])].slice(0, 5000);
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
    mfaEnabled: false,
  });
  const member: TeamAccessUser = {
    id: userId,
    name: input.name,
    email: input.email.toLowerCase(),
    role: input.role,
    active: true,
    mustChangePassword: true,
    emailVerified: input.emailVerified,
    mfaEnabled: false,
  };
  ws.teamAccess.push(member);
  const normalizedEmail = input.email.trim().toLowerCase();
  const hasStaffProfile = ws.staff.some((s) => s.email.toLowerCase() === normalizedEmail);
  if (!hasStaffProfile) {
    ws.staff.push({
      id: `stf-${crypto.randomUUID()}`,
      name: input.name,
      role: titleMap[input.role],
      phone: '',
      email: normalizedEmail,
      startDate: getTodayISO(),
      leaveBalance: 15,
      clockedIn: false,
      hoursWorkedToday: 0,
    });
  }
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
  const nowIso = new Date().toISOString();
  for (const sess of Object.values(db.sessions)) {
    if (sess.userId === targetUserId && !sess.revokedAt) {
      sess.revokedAt = nowIso;
    }
  }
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
  if (!active) {
    const nowIso = new Date().toISOString();
    for (const sess of Object.values(db.sessions)) {
      if (sess.userId === targetUserId && !sess.revokedAt) {
        sess.revokedAt = nowIso;
      }
    }
  }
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

  const usage = getTenantUploadUsage(params.tenantId);
  if (usage.count >= TENANT_QUOTA_FILES) {
    return { ok: false, error: `Workspace file quota exceeded (max ${TENANT_QUOTA_FILES} files).` };
  }
  if (usage.totalBytes + params.buffer.length > TENANT_QUOTA_BYTES) {
    return { ok: false, error: 'Workspace upload storage quota (100 MB) exceeded.' };
  }

  const id = `upl-${crypto.randomUUID()}`;
  const storedObj = objectStorage.putObject({
    tenantId: params.tenantId,
    uploadId: id,
    ext: params.ext,
    buffer: params.buffer,
  });

  const record: StoredUploadRecord = {
    id,
    tenantId: params.tenantId,
    uploadedByUserId: params.userId,
    purpose: params.purpose,
    mimeType: params.mimeType,
    originalName: params.originalName,
    diskFileName: path.basename(storedObj.storageKey),
    storageKey: storedObj.storageKey,
    sizeBytes: storedObj.sizeBytes,
    sha256: storedObj.sha256,
    encrypted: storedObj.encrypted,
    retentionUntil: storedObj.retentionUntil,
    createdAt: new Date().toISOString(),
  };
  db.uploads[id] = record;
  scheduleSave(db);
  return { ok: true, record };
}

export function findUploadById(uploadId: string): StoredUploadRecord | undefined {
  const db = loadDb();
  return db.uploads[uploadId];
}

export function getUploadForTenant(
  uploadId: string,
  tenantId: string
): { record: StoredUploadRecord; buffer: Buffer } | null {
  const db = loadDb();
  const record = db.uploads[uploadId];
  if (!record || record.tenantId !== tenantId) return null;
  const buffer = objectStorage.getObject({
    storageKey: record.storageKey || record.diskFileName,
    encrypted: record.encrypted,
    expectedSha256: record.sha256,
    legacyFallbackName: record.diskFileName,
  });
  if (!buffer) return null;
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
    const retentionExpired = rec.retentionUntil ? Date.parse(rec.retentionUntil) < now : false;
    if (!retentionExpired && now - Date.parse(rec.createdAt) < maxAgeMs) continue;
    objectStorage.deleteObject(rec.storageKey || rec.diskFileName, rec.diskFileName);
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

function deleteUploadFilesByIds(db: DatabaseSchema, uploadIds: Iterable<string>): number {
  let deleted = 0;
  for (const uplId of uploadIds) {
    const rec = db.uploads[uplId];
    if (!rec) continue;
    objectStorage.deleteObject(rec.storageKey || rec.diskFileName, rec.diskFileName);
    delete db.uploads[uplId];
    deleted += 1;
  }
  return deleted;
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
  for (const [sid, sess] of Object.entries(db.sessions)) {
    if (sess.userId === userId) {
      delete db.sessions[sid];
    }
  }
  for (const [tok, rec] of Object.entries(db.resetTokens)) {
    if (rec.userId === userId) delete db.resetTokens[tok];
  }
  for (const [tok, rec] of Object.entries(db.verificationTokens)) {
    if (rec.userId === userId) delete db.verificationTokens[tok];
  }

  const ws = db.tenants[tenantId];
  if (ws) {
    ws.teamAccess = ws.teamAccess.filter((t) => t.id !== userId);
    const matchingStaffIds = new Set(
      ws.staff.filter((s) => s.email.toLowerCase() === targetEmail).map((s) => s.id)
    );
    const orphanedUploadIds: string[] = [];
    for (const h of ws.hrDocs) {
      if (matchingStaffIds.has(h.staffId) && h.fileDataUrl) {
        const m = UPLOAD_REF_REGEX.exec(h.fileDataUrl);
        if (m?.[1]) orphanedUploadIds.push(m[1]);
      }
    }
    deleteUploadFilesByIds(db, orphanedUploadIds);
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

  const tenantUploadIds = Object.values(db.uploads)
    .filter((rec) => rec.tenantId === tenantId)
    .map((rec) => rec.id);
  deleteUploadFilesByIds(db, tenantUploadIds);

  const removedUserIds = new Set(db.users.filter((u) => u.tenantId === tenantId).map((u) => u.id));
  db.users = db.users.filter((u) => u.tenantId !== tenantId);
  for (const [sid, sess] of Object.entries(db.sessions)) {
    if (sess.tenantId === tenantId || removedUserIds.has(sess.userId)) {
      delete db.sessions[sid];
    }
  }
  for (const [k, rec] of Object.entries(db.idempotency)) {
    if (rec.tenantId === tenantId) delete db.idempotency[k];
  }
  for (const [tok, rec] of Object.entries(db.resetTokens)) {
    if (removedUserIds.has(rec.userId)) delete db.resetTokens[tok];
  }
  for (const [tok, rec] of Object.entries(db.verificationTokens)) {
    if (removedUserIds.has(rec.userId)) delete db.verificationTokens[tok];
  }

  delete db.tenants[tenantId];
  scheduleSave(db);
  return true;
}

export function rotateEncryptionKeys(targetTenantId?: string): {
  ok: boolean;
  error?: string;
  keyId?: string;
  rotatedFieldsCount?: number;
  rotatedUploadsCount?: number;
} {
  const encStatus = getEncryptionStatus();
  if (!encStatus.enabled || !encStatus.activeKeyId) {
    return { ok: false, error: 'Encryption at rest is not configured (set DATA_ENCRYPTION_KEY).' };
  }

  const db = loadDb();
  const { storePath, backupsDir, uploadsDir } = getPaths();
  ensureStorageDirs();
  rotateBackupIfNeeded(storePath, backupsDir, true);

  let rotatedFieldsCount = 0;
  let rotatedUploadsCount = 0;

  for (const [tid, ws] of Object.entries(db.tenants)) {
    if (targetTenantId && tid !== targetTenantId) continue;
    if (ws.settings.accountNumber && needsSensitiveValueRotation(ws.settings.accountNumber)) {
      const plain = decryptSensitiveValue(ws.settings.accountNumber);
      ws.settings.accountNumber = encryptSensitiveValue(plain);
      rotatedFieldsCount += 1;
    }
  }

  for (const u of db.users) {
    if (targetTenantId && u.tenantId !== targetTenantId) continue;
    if (u.mfaSecretEnc && needsSensitiveValueRotation(u.mfaSecretEnc)) {
      u.mfaSecretEnc = encryptSensitiveValue(decryptSensitiveValue(u.mfaSecretEnc));
      rotatedFieldsCount += 1;
    }
    if (u.mfaPendingSecretEnc && needsSensitiveValueRotation(u.mfaPendingSecretEnc)) {
      u.mfaPendingSecretEnc = encryptSensitiveValue(decryptSensitiveValue(u.mfaPendingSecretEnc));
      rotatedFieldsCount += 1;
    }
  }

  for (const rec of Object.values(db.uploads)) {
    if (targetTenantId && rec.tenantId !== targetTenantId) continue;
    const rotated = objectStorage.reEncryptObject({
      storageKey: rec.storageKey || rec.diskFileName,
      encrypted: rec.encrypted,
      expectedSha256: rec.sha256,
    });
    if (rotated.updated) {
      rec.encrypted = rotated.encrypted;
      rec.sha256 = rotated.sha256;
      rotatedUploadsCount += 1;
    }
  }

  dirty = true;
  flushWritesSync();

  return {
    ok: true,
    keyId: encStatus.activeKeyId,
    rotatedFieldsCount,
    rotatedUploadsCount,
  };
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

export function paginateArray<T>(items: T[], query: PaginationQuery): PaginatedResult<T> {
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const limit = Math.max(1, Math.min(200, Math.floor(Number(query.limit) || 25)));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const offset = (page - 1) * limit;
  return {
    items: items.slice(offset, offset + limit),
    total,
    page,
    limit,
    totalPages,
  };
}

export function findUserByFirebaseUid(uid: string): StoredUserRecord | undefined {
  const db = loadDb();
  return db.users.find((u) => u.uid === uid);
}

export function upsertFirebaseUser(input: {
  uid: string;
  email: string;
  name: string;
  emailVerified: boolean;
  companyName?: string;
}): { user: StoredUserRecord; isNewWorkspace: boolean } {
  const db = loadDb();
  const normalizedEmail = input.email.trim().toLowerCase();
  const byUid = db.users.find((u) => u.uid === input.uid);
  if (byUid) {
    byUid.emailVerified = byUid.emailVerified || input.emailVerified;
    scheduleSave(db);
    return { user: byUid, isNewWorkspace: false };
  }

  const byEmail = db.users.find((u) => u.email.toLowerCase() === normalizedEmail);
  if (byEmail) {
    byEmail.uid = input.uid;
    byEmail.emailVerified = byEmail.emailVerified || input.emailVerified;
    const ws = db.tenants[byEmail.tenantId];
    if (ws) {
      ws.teamAccess = ws.teamAccess.map((t) =>
        t.id === byEmail.id ? { ...t, emailVerified: byEmail.emailVerified } : t
      );
    }
    scheduleSave(db);
    return { user: byEmail, isNewWorkspace: false };
  }

  const userId = `usr-${crypto.randomUUID()}`;
  const tenantId = `tenant-${crypto.randomUUID()}`;
  const displayName = input.name.trim() || normalizedEmail.split('@')[0] || 'Business Owner';
  const company = input.companyName?.trim() || `${displayName}'s Workspace`;
  const randomHash = hashPasswordSync(crypto.randomBytes(32).toString('base64url'));

  const created: StoredUserRecord = {
    id: userId,
    uid: input.uid,
    tenantId,
    name: displayName,
    email: normalizedEmail,
    passwordHash: randomHash,
    role: 'owner',
    title: 'Owner / Managing Director',
    phone: '',
    active: true,
    emailVerified: input.emailVerified,
    tokenVersion: 1,
    mfaEnabled: false,
  };
  db.users.push(created);
  db.tenants[tenantId] = createBlankWorkspace(tenantId, company, created);
  scheduleSave(db);
  return { user: created, isNewWorkspace: true };
}

export const jsonAppRepository: AppRepository = {
  backendName: 'json',
  getUploadQuotaBytes: () => TENANT_QUOTA_BYTES,
  getUploadQuotaFiles: () => TENANT_QUOTA_FILES,

  async findUserByEmail(email) {
    return findUserByEmail(email);
  },
  async findUserById(userId) {
    return findUserById(userId);
  },
  async findUserByFirebaseUid(uid) {
    return findUserByFirebaseUid(uid);
  },
  async listTenantUsers(tenantId) {
    return listTenantUsers(tenantId);
  },
  async createUserAccount(input) {
    return createUserAccount(input);
  },
  async upsertFirebaseUser(input) {
    return upsertFirebaseUser(input);
  },
  async updateUserRecord(userId, updater) {
    return updateUserRecord(userId, updater);
  },
  async bumpUserTokenVersion(userId) {
    bumpUserTokenVersion(userId);
  },
  async updateUserConsent(userId, params) {
    return updateUserConsent(userId, params);
  },

  async createUserSession(params) {
    return createUserSession(params);
  },
  async getActiveSession(sessionId) {
    return getActiveSession(sessionId);
  },
  async touchUserSession(sessionId) {
    return touchUserSession(sessionId);
  },
  async listUserSessions(userId, currentSessionId) {
    return listUserSessions(userId, currentSessionId);
  },
  async revokeSessionById(sessionId, expectedUserId) {
    return revokeSessionById(sessionId, expectedUserId);
  },
  async revokeAllUserSessions(userId, exceptSessionId) {
    return revokeAllUserSessions(userId, exceptSessionId);
  },

  async getTenantWorkspace(tenantId) {
    return getTenantWorkspace(tenantId);
  },
  async updateTenantWorkspace(tenantId, updater) {
    return updateTenantWorkspace(tenantId, updater);
  },
  async runTenantTransaction(tenantId, fn) {
    return runTenantTransaction(tenantId, fn);
  },
  async appendAuditLog(tenantId, entry) {
    appendAuditLog(tenantId, entry);
  },

  async queryTenantDocuments(tenantId, opts) {
    const ws = getTenantWorkspace(tenantId);
    if (!ws) return paginateArray([], opts);
    const q = (opts.q || '').trim().toLowerCase();
    const filtered = ws.documents.filter((d) => {
      if (opts.type && d.type !== opts.type) return false;
      if (opts.status && d.status !== opts.status) return false;
      if (opts.customerId && d.customerId !== opts.customerId) return false;
      if (q) {
        const hay = `${d.number} ${d.customerName} ${d.customerCompany} ${d.notes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return paginateArray(filtered, opts);
  },
  async queryTenantCustomers(tenantId, opts) {
    const ws = getTenantWorkspace(tenantId);
    if (!ws) return paginateArray([], opts);
    const q = (opts.q || '').trim().toLowerCase();
    const filtered = q
      ? ws.customers.filter((c) => `${c.name} ${c.company} ${c.email} ${c.phone}`.toLowerCase().includes(q))
      : ws.customers;
    return paginateArray(filtered, opts);
  },
  async queryTenantProducts(tenantId, opts) {
    const ws = getTenantWorkspace(tenantId);
    if (!ws) return paginateArray([], opts);
    const q = (opts.q || '').trim().toLowerCase();
    const filtered = ws.products.filter((p) => {
      if (opts.category && p.category !== opts.category) return false;
      if (opts.lowStockOnly && (p.isService || p.quantity > p.lowStockLevel)) return false;
      if (q) {
        const hay = `${p.sku} ${p.barcode} ${p.name} ${p.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return paginateArray(filtered, opts);
  },
  async queryTenantStockMovements(tenantId, opts) {
    const ws = getTenantWorkspace(tenantId);
    if (!ws) return paginateArray([], opts);
    const q = (opts.q || '').trim().toLowerCase();
    const filtered = ws.stockMovements.filter((m) => {
      if (opts.productId && m.productId !== opts.productId) return false;
      if (opts.type && m.type !== opts.type) return false;
      if (q) {
        const hay = `${m.productName} ${m.reason} ${m.recordedBy}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return paginateArray(filtered, opts);
  },
  async queryTenantAuditLogs(tenantId, opts) {
    const ws = getTenantWorkspace(tenantId);
    if (!ws) return paginateArray([], opts);
    const q = (opts.q || '').trim().toLowerCase();
    const list = ws.auditLog || [];
    const filtered = list.filter((a) => {
      if (opts.action && a.action !== opts.action) return false;
      if (q) {
        const hay = `${a.action} ${a.actorEmail || ''} ${a.actorName || ''} ${a.entityType} ${a.details || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return paginateArray(filtered, opts);
  },

  async addTeamUserToTenant(tenantId, input) {
    return addTeamUserToTenant(tenantId, input);
  },
  async updateTeamMemberRole(tenantId, targetUserId, role) {
    return updateTeamMemberRole(tenantId, targetUserId, role);
  },
  async setTeamMemberActive(tenantId, targetUserId, active) {
    return setTeamMemberActive(tenantId, targetUserId, active);
  },
  async removeTeamMember(tenantId, targetUserId) {
    return removeTeamMember(tenantId, targetUserId);
  },

  async getTenantUploadUsage(tenantId) {
    return getTenantUploadUsage(tenantId);
  },
  async saveUploadedFile(params) {
    return saveUploadedFile(params);
  },
  async findUploadById(uploadId) {
    return findUploadById(uploadId);
  },
  async getUploadForTenant(uploadId, tenantId) {
    return getUploadForTenant(uploadId, tenantId);
  },
  async getUploadBySignedUrl(uploadId, expRaw, sigRaw) {
    const rec = findUploadById(uploadId);
    if (!rec) return { ok: false, status: 404, error: 'File not found.' };
    const check = objectStorage.verifySignedDownload({
      uploadId,
      tenantId: rec.tenantId,
      expRaw,
      sigRaw,
    });
    if (!check.ok) return { ok: false, status: 403, error: check.error };
    const found = getUploadForTenant(uploadId, rec.tenantId);
    if (!found) return { ok: false, status: 404, error: 'File object not found.' };
    return { ok: true, ...found };
  },
  async createSignedUploadUrl(uploadId, tenantId, ttlSeconds) {
    const rec = findUploadById(uploadId);
    if (!rec || rec.tenantId !== tenantId) return null;
    return objectStorage.signDownloadUrl({ uploadId, tenantId, ttlSeconds });
  },
  async validateUploadReference(url, tenantId, expectedPurpose) {
    return validateUploadReference(url, tenantId, expectedPurpose);
  },
  async cleanupOrphanedUploads(tenantId, maxAgeMs) {
    return cleanupOrphanedUploads(tenantId, maxAgeMs);
  },
  async listUploadsForTenant(tenantId) {
    return listUploadsForTenant(tenantId);
  },

  async addDeletionRequest(tenantId, reqInput) {
    return addDeletionRequest(tenantId, reqInput);
  },
  async anonymizeOrDeleteCustomerRecord(tenantId, customerId) {
    return anonymizeOrDeleteCustomerRecord(tenantId, customerId);
  },
  async deleteUserAccountById(userId, tenantId) {
    return deleteUserAccountById(userId, tenantId);
  },
  async deleteTenantWorkspace(tenantId) {
    return deleteTenantWorkspace(tenantId);
  },

  async getIdempotentResponse(tenantId, method, reqPath, key) {
    return getIdempotentResponse(tenantId, method, reqPath, key);
  },
  async saveIdempotentResponse(tenantId, method, reqPath, key, statusCode, body) {
    saveIdempotentResponse(tenantId, method, reqPath, key, statusCode, body);
  },
  async createPasswordResetToken(userId) {
    return createPasswordResetToken(userId);
  },
  async consumePasswordResetToken(rawToken) {
    return consumePasswordResetToken(rawToken);
  },
  async createEmailVerificationToken(userId) {
    return createEmailVerificationToken(userId);
  },
  async consumeEmailVerificationToken(rawToken) {
    return consumeEmailVerificationToken(rawToken);
  },

  async rotateEncryptionKeys(targetTenantId) {
    return rotateEncryptionKeys(targetTenantId);
  },
  async exportSnapshotForBackup() {
    return structuredClone(loadDb());
  },
  async checkHealth() {
    const start = Date.now();
    try {
      loadDb();
      const storage = objectStorage.checkHealth();
      if (!storage.ok) {
        return { ok: false, backend: 'json', latencyMs: Date.now() - start, error: storage.error };
      }
      return { ok: true, backend: 'json', latencyMs: Date.now() - start };
    } catch (err) {
      return {
        ok: false,
        backend: 'json',
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Repository health check failed.',
      };
    }
  },
  async close() {
    flushWritesSync();
  },
};
