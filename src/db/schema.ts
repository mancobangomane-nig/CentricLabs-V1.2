import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type {
  BusinessSettings,
  FifoLot,
  GoodsReceivedItem,
  LineItem,
  PurchaseOrderItem,
  DocumentPayment,
  StocktakeItem,
  UserConsentRecord,
} from '../types/index.ts';

export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  companyName: text('company_name').notNull(),
  tradingAs: text('trading_as').notNull().default(''),
  vatRegistered: boolean('vat_registered').notNull().default(false),
  vatNumber: text('vat_number').notNull().default(''),
  regNumber: text('reg_number').notNull().default(''),
  currency: text('currency').notNull().default('ZAR'),
  plan: text('plan').notNull().default('starter'),
  settingsJson: jsonb('settings_json').$type<BusinessSettings>().notNull(),
  lastSynced: text('last_synced').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    uid: text('uid').unique(), // Firebase Auth UID when Google Sign-In is linked
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: text('role').notNull(), // 'owner' | 'staff' | 'accountant'
    title: text('title').notNull().default(''),
    phone: text('phone').notNull().default(''),
    active: boolean('active').notNull().default(true),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    emailVerified: boolean('email_verified').notNull().default(false),
    tokenVersion: integer('token_version').notNull().default(1),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    mfaPendingSecretEnc: text('mfa_pending_secret_enc'),
    mfaSecretEnc: text('mfa_secret_enc'),
    mfaLastStep: integer('mfa_last_step'),
    mfaBackupCodeHashesJson: jsonb('mfa_backup_code_hashes_json').$type<string[]>(),
    consentJson: jsonb('consent_json').$type<UserConsentRecord>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('users_email_unique_idx').on(table.email),
    index('users_tenant_idx').on(table.tenantId),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    createdAt: text('created_at').notNull(),
    lastActivityAt: text('last_activity_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    ip: text('ip').notNull(),
    userAgent: text('user_agent').notNull(),
    revokedAt: text('revoked_at'),
  },
  (table) => [
    index('sessions_user_idx').on(table.userId),
    index('sessions_tenant_idx').on(table.tenantId),
    index('sessions_expires_idx').on(table.expiresAt),
  ]
);

export const locations = pgTable(
  'locations',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    isDefault: boolean('is_default').notNull().default(false),
  },
  (table) => [
    uniqueIndex('locations_tenant_code_idx').on(table.tenantId, table.code),
    index('locations_tenant_idx').on(table.tenantId),
  ]
);

export const products = pgTable(
  'products',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    barcode: text('barcode').notNull().default(''),
    name: text('name').notNull(),
    category: text('category').notNull(),
    priceCents: bigint('price_cents', { mode: 'number' }).notNull().default(0),
    costCents: bigint('cost_cents', { mode: 'number' }).notNull().default(0),
    quantity: doublePrecision('quantity').notNull().default(0),
    lowStockLevel: doublePrecision('low_stock_level').notNull().default(0),
    isService: boolean('is_service').notNull().default(false),
    photoUrl: text('photo_url'),
    version: integer('version').notNull().default(1),
    locationStockJson: jsonb('location_stock_json').$type<Record<string, number>>(),
    fifoLotsJson: jsonb('fifo_lots_json').$type<FifoLot[]>(),
  },
  (table) => [
    uniqueIndex('products_tenant_sku_idx').on(table.tenantId, table.sku),
    index('products_tenant_name_idx').on(table.tenantId, table.name),
  ]
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    productName: text('product_name').notNull(),
    type: text('type').notNull(), // 'in' | 'out' | 'adjustment' | 'transfer'
    quantityChange: doublePrecision('quantity_change').notNull(),
    reason: text('reason').notNull(),
    date: text('date').notNull(),
    recordedBy: text('recorded_by').notNull(),
    locationId: text('location_id'),
    unitCostCents: bigint('unit_cost_cents', { mode: 'number' }),
    referenceType: text('reference_type'),
    referenceId: text('reference_id'),
    seqOrder: integer('seq_order').notNull().default(0),
  },
  (table) => [
    index('stock_movements_tenant_date_idx').on(table.tenantId, table.date),
    index('stock_movements_product_idx').on(table.tenantId, table.productId),
  ]
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    contactName: text('contact_name'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    vatNumber: text('vat_number'),
    paymentTermsDays: integer('payment_terms_days'),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('suppliers_tenant_idx').on(table.tenantId)]
);

