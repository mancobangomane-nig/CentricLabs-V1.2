import crypto from 'node:crypto';
import path from 'node:path';
import { and, asc, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { closeDbPool, checkDbHealth, getDb, isPostgresConfigured, type AppPgDatabase } from '../src/db/index.ts';
import * as schema from '../src/db/schema.ts';
import { getTodayISO, nowSASTTime } from '../shared/dates.ts';
import {
  calcDocumentTotals,
  centsToRands,
  computeProductValuationCents,
  getDocumentBalance,
  roundHalfUpCents,
} from '../shared/money.ts';
import { getEncryptionStatus, encryptSensitiveValue, decryptSensitiveValue, needsSensitiveValueRotation, hashOneTimeToken, hashPassword, redactSensitiveText, SESSION_ABSOLUTE_TTL_SECONDS, SESSION_IDLE_TTL_SECONDS } from './security.ts';
import { objectStorage } from './storage.ts';
import { mailer } from './mailer.ts';
import {
  createBlankWorkspace,
  jsonAppRepository,
  paginateArray,
} from './repo.ts';
import type {
  AppRepository,
  DatabaseSchema,
  IdempotencyRecord,
  PaginatedResult,
  PaginationQuery,
  RotateEncryptionResult,
  SessionRecord,
  StoredUploadRecord,
  StoredUserRecord,
  TenantWorkspace,
} from './repo-contract.ts';
import type {
  ActiveSessionInfo,
  AuditLogEntry,
  Customer,
  DataDeletionRequest,
  DocumentStatus,
  EmailMessage,
  Expense,
  ExpenseApprovalStatus,
  ExpenseCategory,
  GoodsReceivedNote,
  HRDocType,
  HRDocument,
  HRReminder,
  InventoryLocation,
  LeaveRequest,
  LeaveStatus,
  LeaveType,
  PaymentMethod,
  Product,
  PurchaseOrder,
  PurchaseOrderStatus,
  QuoteInvoice,
  StaffMember,
  StockAdjustmentRequest,
  StockMovement,
  Stocktake,
  Supplier,
  TeamAccessUser,
  TimeEntry,
  UploadPurpose,
  UserRole,
  VatTreatment,
  VoidDisposition,
  DeliveryStatus,
} from '../src/types/index.ts';

const TENANT_QUOTA_BYTES = 100 * 1024 * 1024;
const TENANT_QUOTA_FILES = 500;
const UPLOAD_REF_REGEX = /^\/api\/uploads\/(upl-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

type DbOrTx = Pick<AppPgDatabase, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

function mapDbUserRow(row: typeof schema.users.$inferSelect): StoredUserRecord {
  return {
    id: row.id,
    uid: row.uid ?? undefined,
    tenantId: row.tenantId,
    name: row.name,
    email: row.email,
    passwordHash: row.passwordHash,
    role: row.role as UserRole,
    title: row.title,
    phone: row.phone,
    active: row.active,
    mustChangePassword: row.mustChangePassword,
    emailVerified: row.emailVerified,
    tokenVersion: row.tokenVersion,
    mfaEnabled: row.mfaEnabled,
    mfaPendingSecretEnc: row.mfaPendingSecretEnc ?? undefined,
    mfaSecretEnc: row.mfaSecretEnc ?? undefined,
    mfaLastStep: row.mfaLastStep ?? undefined,
    mfaBackupCodeHashes: row.mfaBackupCodeHashesJson ?? undefined,
    consent: row.consentJson ?? undefined,
  };
}

function mapDbProductRow(row: typeof schema.products.$inferSelect): Product {
  return {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    category: row.category,
    price: centsToRands(row.priceCents),
    cost: centsToRands(row.costCents),
    quantity: row.quantity,
    lowStockLevel: row.lowStockLevel,
    isService: row.isService,
    photoUrl: row.photoUrl ?? undefined,
    version: row.version,
    locationStock: row.locationStockJson ?? undefined,
    fifoLots: row.fifoLotsJson ?? undefined,
  };
}

function mapDbDocumentRow(row: typeof schema.documents.$inferSelect): QuoteInvoice {
  return {
    id: row.id,
    type: row.type as QuoteInvoice['type'],
    number: row.number,
    customerId: row.customerId,
    customerName: row.customerName,
    customerCompany: row.customerCompany,
    customerPhone: row.customerPhone,
    customerAddress: row.customerAddress ?? undefined,
    customerVatNumber: row.customerVatNumber ?? undefined,
    customerVatRegistered: row.customerVatRegistered ?? undefined,
    issueDate: row.issueDate,
    supplyDate: row.supplyDate ?? undefined,
    dueDate: row.dueDate,
    items: row.itemsJson || [],
    vatEnabled: row.vatEnabled,
    vatTreatment: (row.vatTreatment as VatTreatment) ?? undefined,
    discountPercent: row.discountPercent,
    status: row.status as DocumentStatus,
    deliveryStatus: (row.deliveryStatus as DeliveryStatus) ?? undefined,
    locationId: row.locationId ?? undefined,
    payments: row.paymentsJson ?? undefined,
    paymentMethod: (row.paymentMethod as PaymentMethod) ?? undefined,
    paidAt: row.paidAt ?? undefined,
    issuedAt: row.issuedAt ?? undefined,
    notes: row.notes ?? undefined,
    convertedFromQuoteId: row.convertedFromQuoteId ?? undefined,
    voidReason: row.voidReason ?? undefined,
    voidedAt: row.voidedAt ?? undefined,
    voidedBy: row.voidedBy ?? undefined,
    voidDisposition: (row.voidDisposition as VoidDisposition) ?? undefined,
    restockedOnVoid: row.restockedOnVoid ?? undefined,
    voidRestockQuantities: row.voidRestockQuantitiesJson ?? undefined,
    creditForDocumentId: row.creditForDocumentId ?? undefined,
    creditForNumber: row.creditForNumber ?? undefined,
    creditNoteKind: (row.creditNoteKind as QuoteInvoice['creditNoteKind']) ?? undefined,
    restockedItems: row.restockedItems ?? undefined,
    refundMethod: (row.refundMethod as PaymentMethod) ?? undefined,
    refundDate: row.refundDate ?? undefined,
    refundReference: row.refundReference ?? undefined,
    refundAmount: row.refundAmountCents != null ? centsToRands(row.refundAmountCents) : undefined,
    version: row.version,
  };
}

function mapDbCustomerRow(row: typeof schema.customers.$inferSelect): Customer {
  return {
    id: row.id,
    name: row.name,
    company: row.company,
    phone: row.phone,
    email: row.email,
    address: row.address ?? undefined,
    vatNumber: row.vatNumber ?? undefined,
    vatRegistered: row.vatRegistered ?? undefined,
    notes: row.notes,
    createdAt: row.createdAt,
  };
}

function mapDbStockMovementRow(row: typeof schema.stockMovements.$inferSelect): StockMovement {
  return {
    id: row.id,
    productId: row.productId,
    productName: row.productName,
    type: row.type as StockMovement['type'],
    quantityChange: row.quantityChange,
    reason: row.reason,
    date: row.date,
    recordedBy: row.recordedBy,
    locationId: row.locationId ?? undefined,
    unitCost: row.unitCostCents != null ? centsToRands(row.unitCostCents) : undefined,
    referenceType: row.referenceType ?? undefined,
    referenceId: row.referenceId ?? undefined,
  };
}

function mapDbAuditRow(row: typeof schema.auditLogs.$inferSelect): AuditLogEntry {
  return {
    id: row.id,
    timestamp: row.timestamp,
    actorUserId: row.actorUserId ?? undefined,
    actorEmail: row.actorEmail ?? undefined,
    actorName: row.actorName ?? undefined,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId ?? undefined,
    details: row.details ?? undefined,
    ip: row.ip ?? undefined,
    integrityHash: row.integrityHash ?? undefined,
  };
}

function mapDbUploadRow(row: typeof schema.uploads.$inferSelect): StoredUploadRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    uploadedByUserId: row.uploadedByUserId,
    purpose: row.purpose as UploadPurpose,
    mimeType: row.mimeType,
    originalName: row.originalName,
    diskFileName: path.basename(row.storageKey),
    storageKey: row.storageKey,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256 ?? undefined,
    encrypted: row.encrypted,
    retentionUntil: row.retentionUntil ?? undefined,
    createdAt: row.createdAt,
  };
}

