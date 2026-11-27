import type { DocumentPayment, LineItem, QuoteInvoice } from '../src/types/index.ts';

export const SA_VAT_RATE = 0.15;

/**
 * Deterministic half-up rounding to integer cents.
 * Handles floating point precision issues (e.g. 10.005 -> 1001 cents).
 */
export function roundHalfUpCents(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  return sign * Math.round((abs + 1e-9) * 100);
}

export function centsToRands(cents: number): number {
  return Math.round(cents) / 100;
}

export function roundMoney(amount: number): number {
  return centsToRands(roundHalfUpCents(amount));
}

export function calcLineTotalsCents(item: Pick<LineItem, 'quantity' | 'unitPrice' | 'costPrice' | 'discountPercent'>) {
  const qty = Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0;
  const unitCents = roundHalfUpCents(item.unitPrice || 0);
  const grossCents = Math.round(qty * unitCents);
  const lineDiscountPct = Math.min(100, Math.max(0, item.discountPercent || 0));
  const lineDiscountCents = Math.round(grossCents * (lineDiscountPct / 100));
  const netCents = Math.max(0, grossCents - lineDiscountCents);
  const costCents = Math.round(qty * roundHalfUpCents(item.costPrice || 0));
  return {
    grossCents,
    lineDiscountCents,
    netCents,
    costCents,
  };
}

export function calcDocumentTotals(
  doc: Pick<QuoteInvoice, 'items' | 'vatEnabled' | 'discountPercent'>
) {
  let subtotalCents = 0;
  let totalCostCents = 0;

  for (const item of doc.items) {
    const line = calcLineTotalsCents(item);
    subtotalCents += line.netCents;
    totalCostCents += line.costCents;
  }

  const docDiscountPct = Math.min(100, Math.max(0, doc.discountPercent || 0));
  const discountCents = Math.round(subtotalCents * (docDiscountPct / 100));
  const afterDiscountCents = Math.max(0, subtotalCents - discountCents);
  const vatCents = doc.vatEnabled ? Math.round(afterDiscountCents * SA_VAT_RATE) : 0;
  const totalCents = afterDiscountCents + vatCents;

  return {
    subtotal: centsToRands(subtotalCents),
    discountAmount: centsToRands(discountCents),
    afterDiscount: centsToRands(afterDiscountCents),
    vatAmount: centsToRands(vatCents),
    total: centsToRands(totalCents),
    totalCost: centsToRands(totalCostCents),
    subtotalCents,
    discountCents,
    afterDiscountCents,
    vatCents,
    totalCents,
    totalCostCents,
  };
}

export function getDocumentPaymentsTotalCents(
  doc: Pick<QuoteInvoice, 'payments' | 'status' | 'items' | 'vatEnabled' | 'discountPercent'>
): number {
  if (Array.isArray(doc.payments) && doc.payments.length > 0) {
    return doc.payments.reduce((sum, p: DocumentPayment) => sum + roundHalfUpCents(p.amount), 0);
  }
  if (doc.status === 'Paid') {
    return calcDocumentTotals(doc).totalCents;
  }
  return 0;
}

export function getDocumentBalance(
  doc: Pick<QuoteInvoice, 'payments' | 'status' | 'items' | 'vatEnabled' | 'discountPercent'>
) {
  const totals = calcDocumentTotals(doc);
  const paidCents = getDocumentPaymentsTotalCents(doc);
  const balanceCents = Math.max(0, totals.totalCents - paidCents);
  return {
    totalCents: totals.totalCents,
    paidCents,
    balanceCents,
    total: totals.total,
    paidAmount: centsToRands(paidCents),
    balanceDue: centsToRands(balanceCents),
  };
}

/**
 * Deterministic South African Rand formatting: "R 12 450.00" or "-R 1 200.50".
 * Built via Intl.NumberFormat('en-US').formatToParts so decimal point and space grouping
 * never drift across ICU / Node / browser locales.
 */
export function formatZAR(amount: number, showDecimals = true): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const cents = roundHalfUpCents(safe);
  const isNegative = cents < 0;
  const absRands = Math.abs(cents) / 100;
  const fractionDigits = showDecimals ? 2 : 0;

  const formatter = new Intl.NumberFormat('en-US', {
    useGrouping: true,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  });

  const parts = formatter.formatToParts(absRands);
  const formattedNumber = parts
    .map((part) => {
      if (part.type === 'group') return ' ';
      return part.value;
    })
    .join('');

  return isNegative ? `-R ${formattedNumber}` : `R ${formattedNumber}`;
}

export function formatShortZAR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  if (abs >= 1_000_000) {
    return `${sign}R ${(abs / 1_000_000).toFixed(1)}m`;
  }
  if (abs >= 10_000) {
    return `${sign}R ${(abs / 1_000).toFixed(1)}k`;
  }
  return formatZAR(safe, false);
}
