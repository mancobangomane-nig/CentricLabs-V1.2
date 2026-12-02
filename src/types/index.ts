export type UserRole = 'owner' | 'staff' | 'accountant';

export type PageId =
  | 'dashboard'
  | 'quotes-invoices'
  | 'customers'
  | 'stock'
  | 'expenses'
  | 'staff-leave'
  | 'hr-lite'
  | 'reports'
  | 'email'
  | 'settings'
  | 'privacy';

export interface UserConsentRecord {
  acceptedTermsAt: string;
  acceptedPrivacyAt: string;
  policyVersion: string;
  marketingOptIn: boolean;
  ip?: string;
  userAgent?: string;
}

export interface AuthUser {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  role: UserRole;
  title: string;
  phone: string;
  mustChangePassword?: boolean;
  emailVerified?: boolean;
  mfaEnabled?: boolean;
  mfaBackupCodesRemaining?: number;
  needsPolicyReconsent?: boolean;
  consent?: UserConsentRecord;
}

export interface ActiveSessionInfo {
  id: string;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  ip: string;
  userAgent: string;
  isCurrent: boolean;
}

export type StockValuationMethod = 'weighted_average' | 'fifo';

export interface InventoryLocation {
  id: string;
  code: string;
  name: string;
  address?: string;
  isDefault?: boolean;
}

export interface FifoLot {
  id: string;
  date: string;
  reference: string;
  quantityRemaining: number;
  unitCost: number;
  locationId?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  category: string;
  price: number;
  cost: number;
  quantity: number;
  lowStockLevel: number;
  isService?: boolean;
  photoUrl?: string;
  version?: number;
  locationStock?: Record<string, number>;
  fifoLots?: FifoLot[];
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'adjustment' | 'transfer';
  quantityChange: number;
  reason: string;
  date: string;
  recordedBy: string;
  locationId?: string;
  unitCost?: number;
  referenceType?: string;
  referenceId?: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  vatNumber?: string;
  paymentTermsDays?: number;
  notes?: string;
  active: boolean;
  createdAt: string;
}

export interface PurchaseOrderItem {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  quantityOrdered: number;
  quantityReceived: number;
  unitCost: number;
}

export type PurchaseOrderStatus = 'Draft' | 'Ordered' | 'Partially Received' | 'Received' | 'Cancelled';

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  locationId?: string;
  orderDate: string;
  expectedDate?: string;
  status: PurchaseOrderStatus;
  items: PurchaseOrderItem[];
  notes?: string;
  createdBy: string;
}

export interface GoodsReceivedItem {
  poItemId: string;
  productId: string;
  productName: string;
  quantityReceived: number;
  unitCost: number;
}

export interface GoodsReceivedNote {
  id: string;
  grnNumber: string;
  purchaseOrderId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  locationId?: string;
  receivedDate: string;
  items: GoodsReceivedItem[];
  notes?: string;
  receivedBy: string;
}

export interface StocktakeItem {
  productId: string;
  sku: string;
  productName: string;
  expectedQty: number;
  countedQty: number;
  varianceQty: number;
  unitCost: number;
  varianceValue: number;
}

export interface Stocktake {
  id: string;
  number: string;
  date: string;
  locationId?: string;
  status: 'Draft' | 'Completed';
  items: StocktakeItem[];
  totalVarianceUnits: number;
  totalVarianceValue: number;
  notes?: string;
  recordedBy: string;
  completedBy?: string;
  completedAt?: string;
}