export async function readTenantWorkspaceInTx(
  tx: DbOrTx,
  tenantId: string
): Promise<TenantWorkspace | null> {
  const tenantRows = await tx
    .select()
    .from(schema.tenants)
    .where(eq(schema.tenants.id, tenantId));
  const tenantRow = tenantRows[0];
  if (!tenantRow) return null;

  const [
    locRows,
    prodRows,
    movRows,
    supRows,
    poRows,
    grnRows,
    stRows,
    adjRows,
    custRows,
    docRows,
    expRows,
    staffRows,
    teRows,
    lvRows,
    hrdRows,
    hrrRows,
    emRows,
    userRows,
    delRows,
    audRows,
  ] = await Promise.all([
    tx.select().from(schema.locations).where(eq(schema.locations.tenantId, tenantId)),
    tx.select().from(schema.products).where(eq(schema.products.tenantId, tenantId)),
    tx.select().from(schema.stockMovements).where(eq(schema.stockMovements.tenantId, tenantId)).orderBy(asc(schema.stockMovements.seqOrder)),
    tx.select().from(schema.suppliers).where(eq(schema.suppliers.tenantId, tenantId)),
    tx.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.tenantId, tenantId)),
    tx.select().from(schema.goodsReceivedNotes).where(eq(schema.goodsReceivedNotes.tenantId, tenantId)),
    tx.select().from(schema.stocktakes).where(eq(schema.stocktakes.tenantId, tenantId)),
    tx.select().from(schema.stockAdjustments).where(eq(schema.stockAdjustments.tenantId, tenantId)),
    tx.select().from(schema.customers).where(eq(schema.customers.tenantId, tenantId)),
    tx.select().from(schema.documents).where(eq(schema.documents.tenantId, tenantId)).orderBy(asc(schema.documents.seqOrder)),
    tx.select().from(schema.expenses).where(eq(schema.expenses.tenantId, tenantId)),
    tx.select().from(schema.staffMembers).where(eq(schema.staffMembers.tenantId, tenantId)),
    tx.select().from(schema.timeEntries).where(eq(schema.timeEntries.tenantId, tenantId)),
    tx.select().from(schema.leaveRequests).where(eq(schema.leaveRequests.tenantId, tenantId)),
    tx.select().from(schema.hrDocs).where(eq(schema.hrDocs.tenantId, tenantId)),
    tx.select().from(schema.hrReminders).where(eq(schema.hrReminders.tenantId, tenantId)),
    tx.select().from(schema.emailMessages).where(eq(schema.emailMessages.tenantId, tenantId)).orderBy(asc(schema.emailMessages.seqOrder)),
    tx.select().from(schema.users).where(eq(schema.users.tenantId, tenantId)),
    tx.select().from(schema.deletionRequests).where(eq(schema.deletionRequests.tenantId, tenantId)),
    tx.select().from(schema.auditLogs).where(eq(schema.auditLogs.tenantId, tenantId)).orderBy(desc(schema.auditLogs.timestamp)),
  ]);

  const locs: InventoryLocation[] = locRows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    address: r.address ?? undefined,
    isDefault: r.isDefault,
  }));

  const suppliers: Supplier[] = supRows.map((r) => ({
    id: r.id,
    name: r.name,
    contactName: r.contactName ?? undefined,
    email: r.email ?? undefined,
    phone: r.phone ?? undefined,
    address: r.address ?? undefined,
    vatNumber: r.vatNumber ?? undefined,
    paymentTermsDays: r.paymentTermsDays ?? undefined,
    notes: r.notes ?? undefined,
    active: r.active,
    createdAt: r.createdAt,
  }));

  const purchaseOrders: PurchaseOrder[] = poRows.map((r) => ({
    id: r.id,
    poNumber: r.poNumber,
    supplierId: r.supplierId,
    supplierName: r.supplierName,
    locationId: r.locationId ?? undefined,
    orderDate: r.orderDate,
    expectedDate: r.expectedDate ?? undefined,
    status: r.status as PurchaseOrderStatus,
    items: r.itemsJson || [],
    notes: r.notes ?? undefined,
    createdBy: r.createdBy,
  }));

  const goodsReceivedNotes: GoodsReceivedNote[] = grnRows.map((r) => ({
    id: r.id,
    grnNumber: r.grnNumber,
    purchaseOrderId: r.purchaseOrderId,
    poNumber: r.poNumber,
    supplierId: r.supplierId,
    supplierName: r.supplierName,
    locationId: r.locationId ?? undefined,
    receivedDate: r.receivedDate,
    items: r.itemsJson || [],
    notes: r.notes ?? undefined,
    receivedBy: r.receivedBy,
  }));

  const stocktakes: Stocktake[] = stRows.map((r) => ({
    id: r.id,
    number: r.number,
    date: r.date,
    locationId: r.locationId ?? undefined,
    status: r.status as Stocktake['status'],
    items: r.itemsJson || [],
    totalVarianceUnits: r.totalVarianceUnits,
    totalVarianceValue: centsToRands(r.totalVarianceValueCents),
    notes: r.notes ?? undefined,
    recordedBy: r.recordedBy,
    completedBy: r.completedBy ?? undefined,
    completedAt: r.completedAt ?? undefined,
  }));

  const stockAdjustments: StockAdjustmentRequest[] = adjRows.map((r) => ({
    id: r.id,
    productId: r.productId,
    productName: r.productName,
    locationId: r.locationId ?? undefined,
    type: r.type as StockAdjustmentRequest['type'],
    delta: r.delta,
    reason: r.reason,
    status: r.status as StockAdjustmentRequest['status'],
    estimatedValue: centsToRands(r.estimatedValueCents),
    requestedBy: r.requestedBy,
    requestedAt: r.requestedAt,
    decidedBy: r.decidedBy ?? undefined,
    decidedAt: r.decidedAt ?? undefined,
    decisionNote: r.decisionNote ?? undefined,
  }));

  const expenses: Expense[] = expRows.map((r) => ({
    id: r.id,
    date: r.date,
    category: r.category as ExpenseCategory,
    supplier: r.supplier,
    description: r.description,
    amount: centsToRands(r.amountCents),
    vatAmount: r.vatAmountCents != null ? centsToRands(r.vatAmountCents) : undefined,
    vatTreatment: (r.vatTreatment as VatTreatment) ?? undefined,
    paid: r.paid,
    receiptName: r.receiptName ?? undefined,
    receiptDataUrl: r.receiptDataUrl ?? undefined,
    approvalStatus: (r.approvalStatus as ExpenseApprovalStatus) ?? undefined,
    approvedBy: r.approvedBy ?? undefined,
    approvedAt: r.approvedAt ?? undefined,
    declinedReason: r.declinedReason ?? undefined,
  }));

  const staff: StaffMember[] = staffRows.map((r) => ({
    id: r.id,
    name: r.name,
    role: r.role,
    phone: r.phone,
    email: r.email,
    startDate: r.startDate,
    leaveBalance: r.leaveBalance,
    sickLeaveUsed: r.sickLeaveUsed ?? undefined,
    familyLeaveUsed: r.familyLeaveUsed ?? undefined,
    clockedIn: r.clockedIn,
    clockInTime: r.clockInTime ?? undefined,
    hoursWorkedToday: r.hoursWorkedToday,
    hoursWorkedWeek: r.hoursWorkedWeek ?? undefined,
    probationEndDate: r.probationEndDate ?? undefined,
    contractRenewalDate: r.contractRenewalDate ?? undefined,
  }));

  const timeEntries: TimeEntry[] = teRows.map((r) => ({
    id: r.id,
    staffId: r.staffId,
    date: r.date,
    clockIn: r.clockIn,
    clockOut: r.clockOut ?? undefined,
    durationHours: r.durationHours ?? undefined,
  }));

  const leaveRequests: LeaveRequest[] = lvRows.map((r) => ({
    id: r.id,
    staffId: r.staffId,
    staffName: r.staffName,
    type: r.type as LeaveType,
    startDate: r.startDate,
    endDate: r.endDate,
    days: r.days,
    reason: r.reason,
    status: r.status as LeaveStatus,
  }));

  const hrDocs: HRDocument[] = hrdRows.map((r) => ({
    id: r.id,
    staffId: r.staffId,
    staffName: r.staffName,
    docType: r.docType as HRDocType,
    fileName: r.fileName,
    uploadedAt: r.uploadedAt,
    fileSize: r.fileSize,
    fileDataUrl: r.fileDataUrl ?? undefined,
  }));

  const hrReminders: HRReminder[] = hrrRows.map((r) => ({
    id: r.id,
    staffId: r.staffId,
    staffName: r.staffName,
    title: r.title,
    dueDate: r.dueDate,
    type: r.type as HRReminder['type'],
    completed: r.completed,
  }));

  const emailMessages: EmailMessage[] = emRows.map((r) => ({
    id: r.id,
    customerId: r.customerId,
    toEmail: r.toEmail,
    subject: r.subject,
    body: r.body,
    direction: r.direction as EmailMessage['direction'],
    timestamp: r.timestamp,
    templateTag: r.templateTag ?? undefined,
    attachmentLabel: r.attachmentLabel ?? undefined,
    status: (r.status as EmailMessage['status']) ?? undefined,
    providerError: r.providerError ?? undefined,
    sentBy: r.sentBy ?? undefined,
  }));

  const teamAccess: TeamAccessUser[] = userRows.map((u) => ({
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as UserRole,
    active: u.active,
    mustChangePassword: u.mustChangePassword,
    emailVerified: u.emailVerified,
    mfaEnabled: u.mfaEnabled,
  }));

  const deletionReqs: DataDeletionRequest[] = delRows.map((d) => ({
    id: d.id,
    reference: d.reference,
    requestedByUserId: d.requestedByUserId,
    requestedByName: d.requestedByName,
    requestedByEmail: d.requestedByEmail,
    scope: d.scope as DataDeletionRequest['scope'],
    targetLabel: d.targetLabel,
    reason: d.reason,
    status: d.status as DataDeletionRequest['status'],
    createdAt: d.createdAt,
  }));

  return {
    tenantId: tenantRow.id,
    locations: locs,
    products: prodRows.map(mapDbProductRow),
    stockMovements: movRows.map(mapDbStockMovementRow),
    suppliers,
    purchaseOrders,
    goodsReceivedNotes,
    stocktakes,
    stockAdjustments,
    customers: custRows.map(mapDbCustomerRow),
    documents: docRows.map(mapDbDocumentRow),
    expenses,
    staff,
    timeEntries,
    leaveRequests,
    hrDocs,
    hrReminders,
    emailMessages,
    settings: tenantRow.settingsJson,
    teamAccess,
    deletionRequests: deletionReqs,
    auditLog: audRows.map(mapDbAuditRow),
    lastSynced: tenantRow.lastSynced,
  };
}

/**
 * Synchronizes a TenantWorkspace into normalized relational tables inside an open SQL transaction.
 */