export const purchaseOrders = pgTable(
  'purchase_orders',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    poNumber: text('po_number').notNull(),
    supplierId: text('supplier_id')
      .notNull()
      .references(() => suppliers.id, { onDelete: 'restrict' }),
    supplierName: text('supplier_name').notNull(),
    locationId: text('location_id'),
    orderDate: text('order_date').notNull(),
    expectedDate: text('expected_date'),
    status: text('status').notNull(),
    itemsJson: jsonb('items_json').$type<PurchaseOrderItem[]>().notNull(),
    notes: text('notes'),
    createdBy: text('created_by').notNull(),
  },
  (table) => [
    uniqueIndex('purchase_orders_tenant_num_idx').on(table.tenantId, table.poNumber),
    index('purchase_orders_tenant_idx').on(table.tenantId),
  ]
);

export const goodsReceivedNotes = pgTable(
  'goods_received_notes',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    grnNumber: text('grn_number').notNull(),
    purchaseOrderId: text('purchase_order_id')
      .notNull()
      .references(() => purchaseOrders.id, { onDelete: 'restrict' }),
    poNumber: text('po_number').notNull(),
    supplierId: text('supplier_id').notNull(),
    supplierName: text('supplier_name').notNull(),
    locationId: text('location_id'),
    receivedDate: text('received_date').notNull(),
    itemsJson: jsonb('items_json').$type<GoodsReceivedItem[]>().notNull(),
    notes: text('notes'),
    receivedBy: text('received_by').notNull(),
  },
  (table) => [
    uniqueIndex('grn_tenant_num_idx').on(table.tenantId, table.grnNumber),
    index('grn_tenant_idx').on(table.tenantId),
  ]
);

export const stocktakes = pgTable(
  'stocktakes',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    number: text('number').notNull(),
    date: text('date').notNull(),
    locationId: text('location_id'),
    status: text('status').notNull(),
    itemsJson: jsonb('items_json').$type<StocktakeItem[]>().notNull(),
    totalVarianceUnits: doublePrecision('total_variance_units').notNull().default(0),
    totalVarianceValueCents: bigint('total_variance_value_cents', { mode: 'number' }).notNull().default(0),
    notes: text('notes'),
    recordedBy: text('recorded_by').notNull(),
    completedBy: text('completed_by'),
    completedAt: text('completed_at'),
  },
  (table) => [
    uniqueIndex('stocktakes_tenant_num_idx').on(table.tenantId, table.number),
    index('stocktakes_tenant_idx').on(table.tenantId),
  ]
);

export const stockAdjustments = pgTable(
  'stock_adjustments',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    productName: text('product_name').notNull(),
    locationId: text('location_id'),
    type: text('type').notNull(),
    delta: doublePrecision('delta').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull(),
    estimatedValueCents: bigint('estimated_value_cents', { mode: 'number' }).notNull().default(0),
    requestedBy: text('requested_by').notNull(),
    requestedAt: text('requested_at').notNull(),
    decidedBy: text('decided_by'),
    decidedAt: text('decided_at'),
    decisionNote: text('decision_note'),
  },
  (table) => [index('stock_adjustments_tenant_status_idx').on(table.tenantId, table.status)]
);

export const customers = pgTable(
  'customers',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    company: text('company').notNull().default(''),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull().default(''),
    address: text('address'),
    vatNumber: text('vat_number'),
    vatRegistered: boolean('vat_registered'),
    notes: text('notes').notNull().default(''),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('customers_tenant_idx').on(table.tenantId),
    index('customers_tenant_name_idx').on(table.tenantId, table.name),
  ]
);

