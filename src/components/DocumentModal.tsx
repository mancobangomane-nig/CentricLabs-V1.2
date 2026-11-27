import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CreditCard,
  Download,
  Edit3,
  FileMinus2,
  Mail,
  Printer,
  Send,
} from 'lucide-react';
import { calcLineTotalsCents, centsToRands } from '../../shared/money';
import { isValidSAVatNumber } from '../../shared/validators';
import { useApp } from '../context/AppContext';
import { QuoteInvoice } from '../types';
import { calcDocumentTotals, formatDisplayDate, formatZAR, getDocumentBalance } from '../utils/format';
import { ConfirmDialog } from './ConfirmDialog';
import { Modal } from './Modal';

interface DocumentModalProps {
  doc: QuoteInvoice;
  onClose: () => void;
  onOpenPayment?: (doc: QuoteInvoice) => void;
  onEditDraft?: (doc: QuoteInvoice) => void;
}

export function getLegalDocumentHeading(doc: QuoteInvoice, supplierVatNumber: string): string {
  if (doc.type === 'quote') return 'Quotation';
  if (doc.type === 'credit_note') return 'Credit Note';
  if (doc.vatEnabled && isValidSAVatNumber(supplierVatNumber)) {
    return 'Tax Invoice';
  }
  return 'Invoice';
}

