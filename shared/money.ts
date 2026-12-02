import type {
  DocumentPayment,
  FifoLot,
  LineItem,
  Product,
  QuoteInvoice,
  StockValuationMethod,
  VatTreatment,
} from '../src/types/index.ts';

export const SA_VAT_RATE = 0.15;
export const SARS_FULL_TAX_INVOICE_THRESHOLD_R = 5000;
export const SARS_FULL_TAX_INVOICE_THRESHOLD_CENTS = 500_000;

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

export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total += roundHalfUpCents(v);
  }
  return total;
}

export function resolveLineVatTreatment(
  item: Pick<LineItem, 'vatTreatment'>,
  doc: Pick<QuoteInvoice, 'vatEnabled' | 'vatTreatment'>
): VatTreatment {
  if (item.vatTreatment) return item.vatTreatment;
  if (doc.vatTreatment) return doc.vatTreatment;
  return doc.vatEnabled ? 'standard' : 'non_vatable';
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
  doc: Pick<QuoteInvoice, 'items' | 'vatEnabled' | 'discountPercent' | 'vatTreatment'>
) {
  let subtotalCents = 0;
  let totalCostCents = 0;
  let standardRawCents = 0;
  let zeroRatedRawCents = 0;
  let exemptRawCents = 0;
  let nonVatableRawCents = 0;

  for (const item of doc.items) {
    const line = calcLineTotalsCents(item);
    subtotalCents += line.netCents;
    totalCostCents += line.costCents;
    const treatment = resolveLineVatTreatment(item, doc);
    if (treatment === 'standard') standardRawCents += line.netCents;
    else if (treatment === 'zero_rated') zeroRatedRawCents += line.netCents;
    else if (treatment === 'exempt') exemptRawCents += line.netCents;
    else nonVatableRawCents += line.netCents;
  }

  const docDiscountPct = Math.min(100, Math.max(0, doc.discountPercent || 0));
  const discountMultiplier = 1 - docDiscountPct / 100;

  const standardAfterDiscountCents = Math.round(standardRawCents * discountMultiplier);
  const zeroRatedAfterDiscountCents = Math.round(zeroRatedRawCents * discountMultiplier);
  const exemptAfterDiscountCents = Math.round(exemptRawCents * discountMultiplier);
  const nonVatableAfterDiscountCents = Math.round(nonVatableRawCents * discountMultiplier);

  const discountCents = Math.round(subtotalCents * (docDiscountPct / 100));
  const afterDiscountCents = Math.max(0, subtotalCents - discountCents);

  // Per-treatment VAT: only standard-rated lines carry 15% VAT
  const vatCents = standardAfterDiscountCents > 0 ? Math.round(standardAfterDiscountCents * SA_VAT_RATE) : 0;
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
    standardSubtotalCents: standardAfterDiscountCents,
    zeroRatedSubtotalCents: zeroRatedAfterDiscountCents,
    exemptSubtotalCents: exemptAfterDiscountCents,
    nonVatableSubtotalCents: nonVatableAfterDiscountCents,
    hasVatableSupply: standardAfterDiscountCents > 0 || zeroRatedAfterDiscountCents > 0,
  };
}

export function getDocumentPaymentsTotalCents(
  doc: Pick<QuoteInvoice, 'payments' | 'status' | 'items' | 'vatEnabled' | 'discountPercent' | 'vatTreatment'>
): number {
  if (Array.isArray(doc.payments) && doc.payments.length > 0) {
    let total = 0;
    for (const p of doc.payments as DocumentPayment[]) {
      if (p.reversed) continue;
      total += roundHalfUpCents(p.amount);
    }
    return Math.max(0, total);
  }
  if (doc.status === 'Paid') {
    return calcDocumentTotals(doc).totalCents;
  }
  return 0;
}

export interface InvoiceCreditSummary {
  creditNoteCount: number;
  creditedTotalCents: number;
  creditedSubtotalCents: number;
  creditedVatCents: number;
  creditedCostCents: number;
  creditedByLineId: Record<string, number>;
  restockedByLineId: Record<string, number>;
  restockedByProductId: Record<string, number>;
  refundedViaCreditsCents: number;
  hasFullCreditNote: boolean;
}

export type DocumentBalanceInput = Pick<
  QuoteInvoice,
  'items' | 'vatEnabled' | 'discountPercent' | 'status'
