import React, { useId, useMemo, useState } from 'react';
import { AlertTriangle, Plus, Search, Trash2 } from 'lucide-react';
import { isValidSAVatNumber } from '../../shared/validators';
import { useApp } from '../context/AppContext';
import { DeliveryStatus, DocumentType, QuoteInvoice, VatTreatment } from '../types';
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
  vatTreatment: VatTreatment;
}

const VAT_LABELS: { id: VatTreatment; label: string }[] = [
  { id: 'standard', label: '15% Standard VAT' },
  { id: 'zero_rated', label: '0% Zero-Rated' },
  { id: 'exempt', label: 'Exempt Supply' },
  { id: 'non_vatable', label: 'Non-Vatable' },
];

function makeKey() {
  return `line-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function QuoteInvoiceBuilder({ initialType, editingDoc, onClose, onCreated }: QuoteInvoiceBuilderProps) {
  const { customers, products, locations, settings, isOwner, createDocument, updateDocument } = useApp();

  const supplierVatRegistered = settings.vatRegistered !== false && isValidSAVatNumber(settings.vatNumber);
  const defaultVatTreatment: VatTreatment = editingDoc?.vatTreatment
    ? editingDoc.vatTreatment
    : editingDoc
    ? editingDoc.vatEnabled
      ? 'standard'
      : 'non_vatable'
    : supplierVatRegistered && settings.vatEnabledByDefault
    ? 'standard'
    : 'non_vatable';

  const defaultLocationId =
    editingDoc?.locationId ||
    locations.find((l) => l.isDefault)?.id ||
    locations[0]?.id ||
    '';

  const isEditing = Boolean(editingDoc);
  const [docType, setDocType] = useState<'quote' | 'invoice'>(
    editingDoc ? (editingDoc.type === 'quote' ? 'quote' : 'invoice') : initialType
  );
  const [customerId, setCustomerId] = useState(editingDoc?.customerId || customers[0]?.id || '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [issueDate, setIssueDate] = useState(editingDoc?.issueDate || getTodayISO());
  const [supplyDate, setSupplyDate] = useState(editingDoc?.supplyDate || editingDoc?.issueDate || getTodayISO());
  const [dueDate, setDueDate] = useState(editingDoc?.dueDate || addDaysToISO(getTodayISO(), 14));
  const [vatTreatment, setVatTreatment] = useState<VatTreatment>(defaultVatTreatment);
  const [locationId, setLocationId] = useState(defaultLocationId);
  const [deliveryStatus, setDeliveryStatus] = useState<DeliveryStatus>(editingDoc?.deliveryStatus || 'Sent');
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
        vatTreatment: item.vatTreatment || defaultVatTreatment,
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
          vatTreatment: defaultVatTreatment,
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
        vatTreatment: defaultVatTreatment,
      },
    ];
  });

  const custSearchId = useId();
  const custSelectId = useId();
  const issueId = useId();
  const supplyId = useId();
  const dueId = useId();
  const discountId = useId();
  const vatId = useId();
  const locId = useId();
  const delivId = useId();
  const notesId = useId();
  const backorderId = useId();

  const selectedCustomer = customers.find((c) => c.id === customerId);
  const effectiveVatTreatment: VatTreatment = supplierVatRegistered ? vatTreatment : 'non_vatable';
  const effectiveVatEnabled = effectiveVatTreatment === 'standard' || effectiveVatTreatment === 'zero_rated';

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
        vatTreatment: supplierVatRegistered ? line.vatTreatment : ('non_vatable' as VatTreatment),
      };
    });
  }, [lines, supplierVatRegistered]);

  const docDiscountNum = Math.min(isOwner ? 50 : 15, Math.max(0, Number(discountStr) || 0));
  const totals = calcDocumentTotals({
    items: parsedItems,
    vatEnabled: effectiveVatEnabled,
    vatTreatment: effectiveVatTreatment,
    discountPercent: docDiscountNum,
  });

  const isTaxInvoiceDoc = docType === 'invoice' && supplierVatRegistered && effectiveVatTreatment !== 'non_vatable';
  const needsFullTaxInvoiceFields = isTaxInvoiceDoc && totals.total >= 5000;
  const customerNeedsVatNum = needsFullTaxInvoiceFields && selectedCustomer?.vatRegistered !== false;

  const missingOnboarding = !settings.onboardingCompleted && docType === 'invoice';

  const handleDocVatChange = (next: VatTreatment) => {
    setVatTreatment(next);
    setLines((prev) => prev.map((l) => ({ ...l, vatTreatment: next })));
  };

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
        vatTreatment: effectiveVatTreatment,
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
        vatTreatment: effectiveVatTreatment,
      },
    ]);
  };

  const validateClient = (targetStatus: 'Draft' | 'Sent'): string[] => {
    const errs: string[] = [];
    if (!selectedCustomer) errs.push('Please select a customer.');
    if (!issueDate || !supplyDate || !dueDate) errs.push('Issue date, supply date, and due date are required.');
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
      if (needsFullTaxInvoiceFields && selectedCustomer) {
        if (!selectedCustomer.address) {
          errs.push('SARS requires the customer physical address on full Tax Invoices of R 5 000 or more.');
        }
        if (
          customerNeedsVatNum &&
          (!selectedCustomer.vatNumber || !isValidSAVatNumber(selectedCustomer.vatNumber))
        ) {
          errs.push(
            'This VAT-registered customer requires a 10-digit VAT number on Tax Invoices ≥ R 5 000 (or mark customer as Non-VAT Vendor).'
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
        customerVatRegistered: selectedCustomer.vatRegistered,
        issueDate,
        supplyDate,
        dueDate,
        items: parsedItems,
        vatEnabled: effectiveVatEnabled,
        vatTreatment: effectiveVatTreatment,
        discountPercent: docDiscountNum,
        status: targetStatus,
        deliveryStatus: docType === 'invoice' ? (targetStatus === 'Draft' ? 'Not Sent' : deliveryStatus) : undefined,
        locationId: locationId || undefined,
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
    docType === 'quote' ? 'Quotation' : isTaxInvoiceDoc ? 'Tax Invoice' : 'Invoice';

  return (
    <Modal
      open
      onClose={onClose}
      title={isEditing ? `Edit Draft ${editingDoc?.number}` : `Create ${documentTitleLabel}`}
      subtitle="All line totals, SA VAT treatments, and sequential document numbers are verified server-side. Issued documents become immutable."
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
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDocType('invoice')}
              className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
                docType === 'invoice'
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
              }`}
            >
              {supplierVatRegistered && effectiveVatTreatment !== 'non_vatable' ? 'Tax Invoice (INV)' : 'Invoice (INV)'}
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

        {/* Customer picker + Dates + VAT */}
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
                {selectedCustomer.vatRegistered === false
                  ? 'Non-VAT Vendor'
                  : selectedCustomer.vatNumber
                  ? `VAT ${selectedCustomer.vatNumber}`
                  : 'No VAT number'}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 content-start">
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
              <label htmlFor={supplyId} className="block text-sm font-medium text-stone-800 mb-1">
                Supply Date <span className="text-red-700">*</span>
              </label>
              <input
                id={supplyId}
                type="date"
                value={supplyDate}
                onChange={(e) => setSupplyDate(e.target.value)}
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
              <label htmlFor={vatId} className="block text-sm font-medium text-stone-800 mb-1">
                VAT Treatment
              </label>
              <select
                id={vatId}
                disabled={!supplierVatRegistered}
                value={effectiveVatTreatment}
                onChange={(e) => handleDocVatChange(e.target.value as VatTreatment)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white disabled:bg-stone-100"
              >
                {VAT_LABELS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={discountId} className="block text-sm font-medium text-stone-800 mb-1">
                Disc % (max {isOwner ? 50 : 15}%)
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

            {docType === 'invoice' && locations.length > 0 && (
              <div>
                <label htmlFor={locId} className="block text-sm font-medium text-stone-800 mb-1">
                  Warehouse
                </label>
                <select
                  id={locId}
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.code} · {loc.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {docType === 'invoice' && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-stone-50 border border-stone-200 rounded-lg px-3.5 py-2.5 text-xs text-stone-700">
            <div>
              SARS Section 20 Class:{' '}
              <strong className="text-[#231F1B]">
                {!supplierVatRegistered || effectiveVatTreatment === 'non_vatable'
                  ? 'Non-VAT Invoice'
                  : totals.total > 5000
                  ? 'Full Tax Invoice (> R 5 000)'
                  : 'Abridged Tax Invoice (≤ R 5 000)'}
              </strong>
            </div>
            {!isEditing && (
              <div className="flex items-center gap-2">
                <label htmlFor={delivId} className="font-medium text-stone-700">
                  Initial Delivery Status:
                </label>
                <select
                  id={delivId}
                  value={deliveryStatus}
                  onChange={(e) => setDeliveryStatus(e.target.value as DeliveryStatus)}
                  className="px-2.5 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="Sent">Sent / Dispatched</option>
                  <option value="Not Sent">Not Sent (In-Store Hold)</option>
                  <option value="Delivered">Delivered</option>
                </select>
              </div>
            )}
          </div>
        )}

        {!supplierVatRegistered && (
          <div className="p-3 rounded-lg bg-stone-50 border border-stone-200 text-xs text-stone-700">
            Business is not marked VAT Registered with a valid 10-digit VAT number in Settings — document will be issued
            as a non-VAT <strong>Invoice</strong>.
          </div>
        )}

        {needsFullTaxInvoiceFields &&
          (!selectedCustomer?.address ||
            (customerNeedsVatNum && (!selectedCustomer?.vatNumber || !isValidSAVatNumber(selectedCustomer.vatNumber)))) && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Tax Invoices of R 5 000 or more require the customer&apos;s physical address
              {customerNeedsVatNum ? ' and 10-digit VAT number (or mark customer Non-VAT Vendor)' : ''}. Update their
              record on the Customers page before sending.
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
              const locAvail =
                prod && !prod.isService && locationId && prod.locationStock
                  ? prod.locationStock[locationId] ?? prod.quantity
                  : prod?.quantity ?? 0;
              const shortStock = prod && !prod.isService && qtyNum > locAvail;

              return (
                <div key={line.key} className="p-3.5 rounded-lg border border-stone-200 bg-stone-50/70 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className="sm:col-span-4">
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
                      <label htmlFor={`${line.key}-vat`} className="block text-xs font-medium text-stone-700 mb-1">
                        Line VAT
                      </label>
                      <select
                        id={`${line.key}-vat`}
                        disabled={!supplierVatRegistered}
                        value={supplierVatRegistered ? line.vatTreatment : 'non_vatable'}
                        onChange={(e) =>
                          setLines((prev) =>
                            prev.map((l) =>
                              l.key === line.key ? { ...l, vatTreatment: e.target.value as VatTreatment } : l
                            )
                          )
                        }
                        className="w-full px-2 py-2 text-sm border border-stone-300 rounded-lg bg-white disabled:bg-stone-100"
                      >
                        <option value="standard">15%</option>
                        <option value="zero_rated">0% Zero</option>
                        <option value="exempt">Exempt</option>
                        <option value="non_vatable">None</option>
                      </select>
                    </div>

                    <div className="sm:col-span-1">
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
                        className="w-full px-2 py-2 text-base sm:text-sm font-mono border border-stone-300 rounded-lg bg-white"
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
                        Available at selected warehouse: {locAvail} (Total: {prod.quantity})
                        {shortStock ? ' — Exceeds available stock!' : ''}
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
              <span className="font-mono font-medium tabular-nums">{formatZAR(totals.subtotal)}</span>
            </div>
            {docDiscountNum > 0 && (
              <div className="flex justify-between text-stone-600">
                <span>Discount ({docDiscountNum}%)</span>
                <span className="font-mono text-red-700 tabular-nums">-{formatZAR(totals.discountAmount)}</span>
              </div>
            )}
            <div className="flex justify-between text-stone-600">
              <span>SA VAT (15% on Standard lines)</span>
              <span className="font-mono font-medium tabular-nums">{formatZAR(totals.vatAmount)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-stone-200 text-base font-bold text-[#231F1B]">
              <span>Total (ZAR)</span>
              <span className="font-mono tabular-nums">{formatZAR(totals.total)}</span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