export function DocumentModal({ doc, onClose, onOpenPayment, onEditDraft }: DocumentModalProps) {
  const {
    settings,
    customers,
    canWrite,
    isOwner,
    sendDocument,
    convertQuoteToInvoice,
    voidDocument,
    createCreditNote,
    setActivePage,
  } = useApp();

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [confirmVoidOpen, setConfirmVoidOpen] = useState(false);
  const [confirmConvertExpired, setConfirmConvertExpired] = useState(false);
  const [creditDialogOpen, setCreditDialogOpen] = useState(false);
  const [creditRestock, setCreditRestock] = useState(true);

  const totals = calcDocumentTotals(doc);
  const balance = getDocumentBalance(doc);
  const customer = customers.find((c) => c.id === doc.customerId);
  const heading = getLegalDocumentHeading(doc, settings.vatNumber);
  const hasPaidOrPartial = ['Sent', 'Overdue', 'Partially Paid'].includes(doc.status);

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
      if (!res.ok) {
        setActionError(res.error);
      }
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

  const handleConfirmVoid = async (reason?: string) => {
    if (!reason) return;
    setActionError('');
    setBusy(true);
    try {
      const res = await voidDocument(doc.id, reason);
      setConfirmVoidOpen(false);
      if (!res.ok) {
        setActionError(res.error);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCreditNote = async (reason?: string) => {
    if (!reason) return;
    setActionError('');
    setBusy(true);
    try {
      const res = await createCreditNote(doc.id, reason, creditRestock);
      setCreditDialogOpen(false);
      if (!res.ok) {
        setActionError(res.error);
        return;
      }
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
            {doc.type === 'invoice' && hasPaidOrPartial && canWrite && onOpenPayment && (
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
                onClick={() => setConfirmVoidOpen(true)}
                disabled={busy}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium rounded-lg border border-red-200 bg-red-50 text-red-800 hover:bg-red-100"
              >
                <Ban className="w-4 h-4" aria-hidden="true" /> Void
              </button>
            )}
            {isOwner && doc.type === 'invoice' && ['Sent', 'Partially Paid', 'Paid', 'Overdue'].includes(doc.status) && (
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
            <a
              href={`/api/documents/${encodeURIComponent(doc.id)}/pdf`}
              download={`${doc.number}.pdf`}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-50"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> Download PDF
            </a>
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
                  {settings.vatNumber ? `VAT No: ${settings.vatNumber}` : 'Not VAT registered'}
                </p>
                {(settings.phone || settings.email) && (
                  <p className="text-xs text-stone-600">
                    {[settings.phone, settings.email].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            </div>

            <div className="sm:text-right">
              <div className="text-xs font-bold uppercase tracking-wider text-[#A0431C]">{heading}</div>
              <div className="text-2xl font-bold font-mono text-[#231F1B] mt-0.5">{doc.number}</div>
              <div className="text-sm text-stone-600 mt-1">Issued: {formatDisplayDate(doc.issueDate)}</div>
              <div className="text-sm text-stone-600">
                {doc.type === 'quote' ? 'Valid Until' : 'Due Date'}: {formatDisplayDate(doc.dueDate)}
              </div>
              <div className="mt-2 inline-block px-2.5 py-1 rounded-md text-xs font-semibold bg-stone-100 text-[#231F1B]">
                {doc.status}
              </div>
            </div>
          </div>

          {doc.status === 'Voided' && (
            <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              <strong>VOIDED DOCUMENT</strong>
              {doc.voidReason ? ` — Reason: ${doc.voidReason}` : ''}
              {doc.voidedAt ? ` (${formatDisplayDate(doc.voidedAt)})` : ''}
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
                  <th className="py-2.5 px-3 text-right">Qty</th>
                  <th className="py-2.5 px-3 text-right">Unit Price</th>
                  <th className="py-2.5 pl-3 text-right">Line Total (Excl. VAT)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 text-sm">
                {doc.items.map((item) => {
                  const net = centsToRands(calcLineTotalsCents(item).netCents);
                  return (
                    <tr key={item.id}>
                      <td className="py-3 pr-4 font-medium text-[#231F1B]">
                        {item.description}
                        {item.discountPercent ? (
                          <span className="ml-2 text-xs text-stone-600">({item.discountPercent}% line disc.)</span>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-stone-700">{item.quantity}</td>
                      <td className="py-3 px-3 text-right font-mono text-stone-700">{formatZAR(item.unitPrice)}</td>
                      <td className="py-3 pl-3 text-right font-mono font-semibold text-[#231F1B]">
                        {formatZAR(net)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totals & Payment History */}
          <div className="flex flex-col sm:flex-row justify-between gap-6 pt-4 border-t border-stone-200">
            <div className="text-sm text-stone-600 max-w-md space-y-3">
              {doc.notes && (
                <div>
                  <span className="font-semibold text-[#231F1B]">Notes: </span>
                  {doc.notes}
                </div>
              )}
              {Array.isArray(doc.payments) && doc.payments.length > 0 && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-stone-600 mb-1.5">
                    Recorded Payments
                  </div>
                  <ul className="space-y-1 text-xs">
                    {doc.payments.map((p) => (
                      <li key={p.id} className="flex items-center justify-between gap-4 text-stone-700">
                        <span>
                          {formatDisplayDate(p.date)} · {p.method}
                          {p.reference ? ` (${p.reference})` : ''}
                        </span>
                        <span className="font-mono font-semibold text-[#A0431C]">{formatZAR(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="w-full sm:w-80 space-y-2 text-sm">
              <div className="flex justify-between text-stone-600">
                <span>Subtotal (Excl. VAT)</span>
                <span className="font-mono font-medium">{formatZAR(totals.subtotal)}</span>
              </div>
              {doc.discountPercent > 0 && (
                <div className="flex justify-between text-stone-600">
                  <span>Document Discount ({doc.discountPercent}%)</span>
                  <span className="font-mono text-red-700">-{formatZAR(totals.discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-stone-600">
                <span>SA VAT ({doc.vatEnabled ? '15%' : '0%'})</span>
                <span className="font-mono font-medium">{formatZAR(totals.vatAmount)}</span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-stone-200 text-base font-bold text-[#231F1B]">
                <span>Total (ZAR)</span>
                <span className="font-mono">{formatZAR(totals.total)}</span>
              </div>
              {doc.type === 'invoice' && (
                <>
                  <div className="flex justify-between text-[#A0431C] font-medium">
                    <span>Total Paid</span>
                    <span className="font-mono">{formatZAR(balance.paidAmount)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-[#231F1B]">
                    <span>Balance Due</span>
                    <span className="font-mono">{formatZAR(balance.balanceDue)}</span>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmVoidOpen}
        title={`Void ${doc.number}?`}
        message="Voiding preserves the sequential document number permanently in your SARS audit trail and restores any stock previously deducted by this invoice."
        confirmLabel="Void Document"
        tone="danger"
        requireReason
        reasonLabel="Void reason"
        reasonPlaceholder="e.g. Duplicate entry or cancelled order"
        busy={busy}
        onCancel={() => setConfirmVoidOpen(false)}
        onConfirm={handleConfirmVoid}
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

      <Modal
        open={creditDialogOpen}
        onClose={() => setCreditDialogOpen(false)}
        title={`Issue Credit Note for ${doc.number}`}
        subtitle="Creates a sequential Credit Note linked to this invoice."
        size="sm"
        closeDisabled={busy}
      >
        <CreditNoteForm
          busy={busy}
          restock={creditRestock}
          onChangeRestock={setCreditRestock}
          onCancel={() => setCreditDialogOpen(false)}
          onSubmit={(reason) => void handleConfirmCreditNote(reason)}
        />
      </Modal>
    </>
  );
}

function CreditNoteForm({
  busy,
  restock,
  onChangeRestock,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  restock: boolean;
  onChangeRestock: (val: boolean) => void;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const reasonId = React.useId();
  const restockId = React.useId();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (reason.trim().length < 3) {
          setErr('Please provide a brief reason for the credit note.');
          return;
        }
        setErr('');
        onSubmit(reason.trim());
      }}
      className="space-y-4"
    >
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
          placeholder="e.g. Returned goods / billing correction"
          data-autofocus
          className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
        />
        {err && <p className="text-xs text-red-700 mt-1">{err}</p>}
      </div>

      <label htmlFor={restockId} className="flex items-start gap-2.5 text-sm text-stone-700 cursor-pointer">
        <input
          id={restockId}
          type="checkbox"
          checked={restock}
          onChange={(e) => onChangeRestock(e.target.checked)}
          className="mt-1 w-4 h-4 accent-[#A0431C]"
        />
        <span>Return catalog items from this invoice back into available stock</span>
      </label>

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onCancel}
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
  );
}
