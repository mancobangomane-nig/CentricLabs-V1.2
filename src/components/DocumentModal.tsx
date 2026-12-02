import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  FileMinus2,
  Lock,
  Mail,
  Printer,
  RotateCcw,
  Send,
} from 'lucide-react';
import { calcLineTotalsCents, centsToRands, roundHalfUpCents } from '../../shared/money';
import { isValidSAVatNumber } from '../../shared/validators';
import { useApp } from '../context/AppContext';
import {
  DeliveryStatus,
  DocumentPayment,
  PaymentMethod,
  QuoteInvoice,
  VatTreatment,
  VoidDisposition,
} from '../types';
import {
  calcDocumentTotals,
  formatDisplayDate,
  formatZAR,
  getDocumentBalance,
  getInvoiceCreditSummary,
  resolveLineVatTreatment,
} from '../utils/format';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

interface DocumentModalProps {
  doc: QuoteInvoice;
  onClose: () => void;
  onOpenPayment?: (doc: QuoteInvoice) => void;
  onEditDraft?: (doc: QuoteInvoice) => void;
}

export function getLegalDocumentHeading(doc: QuoteInvoice, supplierVatNumber: string, supplierVatRegistered = true): string {
  if (doc.type === 'quote') return 'Quotation';
  if (doc.type === 'credit_note') return 'Credit Note';
  if (
    supplierVatRegistered &&
    doc.vatEnabled &&
    doc.vatTreatment !== 'non_vatable' &&
    isValidSAVatNumber(supplierVatNumber)
  ) {
    return 'Tax Invoice';
  }
  return 'Invoice';
}

const VOID_OPTIONS: Array<{ id: VoidDisposition; label: string; hint: string; restoresStock: boolean }> = [
  {
    id: 'cancelled',
    label: 'Order Cancelled (No Stock Restoration)',
    hint: 'Marks document Voided without automatically returning stock.',
    restoresStock: false,
  },
  {
    id: 'not_dispatched',
    label: 'Goods Not Dispatched (Restore All Unreturned Stock)',
    hint: 'Goods never left warehouse — returns remaining units back to inventory.',
    restoresStock: true,
  },
  {
    id: 'goods_returned',
    label: 'Full Goods Returned (Restore All Unreturned Stock)',
    hint: 'Customer returned all uncredited items in good condition.',
    restoresStock: true,
  },
  {
    id: 'partial_returned',
    label: 'Partial Goods Returned (Specify Line Quantities)',
    hint: 'Select exact quantities per line item to restore to inventory.',
    restoresStock: true,
  },
  {
    id: 'refund_issued',
    label: 'Refund Issued (Void Without Auto-Restock)',
    hint: 'Reconciles against a refund without touching inventory.',
    restoresStock: false,
  },
  {
    id: 'credit_note_issued',
    label: 'Closed via Existing Credit Note',
    hint: 'Allowed only when an active Credit Note is already linked.',
    restoresStock: false,
  },
];

function vatShortBadge(vt: VatTreatment): string {
  switch (vt) {
    case 'standard':
      return '15%';
    case 'zero_rated':
      return '0% Zero';
    case 'exempt':
      return 'Exempt';
    default:
      return 'Non-VAT';
  }
}