export async function writeTenantWorkspaceInTx(
  tx: DbOrTx,
  ws: TenantWorkspace
): Promise<void> {
  const tid = ws.tenantId;

  await tx
    .insert(schema.tenants)
    .values({
      id: tid,
      companyName: ws.settings.companyName || 'CentricLabs Workspace',
      tradingAs: ws.settings.tradingAs || '',
      vatRegistered: Boolean(ws.settings.vatRegistered),
      vatNumber: ws.settings.vatNumber || '',
      regNumber: ws.settings.regNumber || '',
      currency: ws.settings.currency || 'ZAR',
      plan: ws.settings.plan || 'starter',
      settingsJson: ws.settings,
      lastSynced: ws.lastSynced || nowSASTTime(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.tenants.id,
      set: {
        companyName: ws.settings.companyName || 'CentricLabs Workspace',
        tradingAs: ws.settings.tradingAs || '',
        vatRegistered: Boolean(ws.settings.vatRegistered),
        vatNumber: ws.settings.vatNumber || '',
        regNumber: ws.settings.regNumber || '',
        currency: ws.settings.currency || 'ZAR',
        plan: ws.settings.plan || 'starter',
        settingsJson: ws.settings,
        lastSynced: ws.lastSynced || nowSASTTime(),
        updatedAt: new Date(),
      },
    });

  // Delete child rows in safe reverse-FK order before reinserting normalized snapshot
  await tx.delete(schema.timeEntries).where(eq(schema.timeEntries.tenantId, tid));
  await tx.delete(schema.leaveRequests).where(eq(schema.leaveRequests.tenantId, tid));
  await tx.delete(schema.hrDocs).where(eq(schema.hrDocs.tenantId, tid));
  await tx.delete(schema.hrReminders).where(eq(schema.hrReminders.tenantId, tid));
  await tx.delete(schema.staffMembers).where(eq(schema.staffMembers.tenantId, tid));

  await tx.delete(schema.goodsReceivedNotes).where(eq(schema.goodsReceivedNotes.tenantId, tid));
  await tx.delete(schema.purchaseOrders).where(eq(schema.purchaseOrders.tenantId, tid));
  await tx.delete(schema.suppliers).where(eq(schema.suppliers.tenantId, tid));

  await tx.delete(schema.stockAdjustments).where(eq(schema.stockAdjustments.tenantId, tid));
  await tx.delete(schema.stockMovements).where(eq(schema.stockMovements.tenantId, tid));
  await tx.delete(schema.stocktakes).where(eq(schema.stocktakes.tenantId, tid));
  await tx.delete(schema.products).where(eq(schema.products.tenantId, tid));
  await tx.delete(schema.locations).where(eq(schema.locations.tenantId, tid));

  await tx.delete(schema.documents).where(eq(schema.documents.tenantId, tid));
  await tx.delete(schema.customers).where(eq(schema.customers.tenantId, tid));
  await tx.delete(schema.expenses).where(eq(schema.expenses.tenantId, tid));
  await tx.delete(schema.emailMessages).where(eq(schema.emailMessages.tenantId, tid));

  // Reinsert normalized collections with integer-cents amounts
  if (ws.locations && ws.locations.length > 0) {
    await tx.insert(schema.locations).values(
      ws.locations.map((l) => ({
        id: l.id,
        tenantId: tid,
        code: l.code,
        name: l.name,
        address: l.address ?? null,
        isDefault: Boolean(l.isDefault),
      }))
    );
  }

  if (ws.products.length > 0) {
    await tx.insert(schema.products).values(
      ws.products.map((p) => ({
        id: p.id,
        tenantId: tid,
        sku: p.sku,
        barcode: p.barcode || '',
        name: p.name,
        category: p.category,
        priceCents: roundHalfUpCents(p.price),
        costCents: roundHalfUpCents(p.cost),
        quantity: p.quantity,
        lowStockLevel: p.lowStockLevel,
        isService: Boolean(p.isService),
        photoUrl: p.photoUrl ?? null,
        version: p.version ?? 1,
        locationStockJson: p.locationStock ?? null,
        fifoLotsJson: p.fifoLots ?? null,
      }))
    );
  }

  if (ws.stockMovements.length > 0) {
    await tx.insert(schema.stockMovements).values(
      ws.stockMovements.map((m, idx) => ({
        id: m.id,
        tenantId: tid,
        productId: m.productId,
        productName: m.productName,
        type: m.type,
        quantityChange: m.quantityChange,
        reason: m.reason,
        date: m.date,
        recordedBy: m.recordedBy,
        locationId: m.locationId ?? null,
        unitCostCents: m.unitCost != null ? roundHalfUpCents(m.unitCost) : null,
        referenceType: m.referenceType ?? null,
        referenceId: m.referenceId ?? null,
        seqOrder: idx,
      }))
    );
  }

  if (ws.suppliers && ws.suppliers.length > 0) {
    await tx.insert(schema.suppliers).values(
      ws.suppliers.map((s) => ({
        id: s.id,
        tenantId: tid,
        name: s.name,
        contactName: s.contactName ?? null,
        email: s.email ?? null,
        phone: s.phone ?? null,
        address: s.address ?? null,
        vatNumber: s.vatNumber ?? null,
        paymentTermsDays: s.paymentTermsDays ?? null,
        notes: s.notes ?? null,
        active: s.active,
        createdAt: s.createdAt,
      }))
    );
  }

  if (ws.purchaseOrders && ws.purchaseOrders.length > 0) {
    await tx.insert(schema.purchaseOrders).values(
      ws.purchaseOrders.map((po) => ({
        id: po.id,
        tenantId: tid,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        supplierName: po.supplierName,
        locationId: po.locationId ?? null,
        orderDate: po.orderDate,
        expectedDate: po.expectedDate ?? null,
        status: po.status,
        itemsJson: po.items,
        notes: po.notes ?? null,
        createdBy: po.createdBy,
      }))
    );
  }

  if (ws.goodsReceivedNotes && ws.goodsReceivedNotes.length > 0) {
    await tx.insert(schema.goodsReceivedNotes).values(
      ws.goodsReceivedNotes.map((grn) => ({
        id: grn.id,
        tenantId: tid,
        grnNumber: grn.grnNumber,
        purchaseOrderId: grn.purchaseOrderId,
        poNumber: grn.poNumber,
        supplierId: grn.supplierId,
        supplierName: grn.supplierName,
        locationId: grn.locationId ?? null,
        receivedDate: grn.receivedDate,
        itemsJson: grn.items,
        notes: grn.notes ?? null,
        receivedBy: grn.receivedBy,
      }))
    );
  }

  if (ws.stocktakes && ws.stocktakes.length > 0) {
    await tx.insert(schema.stocktakes).values(
      ws.stocktakes.map((st) => ({
        id: st.id,
        tenantId: tid,
        number: st.number,
        date: st.date,
        locationId: st.locationId ?? null,
        status: st.status,
        itemsJson: st.items,
        totalVarianceUnits: st.totalVarianceUnits,
        totalVarianceValueCents: roundHalfUpCents(st.totalVarianceValue),
        notes: st.notes ?? null,
        recordedBy: st.recordedBy,
        completedBy: st.completedBy ?? null,
        completedAt: st.completedAt ?? null,
      }))
    );
  }

  if (ws.stockAdjustments && ws.stockAdjustments.length > 0) {
    await tx.insert(schema.stockAdjustments).values(
      ws.stockAdjustments.map((adj) => ({
        id: adj.id,
        tenantId: tid,
        productId: adj.productId,
        productName: adj.productName,
        locationId: adj.locationId ?? null,
        type: adj.type,
        delta: adj.delta,
        reason: adj.reason,
        status: adj.status,
        estimatedValueCents: roundHalfUpCents(adj.estimatedValue),
        requestedBy: adj.requestedBy,
        requestedAt: adj.requestedAt,
        decidedBy: adj.decidedBy ?? null,
        decidedAt: adj.decidedAt ?? null,
        decisionNote: adj.decisionNote ?? null,
      }))
    );
  }

  if (ws.customers.length > 0) {
    await tx.insert(schema.customers).values(
      ws.customers.map((c) => ({
        id: c.id,
        tenantId: tid,
        name: c.name,
        company: c.company || '',
        phone: c.phone || '',
        email: c.email || '',
        address: c.address ?? null,
        vatNumber: c.vatNumber ?? null,
        vatRegistered: c.vatRegistered ?? null,
        notes: c.notes || '',
        createdAt: c.createdAt,
      }))
    );
  }

  if (ws.documents.length > 0) {
    await tx.insert(schema.documents).values(
      ws.documents.map((d, idx) => {
        const totals = calcDocumentTotals(d.items, d.vatEnabled, d.discountPercent, d.vatTreatment);
        const bal = getDocumentBalance(d, ws.documents);
        return {
          id: d.id,
          tenantId: tid,
          type: d.type,
          number: d.number,
          customerId: d.customerId,
          customerName: d.customerName,
          customerCompany: d.customerCompany || '',
          customerPhone: d.customerPhone || '',
          customerAddress: d.customerAddress ?? null,
          customerVatNumber: d.customerVatNumber ?? null,
          customerVatRegistered: d.customerVatRegistered ?? null,
          issueDate: d.issueDate,
          supplyDate: d.supplyDate ?? null,
          dueDate: d.dueDate,
          itemsJson: d.items,
          vatEnabled: d.vatEnabled,
          vatTreatment: d.vatTreatment ?? null,
          discountPercent: d.discountPercent,
          status: d.status,
          deliveryStatus: d.deliveryStatus ?? null,
          locationId: d.locationId ?? null,
          paymentsJson: d.payments ?? null,
          paymentMethod: d.paymentMethod ?? null,
          paidAt: d.paidAt ?? null,
          issuedAt: d.issuedAt ?? null,
          notes: d.notes ?? null,
          convertedFromQuoteId: d.convertedFromQuoteId ?? null,
          voidReason: d.voidReason ?? null,
          voidedAt: d.voidedAt ?? null,
          voidedBy: d.voidedBy ?? null,
          voidDisposition: d.voidDisposition ?? null,
          restockedOnVoid: d.restockedOnVoid ?? null,
          voidRestockQuantitiesJson: d.voidRestockQuantities ?? null,
          creditForDocumentId: d.creditForDocumentId ?? null,
          creditForNumber: d.creditForNumber ?? null,
          creditNoteKind: d.creditNoteKind ?? null,
          restockedItems: d.restockedItems ?? null,
          refundMethod: d.refundMethod ?? null,
          refundDate: d.refundDate ?? null,
          refundReference: d.refundReference ?? null,
          refundAmountCents: d.refundAmount != null ? roundHalfUpCents(d.refundAmount) : null,
          totalCents: totals.totalCents,
          paidCents: roundHalfUpCents(bal.paidAmount),
          balanceCents: roundHalfUpCents(bal.balanceDue),
          version: d.version ?? 1,
          seqOrder: idx,
        };
      })
    );
  }

  if (ws.expenses.length > 0) {
    await tx.insert(schema.expenses).values(
      ws.expenses.map((e) => ({
        id: e.id,
        tenantId: tid,
        date: e.date,
        category: e.category,
        supplier: e.supplier,
        description: e.description,
        amountCents: roundHalfUpCents(e.amount),
        vatAmountCents: e.vatAmount != null ? roundHalfUpCents(e.vatAmount) : null,
        vatTreatment: e.vatTreatment ?? null,
        paid: e.paid,
        receiptName: e.receiptName ?? null,
        receiptDataUrl: e.receiptDataUrl ?? null,
        approvalStatus: e.approvalStatus ?? null,
        approvedBy: e.approvedBy ?? null,
        approvedAt: e.approvedAt ?? null,
        declinedReason: e.declinedReason ?? null,
      }))
    );
  }

  if (ws.staff.length > 0) {
    await tx.insert(schema.staffMembers).values(
      ws.staff.map((s) => ({
        id: s.id,
        tenantId: tid,
        name: s.name,
        role: s.role,
        phone: s.phone || '',
        email: s.email,
        startDate: s.startDate,
        leaveBalance: s.leaveBalance,
        sickLeaveUsed: s.sickLeaveUsed ?? null,
        familyLeaveUsed: s.familyLeaveUsed ?? null,
        clockedIn: Boolean(s.clockedIn),
        clockInTime: s.clockInTime ?? null,
        hoursWorkedToday: s.hoursWorkedToday,
        hoursWorkedWeek: s.hoursWorkedWeek ?? null,
        probationEndDate: s.probationEndDate ?? null,
        contractRenewalDate: s.contractRenewalDate ?? null,
      }))
    );
  }

  if (ws.timeEntries.length > 0) {
    await tx.insert(schema.timeEntries).values(
      ws.timeEntries.map((te) => ({
        id: te.id,
        tenantId: tid,
        staffId: te.staffId,
        date: te.date,
        clockIn: te.clockIn,
        clockOut: te.clockOut ?? null,
        durationHours: te.durationHours ?? null,
      }))
    );
  }

  if (ws.leaveRequests.length > 0) {
    await tx.insert(schema.leaveRequests).values(
      ws.leaveRequests.map((lv) => ({
        id: lv.id,
        tenantId: tid,
        staffId: lv.staffId,
        staffName: lv.staffName,
        type: lv.type,
        startDate: lv.startDate,
        endDate: lv.endDate,
        days: lv.days,
        reason: lv.reason,
        status: lv.status,
      }))
    );
  }

  if (ws.hrDocs.length > 0) {
    await tx.insert(schema.hrDocs).values(
      ws.hrDocs.map((h) => ({
        id: h.id,
        tenantId: tid,
        staffId: h.staffId,
        staffName: h.staffName,
        docType: h.docType,
        fileName: h.fileName,
        uploadedAt: h.uploadedAt,
        fileSize: h.fileSize,
        fileDataUrl: h.fileDataUrl ?? null,
      }))
    );
  }

  if (ws.hrReminders.length > 0) {
    await tx.insert(schema.hrReminders).values(
      ws.hrReminders.map((r) => ({
        id: r.id,
        tenantId: tid,
        staffId: r.staffId,
        staffName: r.staffName,
        title: r.title,
        dueDate: r.dueDate,
        type: r.type,
        completed: Boolean(r.completed),
      }))
    );
  }

  if (ws.emailMessages.length > 0) {
    await tx.insert(schema.emailMessages).values(
      ws.emailMessages.map((em, idx) => ({
        id: em.id,
        tenantId: tid,
        customerId: em.customerId,
        toEmail: em.toEmail,
        subject: em.subject,
        body: em.body,
        direction: em.direction,
        timestamp: em.timestamp,
        templateTag: em.templateTag ?? null,
        attachmentLabel: em.attachmentLabel ?? null,
        status: em.status ?? null,
        providerError: em.providerError ?? null,
        sentBy: em.sentBy ?? null,
        seqOrder: idx,
      }))
    );
  }
}

export class PgAppRepository implements AppRepository {
  readonly backendName = 'postgres' as const;
  private readonly databaseProvider: () => AppPgDatabase;

  constructor(databaseProvider: () => AppPgDatabase = getDb) {
    this.databaseProvider = databaseProvider;
  }

  private get db(): AppPgDatabase {
    return this.databaseProvider();
  }

  getUploadQuotaBytes(): number {
    return TENANT_QUOTA_BYTES;
  }

  getUploadQuotaFiles(): number {
    return TENANT_QUOTA_FILES;
  }

  private wrapDbError(op: string, error: unknown): never {
    console.error(`[PgAppRepository] ${op} failed:`, error);
    throw new Error('Database operation failed. Please try again.', { cause: error });
  }

  async findUserByEmail(email: string): Promise<StoredUserRecord | undefined> {
    try {
      const normalized = email.trim().toLowerCase();
      const rows = await this.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.email, normalized));
      return rows[0] ? mapDbUserRow(rows[0]) : undefined;
    } catch (error) {
      this.wrapDbError('findUserByEmail', error);
    }
  }

  async findUserById(userId: string): Promise<StoredUserRecord | undefined> {
    try {
      const rows = await this.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, userId));
      return rows[0] ? mapDbUserRow(rows[0]) : undefined;
    } catch (error) {
      this.wrapDbError('findUserById', error);
    }
  }

  async findUserByFirebaseUid(uid: string): Promise<StoredUserRecord | undefined> {
    try {
      const rows = await this.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.uid, uid));
      return rows[0] ? mapDbUserRow(rows[0]) : undefined;
    } catch (error) {
      this.wrapDbError('findUserByFirebaseUid', error);
    }
  }

  async listTenantUsers(tenantId: string): Promise<StoredUserRecord[]> {
    try {
      const rows = await this.db
        .select()
        .from(schema.users)
        .where(eq(schema.users.tenantId, tenantId));
      return rows.map(mapDbUserRow);
    } catch (error) {
      this.wrapDbError('listTenantUsers', error);
    }
  }

  async createUserAccount(input: {
    name: string;
    email: string;
    passwordHash: string;
    companyName: string;
    phone: string;
    emailVerified: boolean;
    consent?: StoredUserRecord['consent'];
  }): Promise<StoredUserRecord> {
    try {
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
      const ws = createBlankWorkspace(tenantId, input.companyName, newUser);

      await this.db.transaction(async (tx) => {
        await writeTenantWorkspaceInTx(tx, ws);
        await tx.insert(schema.users).values({
          id: newUser.id,
          uid: null,
          tenantId: newUser.tenantId,
          name: newUser.name,
          email: newUser.email,
          passwordHash: newUser.passwordHash,
          role: newUser.role,
          title: newUser.title,
          phone: newUser.phone,
          active: true,
          mustChangePassword: false,
          emailVerified: newUser.emailVerified,
          tokenVersion: 1,
          mfaEnabled: false,
          consentJson: newUser.consent ?? null,
        });
      });
      return newUser;
    } catch (error) {
      this.wrapDbError('createUserAccount', error);
    }
  }

  async upsertFirebaseUser(input: {
    uid: string;
    email: string;
    name: string;
    emailVerified: boolean;
    companyName?: string;
  }): Promise<{ user: StoredUserRecord; isNewWorkspace: boolean }> {
    try {
      const normalizedEmail = input.email.trim().toLowerCase();
      return await this.db.transaction(async (tx) => {
        const byUid = await tx.select().from(schema.users).where(eq(schema.users.uid, input.uid));
        if (byUid[0]) {
          const verified = byUid[0].emailVerified || input.emailVerified;
          const [updated] = await tx
            .update(schema.users)
            .set({ emailVerified: verified, updatedAt: new Date() })
            .where(eq(schema.users.id, byUid[0].id))
            .returning();
          return { user: mapDbUserRow(updated!), isNewWorkspace: false };
        }

        const byEmail = await tx.select().from(schema.users).where(eq(schema.users.email, normalizedEmail));
        if (byEmail[0]) {
          const verified = byEmail[0].emailVerified || input.emailVerified;
          const [updated] = await tx
            .update(schema.users)
            .set({ uid: input.uid, emailVerified: verified, updatedAt: new Date() })
            .where(eq(schema.users.id, byEmail[0].id))
            .returning();
          return { user: mapDbUserRow(updated!), isNewWorkspace: false };
        }

        const userId = `usr-${crypto.randomUUID()}`;
        const tenantId = `tenant-${crypto.randomUUID()}`;
        const displayName = input.name.trim() || normalizedEmail.split('@')[0] || 'Business Owner';
        const company = input.companyName?.trim() || `${displayName}'s Workspace`;
        const randomHash = await hashPassword(crypto.randomBytes(32).toString('base64url'));

        const createdUser: StoredUserRecord = {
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
        const ws = createBlankWorkspace(tenantId, company, createdUser);
        await writeTenantWorkspaceInTx(tx, ws);
        const [inserted] = await tx
          .insert(schema.users)
          .values({
            id: createdUser.id,
            uid: createdUser.uid ?? null,
            tenantId: createdUser.tenantId,
            name: createdUser.name,
            email: createdUser.email,
            passwordHash: createdUser.passwordHash,
            role: createdUser.role,
            title: createdUser.title,
            phone: createdUser.phone,
            active: true,
            mustChangePassword: false,
            emailVerified: createdUser.emailVerified,
            tokenVersion: 1,
            mfaEnabled: false,
          })
          .onConflictDoUpdate({
            target: schema.users.uid,
            set: {
              email: createdUser.email,
              emailVerified: createdUser.emailVerified,
              updatedAt: new Date(),
            },
          })
          .returning();
        return { user: mapDbUserRow(inserted!), isNewWorkspace: true };
      });
    } catch (error) {
      this.wrapDbError('upsertFirebaseUser', error);
    }
  }

  async updateUserRecord(
    userId: string,
    updater: (user: StoredUserRecord) => StoredUserRecord
  ): Promise<StoredUserRecord | null> {
    try {
      return await this.db.transaction(async (tx) => {
        const rows = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
        if (!rows[0]) return null;
        const next = updater(mapDbUserRow(rows[0]));
        const [updated] = await tx
          .update(schema.users)
          .set({
            uid: next.uid ?? null,
            name: next.name,
            email: next.email.toLowerCase(),
            passwordHash: next.passwordHash,
            role: next.role,
            title: next.title,
            phone: next.phone,
            active: next.active,
            mustChangePassword: Boolean(next.mustChangePassword),
            emailVerified: next.emailVerified,
            tokenVersion: next.tokenVersion,
            mfaEnabled: Boolean(next.mfaEnabled),
            mfaPendingSecretEnc: next.mfaPendingSecretEnc ?? null,
            mfaSecretEnc: next.mfaSecretEnc ?? null,
            mfaLastStep: next.mfaLastStep ?? null,
            mfaBackupCodeHashesJson: next.mfaBackupCodeHashes ?? null,
            consentJson: next.consent ?? null,
            updatedAt: new Date(),
          })
          .where(eq(schema.users.id, userId))
          .returning();
        return updated ? mapDbUserRow(updated) : null;
      });
    } catch (error) {
      this.wrapDbError('updateUserRecord', error);
    }
  }

  async bumpUserTokenVersion(userId: string): Promise<void> {
    await this.updateUserRecord(userId, (u) => ({ ...u, tokenVersion: (u.tokenVersion || 1) + 1 }));
  }

  async updateUserConsent(
    userId: string,
    params: {
      marketingOptIn: boolean;
      policyVersion: string;
      ip?: string;
      userAgent?: string;
      acceptPolicy?: boolean;
    }
  ): Promise<StoredUserRecord['consent'] | null> {
    const updated = await this.updateUserRecord(userId, (u) => {
      const now = new Date().toISOString();
      return {
        ...u,
        consent: {
          acceptedTermsAt:
            params.acceptPolicy || !u.consent?.acceptedTermsAt ? now : u.consent.acceptedTermsAt,
          acceptedPrivacyAt:
            params.acceptPolicy || !u.consent?.acceptedPrivacyAt ? now : u.consent.acceptedPrivacyAt,
          policyVersion: params.acceptPolicy
            ? params.policyVersion
            : u.consent?.policyVersion || params.policyVersion,
          marketingOptIn: params.marketingOptIn,
          ip: params.ip || u.consent?.ip,
          userAgent: params.userAgent || u.consent?.userAgent,
        },
      };
    });
    return updated?.consent ?? null;
  }

  async createUserSession(params: {
    userId: string;
    tenantId: string;
    ip: string;
    userAgent: string;
  }): Promise<SessionRecord> {
    try {
      const now = Date.now();
      const rec: SessionRecord = {
        id: `ses-${crypto.randomUUID()}`,
        userId: params.userId,
        tenantId: params.tenantId,
        createdAt: new Date(now).toISOString(),
        lastActivityAt: new Date(now).toISOString(),
        expiresAt: new Date(now + SESSION_ABSOLUTE_TTL_SECONDS * 1000).toISOString(),
        ip: (params.ip || 'unknown').slice(0, 64),
        userAgent: (params.userAgent || 'Unknown browser').slice(0, 200),
      };
      await this.db.insert(schema.sessions).values({
        id: rec.id,
        userId: rec.userId,
        tenantId: rec.tenantId,
        createdAt: rec.createdAt,
        lastActivityAt: rec.lastActivityAt,
        expiresAt: rec.expiresAt,
        ip: rec.ip,
        userAgent: rec.userAgent,
        revokedAt: null,
      });
      return rec;
    } catch (error) {
      this.wrapDbError('createUserSession', error);
    }
  }

  async getActiveSession(sessionId: string): Promise<SessionRecord | null> {
    try {
      const rows = await this.db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.id, sessionId));
      const rec = rows[0];
      if (!rec || rec.revokedAt) return null;
      const now = Date.now();
      const expMs = Date.parse(rec.expiresAt);
      const lastActMs = Date.parse(rec.lastActivityAt);
      if (
        (Number.isFinite(expMs) && expMs <= now) ||
        (Number.isFinite(lastActMs) && now - lastActMs > SESSION_IDLE_TTL_SECONDS * 1000)
      ) {
        await this.db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
        return null;
      }
      return {
        id: rec.id,
        userId: rec.userId,
        tenantId: rec.tenantId,
        createdAt: rec.createdAt,
        lastActivityAt: rec.lastActivityAt,
        expiresAt: rec.expiresAt,
        ip: rec.ip,
        userAgent: rec.userAgent,
        revokedAt: rec.revokedAt ?? undefined,
      };
    } catch (error) {
      this.wrapDbError('getActiveSession', error);
    }
  }

  async touchUserSession(sessionId: string): Promise<SessionRecord | null> {
    const rec = await this.getActiveSession(sessionId);
    if (!rec) return null;
    const now = Date.now();
    const prevMs = Date.parse(rec.lastActivityAt);
    if (!Number.isFinite(prevMs) || now - prevMs >= 60_000) {
      const nextIso = new Date(now).toISOString();
      try {
        await this.db
          .update(schema.sessions)
          .set({ lastActivityAt: nextIso })
          .where(eq(schema.sessions.id, sessionId));
        rec.lastActivityAt = nextIso;
      } catch (error) {
        this.wrapDbError('touchUserSession', error);
      }
    }
    return rec;
  }

  async listUserSessions(userId: string, currentSessionId?: string): Promise<ActiveSessionInfo[]> {
    try {
      const rows = await this.db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.userId, userId));
      const now = Date.now();
      return rows
        .filter((rec) => {
          if (rec.revokedAt) return false;
          const expMs = Date.parse(rec.expiresAt);
          const lastActMs = Date.parse(rec.lastActivityAt);
          if (Number.isFinite(expMs) && expMs <= now) return false;
          if (Number.isFinite(lastActMs) && now - lastActMs > SESSION_IDLE_TTL_SECONDS * 1000) return false;
          return true;
        })
        .map((rec) => ({
          id: rec.id,
          createdAt: rec.createdAt,
          lastActivityAt: rec.lastActivityAt,
          expiresAt: rec.expiresAt,
          ip: rec.ip,
          userAgent: rec.userAgent,
          isCurrent: rec.id === currentSessionId,
        }))
        .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    } catch (error) {
      this.wrapDbError('listUserSessions', error);
    }
  }

  async revokeSessionById(sessionId: string, expectedUserId?: string): Promise<boolean> {
    try {
      const cond = expectedUserId
        ? and(eq(schema.sessions.id, sessionId), eq(schema.sessions.userId, expectedUserId))
        : eq(schema.sessions.id, sessionId);
      const updated = await this.db
        .update(schema.sessions)
        .set({ revokedAt: new Date().toISOString() })
        .where(cond)
        .returning({ id: schema.sessions.id });
      return updated.length > 0;
    } catch (error) {
      this.wrapDbError('revokeSessionById', error);
    }
  }

  async revokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<number> {
    try {
      const rows = await this.db
        .select()
        .from(schema.sessions)
        .where(eq(schema.sessions.userId, userId));
      const nowIso = new Date().toISOString();
      let count = 0;
      for (const rec of rows) {
        if (rec.revokedAt) continue;
        if (exceptSessionId && rec.id === exceptSessionId) continue;
        await this.db
          .update(schema.sessions)
          .set({ revokedAt: nowIso })
          .where(eq(schema.sessions.id, rec.id));
        count += 1;
      }
      return count;
    } catch (error) {
      this.wrapDbError('revokeAllUserSessions', error);
    }
  }

  async getTenantWorkspace(tenantId: string): Promise<TenantWorkspace | null> {
    try {
      return await readTenantWorkspaceInTx(this.db, tenantId);
    } catch (error) {
      this.wrapDbError('getTenantWorkspace', error);
    }
  }

  async updateTenantWorkspace(
    tenantId: string,
    updater: (ws: TenantWorkspace) => TenantWorkspace
  ): Promise<TenantWorkspace | null> {
    return await this.runTenantTransaction(tenantId, (draft) => {
      const updated = updater(draft);
      Object.assign(draft, updated);
      return draft;
    });
  }

  async runTenantTransaction<T>(
    tenantId: string,
    fn: (wsDraft: TenantWorkspace) => T
  ): Promise<T | null> {
    try {
      return await this.db.transaction(async (tx) => {
        const locked = await tx
          .select({ id: schema.tenants.id })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId))
          .for('update');
        if (!locked[0]) return null;

        const existing = await readTenantWorkspaceInTx(tx, tenantId);
        if (!existing) return null;

        const draft = structuredClone(existing);
        const result = fn(draft);
        draft.lastSynced = nowSASTTime();
        await writeTenantWorkspaceInTx(tx, draft);
        return result;
      });
    } catch (error) {
      // Preserve explicit domain validation / HttpRouteError rejections without wrapping
      if (error && typeof error === 'object' && 'status' in error) {
        throw error;
      }
      this.wrapDbError('runTenantTransaction', error);
    }
  }

  async appendAuditLog(
    tenantId: string,
    entry: Omit<AuditLogEntry, 'id' | 'timestamp' | 'integrityHash'>
  ): Promise<void> {
    try {
      const latest = await this.db
        .select({ integrityHash: schema.auditLogs.integrityHash })
        .from(schema.auditLogs)
        .where(eq(schema.auditLogs.tenantId, tenantId))
        .orderBy(desc(schema.auditLogs.timestamp))
        .limit(1);

      const id = `aud-${crypto.randomUUID()}`;
      const timestamp = new Date().toISOString();
      const details = entry.details ? redactSensitiveText(entry.details) : undefined;
      const prevHash = latest[0]?.integrityHash || 'GENESIS';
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

      await this.db.insert(schema.auditLogs).values({
        id,
        tenantId,
        timestamp,
        actorUserId: entry.actorUserId ?? null,
        actorEmail: entry.actorEmail ?? null,
        actorName: entry.actorName ?? null,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        details: details ?? null,
        ip: entry.ip ?? null,
        integrityHash,
      });
    } catch (error) {
      this.wrapDbError('appendAuditLog', error);
    }
  }

  async queryTenantDocuments(
    tenantId: string,
    opts: PaginationQuery & { type?: string; status?: string; customerId?: string }
  ): Promise<PaginatedResult<QuoteInvoice>> {
    try {
      const page = Math.max(1, Math.floor(Number(opts.page) || 1));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(opts.limit) || 25)));
      const offset = (page - 1) * limit;

      const conditions: SQL[] = [eq(schema.documents.tenantId, tenantId)];
      if (opts.type) conditions.push(eq(schema.documents.type, opts.type));
      if (opts.status) conditions.push(eq(schema.documents.status, opts.status));
      if (opts.customerId) conditions.push(eq(schema.documents.customerId, opts.customerId));
      const q = (opts.q || '').trim();
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(schema.documents.number, pattern),
            ilike(schema.documents.customerName, pattern),
            ilike(schema.documents.customerCompany, pattern)
          )!
        );
      }

      const whereExpr = and(...conditions)!;
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.documents)
        .where(whereExpr);

      const rows = await this.db
        .select()
        .from(schema.documents)
        .where(whereExpr)
        .orderBy(asc(schema.documents.seqOrder))
        .limit(limit)
        .offset(offset);

      const total = Number(count) || 0;
      return {
        items: rows.map(mapDbDocumentRow),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    } catch (error) {
      this.wrapDbError('queryTenantDocuments', error);
    }
  }

  async queryTenantCustomers(
    tenantId: string,
    opts: PaginationQuery
  ): Promise<PaginatedResult<Customer>> {
    try {
      const page = Math.max(1, Math.floor(Number(opts.page) || 1));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(opts.limit) || 25)));
      const offset = (page - 1) * limit;
      const conditions: SQL[] = [eq(schema.customers.tenantId, tenantId)];
      const q = (opts.q || '').trim();
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(schema.customers.name, pattern),
            ilike(schema.customers.company, pattern),
            ilike(schema.customers.email, pattern),
            ilike(schema.customers.phone, pattern)
          )!
        );
      }
      const whereExpr = and(...conditions)!;
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.customers)
        .where(whereExpr);
      const rows = await this.db
        .select()
        .from(schema.customers)
        .where(whereExpr)
        .orderBy(asc(schema.customers.name))
        .limit(limit)
        .offset(offset);

      const total = Number(count) || 0;
      return {
        items: rows.map(mapDbCustomerRow),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    } catch (error) {
      this.wrapDbError('queryTenantCustomers', error);
    }
  }

  async queryTenantProducts(
    tenantId: string,
    opts: PaginationQuery & { category?: string; lowStockOnly?: boolean }
  ): Promise<PaginatedResult<Product>> {
    try {
      const page = Math.max(1, Math.floor(Number(opts.page) || 1));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(opts.limit) || 25)));
      const offset = (page - 1) * limit;
      const conditions: SQL[] = [eq(schema.products.tenantId, tenantId)];
      if (opts.category) conditions.push(eq(schema.products.category, opts.category));
      if (opts.lowStockOnly) {
        conditions.push(
          and(
            eq(schema.products.isService, false),
            sql`${schema.products.quantity} <= ${schema.products.lowStockLevel}`
          )!
        );
      }
      const q = (opts.q || '').trim();
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(schema.products.sku, pattern),
            ilike(schema.products.barcode, pattern),
            ilike(schema.products.name, pattern),
            ilike(schema.products.category, pattern)
          )!
        );
      }
      const whereExpr = and(...conditions)!;
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.products)
        .where(whereExpr);
      const rows = await this.db
        .select()
        .from(schema.products)
        .where(whereExpr)
        .orderBy(asc(schema.products.name))
        .limit(limit)
        .offset(offset);

      const total = Number(count) || 0;
      return {
        items: rows.map(mapDbProductRow),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    } catch (error) {
      this.wrapDbError('queryTenantProducts', error);
    }
  }

  async queryTenantStockMovements(
    tenantId: string,
    opts: PaginationQuery & { productId?: string; type?: string }
  ): Promise<PaginatedResult<StockMovement>> {
    try {
      const page = Math.max(1, Math.floor(Number(opts.page) || 1));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(opts.limit) || 25)));
      const offset = (page - 1) * limit;
      const conditions: SQL[] = [eq(schema.stockMovements.tenantId, tenantId)];
      if (opts.productId) conditions.push(eq(schema.stockMovements.productId, opts.productId));
      if (opts.type) conditions.push(eq(schema.stockMovements.type, opts.type));
      const q = (opts.q || '').trim();
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(schema.stockMovements.productName, pattern),
            ilike(schema.stockMovements.reason, pattern),
            ilike(schema.stockMovements.recordedBy, pattern)
          )!
        );
      }
      const whereExpr = and(...conditions)!;
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.stockMovements)
        .where(whereExpr);
      const rows = await this.db
        .select()
        .from(schema.stockMovements)
        .where(whereExpr)
        .orderBy(asc(schema.stockMovements.seqOrder))
        .limit(limit)
        .offset(offset);

      const total = Number(count) || 0;
      return {
        items: rows.map(mapDbStockMovementRow),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    } catch (error) {
      this.wrapDbError('queryTenantStockMovements', error);
    }
  }

  async queryTenantAuditLogs(
    tenantId: string,
    opts: PaginationQuery & { action?: string }
  ): Promise<PaginatedResult<AuditLogEntry>> {
    try {
      const page = Math.max(1, Math.floor(Number(opts.page) || 1));
      const limit = Math.max(1, Math.min(200, Math.floor(Number(opts.limit) || 50)));
      const offset = (page - 1) * limit;
      const conditions: SQL[] = [eq(schema.auditLogs.tenantId, tenantId)];
      if (opts.action) conditions.push(eq(schema.auditLogs.action, opts.action));
      const q = (opts.q || '').trim();
      if (q) {
        const pattern = `%${q}%`;
        conditions.push(
          or(
            ilike(schema.auditLogs.action, pattern),
            ilike(schema.auditLogs.actorEmail, pattern),
            ilike(schema.auditLogs.actorName, pattern),
            ilike(schema.auditLogs.details, pattern)
          )!
        );
      }
      const whereExpr = and(...conditions)!;
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.auditLogs)
        .where(whereExpr);
      const rows = await this.db
        .select()
        .from(schema.auditLogs)
        .where(whereExpr)
        .orderBy(desc(schema.auditLogs.timestamp))
        .limit(limit)
        .offset(offset);

      const total = Number(count) || 0;
      return {
        items: rows.map(mapDbAuditRow),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    } catch (error) {
      this.wrapDbError('queryTenantAuditLogs', error);
    }
  }

  async addTeamUserToTenant(
    tenantId: string,
    input: {
      name: string;
      email: string;
      role: UserRole;
      passwordHash: string;
      emailVerified: boolean;
    }
  ): Promise<TeamAccessUser> {
    try {
      const titleMap: Record<UserRole, string> = {
        owner: 'Owner / Admin',
        staff: 'Staff / Sales',
        accountant: 'Accountant (View-only)',
      };
      const userId = `usr-${crypto.randomUUID()}`;
      const normalizedEmail = input.email.trim().toLowerCase();

      await this.db.transaction(async (tx) => {
        const tenantExists = await tx
          .select({ id: schema.tenants.id })
          .from(schema.tenants)
          .where(eq(schema.tenants.id, tenantId));
        if (!tenantExists[0]) throw new Error('Workspace not found');

        await tx.insert(schema.users).values({
          id: userId,
          uid: null,
          tenantId,
          name: input.name,
          email: normalizedEmail,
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

        const existingStaff = await tx
          .select()
          .from(schema.staffMembers)
          .where(and(eq(schema.staffMembers.tenantId, tenantId), eq(schema.staffMembers.email, normalizedEmail)));
        if (existingStaff.length === 0) {
          await tx.insert(schema.staffMembers).values({
            id: `stf-${crypto.randomUUID()}`,
            tenantId,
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
      });

      return {
        id: userId,
        name: input.name,
        email: normalizedEmail,
        role: input.role,
        active: true,
        mustChangePassword: true,
        emailVerified: input.emailVerified,
        mfaEnabled: false,
      };
    } catch (error) {
      this.wrapDbError('addTeamUserToTenant', error);
    }
  }

  async updateTeamMemberRole(tenantId: string, targetUserId: string, role: UserRole): Promise<boolean> {
    try {
      return await this.db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(schema.users)
          .where(and(eq(schema.users.id, targetUserId), eq(schema.users.tenantId, tenantId)));
        if (!rows[0]) return false;

        const title =
          role === 'owner'
            ? 'Owner / Admin'
            : role === 'staff'
            ? 'Staff / Sales'
            : 'Accountant (View-only)';

        await tx
          .update(schema.users)
          .set({
            role,
            title,
            tokenVersion: rows[0].tokenVersion + 1,
            updatedAt: new Date(),
          })
          .where(eq(schema.users.id, targetUserId));

        await tx
          .update(schema.sessions)
          .set({ revokedAt: new Date().toISOString() })
          .where(eq(schema.sessions.userId, targetUserId));

        return true;
      });
    } catch (error) {
      this.wrapDbError('updateTeamMemberRole', error);
    }
  }

  async setTeamMemberActive(
    tenantId: string,
    targetUserId: string,
    active: boolean
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      return await this.db.transaction(async (tx) => {
        const tenantUsers = await tx
          .select()
          .from(schema.users)
          .where(eq(schema.users.tenantId, tenantId));
        const target = tenantUsers.find((u) => u.id === targetUserId);
        if (!target) return { ok: false, error: 'Team member not found.' };

        if (!active && target.role === 'owner') {
          const otherOwners = tenantUsers.filter(
            (u) => u.role === 'owner' && u.active && u.id !== targetUserId
          );
          if (otherOwners.length === 0) {
            return { ok: false, error: 'Cannot deactivate the last active Owner.' };
          }
        }

        await tx
          .update(schema.users)
          .set({
            active,
            tokenVersion: target.tokenVersion + 1,
            updatedAt: new Date(),
          })
          .where(eq(schema.users.id, targetUserId));

        if (!active) {
          await tx
            .update(schema.sessions)
            .set({ revokedAt: new Date().toISOString() })
            .where(eq(schema.sessions.userId, targetUserId));
        }
        return { ok: true };
      });
    } catch (error) {
      this.wrapDbError('setTeamMemberActive', error);
    }
  }

  async removeTeamMember(tenantId: string, targetUserId: string): Promise<{ ok: boolean; error?: string }> {
    return await this.deleteUserAccountById(targetUserId, tenantId);
  }

  async getTenantUploadUsage(tenantId: string): Promise<{ count: number; totalBytes: number }> {
    try {
      const [row] = await this.db
        .select({
          count: sql<number>`count(*)::int`,
          totalBytes: sql<number>`coalesce(sum(${schema.uploads.sizeBytes}), 0)::int`,
        })
        .from(schema.uploads)
        .where(eq(schema.uploads.tenantId, tenantId));
      return { count: Number(row?.count || 0), totalBytes: Number(row?.totalBytes || 0) };
    } catch (error) {
      this.wrapDbError('getTenantUploadUsage', error);
    }
  }

  async saveUploadedFile(params: {
    tenantId: string;
    userId: string;
    purpose: UploadPurpose;
    mimeType: string;
    ext: string;
    originalName: string;
    buffer: Buffer;
  }): Promise<{ ok: true; record: StoredUploadRecord } | { ok: false; error: string }> {
    try {
      const usage = await this.getTenantUploadUsage(params.tenantId);
      if (usage.count >= TENANT_QUOTA_FILES) {
        return { ok: false, error: `Workspace file quota exceeded (max ${TENANT_QUOTA_FILES} files).` };
      }
      if (usage.totalBytes + params.buffer.length > TENANT_QUOTA_BYTES) {
        return { ok: false, error: 'Workspace upload storage quota (100 MB) exceeded.' };
      }

      const id = `upl-${crypto.randomUUID()}`;
      const stored = objectStorage.putObject({
        tenantId: params.tenantId,
        uploadId: id,
        ext: params.ext,
        buffer: params.buffer,
      });
      const createdAt = new Date().toISOString();
      await this.db.insert(schema.uploads).values({
        id,
        tenantId: params.tenantId,
        uploadedByUserId: params.userId,
        purpose: params.purpose,
        mimeType: params.mimeType,
        originalName: params.originalName,
        storageKey: stored.storageKey,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        encrypted: stored.encrypted,
        retentionUntil: stored.retentionUntil,
        createdAt,
      });
      return {
        ok: true,
        record: {
          id,
          tenantId: params.tenantId,
          uploadedByUserId: params.userId,
          purpose: params.purpose,
          mimeType: params.mimeType,
          originalName: params.originalName,
          diskFileName: path.basename(stored.storageKey),
          storageKey: stored.storageKey,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
          encrypted: stored.encrypted,
          retentionUntil: stored.retentionUntil,
          createdAt,
        },
      };
    } catch (error) {
      this.wrapDbError('saveUploadedFile', error);
    }
  }

  async findUploadById(uploadId: string): Promise<StoredUploadRecord | undefined> {
    try {
      const rows = await this.db
        .select()
        .from(schema.uploads)
        .where(eq(schema.uploads.id, uploadId));
      return rows[0] ? mapDbUploadRow(rows[0]) : undefined;
    } catch (error) {
      this.wrapDbError('findUploadById', error);
    }
  }

  async getUploadForTenant(
    uploadId: string,
    tenantId: string
  ): Promise<{ record: StoredUploadRecord; buffer: Buffer } | null> {
    const rec = await this.findUploadById(uploadId);
    if (!rec || rec.tenantId !== tenantId) return null;
    const buffer = objectStorage.getObject({
      storageKey: rec.storageKey || rec.diskFileName,
      encrypted: rec.encrypted,
      expectedSha256: rec.sha256,
      legacyFallbackName: rec.diskFileName,
    });
    if (!buffer) return null;
    return { record: rec, buffer };
  }

  async getUploadBySignedUrl(
    uploadId: string,
    expRaw: string,
    sigRaw: string
  ): Promise<
    | { ok: true; record: StoredUploadRecord; buffer: Buffer }
    | { ok: false; status: number; error: string }
  > {
    const rec = await this.findUploadById(uploadId);
    if (!rec) return { ok: false, status: 404, error: 'File not found.' };
    const check = objectStorage.verifySignedDownload({
      uploadId,
      tenantId: rec.tenantId,
      expRaw,
      sigRaw,
    });
    if (!check.ok) return { ok: false, status: 403, error: check.error };
    const buffer = objectStorage.getObject({
      storageKey: rec.storageKey || rec.diskFileName,
      encrypted: rec.encrypted,
      expectedSha256: rec.sha256,
      legacyFallbackName: rec.diskFileName,
    });
    if (!buffer) return { ok: false, status: 404, error: 'File object not found.' };
    return { ok: true, record: rec, buffer };
  }

  async createSignedUploadUrl(
    uploadId: string,
    tenantId: string,
    ttlSeconds?: number
  ): Promise<{ url: string; expiresAt: string; exp: number } | null> {
    const rec = await this.findUploadById(uploadId);
    if (!rec || rec.tenantId !== tenantId) return null;
    return objectStorage.signDownloadUrl({ uploadId, tenantId, ttlSeconds });
  }

  async validateUploadReference(
    url: unknown,
    tenantId: string,
    expectedPurpose: UploadPurpose
  ): Promise<string | undefined> {
    if (typeof url !== 'string' || !url.trim()) return undefined;
    const match = UPLOAD_REF_REGEX.exec(url.trim());
    if (!match) return undefined;
    const uploadId = match[1]!;
    const rec = await this.findUploadById(uploadId);
    if (!rec || rec.tenantId !== tenantId || rec.purpose !== expectedPurpose) {
      return undefined;
    }
    return `/api/uploads/${uploadId}`;
  }

  async cleanupOrphanedUploads(tenantId: string, maxAgeMs = 24 * 3600 * 1000): Promise<number> {
    const ws = await this.getTenantWorkspace(tenantId);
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

    const rows = await this.db
      .select()
      .from(schema.uploads)
      .where(eq(schema.uploads.tenantId, tenantId));
    const now = Date.now();
    let removed = 0;
    for (const row of rows) {
      if (referenced.has(row.id)) continue;
      const retentionExpired = row.retentionUntil ? Date.parse(row.retentionUntil) < now : false;
      if (!retentionExpired && now - Date.parse(row.createdAt) < maxAgeMs) continue;
      objectStorage.deleteObject(row.storageKey, path.basename(row.storageKey));
      await this.db.delete(schema.uploads).where(eq(schema.uploads.id, row.id));
      removed += 1;
    }
    return removed;
  }

  async listUploadsForTenant(tenantId: string): Promise<StoredUploadRecord[]> {
    try {
      const rows = await this.db
        .select()
        .from(schema.uploads)
        .where(eq(schema.uploads.tenantId, tenantId));
      return rows.map(mapDbUploadRow);
    } catch (error) {
      this.wrapDbError('listUploadsForTenant', error);
    }
  }

  async addDeletionRequest(
    tenantId: string,
    reqInput: Omit<DataDeletionRequest, 'id' | 'reference' | 'createdAt'>
  ): Promise<DataDeletionRequest | null> {
    try {
      const tenantRows = await this.db
        .select()
        .from(schema.tenants)
        .where(eq(schema.tenants.id, tenantId));
      if (!tenantRows[0]) return null;
      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(schema.deletionRequests);
      const created: DataDeletionRequest = {
        ...reqInput,
        id: `del-${crypto.randomUUID()}`,
        reference: `DEL-${String((Number(count) || 0) + 1).padStart(4, '0')}`,
        createdAt: new Date().toISOString(),
      };
      await this.db.insert(schema.deletionRequests).values({
        id: created.id,
        tenantId,
        reference: created.reference,
        requestedByUserId: created.requestedByUserId,
        requestedByName: created.requestedByName,
        requestedByEmail: created.requestedByEmail,
        scope: created.scope,
        targetLabel: created.targetLabel,
        reason: created.reason,
        companyName: tenantRows[0].companyName,
        status: created.status,
        createdAt: created.createdAt,
      });

      const ioEmail = (process.env.INFORMATION_OFFICER_EMAIL || 'info@ngomanewealth.co.za').trim();
      if (mailer.isConfigured() && ioEmail) {
        void mailer.sendMail({
          to: ioEmail,
          subject: `[CentricLabs POPIA] Deletion Request ${created.reference} (${created.status})`,
          text: `Reference: ${created.reference}\nTenant: ${tenantRows[0].companyName} (${tenantId})\nScope: ${created.scope}\nTarget: ${created.targetLabel}\nRequested By: ${created.requestedByName} (${created.requestedByEmail})\nStatus: ${created.status}\nReason: ${created.reason}\nTimestamp: ${created.createdAt}`,
        });
      }
      return created;
    } catch (error) {
      this.wrapDbError('addDeletionRequest', error);
    }
  }

  async anonymizeOrDeleteCustomerRecord(
    tenantId: string,
    customerId: string
  ): Promise<{ ok: boolean; retainedFinancialDocCount: number }> {
    const res = await this.runTenantTransaction(tenantId, (ws) => {
      if (!ws.customers.some((c) => c.id === customerId)) {
        return { ok: false, retainedFinancialDocCount: 0 };
      }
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
      return { ok: true, retainedFinancialDocCount };
    });
    return res ?? { ok: false, retainedFinancialDocCount: 0 };
  }

  async deleteUserAccountById(
    userId: string,
    tenantId: string
  ): Promise<{ ok: boolean; workspaceDeleted?: boolean; error?: string }> {
    try {
      const tenantUsers = await this.listTenantUsers(tenantId);
      const target = tenantUsers.find((u) => u.id === userId);
      if (!target) return { ok: false, error: 'User account not found.' };

      if (tenantUsers.length === 1) {
        await this.deleteTenantWorkspace(tenantId);
        return { ok: true, workspaceDeleted: true };
      }

      const remainingOwners = tenantUsers.filter(
        (u) => u.id !== userId && u.role === 'owner' && u.active
      );
      if (target.role === 'owner' && remainingOwners.length === 0) {
        return {
          ok: false,
          error:
            'Assign another active Owner before deleting your account, or choose "Erase Entire Workspace".',
        };
      }

      const targetEmail = target.email.toLowerCase();
      await this.db.transaction(async (tx) => {
        const staffRows = await tx
          .select()
          .from(schema.staffMembers)
          .where(and(eq(schema.staffMembers.tenantId, tenantId), eq(schema.staffMembers.email, targetEmail)));
        const staffIds = staffRows.map((s) => s.id);
        for (const sid of staffIds) {
          const docs = await tx
            .select()
            .from(schema.hrDocs)
            .where(and(eq(schema.hrDocs.tenantId, tenantId), eq(schema.hrDocs.staffId, sid)));
          for (const doc of docs) {
            const m = doc.fileDataUrl ? UPLOAD_REF_REGEX.exec(doc.fileDataUrl) : null;
            if (m?.[1]) {
              const upl = await tx.select().from(schema.uploads).where(eq(schema.uploads.id, m[1]));
              if (upl[0]) {
                objectStorage.deleteObject(upl[0].storageKey, path.basename(upl[0].storageKey));
                await tx.delete(schema.uploads).where(eq(schema.uploads.id, upl[0].id));
              }
            }
          }
          await tx.delete(schema.staffMembers).where(eq(schema.staffMembers.id, sid));
        }
        await tx.delete(schema.users).where(eq(schema.users.id, userId));
      });
      return { ok: true, workspaceDeleted: false };
    } catch (error) {
      this.wrapDbError('deleteUserAccountById', error);
    }
  }

  async deleteTenantWorkspace(tenantId: string): Promise<boolean> {
    try {
      const uploads = await this.listUploadsForTenant(tenantId);
      for (const upl of uploads) {
        objectStorage.deleteObject(upl.storageKey || upl.diskFileName, upl.diskFileName);
      }
      const deleted = await this.db
        .delete(schema.tenants)
        .where(eq(schema.tenants.id, tenantId))
        .returning({ id: schema.tenants.id });
      return deleted.length > 0;
    } catch (error) {
      this.wrapDbError('deleteTenantWorkspace', error);
    }
  }

  async getIdempotentResponse(
    tenantId: string,
    method: string,
    reqPath: string,
    key: string
  ): Promise<IdempotencyRecord | null> {
    try {
      const compositeKey = `${tenantId}:${method}:${reqPath}:${key}`;
      const rows = await this.db
        .select()
        .from(schema.idempotencyKeys)
        .where(eq(schema.idempotencyKeys.compositeKey, compositeKey));
      const rec = rows[0];
      if (!rec) return null;
      if (Date.now() - rec.createdAtMs > 24 * 3600 * 1000) {
        await this.db.delete(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.compositeKey, compositeKey));
        return null;
      }
      return {
        key: rec.key,
        tenantId: rec.tenantId,
        method: rec.method,
        path: rec.path,
        statusCode: rec.statusCode,
        body: rec.bodyJson,
        createdAt: rec.createdAtMs,
      };
    } catch (error) {
      this.wrapDbError('getIdempotentResponse', error);
    }
  }

  async saveIdempotentResponse(
    tenantId: string,
    method: string,
    reqPath: string,
    key: string,
    statusCode: number,
    body: unknown
  ): Promise<void> {
    try {
      const compositeKey = `${tenantId}:${method}:${reqPath}:${key}`;
      await this.db
        .insert(schema.idempotencyKeys)
        .values({
          compositeKey,
          tenantId,
          key,
          method,
          path: reqPath,
          statusCode,
          bodyJson: body,
          createdAtMs: Date.now(),
        })
        .onConflictDoUpdate({
          target: schema.idempotencyKeys.compositeKey,
          set: {
            statusCode,
            bodyJson: body,
            createdAtMs: Date.now(),
          },
        });
    } catch (error) {
      this.wrapDbError('saveIdempotentResponse', error);
    }
  }

  async createPasswordResetToken(userId: string): Promise<string> {
    try {
      const rawToken = crypto.randomBytes(32).toString('base64url');
      await this.db.insert(schema.oneTimeTokens).values({
        tokenHash: hashOneTimeToken(rawToken),
        tokenType: 'reset',
        userId,
        expiresAtMs: Date.now() + 60 * 60 * 1000,
      });
      return rawToken;
    } catch (error) {
      this.wrapDbError('createPasswordResetToken', error);
    }
  }

  async consumePasswordResetToken(rawToken: string): Promise<StoredUserRecord | null> {
    try {
      const tokenHash = hashOneTimeToken(rawToken);
      const deleted = await this.db
        .delete(schema.oneTimeTokens)
        .where(and(eq(schema.oneTimeTokens.tokenHash, tokenHash), eq(schema.oneTimeTokens.tokenType, 'reset')))
        .returning();
      const rec = deleted[0];
      if (!rec || rec.expiresAtMs < Date.now()) return null;
      return (await this.findUserById(rec.userId)) ?? null;
    } catch (error) {
      this.wrapDbError('consumePasswordResetToken', error);
    }
  }

  async createEmailVerificationToken(userId: string): Promise<string> {
    try {
      const rawToken = crypto.randomBytes(32).toString('base64url');
      await this.db.insert(schema.oneTimeTokens).values({
        tokenHash: hashOneTimeToken(rawToken),
        tokenType: 'verify',
        userId,
        expiresAtMs: Date.now() + 24 * 60 * 60 * 1000,
      });
      return rawToken;
    } catch (error) {
      this.wrapDbError('createEmailVerificationToken', error);
    }
  }

  async consumeEmailVerificationToken(rawToken: string): Promise<StoredUserRecord | null> {
    try {
      const tokenHash = hashOneTimeToken(rawToken);
      const deleted = await this.db
        .delete(schema.oneTimeTokens)
        .where(and(eq(schema.oneTimeTokens.tokenHash, tokenHash), eq(schema.oneTimeTokens.tokenType, 'verify')))
        .returning();
      const rec = deleted[0];
      if (!rec || rec.expiresAtMs < Date.now()) return null;
      return await this.updateUserRecord(rec.userId, (u) => ({ ...u, emailVerified: true }));
    } catch (error) {
      this.wrapDbError('consumeEmailVerificationToken', error);
    }
  }

  async rotateEncryptionKeys(targetTenantId?: string): Promise<RotateEncryptionResult> {
    const encStatus = getEncryptionStatus();
    if (!encStatus.enabled || !encStatus.activeKeyId) {
      return { ok: false, error: 'Encryption at rest is not configured (set DATA_ENCRYPTION_KEY).' };
    }
    try {
      let rotatedFieldsCount = 0;
      let rotatedUploadsCount = 0;
      await this.db.transaction(async (tx) => {
        const tenantRows = targetTenantId
          ? await tx.select().from(schema.tenants).where(eq(schema.tenants.id, targetTenantId))
          : await tx.select().from(schema.tenants);

        for (const tr of tenantRows) {
          const settings = { ...tr.settingsJson };
          if (settings.accountNumber && needsSensitiveValueRotation(settings.accountNumber)) {
            settings.accountNumber = encryptSensitiveValue(decryptSensitiveValue(settings.accountNumber));
            await tx
              .update(schema.tenants)
              .set({ settingsJson: settings, updatedAt: new Date() })
              .where(eq(schema.tenants.id, tr.id));
            rotatedFieldsCount += 1;
          }
        }

        const userRows = targetTenantId
          ? await tx.select().from(schema.users).where(eq(schema.users.tenantId, targetTenantId))
          : await tx.select().from(schema.users);
        for (const ur of userRows) {
          let changed = false;
          let nextSecret = ur.mfaSecretEnc;
          let nextPending = ur.mfaPendingSecretEnc;
          if (nextSecret && needsSensitiveValueRotation(nextSecret)) {
            nextSecret = encryptSensitiveValue(decryptSensitiveValue(nextSecret));
            rotatedFieldsCount += 1;
            changed = true;
          }
          if (nextPending && needsSensitiveValueRotation(nextPending)) {
            nextPending = encryptSensitiveValue(decryptSensitiveValue(nextPending));
            rotatedFieldsCount += 1;
            changed = true;
          }
          if (changed) {
            await tx
              .update(schema.users)
              .set({ mfaSecretEnc: nextSecret, mfaPendingSecretEnc: nextPending, updatedAt: new Date() })
              .where(eq(schema.users.id, ur.id));
          }
        }
      });

      const uplRows = targetTenantId
        ? await this.db.select().from(schema.uploads).where(eq(schema.uploads.tenantId, targetTenantId))
        : await this.db.select().from(schema.uploads);
      for (const rec of uplRows) {
        const rotated = objectStorage.reEncryptObject({
          storageKey: rec.storageKey,
          encrypted: rec.encrypted,
          expectedSha256: rec.sha256 ?? undefined,
        });
        if (rotated.updated) {
          await this.db
            .update(schema.uploads)
            .set({ encrypted: rotated.encrypted, sha256: rotated.sha256 })
            .where(eq(schema.uploads.id, rec.id));
          rotatedUploadsCount += 1;
        }
      }

      return {
        ok: true,
        keyId: encStatus.activeKeyId,
        rotatedFieldsCount,
        rotatedUploadsCount,
      };
    } catch (error) {
      this.wrapDbError('rotateEncryptionKeys', error);
    }
  }

  async exportSnapshotForBackup(): Promise<DatabaseSchema> {
    try {
      const [userRows, tenantRows, uploadRows, sessRows, delRows, idemRows, tokRows] =
        await Promise.all([
          this.db.select().from(schema.users),
          this.db.select().from(schema.tenants),
          this.db.select().from(schema.uploads),
          this.db.select().from(schema.sessions),
          this.db.select().from(schema.deletionRequests),
          this.db.select().from(schema.idempotencyKeys),
          this.db.select().from(schema.oneTimeTokens),
        ]);

      const tenantsMap: Record<string, TenantWorkspace> = {};
      for (const tr of tenantRows) {
        const ws = await readTenantWorkspaceInTx(this.db, tr.id);
        if (ws) tenantsMap[tr.id] = ws;
      }

      const uploadsMap: Record<string, StoredUploadRecord> = {};
      for (const u of uploadRows) uploadsMap[u.id] = mapDbUploadRow(u);

      const sessionsMap: Record<string, SessionRecord> = {};
      for (const s of sessRows) {
        sessionsMap[s.id] = {
          id: s.id,
          userId: s.userId,
          tenantId: s.tenantId,
          createdAt: s.createdAt,
          lastActivityAt: s.lastActivityAt,
          expiresAt: s.expiresAt,
          ip: s.ip,
          userAgent: s.userAgent,
          revokedAt: s.revokedAt ?? undefined,
        };
      }

      const idempotencyMap: Record<string, IdempotencyRecord> = {};
      for (const i of idemRows) {
        idempotencyMap[i.compositeKey] = {
          key: i.key,
          tenantId: i.tenantId,
          method: i.method,
          path: i.path,
          statusCode: i.statusCode,
          body: i.bodyJson,
          createdAt: i.createdAtMs,
        };
      }

      const resetTokens: DatabaseSchema['resetTokens'] = {};
      const verificationTokens: DatabaseSchema['verificationTokens'] = {};
      for (const t of tokRows) {
        const target = t.tokenType === 'verify' ? verificationTokens : resetTokens;
        target[t.tokenHash] = {
          tokenHash: t.tokenHash,
          userId: t.userId,
          expiresAt: t.expiresAtMs,
        };
      }

      return {
        users: userRows.map(mapDbUserRow),
        tenants: tenantsMap,
        uploads: uploadsMap,
        sessions: sessionsMap,
        deletionRequests: delRows.map((d) => ({
          id: d.id,
          tenantId: d.tenantId,
          companyName: d.companyName,
          reference: d.reference,
          requestedByUserId: d.requestedByUserId,
          requestedByName: d.requestedByName,
          requestedByEmail: d.requestedByEmail,
          scope: d.scope as DataDeletionRequest['scope'],
          targetLabel: d.targetLabel,
          reason: d.reason,
          status: d.status as DataDeletionRequest['status'],
          createdAt: d.createdAt,
        })),
        idempotency: idempotencyMap,
        resetTokens,
        verificationTokens,
      };
    } catch (error) {
      this.wrapDbError('exportSnapshotForBackup', error);
    }
  }

  async checkHealth(): Promise<{
    ok: boolean;
    backend: 'postgres' | 'json';
    latencyMs: number;
    error?: string;
  }> {
    const dbHealth = await checkDbHealth();
    const storage = objectStorage.checkHealth();
    if (!dbHealth.ok) {
      return {
        ok: false,
        backend: 'postgres',
        latencyMs: dbHealth.latencyMs,
        error: dbHealth.error,
      };
    }
    if (!storage.ok) {
      return {
        ok: false,
        backend: 'postgres',
        latencyMs: dbHealth.latencyMs,
        error: storage.error,
      };
    }
    return { ok: true, backend: 'postgres', latencyMs: dbHealth.latencyMs };
  }

  async close(): Promise<void> {
    await closeDbPool();
  }
}

export function resolveActiveRepository(): AppRepository {
  if (isPostgresConfigured()) {
    return new PgAppRepository(getDb);
  }
  return jsonAppRepository;
}

export { paginateArray, computeProductValuationCents };
