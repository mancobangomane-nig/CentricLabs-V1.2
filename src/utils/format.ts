export {
  SA_VAT_RATE,
  SARS_FULL_TAX_INVOICE_THRESHOLD_R,
  SARS_FULL_TAX_INVOICE_THRESHOLD_CENTS,
  roundHalfUpCents,
  centsToRands,
  roundMoney,
  sumCents,
  resolveLineVatTreatment,
  calcLineTotalsCents,
  calcDocumentTotals,
  getDocumentPaymentsTotalCents,
  getInvoiceCreditSummary,
  getDocumentBalance,
  consumeStockForValuation,
  computeProductValuationCents,
  formatZAR,
  formatShortZAR,
} from '../../shared/money.ts';

export {
  SAST_TIMEZONE,
  getTodayISO,
  offsetDateISO,
  addDaysToISO,
  nowSASTTime,
  nowSASTTimestamp,
  formatDisplayDate,
  isValidCalendarISODate,
  isSAWeekendOrHoliday,
  countSAWorkingDays,
  getSAWeekStartISO,
} from '../../shared/dates.ts';

export {
  formatSAPhone,
  escapeCsvCell,
  isValidSAVatNumber,
  isValidSARegNumber,
  isValidSAPhone,
  isValidBranchCode,
  isValidBankAccountNumber,
  isValidEAN13,
} from '../../shared/validators.ts';

import { escapeCsvCell } from '../../shared/validators.ts';

export function buildCSV(headers: string[], rows: (string | number)[][]): string {
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\n');
}

export function downloadCSV(filename: string, headers: string[], rows: (string | number)[][]) {
  const csvContent = buildCSV(headers, rows);
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
