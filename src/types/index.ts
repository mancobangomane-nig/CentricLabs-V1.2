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
  name: string;
  email: string;
  role: UserRole;
  title: string;
  phone: string;
  mustChangePassword?: boolean;
  emailVerified?: boolean;
  needsPolicyReconsent?: boolean;
  consent?: UserConsentRecord;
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
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'adjustment';
  quantityChange: number;
  reason: string;
  date: string;
  recordedBy: string;
}

export interface Customer {
  id: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  address?: string;
  vatNumber?: string;
  notes: string;
  createdAt: string;
}

export interface LineItem {
  id: string;
  productId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  costPrice: number;
  discountPercent?: number;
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

export interface DocumentPayment {
  id: string;
  amount: number;
  method: PaymentMethod;
  date: string;
  reference?: string;
  recordedBy: string;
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
  issueDate: string; // YYYY-MM-DD (SAST)
  dueDate: string; // YYYY-MM-DD (SAST)
  items: LineItem[];
  vatEnabled: boolean; // 15% SA VAT
  discountPercent: number;
  status: DocumentStatus;
  payments?: DocumentPayment[];
  paymentMethod?: PaymentMethod;
  paidAt?: string;
  notes?: string;
  convertedFromQuoteId?: string;
  voidReason?: string;
  voidedAt?: string;
  voidedBy?: string;
  creditForDocumentId?: string;
  creditForNumber?: string;
}

export type ExpenseCategory = 'Rent' | 'Stock' | 'Fuel' | 'Data' | 'Salaries' | 'Marketing';

export interface Expense {
  id: string;
  date: string;
  category: ExpenseCategory;
  supplier: string;
  description: string;
  amount: number; // Total amount incl. any VAT
  vatAmount?: number; // Input VAT claimable (optional)
  paid: boolean;
  receiptName?: string;
  receiptDataUrl?: string;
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
  allowBackorder?: boolean;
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
}

export type UploadPurpose = 'hr-doc' | 'receipt' | 'product-photo' | 'logo';
