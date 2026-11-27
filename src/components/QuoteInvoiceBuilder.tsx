import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, Plus, Search, Trash2 } from 'lucide-react';
import { isValidSAVatNumber } from '../../shared/validators';
import { useApp } from '../context/AppContext';
import { DocumentType, QuoteInvoice } from '../types';
import { addDaysToISO, calcDocumentTotals, formatZAR, getTodayISO } from '../utils/format';
import { Modal } from './Modal';

interface QuoteInvoiceBuilderProps {
  initialType: 'quote' | 'invoice';
  editingDoc?: QuoteInvoice | null;
  onClose: () => void;
  onCreated?: (doc: QuoteInvoice) => void;
}

interface DraftLine {
  key: string;
  isCustom: boolean;
  productId: string;
  description: string;
  quantityStr: string;
  unitPriceStr: string;
  discountStr: string;
  costPrice: number;
}

function makeKey() {
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function QuoteInvoiceBuilder({ initialType, editingDoc, onClose, onCreated }: QuoteInvoiceBuilderProps) {
  const { customers, products, settings, isOwner, createDocument, updateDocument } = useApp();

  const isEditing = Boolean(editingDoc);
  const [docType, setDocType] = useState<'quote' | 'invoice'>(
    editingDoc ? (editingDoc.type === 'quote' ? 'quote' : 'invoice') : initialType
  );
  const [customerId, setCustomerId] = useState(editingDoc?.customerId || customers[0]?.id || '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [issueDate, setIssueDate] = useState(editingDoc?.issueDate || getTodayISO());
  const [dueDate, setDueDate] = useState(editingDoc?.dueDate || addDaysToISO(getTodayISO(), 14));
  const [vatEnabled, setVatEnabled] = useState(
    editingDoc ? editingDoc.vatEnabled : Boolean(settings.vatEnabledByDefault && isValidSAVatNumber(settings.vatNumber))
  );
  const [discountStr, setDiscountStr] = useState(String(editingDoc?.discountPercent ?? 0));
  const [notes, setNotes] = useState(editingDoc?.notes || '');
  const [allowBackorder, setAllowBackorder] = useState(Boolean(settings.allowBackorder));
  const [busy, setBusy] = useState(false);
  const [formErrors, setFormErrors] = useState<string[]>([]);

  const [lines, setLines] = useState<DraftLine[]>(() => {
    if (editingDoc) {
      return editingDoc.items.map((item) => ({
        key: item.id || makeKey(),
        isCustom: !item.productId,
        productId: item.productId || '',
        description: item.description,
        quantityStr: String(item.quantity),
        unitPriceStr: String(item.unitPrice),
        discountStr: String(item.discountPercent ?? 0),
        costPrice: item.costPrice,
      }));
    }
    const firstProd = products[0];
    if (firstProd) {
      return [
        {
          key: makeKey(),
          isCustom: false,
          productId: firstProd.id,
          description: firstProd.name,
          quantityStr: '1',
          unitPriceStr: String(firstProd.price),
          discountStr: '0',
          costPrice: firstProd.cost,
        },
      ];
    }
    return [
      {
        key: makeKey(),
        isCustom: true,
        productId: '',
        description: '',
        quantityStr: '1',
        unitPriceStr: '0',
        discountStr: '0',
        costPrice: 0,
      },
    ];
  });

  const custSearchId = useId();
  const custSelectId = useId();
  const issueId = useId();
  const dueId = useId();
  const discountId = useId();
  const vatId = useId();
  const notesId = useId();
  const backorderId = useId();

  const supplierVatValid = isValidSAVatNumber(settings.vatNumber);
  const selectedCustomer = customers.find((c) => c.id === customerId);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }, [customers, customerSearch]);

  const parsedItems = useMemo(() => {
    return lines.map((line) => {
      const qty = Math.max(0.001, Number(line.quantityStr) || 0);
      const price = Math.max(0, Number(line.unitPriceStr) || 0);
      const disc = Math.min(100, Math.max(0, Number(line.discountStr) || 0));
      return {
        id: line.key,
        productId: line.isCustom ? undefined : line.productId || undefined,
        description: line.description.trim() || 'Item',
        quantity: qty,
        unitPrice: price,
        costPrice: line.costPrice,
        discountPercent: disc > 0 ? disc : undefined,
      };
    });
  }, [lines]);

  const docDiscountNum = Math.min(isOwner ? 50 : 15, Math.max(0, Number(discountStr) || 0));
  const totals = calcDocumentTotals({
    items: parsedItems,
    vatEnabled: vatEnabled && supplierVatValid,
    discountPercent: docDiscountNum,
  });

  const needsCustomerVatFields =
    docType === 'invoice' && vatEnabled && supplierVatValid && totals.total >= 5000;

  const missingOnboarding = !settings.onboardingCompleted && docType === 'invoice';

  const handleSelectProduct = (lineKey: string, prodId: string) => {
    const prod = products.find((p) => p.id === prodId);
    if (!prod) return;
    setLines((prev) =>
      prev.map((l) =>
        l.key === lineKey
          ? {
              ...l,
              isCustom: false,
              productId: prod.id,
              description: prod.name,
              unitPriceStr: String(prod.price),
              costPrice: prod.cost,
            }
          : l
      )
    );
  };

  const addCatalogLine = () => {
    const first = products[0];
    if (!first) return;
    setLines((prev) => [
      ...prev,
      {
        key: makeKey(),
        isCustom: false,
        productId: first.id,
        description: first.name,
        quantityStr: '1',
        unitPriceStr: String(first.price),
        discountStr: '0',
        costPrice: first.cost,
      },
    ]);
  };

  const addCustomLine = () => {
    setLines((prev) => [
      ...prev,
      {
        key: makeKey(),
        isCustom: true,
        productId: '',
        description: '',
        quantityStr: '1',
        unitPriceStr: '0',
        discountStr: '0',
        costPrice: 0,
      },
    ]);
  };

  const validateClient = (targetStatus: 'Draft' | 'Sent'): string[] => {
    const errs: string[] = [];
    if (!selectedCustomer) errs.push('Please select a customer.');
    if (!issueDate || !dueDate) errs.push('Issue date and due date are required.');
    if (issueDate && dueDate && dueDate < issueDate) {
      errs.push('Due / valid-until date cannot be earlier than the issue date.');
    }
    if (lines.length === 0) errs.push('Add at least one line item.');
    lines.forEach((l, idx) => {
      const q = Number(l.quantityStr);
      const p = Number(l.unitPriceStr);
      const d = Number(l.discountStr);
      if (!l.description.trim()) errs.push(`Line ${idx + 1}: Description is required.`);
      if (!l.quantityStr.trim() || !Number.isFinite(q) || q <= 0) {
        errs.push(`Line ${idx + 1}: Quantity must be greater than 0.`);
      }
      if (!l.unitPriceStr.trim() || !Number.isFinite(p) || p < 0) {
        errs.push(`Line ${idx + 1}: Unit price cannot be negative.`);
      }
      const maxLineDisc = isOwner ? 100 : 15;
      if (!Number.isFinite(d) || d < 0 || d > maxLineDisc) {
        errs.push(`Line ${idx + 1}: Line discount must be between 0% and ${maxLineDisc}%.`);
      }
    });
    if (targetStatus === 'Sent' && docType === 'invoice') {
      if (missingOnboarding) {
        errs.push('Complete business onboarding (Company Name, Address, Banking in Settings) before sending invoices.');
      }
      if (needsCustomerVatFields && selectedCustomer) {
        if (!selectedCustomer.address || !selectedCustomer.vatNumber || !isValidSAVatNumber(selectedCustomer.vatNumber)) {
          errs.push(
            'SARS requires recipient physical address and valid 10-digit VAT number on Tax Invoices of R 5 000 or more.'
          );
        }
      }
    }
    return errs;
  };

  const handleSave = async (targetStatus: 'Draft' | 'Sent') => {
    const errs = validateClient(targetStatus);
    if (errs.length > 0) {
      setFormErrors(errs);
      return;
    }
    setFormErrors([]);
    if (!selectedCustomer) return;

    setBusy(true);
    try {
      const payload = {
        type: docType as DocumentType,
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        customerCompany: selectedCustomer.company,
        customerPhone: selectedCustomer.phone,
        customerAddress: selectedCustomer.address,
        customerVatNumber: selectedCustomer.vatNumber,
        issueDate,
        dueDate,
        items: parsedItems,
        vatEnabled: vatEnabled && supplierVatValid,
        discountPercent: docDiscountNum,
        status: targetStatus,
        notes: notes.trim() || undefined,
        allowBackorder: allowBackorder && isOwner,
      };

      if (editingDoc) {
        const patchRes = await updateDocument(editingDoc.id, payload);
        if (!patchRes.ok) {
          setFormErrors([patchRes.error]);
          return;
        }
        onCreated?.(patchRes.data);
        onClose();
        return;
      }

      const res = await createDocument(payload);
      if (!res.ok) {
        setFormErrors([res.error]);
        return;
      }
      onCreated?.(res.data);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const documentTitleLabel =
    docType === 'quote' ? 'Quotation' : vatEnabled && supplierVatValid ? 'Tax Invoice' : 'Invoice';

  return (
    <Modal
      open
      onClose={onClose}
      title={isEditing ? `Edit Draft ${editingDoc?.number}` : `Create ${documentTitleLabel}`}
      subtitle="All line totals, SA 15% VAT, and sequential document numbers are verified server-side."
      size="xl"
      closeDisabled={busy}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm font-medium text-stone-700 bg-white border border-stone-300 rounded-lg hover:bg-stone-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSave('Draft')}
            disabled={busy}
            className="min-h-[44px] px-4 py-2 text-sm font-semibold text-[#231F1B] bg-stone-100 hover:bg-stone-200 border border-stone-300 rounded-lg disabled:opacity-60"
          >
            {busy ? 'Saving...' : 'Save as Draft'}
          </button>
          {!isEditing && (
            <button
              type="button"
              onClick={() => void handleSave('Sent')}
              disabled={busy}
              className="min-h-[44px] px-5 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg disabled:opacity-60"
            >
              {busy ? 'Issuing...' : `Issue & Send ${docType === 'quote' ? 'Quote' : 'Invoice'}`}
            </button>
          )}
        </>
      }
    >
      <div className="space-y-5">
        {formErrors.length > 0 && (
          <div role="alert" className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900 space-y-1">
            <div className="font-semibold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" /> Please resolve the following:
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-xs">
              {formErrors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </div>
        )}

        {!isEditing && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setDocType('invoice')}
              className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
                docType === 'invoice'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
              }`}
            >
              {vatEnabled && supplierVatValid ? 'Tax Invoice (INV)' : 'Invoice (INV)'}
            </button>
            <button
              type="button"
              onClick={() => setDocType('quote')}
              className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
                docType === 'quote'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
              }`}
            >
              Quotation (QUO)
            </button>
          </div>
        )}

        {/* Customer picker + Dates */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label htmlFor={custSearchId} className="block text-sm font-medium text-stone-800">
              Customer <span className="text-red-700">*</span>
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-stone-500 absolute left-3 top-3" aria-hidden="true" />
              <input
                id={custSearchId}
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Filter customers by name, company, or email..."
                className="w-full pl-9 pr-3 py-2 text-base sm:text-sm border border-stone-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#A0431C]"
              />
            </div>
            <label htmlFor={custSelectId} className="sr-only">
              Select matching customer
            </label>
            <select
              id={custSelectId}
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#A0431C]"
            >
              <option value="">-- Select customer --</option>
              {filteredCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.company ? `${c.company} (${c.name})` : c.name}
                </option>
              ))}
            </select>
            {selectedCustomer && (
              <div className="text-xs text-stone-600 bg-stone-50 border border-stone-200 rounded-lg px-3 py-2">
                {selectedCustomer.address || 'No physical address on file'} ·{' '}
                {selectedCustomer.vatNumber ? `VAT ${selectedCustomer.vatNumber}` : 'No VAT number'}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 content-start">
            <div>
              <label htmlFor={issueId} className="block text-sm font-medium text-stone-800 mb-1">
                Issue Date <span className="text-red-700">*</span>
              </label>
              <input
                id={issueId}
                type="date"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={dueId} className="block text-sm font-medium text-stone-800 mb-1">
                {docType === 'quote' ? 'Valid Until' : 'Due Date'} <span className="text-red-700">*</span>
              </label>
              <input
                id={dueId}
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={discountId} className="block text-sm font-medium text-stone-800 mb-1">
                Doc Discount % (max {isOwner ? 50 : 15}%)
              </label>
              <input
                id={discountId}
                type="text"
                inputMode="decimal"
                value={discountStr}
                onChange={(e) => setDiscountStr(e.target.value)}
                onBlur={() => {
                  const n = Math.min(isOwner ? 50 : 15, Math.max(0, Number(discountStr) || 0));
                  setDiscountStr(String(n));
                }}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div className="flex items-end pb-2">
              <label htmlFor={vatId} className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
                <input
                  id={vatId}
                  type="checkbox"
                  disabled={!supplierVatValid}
                  checked={vatEnabled && supplierVatValid}
                  onChange={(e) => setVatEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#A0431C]"
                />
                <span>Include 15% VAT</span>
              </label>
            </div>
          </div>
        </div>

        {!supplierVatValid && (
          <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700">
            Supplier VAT number is not configured in Settings — document will be issued as a non-VAT{' '}
            <strong>Invoice</strong> (not a SARS Tax Invoice).
          </div>
        )}

        {needsCustomerVatFields &&
          (!selectedCustomer?.address ||
            !selectedCustomer?.vatNumber ||
            !isValidSAVatNumber(selectedCustomer.vatNumber)) && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Tax Invoices of R 5 000 or more require the customer&apos;s physical address and 10-digit VAT number. Update
              their record on the Customers page before sending.
            </div>
          )}

        {/* Line Items */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold text-[#231F1B]">Line Items</div>
            <div className="flex flex-wrap gap-2">
              {products.length > 0 && (
                <button
                  type="button"
                  onClick={addCatalogLine}
                  className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-[#A0431C] bg-orange-50 hover:bg-orange-100 rounded-lg"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" /> Add Catalog Item
                </button>
              )}
              <button
                type="button"
                onClick={addCustomLine}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-[#231F1B] bg-stone-100 hover:bg-stone-200 rounded-lg"
              >
                <Plus className="w-4 h-4" aria-hidden="true" /> Add Custom Line
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {lines.map((line, index) => {
              const prod = !line.isCustom ? products.find((p) => p.id === line.productId) : undefined;
              const qtyNum = Number(line.quantityStr) || 0;
              const shortStock = prod && !prod.isService && qtyNum > prod.quantity;

              return (
                <div key={line.key} className="p-3.5 rounded-lg border border-stone-200 bg-stone-50/70 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-5">
                      <label htmlFor={`${line.key}-item`} className="block text-xs font-medium text-stone-700 mb-1">
                        {line.isCustom ? `Custom Description #${index + 1}` : `Product / Service #${index + 1}`}
                      </label>
                      {line.isCustom ? (
                        <input
                          id={`${line.key}-item`}
                          type="text"
                          value={line.description}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, description: e.target.value } : l))
                            )
                          }
                          placeholder="e.g. Call-out & diagnostic labour"
                          className="w-full px-3 py-2 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
                        />
                      ) : (
                        <select
                          id={`${line.key}-item`}
                          value={line.productId}
                          onChange={(e) => handleSelectProduct(line.key, e.target.value)}
                          className="w-full px-3 py-2 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
                        >
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatZAR(p.price)})
                            </option>
                          ))}
                        </select>
                      )}
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor={`${line.key}-qty`} className="block text-xs font-medium text-stone-700 mb-1">
                        Qty
                      </label>
                      <input
                        id={`${line.key}-qty`}
                        type="text"
                        inputMode="decimal"
                        value={line.quantityStr}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, quantityStr: e.target.value } : l))
                          )
                        }
                        onBlur={() => {
                          const n = Number(line.quantityStr);
                          if (!line.quantityStr.trim() || !Number.isFinite(n) || n <= 0) {
                            setLines((prev) =>
                              prev.map((l) => (l.key === line.key ? { ...l, quantityStr: '1' } : l))
                            );
                          }
                        }}
                        className="w-full px-2.5 py-2 text-base sm:text-sm font-mono border border-stone-300 rounded-lg bg-white"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor={`${line.key}-price`} className="block text-xs font-medium text-stone-700 mb-1">
                        Unit Price (R)
                      </label>
                      <input
                        id={`${line.key}-price`}
                        type="text"
                        inputMode="decimal"
                        value={line.unitPriceStr}
                        readOnly={!line.isCustom && !isOwner}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, unitPriceStr: e.target.value } : l))
                          )
                        }
                        className={`w-full px-2.5 py-2 text-base sm:text-sm font-mono border border-stone-300 rounded-lg ${
                          !line.isCustom && !isOwner ? 'bg-stone-100 text-stone-600' : 'bg-white'
                        }`}
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor={`${line.key}-disc`} className="block text-xs font-medium text-stone-700 mb-1">
                        Disc %
                      </label>
                      <input
                        id={`${line.key}-disc`}
                        type="text"
                        inputMode="decimal"
                        value={line.discountStr}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l) => (l.key === line.key ? { ...l, discountStr: e.target.value } : l))
                          )
                        }
                        className="w-full px-2.5 py-2 text-base sm:text-sm font-mono border border-stone-300 rounded-lg bg-white"
                      />
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setLines((prev) => prev.filter((l) => l.key !== line.key))}
                        disabled={lines.length === 1}
                        aria-label={`Remove line ${index + 1}`}
                        className="min-h-[44px] min-w-[44px] rounded-lg text-stone-600 hover:bg-red-50 hover:text-red-700 flex items-center justify-center disabled:opacity-40"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {prod && !prod.isService && (
                    <div className="flex flex-wrap items-center justify-between text-xs">
                      <span className={shortStock ? 'text-red-700 font-semibold' : 'text-stone-600'}>
                        Available stock: {prod.quantity}
                        {shortStock ? ' — Exceeds stock on hand!' : ''}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {isOwner && docType === 'invoice' && (
          <label htmlFor={backorderId} className="flex items-center gap-2 text-sm text-stone-700 cursor-pointer">
            <input
              id={backorderId}
              type="checkbox"
              checked={allowBackorder}
              onChange={(e) => setAllowBackorder(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Owner override: allow issuing invoice on backorder if stock goes negative</span>
          </label>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
          <div>
            <label htmlFor={notesId} className="block text-sm font-medium text-stone-800 mb-1">
              Document Notes
            </label>
            <textarea
              id={notesId}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Delivery instructions, quote validity notes, or EFT reference..."
              className="w-full px-3 py-2 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>

          <div className="bg-stone-50 border border-stone-200 rounded-lg p-4 space-y-1.5 text-sm">
            <div className="flex justify-between text-stone-600">
              <span>Subtotal (Excl. VAT)</span>
              <span className="font-mono font-medium">{formatZAR(totals.subtotal)}</span>
            </div>
            {docDiscountNum > 0 && (
              <div className="flex justify-between text-stone-600">
                <span>Discount ({docDiscountNum}%)</span>
                <span className="font-mono text-red-700">-{formatZAR(totals.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-stone-600">
              <span>SA VAT ({vatEnabled && supplierVatValid ? '15%' : '0%'})</span>
              <span className="font-mono font-medium">{formatZAR(totals.vatAmount)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-stone-200 text-base font-bold text-[#231F1B]">
              <span>Total (ZAR)</span>
              <span className="font-mono">{formatZAR(totals.total)}</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