export function DocumentModal({ doc, onClose, onOpenPayment, onEditDraft }: DocumentModalProps) {
  const {
    documents,
    settings,
    customers,
    canWrite,
    isOwner,
    sendDocument,
    updateDocumentDelivery,
    convertQuoteToInvoice,
    voidDocument,
    reversePayment,
    createCreditNote,
    setActivePage,
    downloadProtectedFile,
  } = useApp();

  const [busy, setBusy] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [actionError, setActionError] = useState('');
  const [voidDialogOpen, setVoidDialogOpen] = useState(false);
  const [confirmConvertExpired, setConfirmConvertExpired] = useState(false);
  const [creditDialogOpen, setCreditDialogOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState<DocumentPayment | null>(null);

  const supplierVatRegistered = settings.vatRegistered !== false;
  const totals = calcDocumentTotals(doc);
  const balance = getDocumentBalance(doc, documents);
  const creditSummary = useMemo(() => getInvoiceCreditSummary(doc, documents), [doc, documents]);
  const linkedCreditNotes = useMemo(
    () => documents.filter((d) => d.type === 'credit_note' && d.creditForDocumentId === doc.id && d.status !== 'Voided'),
    [documents, doc.id]
  );

  const customer = customers.find((c) => c.id === doc.customerId);
  const heading = getLegalDocumentHeading(doc, settings.vatNumber, supplierVatRegistered);
  const isTaxDoc = heading === 'Tax Invoice';
  const canTakePayment =
    doc.type === 'invoice' && ['Sent', 'Overdue', 'Partially Paid'].includes(doc.status) && balance.balanceDue > 0;
  const remainingCreditableRands = centsToRands(Math.max(0, totals.totalCents - creditSummary.creditedTotalCents));

  useEffect(() => {
    const cleanupPrint = () => {
      document.body.classList.remove('has-print-area');
    };
    window.addEventListener('afterprint', cleanupPrint);
    return () => {
      window.removeEventListener('afterprint', cleanupPrint);
      cleanupPrint();
    };
  }, []);

  const handlePrint = () => {
    document.body.classList.add('has-print-area');
    window.print();
    setTimeout(() => {
      document.body.classList.remove('has-print-area');
    }, 1000);
  };

  const handleSendDraft = async () => {
    setActionError('');
    setBusy(true);
    try {
      const res = await sendDocument(doc.id);
      if (!res.ok) setActionError(res.error);
    } finally {
      setBusy(false);
    }
  };

  const handleDeliveryChange = async (next: DeliveryStatus) => {
    setActionError('');
    setBusy(true);
    try {
      const res = await updateDocumentDelivery(doc.id, next);
      if (!res.ok) setActionError(res.error);
    } finally {
      setBusy(false);
    }
  };

  const handleConvert = async (confirmExpired = false) => {
    setActionError('');
    setBusy(true);
    try {
      const res = await convertQuoteToInvoice(doc.id, { confirmExpired });
      if (!res.ok) {
        if (res.requiresExpiredConfirm) {
          setConfirmConvertExpired(true);
          return;
        }
        setConfirmConvertExpired(false);
        setActionError(res.error);
        return;
      }
      setConfirmConvertExpired(false);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleEmailClient = () => {
    onClose();
    setActivePage('email', customer?.id || null);
  };

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={`${heading} · ${doc.number}`}
        subtitle={`Status: ${doc.status}${doc.creditForNumber ? ` (Credit for ${doc.creditForNumber})` : ''}`}
        size="xl"
        closeDisabled={busy}
        headerExtra={
          <div className="flex flex-wrap items-center gap-2 no-print">
            {doc.status === 'Draft' && canWrite && onEditDraft && (
              <button
                type="button"
                onClick={() => onEditDraft(doc)}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
              >
                <Edit3 className="w-4 h-4" aria-hidden="true" /> Edit Draft
              </button>
            )}
            {doc.status === 'Draft' && canWrite && (
              <button
                type="button"
                onClick={handleSendDraft}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-[#A0431C] hover:bg-[#6E2D10] text-white disabled:opacity-60"
              >
                <Send className="w-4 h-4" aria-hidden="true" /> Mark as Sent
              </button>
            )}
            {doc.type === 'quote' && (doc.status === 'Sent' || doc.status === 'Expired') && canWrite && (
              <button
                type="button"
                onClick={() => void handleConvert(doc.status === 'Expired')}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-[#A0431C] hover:bg-[#6E2D10] text-white disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Convert to Invoice
              </button>
            )}
            {canTakePayment && canWrite && onOpenPayment && (
              <button
                type="button"
                onClick={() => onOpenPayment(doc)}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-[#A0431C] hover:bg-[#6E2D10] text-white"
              >
                <CreditCard className="w-4 h-4" aria-hidden="true" /> Record Payment
              </button>
            )}
            {isOwner && doc.status !== 'Voided' && doc.type !== 'credit_note' && (
              <button
                type="button"
                onClick={() => setVoidDialogOpen(true)}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-red-200 bg-red-50 text-red-800 hover:bg-red-100"
              >
                <Ban className="w-4 h-4" aria-hidden="true" /> Void
              </button>
            )}
            {isOwner &&
              doc.type === 'invoice' &&
              ['Sent', 'Partially Paid', 'Paid', 'Overdue'].includes(doc.status) &&
              remainingCreditableRands > 0 && (
                <button
                  type="button"
                  onClick={() => setCreditDialogOpen(true)}
                  disabled={busy}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
                >
                  <FileMinus2 className="w-4 h-4" aria-hidden="true" /> Credit Note
                </button>
              )}
            {canWrite && customer?.email && (
              <button
                type="button"
                onClick={handleEmailClient}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-stone-300 bg-white text-stone-800 hover:bg-stone-50"
              >
                <Mail className="w-4 h-4" aria-hidden="true" /> Email Client
              </button>
            )}
            <button
              type="button"
              disabled={busy || downloadingPdf}
              onClick={async () => {
                setDownloadingPdf(true);
                try {
                  await downloadProtectedFile(
                    `/api/documents/${encodeURIComponent(doc.id)}/pdf`,
                    `${doc.number}.pdf`
                  );
                } finally {
                  setDownloadingPdf(false);
                }
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-50 disabled:opacity-60"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> {downloadingPdf ? 'Downloading...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white"
            >
              <Printer className="w-4 h-4" aria-hidden="true" /> Print
            </button>
          </div>
        }
      >
        {actionError && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800 flex items-start gap-2 no-print"
          >
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
        )}

        {doc.status !== 'Draft' && (
          <div className="mb-4 px-3.5 py-2.5 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700 flex flex-wrap items-center justify-between gap-2 no-print">
            <span className="inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-[#A0431C]" aria-hidden="true" />
              Issued financial documents are immutable. Adjustments require a sequential Credit Note.
            </span>
            {doc.type === 'invoice' && canWrite && doc.status !== 'Voided' && (
              <div className="flex items-center gap-2">
                <label htmlFor="doc-delivery-status" className="font-medium text-stone-700">
                  Delivery:
                </label>
                <select
                  id="doc-delivery-status"
                  value={doc.deliveryStatus || 'Sent'}
                  disabled={busy}
                  onChange={(e) => void handleDeliveryChange(e.target.value as DeliveryStatus)}
                  className="px-2.5 py-1 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="Not Sent">Not Sent</option>
                  <option value="Sent">Sent</option>
                  <option value="Delivered">Delivered</option>
                  <option value="Partially Returned">Partially Returned</option>
                  <option value="Returned">Returned</option>
                </select>
              </div>
            )}
          </div>
        )}

        <div id="print-area" className="bg-white border border-stone-200 rounded-lg p-6 sm:p-8 space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-6 border-b border-stone-200 pb-6">
            <div className="flex items-start gap-4">
              {settings.logoUrl && (
                <img
                  src={settings.logoUrl}
                  alt={`${settings.companyName || 'Company'} logo`}
                  width={64}
                  height={64}
                  className="w-16 h-16 rounded-lg object-contain border border-stone-200 bg-white p-1 shrink-0"
                />
              )}
              <div>
                <h3 className="text-xl font-bold text-[#231F1B]">{settings.companyName || 'Business Name Not Set'}</h3>
                {settings.address && <p className="text-sm text-stone-600 mt-0.5">{settings.address}</p>}
                <p className="text-xs text-stone-600 mt-1">
                  {settings.regNumber ? `Reg: ${settings.regNumber} · ` : ''}
                  {supplierVatRegistered && settings.vatNumber ? `VAT No: ${settings.vatNumber}` : 'Not VAT registered'}
                </p>
                {(settings.phone || settings.email) && (
                  <p className="text-xs text-stone-600">
                    {[settings.phone, settings.email].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            </div>

            <div className="sm:text-right">
              <div className="text-xs font-bold uppercase tracking-wider text-[#A0431C]">
                {heading}
                {isTaxDoc && totals.total <= 5000 ? ' (Section 20(5) Abridged)' : ''}
              </div>
              <div className="text-2xl font-bold font-mono text-[#231F1B] mt-0.5">{doc.number}</div>
              <div className="text-sm text-stone-600 mt-1">Issued: {formatDisplayDate(doc.issueDate)}</div>
              {doc.supplyDate && doc.supplyDate !== doc.issueDate && (
                <div className="text-sm text-stone-600">Supply Date: {formatDisplayDate(doc.supplyDate)}</div>
              )}
              <div className="text-sm text-stone-600">
                {doc.type === 'quote' ? 'Valid Until' : 'Due Date'}: {formatDisplayDate(doc.dueDate)}
              </div>
              {doc.deliveryStatus && doc.type === 'invoice' && (
                <div className="text-xs text-stone-600 mt-0.5">Delivery: {doc.deliveryStatus}</div>
              )}
              <div className="mt-2 inline-block px-2.5 py-1 rounded-md text-xs font-semibold bg-stone-100 text-[#231F1B]">
                {doc.status}
              </div>
            </div>
          </div>

          {doc.status === 'Voided' && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              <strong>VOIDED DOCUMENT</strong>
              {doc.voidDisposition ? ` [${doc.voidDisposition.replace(/_/g, ' ')}]` : ''}
              {doc.voidReason ? ` — Reason: ${doc.voidReason}` : ''}
              {doc.voidedAt ? ` (${formatDisplayDate(doc.voidedAt)})` : ''}
            </div>
          )}

          {doc.type === 'credit_note' && doc.creditForNumber && (
            <div className="p-3.5 rounded-lg bg-orange-50/70 border border-orange-200 text-sm text-[#231F1B]">
              <strong>Credit Note ({doc.creditNoteKind || 'full'})</strong> issued against{' '}
              <span className="font-mono font-semibold">{doc.creditForNumber}</span>
              {doc.refundAmount ? (
                <span className="ml-2 text-xs text-stone-700">
                  · Refund recorded: {formatZAR(doc.refundAmount)} ({doc.refundMethod || 'EFT'}
                  {doc.refundReference ? ` · ${doc.refundReference}` : ''})
                </span>
              ) : null}
            </div>
          )}

          {/* Recipient & EFT Banking */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 bg-stone-50 p-4 rounded-lg border border-stone-200">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">Billed To</div>
              <div className="text-sm font-bold text-[#231F1B]">{doc.customerCompany || doc.customerName}</div>
              <div className="text-sm text-stone-700">{doc.customerName}</div>
              {(doc.customerAddress || customer?.address) && (
                <div className="text-sm text-stone-600">{doc.customerAddress || customer?.address}</div>
              )}
              <div className="text-sm text-stone-600">{doc.customerPhone}</div>
              {(doc.customerVatNumber || customer?.vatNumber) && (
                <div className="text-xs font-mono text-stone-700 mt-1">
                  Recipient VAT No: {doc.customerVatNumber || customer?.vatNumber}
                </div>
              )}
              {doc.customerVatRegistered === false && (
                <div className="text-xs text-stone-600 mt-0.5">Recipient: Non-VAT Vendor</div>
              )}
            </div>

            <div className="sm:text-right">
              <div className="text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1">
                EFT Banking Details
              </div>
              {settings.bankName ? (
                <>
                  <div className="text-sm font-semibold text-[#231F1B]">{settings.bankName}</div>
                  {settings.accountNumber && (
                    <div className="text-sm text-stone-700">
                      Acc: <span className="font-mono font-semibold">{settings.accountNumber}</span>
                    </div>
                  )}
                  <div className="text-sm text-stone-600">
                    Branch: {settings.branchCode || '—'} · {settings.accountType || 'Cheque'}
                  </div>
                </>
              ) : (
                <div className="text-sm text-stone-600">Configure banking details in Settings</div>
              )}
              <div className="text-sm font-semibold text-[#A0431C] mt-1">Payment Ref: {doc.number}</div>
            </div>
          </div>

          {/* Line Items */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b-2 border-stone-200 text-xs font-semibold text-stone-600 uppercase">
                  <th className="py-2.5 pr-4">Description</th>
                  <th className="py-2.5 px-2 text-right">VAT</th>
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Unit Price</th>
                  <th className="py-2.5 pl-3 text-right">Line Total (Excl. VAT)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-sm">
                {doc.items.map((item) => {
                  const net = centsToRands(calcLineTotalsCents(item).netCents);
                  const lineVt = resolveLineVatTreatment(item, doc);
                  return (
                    <tr key={item.id}>
                      <td className="py-3 pr-4 font-medium text-[#231F1B]">
                        {item.description}
                        {item.discountPercent ? (
                          <span className="ml-2 text-xs text-stone-600">({item.discountPercent}% line disc.)</span>
                        ) : null}
                      </td>
                      <td className="py-3 px-2 text-right text-xs text-stone-600">{vatShortBadge(lineVt)}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-700">{item.quantity}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-stone-700">
                        {formatZAR(item.unitPrice)}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono tabular-nums font-semibold text-[#231F1B]">
                        {formatZAR(net)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totals, Linked Credit Notes & Payment History */}
          <div className="flex flex-col sm:flex-row justify-between gap-6 pt-4 border-t border-stone-200">
            <div className="text-sm text-stone-600 max-w-md space-y-3">
              {doc.notes && (
                <div>
                  <span className="font-semibold text-[#231F1B]">Notes: </span>
                  {doc.notes}
                </div>
              )}

              {linkedCreditNotes.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1.5">
                    Linked Credit Notes ({linkedCreditNotes.length})
                  </div>
                  <ul className="space-y-1 text-xs">
                    {linkedCreditNotes.map((cn) => (
                      <li key={cn.id} className="flex items-center justify-between gap-4 text-stone-700">
                        <span>
                          <span className="font-mono font-semibold">{cn.number}</span> ({cn.creditNoteKind || 'full'}) ·{' '}
                          {formatDisplayDate(cn.issueDate)}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-red-700">
                          -{formatZAR(calcDocumentTotals(cn).total)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {Array.isArray(doc.payments) && doc.payments.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1.5">
                    Payment &amp; Reversal Ledger
                  </div>
                  <ul className="space-y-1.5 text-xs">
                    {doc.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-3 text-stone-700">
                        <span className={p.reversed ? 'line-through text-stone-500' : ''}>
                          {formatDisplayDate(p.date)} · {p.isRefund ? 'REFUND ' : ''}
                          {p.method}
                          {p.reference ? ` (${p.reference})` : ''}
                          {p.reversed ? ` [Reversed: ${p.reversalReason || '—'}]` : ''}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-mono tabular-nums font-semibold ${
                              p.reversed
                                ? 'line-through text-stone-500'
                                : p.isRefund || p.amount < 0
                                ? 'text-red-700'
                                : 'text-[#A0431C]'
                            }`}
                          >
                            {formatZAR(p.amount)}
                          </span>
                          {isOwner && !p.reversed && !p.isRefund && p.amount > 0 && doc.status !== 'Voided' && (
                            <button
                              type="button"
                              onClick={() => setReverseTarget(p)}
                              className="no-print inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold border border-stone-300 rounded bg-white text-stone-700 hover:bg-stone-100"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reverse / Refund
                            </button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="w-full sm:w-80 space-y-2 text-sm">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal (Excl. VAT)</span>
                <span className="font-mono tabular-nums font-medium">{formatZAR(totals.subtotal)}</span>
              </div>
              {doc.discountPercent > 0 && (
                <div className="flex justify-between text-stone-600">
                  <span>Document Discount ({doc.discountPercent}%)</span>
                  <span className="font-mono tabular-nums text-red-700">-{formatZAR(totals.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-stone-600">
                <span>SA VAT</span>
                <span className="font-mono tabular-nums font-medium">{formatZAR(totals.vatAmount)}</span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-stone-200 text-base font-bold text-[#231F1B]">
                <span>Document Total (ZAR)</span>
                <span className="font-mono tabular-nums">{formatZAR(totals.total)}</span>
              </div>
              {doc.type === 'invoice' && (
                <>
                  {balance.creditedAmount > 0 && (
                    <div className="flex justify-between text-red-700 font-medium">
                      <span>Less Credit Notes</span>
                      <span className="font-mono tabular-nums">-{formatZAR(balance.creditedAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-[#A0431C] font-medium">
                    <span>Net Paid</span>
                    <span className="font-mono tabular-nums">{formatZAR(balance.paidAmount)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-[#231F1B] pt-1 border-t border-stone-100">
                    <span>Balance Due</span>
                    <span className="font-mono tabular-nums">{formatZAR(balance.balanceDue)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <VoidDocumentModal
        open={voidDialogOpen}
        doc={doc}
        busy={busy}
        onClose={() => setVoidDialogOpen(false)}
        onSubmit={async (payload) => {
          setActionError('');
          setBusy(true);
          try {
            const res = await voidDocument(doc.id, payload.reason, payload.options);
            if (!res.ok) return res;
            setVoidDialogOpen(false);
            return res;
          } finally {
            setBusy(false);
          }
        }}
      />

      <ConfirmDialog
        open={confirmConvertExpired}
        title={`Quote ${doc.number} has expired`}
        message={`This quote expired on ${formatDisplayDate(doc.dueDate)}. Confirm that you still wish to convert it into an active invoice today.`}
        confirmLabel="Convert Expired Quote"
        tone="warning"
        busy={busy}
        onCancel={() => setConfirmConvertExpired(false)}
        onConfirm={() => void handleConvert(true)}
      />

      <CreditNoteModal
        open={creditDialogOpen}
        doc={doc}
        creditSummary={creditSummary}
        remainingCreditableRands={remainingCreditableRands}
        busy={busy}
        onClose={() => setCreditDialogOpen(false)}
        onSubmit={async (payload) => {
          setActionError('');
          setBusy(true);
          try {
            const res = await createCreditNote(doc.id, payload);
            if (!res.ok) return res;
            setCreditDialogOpen(false);
            onClose();
            return res;
          } finally {
            setBusy(false);
          }
        }}
      />

      {reverseTarget && (
        <ReversePaymentModal
          doc={doc}
          payment={reverseTarget}
          busy={busy}
          onClose={() => setReverseTarget(null)}
          onSubmit={async (payload) => {
            setActionError('');
            setBusy(true);
            try {
              const res = await reversePayment(doc.id, reverseTarget.id, payload);
              if (!res.ok) return res;
              setReverseTarget(null);
              return res;
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}

function VoidDocumentModal({
  open,
  doc,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  doc: QuoteInvoice;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    reason: string;
    options: {
      disposition: VoidDisposition;
      reversePayments: boolean;
      partialReturnLines?: Array<{ lineId: string; quantity: number }>;
    };
  }) => Promise<{ ok: boolean; error?: string; hasActivePayments?: boolean }>;
}) {
  const { documents } = useApp();
  const [disposition, setDisposition] = useState<VoidDisposition>('cancelled');
  const [reason, setReason] = useState('');
  const [reversePayments, setReversePayments] = useState(false);
  const [partialQtys, setPartialQtys] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [needsPayConfirm, setNeedsPayConfirm] = useState(false);
  const reasonId = useId();
  const revId = useId();

  const creditSummary = useMemo(() => getInvoiceCreditSummary(doc, documents), [doc, documents]);
  const hasActivePayments = (doc.payments || []).some((p) => !p.reversed && !p.isRefund && p.amount > 0);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setErr('Please provide a clear reason (min 3 characters).');
      return;
    }
    const partialReturnLines =
      disposition === 'partial_returned'
        ? doc.items
            .map((i) => ({ lineId: i.id, quantity: Number(partialQtys[i.id] || 0) }))
            .filter((x) => Number.isFinite(x.quantity) && x.quantity > 0)
        : undefined;
    if (disposition === 'partial_returned' && (!partialReturnLines || partialReturnLines.length === 0)) {
      setErr('Enter returned quantities for at least one line item.');
      return;
    }
    setErr('');
    const res = await onSubmit({
      reason: reason.trim(),
      options: { disposition, reversePayments, partialReturnLines },
    });
    if (!res.ok) {
      if (res.hasActivePayments) setNeedsPayConfirm(true);
      setErr(res.error || 'Could not void document.');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Void ${doc.number}`}
      subtitle="Select the inventory & payment disposition. Cancelled orders never auto-restore inventory."
      size="md"
      closeDisabled={busy}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
            {err}
          </div>
        )}

        {doc.type === 'invoice' && (
          <div className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-stone-700">Void Disposition</div>
            <div className="space-y-1.5">
              {VOID_OPTIONS.map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer ${
                    disposition === opt.id ? 'border-[#A0431C] bg-orange-50/50' : 'border-stone-200 bg-white'
                  }`}
                >
                  <input
                    type="radio"
                    name="voidDisposition"
                    checked={disposition === opt.id}
                    onChange={() => setDisposition(opt.id)}
                    className="mt-0.5 accent-[#A0431C]"
                  />
                  <div>
                    <div className="font-semibold text-[#231F1B]">{opt.label}</div>
                    <div className="text-stone-600">{opt.hint}</div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )}

        {disposition === 'partial_returned' && doc.type === 'invoice' && (
          <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 space-y-2">
            <div className="text-xs font-semibold text-[#231F1B]">Quantities to Return to Stock</div>
            {doc.items.map((item) => {
              const alreadyRestocked = creditSummary.restockedByLineId[item.id] || 0;
              const maxAllowed = Math.max(0, Math.round((item.quantity - alreadyRestocked) * 1000) / 1000);
              return (
                <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-stone-700">
                    {item.description} (max {maxAllowed})
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0"
                    disabled={maxAllowed <= 0}
                    value={partialQtys[item.id] || ''}
                    onChange={(e) => setPartialQtys((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    className="w-20 px-2 py-1 text-right font-mono border border-stone-300 rounded bg-white"
                  />
                </div>
              );
            })}
          </div>
        )}

        {(hasActivePayments || needsPayConfirm) && (
          <label htmlFor={revId} className="flex items-start gap-2 text-xs text-amber-950 bg-amber-50 p-3 rounded-lg border border-amber-200 cursor-pointer">
            <input
              id={revId}
              type="checkbox"
              checked={reversePayments}
              onChange={(e) => setReversePayments(e.target.checked)}
              className="mt-0.5 w-4 h-4 accent-[#A0431C]"
            />
            <span>
              Reverse all active recorded payments on this invoice as part of voiding.
            </span>
          </label>
        )}

        <div>
          <label htmlFor={reasonId} className="block text-sm font-medium text-stone-800 mb-1">
            Void Reason <span className="text-red-700">*</span>
          </label>
          <input
            id={reasonId}
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Customer cancelled order before dispatch"
            data-autofocus
            className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg text-stone-700 bg-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg bg-red-700 hover:bg-red-800 text-white disabled:opacity-60"
          >
            {busy ? 'Voiding...' : 'Confirm Void Document'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CreditNoteModal({
  open,
  doc,
  creditSummary,
  remainingCreditableRands,
  busy,
  onClose,
  onSubmit,
}: {
  open: boolean;
  doc: QuoteInvoice;
  creditSummary: ReturnType<typeof getInvoiceCreditSummary>;
  remainingCreditableRands: number;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    kind: 'full' | 'partial' | 'line_item';
    reason: string;
    restockItems?: boolean;
    items?: Array<{ sourceLineId: string; quantity: number; restockQty?: number }>;
    amount?: number;
    refundMethod?: PaymentMethod;
    refundReference?: string;
    refundAmount?: number;
  }) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [kind, setKind] = useState<'full' | 'partial' | 'line_item'>('full');
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(true);
  const [partialAmount, setPartialAmount] = useState(remainingCreditableRands.toFixed(2));
  const [lineQtys, setLineQtys] = useState<Record<string, { qty: string; restockQty: string }>>({});
  const [trackRefund, setTrackRefund] = useState(false);
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('EFT');
  const [refundReference, setRefundReference] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [err, setErr] = useState('');

  const reasonId = useId();
  const restockId = useId();
  const amtId = useId();
  const trackRefId = useId();

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setErr('Please provide a clear reason for the credit note.');
      return;
    }

    let itemsPayload: Array<{ sourceLineId: string; quantity: number; restockQty?: number }> | undefined;
    let amountNum: number | undefined;

    if (kind === 'partial') {
      const n = Number(partialAmount);
      if (!Number.isFinite(n) || n <= 0 || roundHalfUpCents(n) > roundHalfUpCents(remainingCreditableRands)) {
        setErr(`Enter a valid amount between R 0.01 and ${formatZAR(remainingCreditableRands)}.`);
        return;
      }
      amountNum = Number(n.toFixed(2));
    } else if (kind === 'line_item') {
      itemsPayload = doc.items
        .map((li) => {
          const entry = lineQtys[li.id];
          const q = Number(entry?.qty || 0);
          const rq = restock ? Number(entry?.restockQty ?? q) : 0;
          return {
            sourceLineId: li.id,
            quantity: Number.isFinite(q) ? q : 0,
            restockQty: Number.isFinite(rq) ? Math.min(q, Math.max(0, rq)) : 0,
          };
        })
        .filter((x) => x.quantity > 0);
      if (itemsPayload.length === 0) {
        setErr('Enter credit quantity for at least one line item.');
        return;
      }
    }

    const rAmt = trackRefund && refundAmount.trim() ? Number(refundAmount) : undefined;
    setErr('');
    const res = await onSubmit({
      kind,
      reason: reason.trim(),
      restockItems: kind === 'full' ? restock : undefined,
      items: itemsPayload,
      amount: amountNum,
      refundMethod: trackRefund ? refundMethod : undefined,
      refundReference: trackRefund ? refundReference.trim() || undefined : undefined,
      refundAmount: rAmt && Number.isFinite(rAmt) && rAmt > 0 ? Number(rAmt.toFixed(2)) : undefined,
    });
    if (!res.ok) setErr(res.error || 'Could not issue credit note.');
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Issue Credit Note · ${doc.number}`}
      subtitle={`Remaining creditable value: ${formatZAR(remainingCreditableRands)}`}
      size="lg"
      closeDisabled={busy}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
            {err}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'full', label: 'Full Credit Note' },
              { id: 'line_item', label: 'Line-Item Credit Note' },
              { id: 'partial', label: 'Partial Value Adjustment' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setKind(t.id)}
              className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-lg border ${
                kind === t.id
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div>
          <label htmlFor={reasonId} className="block text-sm font-medium text-stone-800 mb-1">
            Credit Note Reason <span className="text-red-700">*</span>
          </label>
          <input
            id={reasonId}
            type="text"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (err) setErr('');
            }}
            placeholder="e.g. Damaged units returned / billing correction"
            data-autofocus
            className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
          />
        </div>

        {kind === 'partial' && (
          <div>
            <label htmlFor={amtId} className="block text-sm font-medium text-stone-800 mb-1">
              Credit Amount (Incl. VAT, max {formatZAR(remainingCreditableRands)})
            </label>
            <input
              id={amtId}
              type="text"
              inputMode="decimal"
              value={partialAmount}
              onChange={(e) => setPartialAmount(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
            />
          </div>
        )}

        {kind === 'line_item' && (
          <div className="border border-stone-200 rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-stone-50 border-b border-stone-200 text-stone-700 uppercase">
                <tr>
                  <th className="px-3 py-2">Line Item</th>
                  <th className="px-3 py-2 text-right">Remaining</th>
                  <th className="px-3 py-2 text-right">Credit Qty</th>
                  {restock && <th className="px-3 py-2 text-right">Restock Qty</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {doc.items.map((item) => {
                  const credited = creditSummary.creditedByLineId[item.id] || 0;
                  const restocked = creditSummary.restockedByLineId[item.id] || 0;
                  const remCredit = Math.max(0, Math.round((item.quantity - credited) * 1000) / 1000);
                  const remRestock = Math.max(0, Math.round((item.quantity - restocked) * 1000) / 1000);
                  const val = lineQtys[item.id] || { qty: '', restockQty: '' };
                  return (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-medium text-[#231F1B]">{item.description}</td>
                      <td className="px-3 py-2 text-right font-mono text-stone-600">{remCredit}</td>
                      <td className="px-3 py-2 text-right">
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={remCredit <= 0}
                          placeholder="0"
                          value={val.qty}
                          onChange={(e) =>
                            setLineQtys((prev) => ({
                              ...prev,
                              [item.id]: {
                                qty: e.target.value,
                                restockQty: prev[item.id]?.restockQty ?? e.target.value,
                              },
                            }))
                          }
                          className="w-20 px-2 py-1 text-right font-mono border border-stone-300 rounded"
                        />
                      </td>
                      {restock && (
                        <td className="px-3 py-2 text-right">
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={remRestock <= 0 || !item.productId}
                            placeholder={item.productId ? '0' : 'N/A'}
                            value={val.restockQty}
                            onChange={(e) =>
                              setLineQtys((prev) => ({
                                ...prev,
                                [item.id]: { qty: prev[item.id]?.qty ?? '', restockQty: e.target.value },
                              }))
                            }
                            className="w-20 px-2 py-1 text-right font-mono border border-stone-300 rounded"
                          />
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {kind !== 'partial' && (
          <label htmlFor={restockId} className="flex items-start gap-2.5 text-sm text-stone-700 cursor-pointer">
            <input
              id={restockId}
              type="checkbox"
              checked={restock}
              onChange={(e) => setRestock(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[#A0431C]"
            />
            <span>Return credited physical catalog items back into warehouse inventory (guarded against double restock)</span>
          </label>
        )}

        <div className="pt-2 border-t border-stone-200 space-y-3">
          <label htmlFor={trackRefId} className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
            <input
              id={trackRefId}
              type="checkbox"
              checked={trackRefund}
              onChange={(e) => setTrackRefund(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Track refund payout reference on this Credit Note</span>
          </label>

          {trackRefund && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-stone-50 p-3 rounded-lg border border-stone-200">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Refund Method</label>
                <select
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded bg-white"
                >
                  <option value="EFT">EFT</option>
                  <option value="Card">Card</option>
                  <option value="Cash">Cash</option>
                  <option value="PayFast">PayFast</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Refund Amount (ZAR)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="Optional (defaults to CN total)"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs font-mono border border-stone-300 rounded bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Bank / Receipt Ref</label>
                <input
                  type="text"
                  value={refundReference}
                  onChange={(e) => setRefundReference(e.target.value)}
                  placeholder="e.g. FNB-REF-901"
                  className="w-full px-2.5 py-2 text-xs border border-stone-300 rounded bg-white"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg text-stone-700 bg-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white disabled:opacity-60"
          >
            {busy ? 'Issuing...' : 'Issue Credit Note'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ReversePaymentModal({
  doc,
  payment,
  busy,
  onClose,
  onSubmit,
}: {
  doc: QuoteInvoice;
  payment: DocumentPayment;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    mode: 'reversal' | 'refund';
    reason: string;
    amount?: number;
    method?: PaymentMethod;
    reference?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [mode, setMode] = useState<'reversal' | 'refund'>('reversal');
  const [reason, setReason] = useState('');
  const [amountStr, setAmountStr] = useState(payment.amount.toFixed(2));
  const [method, setMethod] = useState<PaymentMethod>(payment.method);
  const [reference, setReference] = useState(`REFUND-${payment.reference || doc.number}`);
  const [err, setErr] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setErr('Provide a reason (min 3 characters).');
      return;
    }
    const amt = mode === 'refund' ? Number(amountStr) : undefined;
    if (mode === 'refund' && (!Number.isFinite(amt) || (amt ?? 0) <= 0 || (amt ?? 0) > payment.amount + 0.001)) {
      setErr(`Refund amount must be between R 0.01 and ${formatZAR(payment.amount)}.`);
      return;
    }
    setErr('');
    const res = await onSubmit({
      mode,
      reason: reason.trim(),
      amount: amt,
      method: mode === 'refund' ? method : undefined,
      reference: mode === 'refund' ? reference.trim() : undefined,
    });
    if (!res.ok) setErr(res.error || 'Could not process payment reversal.');
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Reverse or Refund Payment · ${doc.number}`}
      subtitle={`Original receipt: ${formatZAR(payment.amount)} via ${payment.method} on ${formatDisplayDate(payment.date)}`}
      size="sm"
      closeDisabled={busy}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {err && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
            {err}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode('reversal')}
            className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg border ${
              mode === 'reversal' ? 'bg-[#231F1B] text-white border-[#231F1B]' : 'bg-white text-stone-700 border-stone-300'
            }`}
          >
            Reverse Erroneous Entry
          </button>
          <button
            type="button"
            onClick={() => setMode('refund')}
            className={`min-h-[42px] px-3 py-2 text-xs font-semibold rounded-lg border ${
              mode === 'refund' ? 'bg-[#231F1B] text-white border-[#231F1B]' : 'bg-white text-stone-700 border-stone-300'
            }`}
          >
            Issue Customer Refund
          </button>
        </div>

        {mode === 'refund' && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Refund Amount (ZAR)</label>
              <input
                type="text"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Refund Method</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                <option value="EFT">EFT</option>
                <option value="Card">Card</option>
                <option value="Cash">Cash</option>
                <option value="PayFast">PayFast</option>
              </select>
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-stone-700 mb-1">Refund Reference</label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>
        )}

        <div>
          <label className="block text-sm font-medium text-stone-800 mb-1">
            Reason <span className="text-red-700">*</span>
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={mode === 'reversal' ? 'e.g. Captured on wrong invoice' : 'e.g. Overpayment refunded by EFT'}
            data-autofocus
            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg text-stone-700 bg-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg bg-red-700 hover:bg-red-800 text-white disabled:opacity-60"
          >
            {busy ? 'Processing...' : mode === 'refund' ? 'Record Refund' : 'Confirm Reversal'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