export interface StockAdjustmentRequest {
  id: string;
  productId: string;
  productName: string;
  locationId?: string;
  type: 'in' | 'out' | 'adjustment';
  delta: number;
  reason: string;
  status: 'Pending Approval' | 'Approved' | 'Declined';
  estimatedValue: number;
  requestedBy: string;
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface Customer {
  id: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  address?: string;
  vatNumber?: string;
  vatRegistered?: boolean;
  notes: string;
  createdAt: string;
}

export type VatTreatment = 'standard' | 'zero_rated' | 'exempt' | 'non_vatable';

export interface LineItem {
  id: string;
  productId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  discountPercent?: number;
  vatTreatment?: VatTreatment;
  sourceLineId?: string;
  restockQty?: number;
}

export type DocumentType = 'quote' | 'invoice' | 'credit_note';
export type DocumentStatus =
  | 'Draft'
  | 'Sent'
  | 'Partially Paid'
  | 'Paid'
  | 'Overdue'
  | 'Expired'
  | 'Voided'
  | 'Converted';
export type PaymentMethod = 'Cash' | 'EFT' | 'Card' | 'SnapScan' | 'Yoco' | 'PayFast';
export type DeliveryStatus = 'Not Sent' | 'Sent' | 'Delivered' | 'Returned' | 'Partially Returned';
export type VoidDisposition =
  | 'cancelled'
  | 'goods_returned'
  | 'not_dispatched'
  | 'partial_returned'
  | 'refund_issued'
  | 'credit_note_issued';

export interface DocumentPayment {
  id: string;
  amount: number;
  method: PaymentMethod;
  date: string;
  reference?: string;
  recordedBy: string;
  reversed?: boolean;
  reversedAt?: string;
  reversedBy?: string;
  reversalReason?: string;
  isRefund?: boolean;
  refundedPaymentId?: string;
}

export interface QuoteInvoice {
  id: string;
  type: DocumentType;
  number: string; // QUO-001, INV-001, CN-001
  customerId: string;
  customerName: string;
  customerCompany: string;
  customerPhone: string;
  customerAddress?: string;
  customerVatNumber?: string;
  customerVatRegistered?: boolean;
  issueDate: string; // YYYY-MM-DD (SAST)
  supplyDate?: string; // YYYY-MM-DD (SAST) time of supply
  dueDate: string; // YYYY-MM-DD (SAST)
  items: LineItem[];
  vatEnabled: boolean; // true if VAT applies on document
  vatTreatment?: VatTreatment;
  discountPercent: number;
  status: DocumentStatus;
  deliveryStatus?: DeliveryStatus;
  locationId?: string;
  payments?: DocumentPayment[];
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  issuedAt?: string;
  notes?: string;
  convertedFromQuoteId?: string;
  voidReason?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidDisposition?: VoidDisposition;
  restockedOnVoid?: boolean;
  voidRestockQuantities?: Record<string, number>;
  creditForDocumentId?: string;
  creditForNumber?: string;
  creditNoteKind?: 'full' | 'partial' | 'line_item';
  restockedItems?: boolean;
  refundMethod?: PaymentMethod;
  refundDate?: string;
  refundReference?: string;
  refundAmount?: number;
  version?: number;
}

export type ExpenseCategory = 'Rent' | 'Stock' | 'Fuel' | 'Data' | 'Salaries' | 'Marketing';
export type ExpenseApprovalStatus = 'Pending' | 'Approved' | 'Declined';

export interface Expense {
  id: string;
  date: string;
  category: ExpenseCategory;
  supplier: string;
  description: string;
  amount: number; // Total amount incl. any VAT
  vatAmount?: number; // Input VAT claimable (optional)
  vatTreatment?: VatTreatment;
  paid: boolean;
  receiptName?: string;
  receiptDataUrl?: string;
  approvalStatus?: ExpenseApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  declinedReason?: string;
}

export type LeaveType = 'Annual' | 'Sick' | 'Family Responsibility';
export type LeaveStatus = 'Pending' | 'Approved' | 'Declined';

export interface TimeEntry {
  id: string;
  staffId: string;
  date: string; // YYYY-MM-DD (SAST)
  clockIn: string; // ISO timestamp
  clockOut?: string; // ISO timestamp
  durationHours?: number;
}

export interface StaffMember {
  id: string;
  name: string;
  role: string;
  phone: string;
  email: string;
  startDate: string;
  leaveBalance: number;
  sickLeaveUsed?: number;
  familyLeaveUsed?: number;
  clockedIn: boolean;
  clockInTime?: string;
  hoursWorkedToday: number;
  hoursWorkedWeek?: number;
  probationEndDate?: string;
  contractRenewalDate?: string;
}

export interface LeaveRequest {
  id: string;
  staffId: string;
  staffName: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: LeaveStatus;
}

export type HRDocType = 'ID Copy' | 'Employment Contract' | 'Payslip';

export interface HRDocument {
  id: string;
  staffId: string;
  staffName: string;
  docType: HRDocType;
  fileName: string;
  uploadedAt: string;
  fileSize: string;
  fileDataUrl?: string;
}

export interface HRReminder {
  id: string;
  staffId: string;
  staffName: string;
  title: string;
  dueDate: string;
  type: 'Contract Renewal' | 'Probation Review';
  completed: boolean;
}

export interface EmailMessage {
  id: string;
  customerId: string;
  toEmail: string;
  subject: string;
  body: string;
  direction: 'outbound' | 'inbound';
  timestamp: string;
  templateTag?: string;
  attachmentLabel?: string;
  status?: 'queued' | 'sent' | 'failed' | 'logged-only';
  providerError?: string;
  sentBy?: string;
}

export type SubscriptionPlanId = 'starter' | 'growth' | 'pro';

export interface BusinessSettings {
  companyName: string;
  tradingAs: string;
  vatRegistered?: boolean;
  vatNumber: string;
  regNumber: string;
  address: string;
  phone: string;
  email: string;
  vatEnabledByDefault: boolean;
  currency: 'ZAR';
  bankName: string;
  accountName: string;
  accountNumber: string;
  branchCode: string;
  accountType: string;
  logoUrl?: string;
  plan: SubscriptionPlanId;
  invoicePrefix?: string;
  quotePrefix?: string;
  creditNotePrefix?: string;
  nextInvoiceNumber?: number;
  nextQuoteNumber?: number;
  nextCreditNoteNumber?: number;
  nextPoNumber?: number;
  nextGrnNumber?: number;
  nextStocktakeNumber?: number;
  allowBackorder?: boolean;
  valuationMethod?: StockValuationMethod;
  materialAdjustmentThreshold?: number;
  onboardingCompleted?: boolean;
}

export interface TeamAccessUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  mustChangePassword?: boolean;
  emailVerified?: boolean;
  mfaEnabled?: boolean;
}

export interface DataDeletionRequest {
  id: string;
  reference: string;
  requestedByUserId: string;
  requestedByName: string;
  requestedByEmail: string;
  scope: 'my-account' | 'entire-workspace' | 'customer-record';
  targetLabel: string;
  reason: string;
  status: 'Pending Review' | 'Completed';
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorUserId?: string;
  actorEmail?: string;
  actorName?: string;
  action: string;
  entityType: string;
  entityId?: string;
  details?: string;
  ip?: string;
  integrityHash?: string;
}

export type UploadPurpose = 'hr-doc' | 'receipt' | 'product-photo' | 'logo';
