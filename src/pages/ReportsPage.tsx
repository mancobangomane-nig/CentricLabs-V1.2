import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, Package, Printer, RefreshCw } from 'lucide-react';
import { InventoryValuationReport, ReconciliationSummary, useApp } from '../context/AppContext';
import { DonutBreakdownChart, IncomeExpenseChart } from '../components/Charts';
import {
  calcDocumentTotals,
  centsToRands,
  downloadCSV,
  formatDisplayDate,
  formatZAR,
  getDocumentBalance,
  roundHalfUpCents,
} from '../utils/format';

function getTwoMonthVatPeriod(isoDate: string): string {
  const [yStr, mStr] = isoDate.split('-');
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  const startMonth = m % 2 === 1 ? m : m - 1;
  const endMonth = startMonth + 1;
  const names = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${y} · ${names[startMonth]}-${names[endMonth]}`;
}

export function ReportsPage() {
  const {
    documents,
    expenses,
    settings,
    isStaff,
    logAuditExport,
    fetchReconciliation,
    fetchInventoryValuation,
  } = useApp();

  const [tab, setTab] = useState<'pnl' | 'vat' | 'reconciliation' | 'valuation'>('pnl');
  const [reconData, setReconData] = useState<ReconciliationSummary | null>(null);
  const [reconLoading, setReconLoading] = useState(false);
  const [reconError, setReconError] = useState('');
  const [valData, setValData] = useState<InventoryValuationReport | null>(null);
  const [valLoading, setValLoading] = useState(false);
  const [valError, setValError] = useState('');

  const loadReconciliation = useCallback(async () => {
    setReconLoading(true);
    setReconError('');
    try {
      const res = await fetchReconciliation();
      if (!res.ok) {
        setReconError(res.error);
        return;
      }
      setReconData(res.data);
    } finally {
      setReconLoading(false);
    }
  }, [fetchReconciliation]);

  const loadValuation = useCallback(async () => {
    setValLoading(true);
    setValError('');
    try {
      const res = await fetchInventoryValuation();
      if (!res.ok) {
        setValError(res.error);
        return;
      }
      setValData(res.data);
    } finally {
      setValLoading(false);
    }
  }, [fetchInventoryValuation]);

  useEffect(() => {
    if (isStaff) return;
    if (tab === 'reconciliation') void loadReconciliation();
    if (tab === 'valuation') void loadValuation();
  }, [tab, isStaff, loadReconciliation, loadValuation]);

  const activeInvoices = useMemo(
    () => documents.filter((d) => d.type === 'invoice' && d.status !== 'Draft' && d.status !== 'Voided'),
    [documents]
  );

  const creditNotes = useMemo(
    () => documents.filter((d) => d.type === 'credit_note' && d.status !== 'Voided'),
    [documents]
  );

  const invoiceStats = useMemo(() => {
    let salesExVatCents = 0;
    let outputVatCents = 0;
    let cogsCents = 0;
    let totalCollectedCents = 0;
    let totalOutstandingCents = 0;

    for (const inv of activeInvoices) {
      const t = calcDocumentTotals(inv);
      const b = getDocumentBalance(inv, documents);
      salesExVatCents += t.afterDiscountCents;
      outputVatCents += t.vatCents;
      cogsCents += t.totalCostCents;
      totalCollectedCents += b.paidCents;
      totalOutstandingCents += b.balanceCents;
    }

    for (const cn of creditNotes) {
      const t = calcDocumentTotals(cn);
      salesExVatCents -= t.afterDiscountCents;
      outputVatCents -= t.vatCents;
      cogsCents -= t.totalCostCents;
    }

    // Exclude Declined expenses and keep Stock purchases tracked via COGS
    let operatingExpensesExVatCents = 0;
    let stockPurchasesCents = 0;
    for (const e of expenses) {
      if (e.approvalStatus === 'Declined') continue;
      const amtCents = roundHalfUpCents(e.amount);
      const vatCents = roundHalfUpCents(e.vatAmount || 0);
      if (e.category === 'Stock') {
        stockPurchasesCents += amtCents;
      } else {
        operatingExpensesExVatCents += Math.max(0, amtCents - vatCents);
      }
    }

    const grossProfitCents = salesExVatCents - cogsCents;
    const netProfitCents = grossProfitCents - operatingExpensesExVatCents;

    return {
      salesExVat: centsToRands(salesExVatCents),
      outputVat: centsToRands(outputVatCents),
      cogs: centsToRands(cogsCents),
      operatingExpensesExVat: centsToRands(operatingExpensesExVatCents),
      stockPurchases: centsToRands(stockPurchasesCents),
      grossProfit: centsToRands(grossProfitCents),
      netProfit: centsToRands(netProfitCents),
      totalCollected: centsToRands(totalCollectedCents),
      totalOutstanding: centsToRands(totalOutstandingCents),
    };
  }, [activeInvoices, creditNotes, documents, expenses]);

  const expenseBreakdown = useMemo(() => {
    const mapCents = new Map<string, number>();
    const colors: Record<string, string> = {
      Rent: '#231F1B',
      Fuel: '#A0431C',
      Data: '#6B7A4B',
      Salaries: '#8C6D46',
      Marketing: '#4F6672',
    };
    for (const e of expenses) {
      if (e.category === 'Stock' || e.approvalStatus === 'Declined') continue;
      const exVatCents = Math.max(0, roundHalfUpCents(e.amount) - roundHalfUpCents(e.vatAmount || 0));
      mapCents.set(e.category, (mapCents.get(e.category) || 0) + exVatCents);
    }
    return Array.from(mapCents.entries()).map(([label, cents]) => ({
      label,
      value: centsToRands(cents),
      color: colors[label] || '#78716C',
    }));
  }, [expenses]);

  const vatPeriods = useMemo(() => {
    const map = new Map<
      string,
      {
        period: string;
        outputVatCents: number;
        inputVatCents: number;
        standardSalesCents: number;
        zeroRatedSalesCents: number;
        exemptOrNonVatSalesCents: number;
      }
    >();

    const getBucket = (p: string) =>
      map.get(p) || {
        period: p,
        outputVatCents: 0,
        inputVatCents: 0,
        standardSalesCents: 0,
        zeroRatedSalesCents: 0,
        exemptOrNonVatSalesCents: 0,
      };

    for (const inv of activeInvoices) {
      const p = getTwoMonthVatPeriod(inv.issueDate);
      const curr = getBucket(p);
      const t = calcDocumentTotals(inv);
      curr.outputVatCents += t.vatCents;
      curr.standardSalesCents += t.standardSubtotalCents;
      curr.zeroRatedSalesCents += t.zeroRatedSubtotalCents;
      curr.exemptOrNonVatSalesCents += t.exemptSubtotalCents + t.nonVatableSubtotalCents;
      map.set(p, curr);
    }

    for (const cn of creditNotes) {
      const p = getTwoMonthVatPeriod(cn.issueDate);
      const curr = getBucket(p);
      const t = calcDocumentTotals(cn);
      curr.outputVatCents -= t.vatCents;
      curr.standardSalesCents -= t.standardSubtotalCents;
      curr.zeroRatedSalesCents -= t.zeroRatedSubtotalCents;
      curr.exemptOrNonVatSalesCents -= t.exemptSubtotalCents + t.nonVatableSubtotalCents;
      map.set(p, curr);
    }

    for (const exp of expenses) {
      if ((exp.approvalStatus || 'Approved') !== 'Approved') continue;
      const p = getTwoMonthVatPeriod(exp.date);
      const curr = getBucket(p);
      curr.inputVatCents += roundHalfUpCents(exp.vatAmount || 0);
      map.set(p, curr);
    }

    return Array.from(map.values())
      .map((v) => ({
        period: v.period,
        standardSalesExVat: centsToRands(v.standardSalesCents),
        zeroRatedSales: centsToRands(v.zeroRatedSalesCents),
        exemptOrNonVatSales: centsToRands(v.exemptOrNonVatSalesCents),
        outputVat: centsToRands(v.outputVatCents),
        inputVat: centsToRands(v.inputVatCents),
        netVat: centsToRands(v.outputVatCents - v.inputVatCents),
      }))
      .sort((a, b) => b.period.localeCompare(a.period));
  }, [activeInvoices, creditNotes, expenses]);

  const handleExportVatCsv = () => {
    downloadCSV(
      'centriclabs-vat-summary.csv',
      [
        'VAT Period (2-Month)',
        'Standard Sales (15% Excl. VAT)',
        'Zero-Rated Sales (0%)',
        'Exempt / Non-VAT Sales',
        'Output VAT',
        'Input VAT (Approved Expenses Only)',
        'Net VAT Payable/(Refundable)',
      ],
      vatPeriods.map((v) => [
        v.period,
        v.standardSalesExVat.toFixed(2),
        v.zeroRatedSales.toFixed(2),
        v.exemptOrNonVatSales.toFixed(2),
        v.outputVat.toFixed(2),
        v.inputVat.toFixed(2),
        v.netVat.toFixed(2),
      ])
    );
    void logAuditExport('vat-summary-csv', vatPeriods.length);
  };

  const handleExportReconciliationCsv = () => {
    if (!reconData) return;
    downloadCSV(
      'centriclabs-payment-reconciliation.csv',
      ['Invoice No', 'Issue Date', 'Due Date', 'Customer', 'Status', 'Total', 'Credited', 'Net Total', 'Collected', 'Reversed', 'Refunded', 'Balance Due'],
      reconData.rows.map((r) => [
        r.number,
        r.issueDate,
        r.dueDate,
        r.customerName,
        r.status,
        r.total.toFixed(2),
        r.creditedAmount.toFixed(2),
        r.netTotal.toFixed(2),
        r.paidAmount.toFixed(2),
        r.reversedAmount.toFixed(2),
        r.refundedAmount.toFixed(2),
        r.balanceDue.toFixed(2),
      ])
    );
    void logAuditExport('payment-reconciliation-csv', reconData.rows.length);
  };

  const handleExportValuationCsv = () => {
    if (!valData) return;
    downloadCSV(
      'centriclabs-inventory-valuation.csv',
      ['SKU', 'Product', 'Qty On Hand', 'Weighted Avg Cost', 'Valuation Method', 'Total Valuation (ZAR)'],
      valData.items.map((item) => [
        item.sku,
        item.name,
        item.quantity,
        item.weightedAvgCost.toFixed(2),
        valData.method,
        item.valuationAmount.toFixed(2),
      ])
    );
    void logAuditExport('inventory-valuation-csv', valData.items.length);
  };

  const handlePrint = () => {
    document.body.classList.add('has-print-area');
    window.print();
    setTimeout(() => document.body.classList.remove('has-print-area'), 1000);
  };

  if (isStaff) {
    return (
      <div className="bg-white border border-stone-200 rounded-xl p-8 text-center">
        <h1 tabIndex={-1} className="text-xl font-bold text-[#231F1B] outline-none">
          Financial Reports Restricted
        </h1>
        <p className="text-sm text-stone-600 mt-1">
          Only workspace Owners and Accountants can view Profit &amp; Loss, VAT, Reconciliation, and Valuation reports.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Financial Reports &amp; SA VAT Summary
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Accounting basis: <strong>Accrual basis, ex-VAT</strong> (Stock purchases excluded from operating expenses to
            prevent COGS double-counting).
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handlePrint}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-50"
          >
            <Printer className="w-4 h-4" aria-hidden="true" /> Print Report
          </button>
          {tab === 'vat' || tab === 'pnl' ? (
            <button
              type="button"
              onClick={handleExportVatCsv}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> Export VAT CSV
            </button>
          ) : tab === 'reconciliation' ? (
            <button
              type="button"
              disabled={!reconData}
              onClick={handleExportReconciliationCsv}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white disabled:opacity-50"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> Export Reconciliation CSV
            </button>
          ) : (
            <button
              type="button"
              disabled={!valData}
              onClick={handleExportValuationCsv}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white disabled:opacity-50"
            >
              <Download className="w-4 h-4" aria-hidden="true" /> Export Valuation CSV
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 no-print">
        {(
          [
            { id: 'pnl', label: 'Profit & Loss (Accrual, Ex-VAT)' },
            { id: 'vat', label: 'VAT Summary (2-Month Periods)' },
            { id: 'reconciliation', label: 'Payment Reconciliation' },
            { id: 'valuation', label: 'Inventory Valuation' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
              tab === t.id
                ? 'bg-[#231F1B] text-white border-[#231F1B]'
                : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div id="print-area" className="space-y-6">
        {tab === 'pnl' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Net Sales (Excl. VAT)</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#231F1B] mt-1">
                  {formatZAR(invoiceStats.salesExVat)}
                </div>
                <div className="text-xs text-stone-600 mt-1">
                  Gross Profit: <span className="font-mono tabular-nums">{formatZAR(invoiceStats.grossProfit)}</span>
                </div>
              </div>
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Operating Expenses (Ex-Stock)</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-[#231F1B] mt-1">
                  {formatZAR(invoiceStats.operatingExpensesExVat)}
                </div>
                <div className="text-xs text-stone-600 mt-1">
                  Stock purchases ({formatZAR(invoiceStats.stockPurchases)}) tracked via COGS
                </div>
              </div>
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Net Operating Profit</div>
                <div
                  className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
                    invoiceStats.netProfit >= 0 ? 'text-[#A0431C]' : 'text-red-700'
                  }`}
                >
                  {formatZAR(invoiceStats.netProfit)}
                </div>
                <div className="text-xs text-stone-600 mt-1">Accrual basis, ex-VAT</div>
              </div>
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Cash Collected vs Unpaid</div>
                <div className="text-lg font-bold font-mono tabular-nums text-[#A0431C] mt-1">
                  {formatZAR(invoiceStats.totalCollected)}
                </div>
                <div className="text-xs text-stone-600 mt-1">
                  Balance owed:{' '}
                  <span className="font-mono tabular-nums font-semibold">{formatZAR(invoiceStats.totalOutstanding)}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-3">
                <h2 className="text-base font-bold text-[#231F1B]">Income vs Operating Expenses</h2>
                <IncomeExpenseChart
                  data={[
                    {
                      label: 'Period Total',
                      income: Math.max(0, invoiceStats.salesExVat),
                      expenses: Math.max(0, invoiceStats.operatingExpensesExVat),
                    },
                  ]}
                />
              </div>

              <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-3">
                <h2 className="text-base font-bold text-[#231F1B]">Operating Expense Breakdown (Ex-VAT)</h2>
                {expenseBreakdown.length === 0 ? (
                  <p className="text-sm text-stone-600 py-8 text-center">No operating expenses recorded yet.</p>
                ) : (
                  <DonutBreakdownChart slices={expenseBreakdown} />
                )}
              </div>
            </div>
          </>
        )}

        {tab === 'vat' && (
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  SA 2-Month VAT Working Summary (
                  {settings.vatRegistered !== false && settings.vatNumber
                    ? `VAT ${settings.vatNumber}`
                    : 'Not VAT registered'}
                  )
                </h2>
                <p className="text-xs text-stone-600 mt-1">
                  <strong>Important Disclaimer:</strong> Operational working aid only — NOT an official SARS VAT201
                  return. Input VAT counts Approved expenses only; output VAT nets non-voided credit notes across
                  Standard, Zero-Rated, Exempt, and Non-Vatable supplies.
                </p>
              </div>
            </div>

            {vatPeriods.length === 0 ? (
              <div className="p-8 text-center text-sm text-stone-600">No invoices or expenses recorded yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-stone-50 border-b border-stone-200">
                    <tr>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">VAT Period</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                        Standard 15% (Excl.)
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                        Zero-Rated (0%)
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                        Exempt / Non-VAT
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Output VAT</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                        Input VAT (Approved)
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                        Net VAT Payable
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {vatPeriods.map((v) => (
                      <tr key={v.period}>
                        <td className="px-4 py-3 font-semibold text-[#231F1B]">{v.period}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-stone-700">
                          {formatZAR(v.standardSalesExVat)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-stone-700">
                          {formatZAR(v.zeroRatedSales)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-stone-700">
                          {formatZAR(v.exemptOrNonVatSales)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#231F1B]">
                          {formatZAR(v.outputVat)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#A0431C]">
                          {formatZAR(v.inputVat)}
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
                            v.netVat >= 0 ? 'text-[#231F1B]' : 'text-emerald-700'
                          }`}
                        >
                          {formatZAR(v.netVat)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === 'reconciliation' && (
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  Invoice, Credit Note &amp; Payment Reconciliation
                </h2>
                <p className="text-xs text-stone-600 mt-0.5">
                  Ledger tie-out between issued invoices, linked credit notes, settled payments, reversals, and refunds.
                </p>
              </div>
              <button
                type="button"
                disabled={reconLoading}
                onClick={() => void loadReconciliation()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] no-print"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${reconLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>

            {reconError && (
              <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
                {reconError}
              </div>
            )}

            {reconLoading && !reconData ? (
              <div className="p-8 text-center text-sm text-stone-600">Loading reconciliation ledger...</div>
            ) : reconData ? (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200">
                    <div className="text-xs text-stone-600">Total Invoiced</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#231F1B]">
                      {formatZAR(reconData.summary.totalInvoiced)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200">
                    <div className="text-xs text-stone-600">Less: Credit Notes</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#231F1B]">
                      -{formatZAR(reconData.summary.totalCredited)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200">
                    <div className="text-xs text-stone-600">Net Collected</div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-800">
                      {formatZAR(reconData.summary.totalCollected)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-stone-50 border border-stone-200">
                    <div className="text-xs text-stone-600">Reversed / Refunded</div>
                    <div className="text-base font-bold font-mono tabular-nums text-stone-700">
                      {formatZAR(reconData.summary.totalReversed + reconData.summary.totalRefunded)}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-lg bg-orange-50 border border-orange-200">
                    <div className="text-xs text-[#6E2D10]">Outstanding Balance</div>
                    <div className="text-base font-bold font-mono tabular-nums text-[#A0431C]">
                      {formatZAR(reconData.summary.outstanding)}
                    </div>
                  </div>
                </div>

                {reconData.rows.length === 0 ? (
                  <div className="p-8 text-center text-sm text-stone-600">No issued invoices to reconcile yet.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-stone-50 border-b border-stone-200">
                        <tr>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Invoice</th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Customer</th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Date</th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Status</th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Total
                          </th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Credited
                          </th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Net Paid
                          </th>
                          <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Balance Due
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 text-sm">
                        {reconData.rows.map((r) => (
                          <tr key={r.documentId}>
                            <td className="px-3 py-2.5 font-mono font-bold text-[#231F1B]">{r.number}</td>
                            <td className="px-3 py-2.5 text-stone-800">{r.customerName}</td>
                            <td className="px-3 py-2.5 text-xs text-stone-600">{formatDisplayDate(r.issueDate)}</td>
                            <td className="px-3 py-2.5 text-xs font-semibold">{r.status}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatZAR(r.total)}</td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-stone-600">
                              {r.creditedAmount > 0 ? `-${formatZAR(r.creditedAmount)}` : '—'}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-800">
                              {formatZAR(r.paidAmount)}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-[#A0431C]">
                              {formatZAR(r.balanceDue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}

        {tab === 'valuation' && (
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  Stock Valuation Report (
                  {(valData?.method || settings.valuationMethod) === 'fifo'
                    ? 'FIFO Lot Costing'
                    : 'Weighted Average Cost'}
                  )
                </h2>
                <p className="text-xs text-stone-600 mt-0.5">
                  Calculated deterministically in integer cents from GRN receipts and active stock on hand.
                </p>
              </div>
              <button
                type="button"
                disabled={valLoading}
                onClick={() => void loadValuation()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] no-print"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${valLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
            </div>

            {valError && (
              <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
                {valError}
              </div>
            )}

            {valLoading && !valData ? (
              <div className="p-8 text-center text-sm text-stone-600">Loading inventory valuation...</div>
            ) : valData ? (
              <>
                <div className="p-4 rounded-xl bg-stone-50 border border-stone-200 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-sm font-semibold text-stone-700">
                    Total On-Hand Inventory Valuation ({valData.items.length} tracked SKUs)
                  </span>
                  <span className="text-xl font-bold font-mono tabular-nums text-[#231F1B]">
                    {formatZAR(valData.totalValuation)}
                  </span>
                </div>

                {valData.items.length === 0 ? (
                  <div className="p-8 text-center text-sm text-stone-600">No physical inventory items found.</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-stone-50 border-b border-stone-200">
                        <tr>
                          <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">SKU</th>
                          <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase">Product</th>
                          <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Qty On Hand
                          </th>
                          <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Unit Cost (Avg)
                          </th>
                          <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            FIFO Lots
                          </th>
                          <th className="px-4 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">
                            Total Valuation
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 text-sm">
                        {valData.items.map((item) => (
                          <tr key={item.productId}>
                            <td className="px-4 py-2.5 font-mono text-xs text-stone-600">{item.sku}</td>
                            <td className="px-4 py-2.5 font-medium text-[#231F1B]">{item.name}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">{item.quantity}</td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-stone-700">
                              {formatZAR(item.weightedAvgCost)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-stone-600">
                              {item.fifoLotCount}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold text-[#231F1B]">
                              {formatZAR(item.valuationAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