> &
  Partial<
    Pick<
      QuoteInvoice,
      'id' | 'type' | 'vatTreatment' | 'payments' | 'restockedOnVoid' | 'voidRestockQuantities'
    >
  >;

export function getInvoiceCreditSummary(
  invoice: DocumentBalanceInput,
  allDocuments?: readonly QuoteInvoice[]
): InvoiceCreditSummary {
  const empty: InvoiceCreditSummary = {
    creditNoteCount: 0,
    creditedTotalCents: 0,
    creditedSubtotalCents: 0,
    creditedVatCents: 0,
    creditedCostCents: 0,
    creditedByLineId: {},
    restockedByLineId: {},
    restockedByProductId: {},
    refundedViaCreditsCents: 0,
    hasFullCreditNote: false,
  };

  if (invoice.type && invoice.type !== 'invoice') return empty;

  const restockedByLineId: Record<string, number> = { ...(invoice.voidRestockQuantities || {}) };
  const restockedByProductId: Record<string, number> = {};

  if (invoice.restockedOnVoid && !invoice.voidRestockQuantities) {
    for (const li of invoice.items) {
      restockedByLineId[li.id] = (restockedByLineId[li.id] || 0) + li.quantity;
      if (li.productId) {
        restockedByProductId[li.productId] = (restockedByProductId[li.productId] || 0) + li.quantity;
      }
    }
  } else {
    for (const li of invoice.items) {
      const rq = restockedByLineId[li.id] || 0;
      if (rq > 0 && li.productId) {
        restockedByProductId[li.productId] = (restockedByProductId[li.productId] || 0) + rq;
      }
    }
  }

  if (!allDocuments || allDocuments.length === 0 || !invoice.id) {
    return { ...empty, restockedByLineId, restockedByProductId };
  }

  const linkedCredits = allDocuments.filter(
    (d) => d.type === 'credit_note' && d.creditForDocumentId === invoice.id && d.status !== 'Voided'
  );

  const creditedByLineId: Record<string, number> = {};
  let creditedTotalCents = 0;
  let creditedSubtotalCents = 0;
  let creditedVatCents = 0;
  let creditedCostCents = 0;
  let refundedViaCreditsCents = 0;
  let hasFullCreditNote = false;

  for (const cn of linkedCredits) {
    const t = calcDocumentTotals(cn);
    creditedTotalCents += t.totalCents;
    creditedSubtotalCents += t.afterDiscountCents;
    creditedVatCents += t.vatCents;
    creditedCostCents += t.totalCostCents;
    if (cn.refundAmount) {
      refundedViaCreditsCents += roundHalfUpCents(cn.refundAmount);
    }
    if (cn.creditNoteKind === 'full') {
      hasFullCreditNote = true;
    }

    for (let i = 0; i < cn.items.length; i++) {
      const cnLine = cn.items[i]!;
      const matchedOrig =
        (cnLine.sourceLineId && invoice.items.find((orig) => orig.id === cnLine.sourceLineId)) ||
        (!cnLine.sourceLineId && cn.creditNoteKind !== 'partial' && cn.creditNoteKind !== 'line_item'
          ? invoice.items[i]
          : undefined);
      const targetKey = matchedOrig?.id || cnLine.sourceLineId || cnLine.productId;
      if (targetKey) {
        creditedByLineId[targetKey] = Math.round(((creditedByLineId[targetKey] || 0) + cnLine.quantity) * 1000) / 1000;
      }
      const restockQty =
        cnLine.restockQty !== undefined ? cnLine.restockQty : cn.restockedItems ? cnLine.quantity : 0;
      if (restockQty > 0) {
        if (targetKey) {
          restockedByLineId[targetKey] = Math.round(((restockedByLineId[targetKey] || 0) + restockQty) * 1000) / 1000;
        }
        if (cnLine.productId) {
          restockedByProductId[cnLine.productId] =
            Math.round(((restockedByProductId[cnLine.productId] || 0) + restockQty) * 1000) / 1000;
        }
      }
    }
  }

  return {
    creditNoteCount: linkedCredits.length,
    creditedTotalCents,
    creditedSubtotalCents,
    creditedVatCents,
    creditedCostCents,
    creditedByLineId,
    restockedByLineId,
    restockedByProductId,
    refundedViaCreditsCents,
    hasFullCreditNote,
  };
}

