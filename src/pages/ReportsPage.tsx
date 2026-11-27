import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, Printer } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DonutBreakdownChart, IncomeExpenseChart } from '../components/Charts';
import {
  calcDocumentTotals,
  downloadCSV,
  formatZAR,
  getDocumentBalance,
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
  const { documents, expenses, settings, isStaff } = useApp();
  const [tab, setTab] = useState<'pnl' | 'vat'>('pnl');

  const activeInvoices = useMemo(
    () => documents.filter((d) => d.type === 'invoice' && d.status !== 'Draft' && d.status !== 'Voided'),
    [documents]
  );

  const creditNotes = useMemo(
    () => documents.filter((d) => d.type === 'credit_note' && d.status !== 'Voided'),
    [documents]
  );

  const invoiceStats = useMemo(() => {
    let salesExVat = 0;
    let outputVat = 0;
    let cogs = 0;
    let totalCollected = 0;
    let totalOutstanding = 0;

    for (const inv of activeInvoices) {
      const t = calcDocumentTotals(inv);
      const b = getDocumentBalance(inv);
      salesExVat += t.afterDiscount;
      outputVat += t.vatAmount;
      cogs += t.totalCost;
      totalCollected += b.paidAmount;
      totalOutstanding += b.balanceDue;
    }

    for (const cn of creditNotes) {
      const t = calcDocumentTotals(cn);
      salesExVat -= t.afterDiscount;
      outputVat -= t.vatAmount;
      cogs -= t.totalCost;
    }

    // L4: Exclude "Stock" category purchases from Operating Expenses to avoid double-counting COGS!
    const operatingExpensesExVat = expenses
      .filter((e) => e.category !== 'Stock')
      .reduce((sum, e) => sum + (e.amount - (e.vatAmount || 0)), 0);

    const stockPurchases = expenses
      .filter((e) => e.category === 'Stock')
      .reduce((sum, e) => sum + e.amount, 0);

    const grossProfit = salesExVat - cogs;
    const netProfit = grossProfit - operatingExpensesExVat;

    return {
      salesExVat,
      outputVat,
      cogs,
      operatingExpensesExVat,
      stockPurchases,
      grossProfit,
      netProfit,
      totalCollected,
      totalOutstanding,
    };
  }, [activeInvoices, creditNotes, expenses]);

  const expenseBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    const colors: Record<string, string> = {
      Rent: '#231F1B',
      Fuel: '#A0431C',
      Data: '#6B7A4B',
      Salaries: '#8C6D46',
      Marketing: '#4F6672',
    };
    for (const e of expenses) {
      if (e.category === 'Stock') continue;
      map.set(e.category, (map.get(e.category) || 0) + (e.amount - (e.vatAmount || 0)));
    }
    return Array.from(map.entries()).map(([label, value]) => ({
      label,
      value,
      color: colors[label] || '#78716C',
    }));
  }, [expenses]);

  const vatPeriods = useMemo(() => {
    const map = new Map<
      string,
      { period: string; outputVat: number; inputVat: number; zeroOrExemptSales: number; taxableSalesExVat: number }
    >();

    for (const inv of activeInvoices) {
      const p = getTwoMonthVatPeriod(inv.issueDate);
      const curr = map.get(p) || { period: p, outputVat: 0, inputVat: 0, zeroOrExemptSales: 0, taxableSalesExVat: 0 };
      const t = calcDocumentTotals(inv);
      curr.outputVat += t.vatAmount;
      if (inv.vatEnabled) curr.taxableSalesExVat += t.afterDiscount;
      else curr.zeroOrExemptSales += t.afterDiscount;
      map.set(p, curr);
    }

    for (const cn of creditNotes) {
      const p = getTwoMonthVatPeriod(cn.issueDate);
      const curr = map.get(p) || { period: p, outputVat: 0, inputVat: 0, zeroOrExemptSales: 0, taxableSalesExVat: 0 };
      const t = calcDocumentTotals(cn);
      curr.outputVat -= t.vatAmount;
      if (cn.vatEnabled) curr.taxableSalesExVat -= t.afterDiscount;
      else curr.zeroOrExemptSales -= t.afterDiscount;
      map.set(p, curr);
    }

    for (const exp of expenses) {
      const p = getTwoMonthVatPeriod(exp.date);
      const curr = map.get(p) || { period: p, outputVat: 0, inputVat: 0, zeroOrExemptSales: 0, taxableSalesExVat: 0 };
      curr.inputVat += exp.vatAmount || 0;
      map.set(p, curr);
    }

    return Array.from(map.values()).sort((a, b) => b.period.localeCompare(a.period));
  }, [activeInvoices, creditNotes, expenses]);

  const handleExportVatCsv = () => {
    downloadCSV(
      'centriclabs-vat-summary.csv',
      ['VAT Period (2-Month)', 'Taxable Sales (Excl. VAT)', 'Non-VAT Sales', 'Output VAT', 'Input VAT', 'Net VAT Payable/(Refundable)'],
      vatPeriods.map((v) => [
        v.period,
        v.taxableSalesExVat.toFixed(2),
        v.zeroOrExemptSales.toFixed(2),
        v.outputVat.toFixed(2),
        v.inputVat.toFixed(2),
        (v.outputVat - v.inputVat).toFixed(2),
      ])
    );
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
          Only workspace Owners and Accountants can view Profit &amp; Loss and VAT reports.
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
          <button
            type="button"
            onClick={handleExportVatCsv}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white"
          >
            <Download className="w-4 h-4" aria-hidden="true" /> Export VAT CSV
          </button>
        </div>
      </div>

      <div className="flex gap-2 no-print">
        <button
          type="button"
          onClick={() => setTab('pnl')}
          className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
            tab === 'pnl'
              ? 'bg-[#231F1B] text-white border-[#231F1B]'
              : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
          }`}
        >
          Profit &amp; Loss (Accrual, Ex-VAT)
        </button>
        <button
          type="button"
          onClick={() => setTab('vat')}
          className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
            tab === 'vat'
              ? 'bg-[#231F1B] text-white border-[#231F1B]'
              : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
          }`}
        >
          VAT Summary (2-Month Periods)
        </button>
      </div>

      <div id="print-area" className="space-y-6">
        {tab === 'pnl' ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Net Sales (Excl. VAT)</div>
                <div className="text-2xl font-bold font-mono text-[#231F1B] mt-1">
                  {formatZAR(invoiceStats.salesExVat)}
                </div>
                <div className="text-xs text-stone-600 mt-1">Gross Profit: {formatZAR(invoiceStats.grossProfit)}</div>
              </div>
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Operating Expenses (Ex-Stock)</div>
                <div className="text-2xl font-bold font-mono text-[#231F1B] mt-1">
                  {formatZAR(invoiceStats.operatingExpensesExVat)}
                </div>
                <div className="text-xs text-stone-600 mt-1">
                  Stock purchases ({formatZAR(invoiceStats.stockPurchases)}) tracked via COGS
                </div>
              </div>
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Net Operating Profit</div>
                <div
                  className={`text-2xl font-bold font-mono mt-1 ${
                    invoiceStats.netProfit >= 0 ? 'text-[#A0431C]' : 'text-red-700'
                  }`}
                >
                  {formatZAR(invoiceStats.netProfit)}
                </div>
                <div className="text-xs text-stone-600 mt-1">Accrual basis, ex-VAT</div>
              </div>
              <div className="bg-white border border-stone-200 rounded-xl p-5">
                <div className="text-xs font-semibold uppercase text-stone-600">Cash Collected vs Unpaid</div>
                <div className="text-lg font-bold font-mono text-[#A0431C] mt-1">
                  {formatZAR(invoiceStats.totalCollected)}
                </div>
                <div className="text-xs text-stone-600 mt-1">
                  Balance owed: <span className="font-mono font-semibold">{formatZAR(invoiceStats.totalOutstanding)}</span>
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
        ) : (
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                  SA 2-Month VAT Working Summary ({settings.vatNumber ? `VAT ${settings.vatNumber}` : 'Not VAT registered'})
                </h2>
                <p className="text-xs text-stone-600 mt-1">
                  <strong>Important Disclaimer:</strong> This report is an operational working aid only and is NOT an
                  official SARS VAT201 submission. Have a registered SA tax practitioner review figures before filing on
                  SARS eFiling.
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
                        Taxable Sales (Excl.)
                      </th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Output VAT</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Input VAT</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                        Net VAT Payable
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {vatPeriods.map((v) => {
                      const net = v.outputVat - v.inputVat;
                      return (
                        <tr key={v.period}>
                          <td className="px-4 py-3 font-semibold text-[#231F1B]">{v.period}</td>
                          <td className="px-4 py-3 text-right font-mono text-stone-700">
                            {formatZAR(v.taxableSalesExVat)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-[#231F1B]">
                            {formatZAR(v.outputVat)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-[#A0431C]">
                            {formatZAR(v.inputVat)}
                          </td>
                          <td
                            className={`px-4 py-3 text-right font-mono font-bold ${
                              net >= 0 ? 'text-[#231F1B]' : 'text-emerald-700'
                            }`}
                          >
                            {formatZAR(net)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
