import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FilePlus2,
  Package,
  RefreshCw,
  Trash2,
  TrendingUp,
  WifiOff,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BarTrendChart } from '../components/Charts';
import { DocumentModal } from '../components/DocumentModal';
import { PaymentModal } from '../components/PaymentModal';
import { QuoteInvoiceBuilder } from '../components/QuoteInvoiceBuilder';
import { QuoteInvoice } from '../types';
import {
  calcDocumentTotals,
  centsToRands,
  formatDisplayDate,
  formatZAR,
  getDocumentBalance,
  getTodayISO,
  offsetDateISO,
  roundHalfUpCents,
  sumCents,
} from '../utils/format';

export function DashboardPage() {
  const {
    meta,
    user,
    documents,
    products,
    expenses,
    customers,
    stockAdjustments,
    settings,
    canWrite,
    isOwner,
    isStaff,
    isAccountant,
    isOffline,
    offlineSimMode,
    setOfflineSimMode,
    offlineSyncState,
    pendingSyncCount,
    expiredQueueCount,
    syncIssues,
    syncNow,
    discardQueuedItem,
    setActivePage,
  } = useApp();

  const [builderType, setBuilderType] = useState<'quote' | 'invoice' | null>(null);
  const [editingDoc, setEditingDoc] = useState<QuoteInvoice | null>(null);
  const [viewDoc, setViewDoc] = useState<QuoteInvoice | null>(null);
  const [payDoc, setPayDoc] = useState<QuoteInvoice | null>(null);
  const [syncing, setSyncing] = useState(false);

  const todayISO = getTodayISO();
  const activeInvoices = useMemo(
    () => documents.filter((d) => d.type === 'invoice' && d.status !== 'Draft' && d.status !== 'Voided'),
    [documents]
  );
  const activeCreditNotes = useMemo(
    () => documents.filter((d) => d.type === 'credit_note' && d.status !== 'Voided'),
    [documents]
  );

  // Real 30-day revenue series (integer cents, net of credit notes)
  const { thirtyDaySeries, total30dRevenue } = useMemo(() => {
    const byDateCents = new Map<string, number>();
    for (const inv of activeInvoices) {
      const valCents = calcDocumentTotals(inv).totalCents;
      byDateCents.set(inv.issueDate, (byDateCents.get(inv.issueDate) || 0) + valCents);
    }
    for (const cn of activeCreditNotes) {
      const valCents = calcDocumentTotals(cn).totalCents;
      byDateCents.set(cn.issueDate, (byDateCents.get(cn.issueDate) || 0) - valCents);
    }
    const points: { label: string; value: number }[] = [];
    const windowCents: number[] = [];
    for (let offset = -29; offset <= 0; offset++) {
      const iso = offsetDateISO(offset);
      const dayCents = byDateCents.get(iso) || 0;
      windowCents.push(dayCents);
      points.push({
        label: formatDisplayDate(iso).slice(0, 6),
        value: centsToRands(Math.max(0, dayCents)),
      });
    }
    return {
      thirtyDaySeries: points,
      total30dRevenue: centsToRands(Math.max(0, sumCents(windowCents))),
    };
  }, [activeInvoices, activeCreditNotes]);

  const todaySales = useMemo(() => {
    const invCents = sumCents(
      activeInvoices.filter((d) => d.issueDate === todayISO).map((d) => calcDocumentTotals(d).totalCents)
    );
    const cnCents = sumCents(
      activeCreditNotes.filter((d) => d.issueDate === todayISO).map((d) => calcDocumentTotals(d).totalCents)
    );
    return centsToRands(Math.max(0, invCents - cnCents));
  }, [activeInvoices, activeCreditNotes, todayISO]);

  const unpaidDocs = useMemo(
    () => activeInvoices.filter((d) => getDocumentBalance(d, documents).balanceCents > 0),
    [activeInvoices, documents]
  );

  const outstandingBalance = useMemo(
    () => centsToRands(sumCents(unpaidDocs.map((d) => getDocumentBalance(d, documents).balanceCents))),
    [unpaidDocs, documents]
  );

  const overdueDocs = useMemo(
    () => activeInvoices.filter((d) => d.status === 'Overdue' && getDocumentBalance(d, documents).balanceCents > 0),
    [activeInvoices, documents]
  );

  const overdueBalance = useMemo(
    () => centsToRands(sumCents(overdueDocs.map((d) => getDocumentBalance(d, documents).balanceCents))),
    [overdueDocs, documents]
  );

  const lowStockProducts = useMemo(
    () => products.filter((p) => !p.isService && p.quantity <= p.lowStockLevel),
    [products]
  );

  const unpaidExpensesTotal = useMemo(
    () =>
      centsToRands(
        sumCents(
          expenses
            .filter((e) => !e.paid && (e.approvalStatus || 'Approved') !== 'Declined')
            .map((e) => roundHalfUpCents(e.amount))
        )
      ),
    [expenses]
  );

  const pendingStockAdjustments = useMemo(
    () => stockAdjustments.filter((a) => a.status === 'Pending Approval'),
    [stockAdjustments]
  );

  const pendingExpenseApprovals = useMemo(
    () => expenses.filter((e) => (e.approvalStatus || 'Approved') === 'Pending'),
    [expenses]
  );

  const handleSync = async () => {
    setSyncing(true);
    try {
      await syncNow();
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      <div
        className="hero-photo relative overflow-hidden rounded-xl border border-stone-200 shadow-sm"
        style={{ backgroundImage: "url('/assets/backgrounds/jhb-skyline.jpg')" }}
      >
        <div className="absolute inset-0 bg-gradient-to-r from-[#16120F]/90 via-[#16120F]/70 to-[#16120F]/40" aria-hidden="true" />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 sm:p-7">
        <div>
          <h1 tabIndex={-1} className="text-2xl sm:text-3xl font-bold text-white outline-none">
            {settings.companyName || 'Workspace'} Overview
          </h1>
          <p className="text-sm text-stone-200 mt-1">
            Signed in as {user?.name} ({user?.role}) · SAST ({formatDisplayDate(todayISO)})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(import.meta.env.DEV || meta.demo) && (
            <button
              type="button"
              onClick={() => setOfflineSimMode(!offlineSimMode)}
              className={`min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border ${
                offlineSimMode
                  ? 'bg-amber-100 border-amber-300 text-amber-900'
                  : 'bg-white border-stone-300 text-stone-700 hover:bg-stone-50'
              }`}
            >
              <WifiOff className="w-4 h-4" aria-hidden="true" />
              {offlineSimMode ? 'Offline Sim: ON' : 'Simulate Offline'}
            </button>
          )}
          {canWrite && (
            <>
              <button
                type="button"
                onClick={() => setBuilderType('quote')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border border-white/80 bg-white text-[#231F1B] hover:bg-stone-100"
              >
                <FilePlus2 className="w-4 h-4" aria-hidden="true" /> New Quote
              </button>
              <button
                type="button"
                onClick={() => setBuilderType('invoice')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#B4532A] hover:bg-[#A0431C] text-white"
              >
                <FilePlus2 className="w-4 h-4" aria-hidden="true" /> New Invoice
              </button>
            </>
          )}
        </div>
        </div>
      </div>

      {/* Onboarding Checklist for incomplete workspaces */}
      {!settings.onboardingCompleted && isOwner && (
        <div className="p-4 sm:p-5 rounded-xl bg-amber-50 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-amber-950">Complete Business Onboarding</h2>
            <p className="text-sm text-amber-900">
              Add your physical business address and EFT banking details before issuing live invoices. VAT number and
              logo are optional.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActivePage('settings')}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg shrink-0"
          >
            Go to Settings <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Owner Financial & Inventory Approval Queue Alerts */}
      {isOwner && (pendingStockAdjustments.length > 0 || pendingExpenseApprovals.length > 0) && (
        <div className="p-4 rounded-xl bg-orange-50 border border-orange-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-orange-950">
            <strong>Approvals waiting:</strong>{' '}
            {pendingStockAdjustments.length > 0 && (
              <span>{pendingStockAdjustments.length} material stock adjustment(s) </span>
            )}
            {pendingStockAdjustments.length > 0 && pendingExpenseApprovals.length > 0 && '· '}
            {pendingExpenseApprovals.length > 0 && (
              <span>{pendingExpenseApprovals.length} pending expense(s)</span>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingStockAdjustments.length > 0 && (
              <button
                type="button"
                onClick={() => setActivePage('stock')}
                className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-[#A0431C] text-white"
              >
                Review Stock Approvals
              </button>
            )}
            {pendingExpenseApprovals.length > 0 && (
              <button
                type="button"
                onClick={() => setActivePage('expenses')}
                className="min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-orange-300 bg-white text-[#231F1B]"
              >
                Review Expenses
              </button>
            )}
          </div>
        </div>
      )}

      {/* Offline Queue & Sync Issues Banner */}
      {(pendingSyncCount > 0 ||
        isOffline ||
        syncIssues.length > 0 ||
        expiredQueueCount > 0 ||
        offlineSyncState === 'syncing') && (
        <div className="p-4 rounded-xl bg-stone-900 text-white space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm">
              <Clock className="w-4 h-4 text-[#F0B97F]" aria-hidden="true" />
              <span>
                {isOffline
                  ? 'Offline mode active.'
                  : offlineSyncState === 'syncing'
                  ? 'Synchronising encrypted queue...'
                  : 'Connection active.'}{' '}
                <strong>{pendingSyncCount}</strong> change(s) queued in encrypted browser storage (expires after 24h).
                {expiredQueueCount > 0
                  ? ` (${expiredQueueCount} expired item(s) older than 24h were cleared automatically.)`
                  : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing || offlineSyncState === 'syncing' || isOffline}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#B4532A] hover:bg-[#A0431C] text-white disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${syncing || offlineSyncState === 'syncing' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {syncing || offlineSyncState === 'syncing' ? 'Syncing...' : 'Sync Now'}
            </button>
          </div>

          {syncIssues.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-white/15">
              <div className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Sync Issues Requiring Attention
              </div>
              {syncIssues.map((issue) => (
                <div
                  key={issue.id}
                  className="bg-white/10 rounded-lg px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{issue.label}</span>
                      <span
                        className={`px-2 py-0.5 text-xs font-semibold rounded-md ${
                          issue.status === 'conflict' || issue.status === 'failed'
                            ? 'bg-red-500/25 text-red-200'
                            : 'bg-amber-500/25 text-amber-200'
                        }`}
                      >
                        {issue.status === 'conflict'
                          ? 'Conflict'
                          : issue.status === 'failed'
                          ? 'Rejected'
                          : `Retrying (attempt ${issue.attempts})`}
                      </span>
                    </div>
                    <div className="text-xs text-red-200 mt-0.5">{issue.error}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSync()}
                      disabled={isOffline}
                      className="min-h-[40px] px-3 py-1.5 text-xs font-semibold bg-white text-[#231F1B] rounded-lg disabled:opacity-50"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => discardQueuedItem(issue.id)}
                      className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-red-600/80 hover:bg-red-600 text-white rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" /> Discard
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-stone-200 rounded-xl p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-600">Today&apos;s Invoiced Sales</div>
          <div className="text-2xl font-bold font-mono text-[#231F1B] mt-2">{formatZAR(todaySales)}</div>
          <div className="text-xs text-stone-600 mt-1">
            {activeInvoices.filter((d) => d.issueDate === todayISO).length} invoice(s) issued today
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-600">Outstanding Receivables</div>
          <div className="text-2xl font-bold font-mono text-[#A0431C] mt-2">{formatZAR(outstandingBalance)}</div>
          <div className="text-xs text-stone-600 mt-1">{unpaidDocs.length} invoice(s) with balance due</div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-600">Overdue Invoices</div>
          <div className={`text-2xl font-bold font-mono mt-2 ${overdueDocs.length > 0 ? 'text-red-700' : 'text-[#231F1B]'}`}>
            {formatZAR(overdueBalance)}
          </div>
          <div className="text-xs text-stone-600 mt-1">{overdueDocs.length} past due date</div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-5">
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-600">
            {isStaff ? 'Low Stock Items' : 'Unpaid Expenses'}
          </div>
          {isStaff ? (
            <>
              <div className="text-2xl font-bold font-mono text-[#231F1B] mt-2">{lowStockProducts.length}</div>
              <div className="text-xs text-stone-600 mt-1">Catalog items at or below reorder level</div>
            </>
          ) : (
            <>
              <div className="text-2xl font-bold font-mono text-[#231F1B] mt-2">{formatZAR(unpaidExpensesTotal)}</div>
              <div className="text-xs text-stone-600 mt-1">
                {expenses.filter((e) => !e.paid).length} unpaid supplier bill(s)
              </div>
            </>
          )}
        </div>
      </div>

      {/* 30-day Real Revenue Chart */}
      <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
              30-Day Invoiced Sales (Actual Records Only)
            </h2>
            <p className="text-xs text-stone-600 mt-0.5">
              Total issued over the past 30 days: <span className="font-mono font-semibold">{formatZAR(total30dRevenue)}</span>
            </p>
          </div>
        </div>

        {total30dRevenue === 0 ? (
          <div className="py-10 px-4 text-center bg-stone-50 border border-dashed border-stone-300 rounded-lg space-y-3">
            <p className="text-sm font-semibold text-[#231F1B]">No sales in the last 30 days yet</p>
            <p className="text-xs text-stone-600 max-w-md mx-auto">
              Real revenue from issued invoices appears here automatically once you create your first invoice.
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={() => setBuilderType('invoice')}
                className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg"
              >
                <FilePlus2 className="w-4 h-4" aria-hidden="true" /> Issue First Invoice
              </button>
            )}
          </div>
        ) : (
          <BarTrendChart data={thirtyDaySeries} title="30-day invoiced sales trend" />
        )}
      </section>

      {/* Actionable Queues: Overdue Invoices & Low Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#231F1B]">Invoices Requiring Follow-Up</h2>
            <button
              type="button"
              onClick={() => setActivePage('quotes-invoices')}
              className="text-sm font-semibold text-[#A0431C] hover:underline py-1"
            >
              View all
            </button>
          </div>
          {unpaidDocs.length === 0 ? (
            <p className="text-sm text-stone-600 py-4">All sent invoices are settled in full.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {unpaidDocs.slice(0, 5).map((doc) => {
                const bal = getDocumentBalance(doc, documents);
                return (
                  <li key={doc.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setViewDoc(doc)}
                        className="text-sm font-bold text-[#231F1B] hover:text-[#A0431C] hover:underline font-mono"
                      >
                        {doc.number}
                      </button>
                      <div className="text-xs text-stone-600 truncate">
                        {doc.customerCompany || doc.customerName} · Due {formatDisplayDate(doc.dueDate)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold font-mono text-[#231F1B]">{formatZAR(bal.balanceDue)}</div>
                      <span
                        className={`text-xs font-semibold ${
                          doc.status === 'Overdue' ? 'text-red-700' : 'text-stone-600'
                        }`}
                      >
                        {doc.status}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="bg-white border border-stone-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
              <Package className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
              Low Stock Alerts ({lowStockProducts.length})
            </h2>
            <button
              type="button"
              onClick={() => setActivePage('stock')}
              className="text-sm font-semibold text-[#A0431C] hover:underline py-1"
            >
              Stock ledger
            </button>
          </div>
          {lowStockProducts.length === 0 ? (
            <p className="text-sm text-stone-600 py-4">
              {products.length === 0
                ? 'No catalog products added yet.'
                : 'All tracked inventory items are above minimum reorder thresholds.'}
            </p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {lowStockProducts.slice(0, 5).map((p) => (
                <li key={p.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#231F1B] truncate">{p.name}</div>
                    <div className="text-xs text-stone-600 font-mono">{p.sku}</div>
                  </div>
                  <div className="text-right shrink-0 flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-lg">
                    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    {p.quantity} left (min {p.lowStockLevel})
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {!isAccountant && customers.length === 0 && (
        <div className="bg-white border border-stone-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-stone-700">
            Start by adding your first customer so you can issue Quotes and Tax Invoices.
          </p>
          <button
            type="button"
            onClick={() => setActivePage('customers')}
            className="min-h-[44px] px-4 py-2 bg-[#A0431C] hover:bg-[#6E2D10] text-white text-sm font-semibold rounded-lg"
          >
            Add First Customer
          </button>
        </div>
      )}

      {builderType && (
        <QuoteInvoiceBuilder
          initialType={builderType}
          editingDoc={editingDoc}
          onClose={() => {
            setBuilderType(null);
            setEditingDoc(null);
          }}
        />
      )}

      {viewDoc && (
        <DocumentModal
          doc={documents.find((d) => d.id === viewDoc.id) || viewDoc}
          onClose={() => setViewDoc(null)}
          onOpenPayment={(d) => {
            setViewDoc(null);
            setPayDoc(d);
          }}
          onEditDraft={(d) => {
            setViewDoc(null);
            setEditingDoc(d);
            setBuilderType(d.type === 'quote' ? 'quote' : 'invoice');
          }}
        />
      )}

      {payDoc && <PaymentModal doc={payDoc} onClose={() => setPayDoc(null)} />}
    </div>
  );
}