export function getDocumentBalance(
  doc: DocumentBalanceInput,
  allDocuments?: readonly QuoteInvoice[]
) {
  const totals = calcDocumentTotals(doc);
  const creditSummary = getInvoiceCreditSummary(doc, allDocuments);
  const creditedCents = Math.min(totals.totalCents, creditSummary.creditedTotalCents);
  const netTotalCents = Math.max(0, totals.totalCents - creditedCents);

  let activePaidCents = 0;
  let reversedCents = 0;
  let refundedCents = 0;

  if (Array.isArray(doc.payments) && doc.payments.length > 0) {
    for (const p of doc.payments) {
      const amtCents = roundHalfUpCents(p.amount);
      if (p.reversed) {
        reversedCents += Math.abs(amtCents);
      } else if (p.isRefund || amtCents < 0) {
        refundedCents += Math.abs(amtCents);
        activePaidCents += amtCents;
      } else {
        activePaidCents += amtCents;
      }
    }
  } else if (doc.status === 'Paid') {
    activePaidCents = netTotalCents;
  }

  const paidCents = Math.max(0, activePaidCents);
  const balanceCents = Math.max(0, netTotalCents - paidCents);

  return {
    totalCents: totals.totalCents,
    creditedCents,
    netTotalCents,
    paidCents,
    reversedCents,
    refundedCents,
    balanceCents,
    total: totals.total,
    creditedAmount: centsToRands(creditedCents),
    netTotal: centsToRands(netTotalCents),
    paidAmount: centsToRands(paidCents),
    reversedAmount: centsToRands(reversedCents),
    refundedAmount: centsToRands(refundedCents),
    balanceDue: centsToRands(balanceCents),
  };
}

/**
 * Computes stock unit cost and updates FIFO lots cleanly when deducting stock.
 */
export function consumeStockForValuation(
  product: Product,
  qtyOut: number,
  method: StockValuationMethod = 'weighted_average'
): { unitCost: number; nextLots: FifoLot[] } {
  const existingLots = Array.isArray(product.fifoLots) ? product.fifoLots.map((l) => ({ ...l })) : [];
  if (method !== 'fifo' || existingLots.length === 0 || qtyOut <= 0) {
    return {
      unitCost: roundMoney(product.cost || 0),
      nextLots: existingLots,
    };
  }

  let remainingToConsume = qtyOut;
  let consumedCostCents = 0;
  let consumedQty = 0;

  for (const lot of existingLots) {
    if (remainingToConsume <= 0) break;
    if (lot.quantityRemaining <= 0) continue;
    const take = Math.min(lot.quantityRemaining, remainingToConsume);
    lot.quantityRemaining = Math.round((lot.quantityRemaining - take) * 1000) / 1000;
    consumedCostCents += Math.round(take * roundHalfUpCents(lot.unitCost));
    consumedQty += take;
    remainingToConsume = Math.round((remainingToConsume - take) * 1000) / 1000;
  }

  if (remainingToConsume > 0) {
    consumedCostCents += Math.round(remainingToConsume * roundHalfUpCents(product.cost || 0));
    consumedQty += remainingToConsume;
  }

  const unitCost = consumedQty > 0 ? centsToRands(Math.round(consumedCostCents / consumedQty)) : roundMoney(product.cost || 0);
  return {
    unitCost,
    nextLots: existingLots.filter((l) => l.quantityRemaining > 0.0001),
  };
}

export function computeProductValuationCents(product: Product, method: StockValuationMethod = 'weighted_average'): number {
  if (product.isService || product.quantity <= 0) return 0;
  if (method === 'fifo' && Array.isArray(product.fifoLots) && product.fifoLots.length > 0) {
    let lotQty = 0;
    let lotValCents = 0;
    for (const lot of product.fifoLots) {
      if (lot.quantityRemaining > 0) {
        lotQty += lot.quantityRemaining;
        lotValCents += Math.round(lot.quantityRemaining * roundHalfUpCents(lot.unitCost));
      }
    }
    const diffQty = Math.max(0, product.quantity - lotQty);
    return lotValCents + Math.round(diffQty * roundHalfUpCents(product.cost || 0));
  }
  return Math.round(product.quantity * roundHalfUpCents(product.cost || 0));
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