export const documents = pgTable(
  'documents',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    type: text('type').notNull(), // 'quote' | 'invoice' | 'credit_note'
    number: text('number').notNull(),
    customerId: text('customer_id').notNull(),
    customerName: text('customer_name').notNull(),
    customerCompany: text('customer_company').notNull().default(''),
    customerPhone: text('customer_phone').notNull().default(''),
    customerAddress: text('customer_address'),
    customerVatNumber: text('customer_vat_number'),
    customerVatRegistered: boolean('customer_vat_registered'),
    issueDate: text('issue_date').notNull(),
    supplyDate: text('supply_date'),
    dueDate: text('due_date').notNull(),
    itemsJson: jsonb('items_json').$type<LineItem[]>().notNull(),
    vatEnabled: boolean('vat_enabled').notNull().default(true),
    vatTreatment: text('vat_treatment'),
    discountPercent: doublePrecision('discount_percent').notNull().default(0),
    status: text('status').notNull(),
    deliveryStatus: text('delivery_status'),
    locationId: text('location_id'),
    paymentsJson: jsonb('payments_json').$type<DocumentPayment[]>(),
    paymentMethod: text('payment_method'),
    paidAt: text('paid_at'),
    issuedAt: text('issued_at'),
    notes: text('notes'),
    convertedFromQuoteId: text('converted_from_quote_id'),
    voidReason: text('void_reason'),
    voidedAt: text('voided_at'),
    voidedBy: text('voided_by'),
    voidDisposition: text('void_disposition'),
    restockedOnVoid: boolean('restocked_on_void'),
    voidRestockQuantitiesJson: jsonb('void_restock_quantities_json').$type<Record<string, number>>(),
    creditForDocumentId: text('credit_for_document_id'),
    creditForNumber: text('credit_for_number'),
    creditNoteKind: text('credit_note_kind'),
    restockedItems: boolean('restocked_items'),
    refundMethod: text('refund_method'),
    refundDate: text('refund_date'),
    refundReference: text('refund_reference'),
    refundAmountCents: bigint('refund_amount_cents', { mode: 'number' }),
    totalCents: bigint('total_cents', { mode: 'number' }).notNull().default(0),
    paidCents: bigint('paid_cents', { mode: 'number' }).notNull().default(0),
    balanceCents: bigint('balance_cents', { mode: 'number' }).notNull().default(0),
    version: integer('version').notNull().default(1),
    seqOrder: integer('seq_order').notNull().default(0),
  },
  (table) => [
    uniqueIndex('documents_tenant_type_num_idx').on(table.tenantId, table.type, table.number),
    index('documents_tenant_status_due_idx').on(table.tenantId, table.status, table.dueDate),
    index('documents_credit_for_idx').on(table.tenantId, table.creditForDocumentId),
  ]
);

export const expenses = pgTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    category: text('category').notNull(),
    supplier: text('supplier').notNull(),
    description: text('description').notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull().default(0),
    vatAmountCents: bigint('vat_amount_cents', { mode: 'number' }),
    vatTreatment: text('vat_treatment'),
    paid: boolean('paid').notNull().default(false),
    receiptName: text('receipt_name'),
    receiptDataUrl: text('receipt_data_url'),
    approvalStatus: text('approval_status'),
    approvedBy: text('approved_by'),
    approvedAt: text('approved_at'),
    declinedReason: text('declined_reason'),
  },
  (table) => [index('expenses_tenant_date_idx').on(table.tenantId, table.date)]
);

export const staffMembers = pgTable(
  'staff_members',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role').notNull(),
    phone: text('phone').notNull().default(''),
    email: text('email').notNull(),
    startDate: text('start_date').notNull(),
    leaveBalance: doublePrecision('leave_balance').notNull().default(15),
    sickLeaveUsed: doublePrecision('sick_leave_used'),
    familyLeaveUsed: doublePrecision('family_leave_used'),
    clockedIn: boolean('clocked_in').notNull().default(false),
    clockInTime: text('clock_in_time'),
    hoursWorkedToday: doublePrecision('hours_worked_today').notNull().default(0),
    hoursWorkedWeek: doublePrecision('hours_worked_week'),
    probationEndDate: text('probation_end_date'),
    contractRenewalDate: text('contract_renewal_date'),
  },
  (table) => [index('staff_members_tenant_idx').on(table.tenantId)]
);

export const timeEntries = pgTable(
  'time_entries',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    staffId: text('staff_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    clockIn: text('clock_in').notNull(),
    clockOut: text('clock_out'),
    durationHours: doublePrecision('duration_hours'),
  },
  (table) => [index('time_entries_tenant_staff_idx').on(table.tenantId, table.staffId)]
);

export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    staffId: text('staff_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    staffName: text('staff_name').notNull(),
    type: text('type').notNull(),
    startDate: text('start_date').notNull(),
    endDate: text('end_date').notNull(),
    days: doublePrecision('days').notNull(),
    reason: text('reason').notNull(),
    status: text('status').notNull(),
  },
  (table) => [index('leave_requests_tenant_idx').on(table.tenantId)]
);

export const hrDocs = pgTable(
  'hr_docs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    staffId: text('staff_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    staffName: text('staff_name').notNull(),
    docType: text('doc_type').notNull(),
    fileName: text('file_name').notNull(),
    uploadedAt: text('uploaded_at').notNull(),
    fileSize: text('file_size').notNull(),
    fileDataUrl: text('file_data_url'),
  },
  (table) => [index('hr_docs_tenant_idx').on(table.tenantId)]
);

export const hrReminders = pgTable(
  'hr_reminders',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    staffId: text('staff_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    staffName: text('staff_name').notNull(),
    title: text('title').notNull(),
    dueDate: text('due_date').notNull(),
    type: text('type').notNull(),
    completed: boolean('completed').notNull().default(false),
  },
  (table) => [index('hr_reminders_tenant_idx').on(table.tenantId)]
);

export const emailMessages = pgTable(
  'email_messages',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    customerId: text('customer_id').notNull(),
    toEmail: text('to_email').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    direction: text('direction').notNull(),
    timestamp: text('timestamp').notNull(),
    templateTag: text('template_tag'),
    attachmentLabel: text('attachment_label'),
    status: text('status'),
    providerError: text('provider_error'),
    sentBy: text('sent_by'),
    seqOrder: integer('seq_order').notNull().default(0),
  },
  (table) => [index('email_messages_tenant_idx').on(table.tenantId)]
);

export const uploads = pgTable(
  'uploads',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    uploadedByUserId: text('uploaded_by_user_id').notNull(),
    purpose: text('purpose').notNull(),
    mimeType: text('mime_type').notNull(),
    originalName: text('original_name').notNull(),
    storageKey: text('storage_key').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256'),
    encrypted: boolean('encrypted').notNull().default(false),
    retentionUntil: text('retention_until'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('uploads_tenant_idx').on(table.tenantId)]
);

export const deletionRequests = pgTable(
  'deletion_requests',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(), // Intentionally no CASCADE so POPIA deletion log survives workspace erasure
    reference: text('reference').notNull(),
    requestedByUserId: text('requested_by_user_id').notNull(),
    requestedByName: text('requested_by_name').notNull(),
    requestedByEmail: text('requested_by_email').notNull(),
    scope: text('scope').notNull(),
    targetLabel: text('target_label').notNull(),
    reason: text('reason').notNull(),
    companyName: text('company_name').notNull().default(''),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('deletion_requests_tenant_idx').on(table.tenantId)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    timestamp: text('timestamp').notNull(),
    actorUserId: text('actor_user_id'),
    actorEmail: text('actor_email'),
    actorName: text('actor_name'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    details: text('details'),
    ip: text('ip'),
    integrityHash: text('integrity_hash'),
  },
  (table) => [
    index('audit_logs_tenant_ts_idx').on(table.tenantId, table.timestamp),
    index('audit_logs_tenant_action_idx').on(table.tenantId, table.action),
  ]
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    compositeKey: text('composite_key').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    statusCode: integer('status_code').notNull(),
    bodyJson: jsonb('body_json').$type<unknown>().notNull(),
    createdAtMs: bigint('created_at_ms', { mode: 'number' }).notNull(),
  },
  (table) => [index('idempotency_tenant_idx').on(table.tenantId)]
);

export const oneTimeTokens = pgTable(
  'one_time_tokens',
  {
    tokenHash: text('token_hash').primaryKey(),
    tokenType: text('token_type').notNull(), // 'reset' | 'verify'
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAtMs: bigint('expires_at_ms', { mode: 'number' }).notNull(),
  },
  (table) => [index('one_time_tokens_user_idx').on(table.userId)]
);

// Drizzle relational definitions
export const tenantsRelations = relations(tenants, ({ many }) => ({
  users: many(users),
  sessions: many(sessions),
  locations: many(locations),
  products: many(products),
  stockMovements: many(stockMovements),
  suppliers: many(suppliers),
  purchaseOrders: many(purchaseOrders),
  goodsReceivedNotes: many(goodsReceivedNotes),
  stocktakes: many(stocktakes),
  stockAdjustments: many(stockAdjustments),
  customers: many(customers),
  documents: many(documents),
  expenses: many(expenses),
  staffMembers: many(staffMembers),
  uploads: many(uploads),
  auditLogs: many(auditLogs),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  tenant: one(tenants, { fields: [users.tenantId], references: [tenants.id] }),
  sessions: many(sessions),
  tokens: many(oneTimeTokens),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  tenant: one(tenants, { fields: [products.tenantId], references: [tenants.id] }),
  movements: many(stockMovements),
}));

export const documentsRelations = relations(documents, ({ one }) => ({
  tenant: one(tenants, { fields: [documents.tenantId], references: [tenants.id] }),
}));

export const staffMembersRelations = relations(staffMembers, ({ one, many }) => ({
  tenant: one(tenants, { fields: [staffMembers.tenantId], references: [tenants.id] }),
  timeEntries: many(timeEntries),
  leaveRequests: many(leaveRequests),
  hrDocs: many(hrDocs),
  hrReminders: many(hrReminders),
}));
