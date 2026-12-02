import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FileText, Plus, Search } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DocumentModal } from '../components/DocumentModal';
import { PaymentModal } from '../components/PaymentModal';
import { QuoteInvoiceBuilder } from '../components/QuoteInvoiceBuilder';
import { QuoteInvoice } from '../types';
import { calcDocumentTotals, formatDisplayDate, formatZAR, getDocumentBalance } from '../utils/format';

export function QuotesInvoicesPage() {
  const { documents, canWrite, routeParam, setActivePage } = useApp();

  const [filterType, setFilterType] = useState<'all' | 'invoice' | 'quote' | 'credit_note'>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'date' | 'number' | 'total'>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  const [builderMode, setBuilderMode] = useState<'quote' | 'invoice' | null>(null);
  const [editingDoc, setEditingDoc] = useState<QuoteInvoice | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<QuoteInvoice | null>(null);
  const [payDoc, setPayDoc] = useState<QuoteInvoice | null>(null);

  const searchId = useId();
  const statusId = useId();
  const pageSizeId = useId();

  const handledParamRef = useRef<string | null>(null);

  // Deep link handler: #/quotes-invoices/INV-001 or doc id
  useEffect(() => {
    if (!routeParam) {
      handledParamRef.current = null;
      return;
    }
    if (handledParamRef.current === routeParam) return;
    const match = documents.find(
      (d) => d.id === routeParam || d.number.toLowerCase() === routeParam.toLowerCase()
    );
    if (match) {
      handledParamRef.current = routeParam;
      setSelectedDoc(match);
    }
  }, [routeParam, documents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = documents.filter((d) => {
      if (filterType !== 'all' && d.type !== filterType) return false;
      if (filterStatus !== 'all' && d.status !== filterStatus) return false;
      if (!q) return true;
      return (
        d.number.toLowerCase().includes(q) ||
        d.customerName.toLowerCase().includes(q) ||
        d.customerCompany.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'date') {
        cmp = a.issueDate.localeCompare(b.issueDate);
      } else if (sortBy === 'number') {
        cmp = a.number.localeCompare(b.number);
      } else {
        cmp = calcDocumentTotals(a).total - calcDocumentTotals(b).total;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [documents, filterType, filterStatus, search, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const toggleSort = (col: 'date' | 'number' | 'total') => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('desc');
    }
  };

  const openDocument = (doc: QuoteInvoice) => {
    handledParamRef.current = doc.number;
    setSelectedDoc(doc);
    setActivePage('quotes-invoices', doc.number);
  };

  const closeDocument = () => {
    setSelectedDoc(null);
    if (routeParam) {
      setActivePage('quotes-invoices', null);
    }
  };

  const badgeClass = (status: string) => {
    switch (status) {
      case 'Paid':
        return 'bg-emerald-50 text-emerald-800 border-emerald-200';
      case 'Partially Paid':
        return 'bg-orange-50 text-[#6E2D10] border-orange-200';
      case 'Overdue':
        return 'bg-red-50 text-red-800 border-red-200';
      case 'Voided':
        return 'bg-stone-200 text-stone-700 border-stone-300';
      case 'Expired':
        return 'bg-amber-50 text-amber-900 border-amber-200';
      default:
        return 'bg-stone-100 text-[#231F1B] border-stone-200';
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Quotes, Invoices &amp; Credit Notes
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Sequential SARS-compliant documents with partial payments and audit-safe voiding.
          </p>
        </div>

        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingDoc(null);
                setBuilderMode('quote');
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-50"
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> New Quote
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingDoc(null);
                setBuilderMode('invoice');
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] hover:bg-[#0F0D0B] text-white"
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> New Invoice
            </button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'invoice', label: 'Invoices' },
              { id: 'quote', label: 'Quotes' },
              { id: 'credit_note', label: 'Credit Notes' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setFilterType(t.id);
                setPage(1);
              }}
              className={`min-h-[44px] px-3.5 py-2 text-sm font-semibold rounded-lg border ${
                filterType === t.id
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <label htmlFor={searchId} className="sr-only">
              Search documents
            </label>
            <Search className="w-4 h-4 text-stone-500 absolute left-3 top-3.5" aria-hidden="true" />
            <input
              id={searchId}
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search number or customer..."
              className="w-full pl-9 pr-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>

          <label htmlFor={statusId} className="sr-only">
            Filter by status
          </label>
          <select
            id={statusId}
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
          >
            <option value="all">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Sent">Sent</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Paid">Paid</option>
            <option value="Overdue">Overdue</option>
            <option value="Expired">Expired</option>
            <option value="Converted">Converted</option>
            <option value="Voided">Voided</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-stone-200 rounded-xl p-10 text-center space-y-3">
          <FileText className="w-10 h-10 text-stone-500 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#231F1B]">No matching documents</h2>
          <p className="text-sm text-stone-600">Create a Quote or Tax Invoice, or clear your active search filters.</p>
          {canWrite && (
            <button
              type="button"
              onClick={() => {
                setEditingDoc(null);
                setBuilderMode('invoice');
              }}
              className="min-h-[44px] px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
            >
              Create First Invoice
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile stacked cards (<md) */}
          <div className="space-y-3 md:hidden">
            {paginated.map((doc) => {
              const totals = calcDocumentTotals(doc);
              const bal = getDocumentBalance(doc, documents);
              return (
                <div
                  key={doc.id}
                  className="bg-white border border-stone-200 rounded-xl p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => openDocument(doc)}
                        className="text-base font-bold font-mono tabular-nums text-[#231F1B] underline"
                      >
                        {doc.number}
                      </button>
                      <div className="text-sm font-semibold text-stone-800">
                        {doc.customerCompany || doc.customerName}
                      </div>
                      {doc.type === 'invoice' && doc.deliveryStatus && (
                        <div className="text-xs text-stone-600">Delivery: {doc.deliveryStatus}</div>
                      )}
                      {doc.type === 'credit_note' && doc.creditForNumber && (
                        <div className="text-xs text-stone-600">For {doc.creditForNumber}</div>
                      )}
                    </div>
                    <span className={`px-2.5 py-1 text-xs font-semibold rounded-md border ${badgeClass(doc.status)}`}>
                      {doc.status}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs text-stone-600">
                    <span>Issued {formatDisplayDate(doc.issueDate)}</span>
                    <span>Due {formatDisplayDate(doc.dueDate)}</span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-stone-100 text-sm">
                    <span className="font-mono tabular-nums font-bold text-[#231F1B]">
                      {formatZAR(totals.total)}
                    </span>
                    {doc.type === 'invoice' && (
                      <span className="text-xs font-mono tabular-nums text-[#A0431C] font-semibold">
                        Due: {formatZAR(bal.balanceDue)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openDocument(doc)}
                      className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                    >
                      Open
                    </button>
                    {doc.type === 'invoice' &&
                      ['Sent', 'Overdue', 'Partially Paid'].includes(doc.status) &&
                      bal.balanceCents > 0 &&
                      canWrite && (
                        <button
                          type="button"
                          onClick={() => setPayDoc(doc)}
                          className="min-h-[44px] px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#A0431C] hover:bg-[#6E2D10] text-white"
                        >
                          Pay
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop sticky-header table (md+) */}
          <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[65vh]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">
                      <button type="button" onClick={() => toggleSort('number')} className="hover:text-[#231F1B]">
                        Number {sortBy === 'number' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Customer</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">
                      <button type="button" onClick={() => toggleSort('date')} className="hover:text-[#231F1B]">
                        Issued / Due {sortBy === 'date' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Status</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                      <button type="button" onClick={() => toggleSort('total')} className="hover:text-[#231F1B]">
                        Total {sortBy === 'total' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Balance Due</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-sm">
                  {paginated.map((doc) => {
                    const totals = calcDocumentTotals(doc);
                    const bal = getDocumentBalance(doc, documents);
                    return (
                      <tr key={doc.id} className="hover:bg-stone-50/70">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => openDocument(doc)}
                            className="font-mono tabular-nums font-bold text-[#231F1B] hover:underline"
                          >
                            {doc.number}
                          </button>
                          {doc.type === 'credit_note' && doc.creditForNumber && (
                            <div className="text-xs text-stone-600">For {doc.creditForNumber}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#231F1B]">{doc.customerCompany || doc.customerName}</div>
                          {doc.customerCompany && <div className="text-xs text-stone-600">{doc.customerName}</div>}
                        </td>
                        <td className="px-4 py-3 text-xs text-stone-600">
                          <div>{formatDisplayDate(doc.issueDate)}</div>
                          <div>Due: {formatDisplayDate(doc.dueDate)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 text-xs font-semibold rounded-md border ${badgeClass(
                              doc.status
                            )}`}
                          >
                            {doc.status}
                          </span>
                          {doc.type === 'invoice' && doc.deliveryStatus && (
                            <div className="text-xs text-stone-600 mt-1">{doc.deliveryStatus}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#231F1B]">
                          {formatZAR(totals.total)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-[#A0431C]">
                          {doc.type === 'invoice' ? formatZAR(bal.balanceDue) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => openDocument(doc)}
                            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                          >
                            Open
                          </button>
                          {doc.type === 'invoice' &&
                            ['Sent', 'Overdue', 'Partially Paid'].includes(doc.status) &&
                            bal.balanceCents > 0 &&
                            canWrite && (
                              <button
                                type="button"
                                onClick={() => setPayDoc(doc)}
                                className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#A0431C] hover:bg-[#6E2D10] text-white"
                              >
                                Pay
                              </button>
                            )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-700">
            <div>
              Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} of{' '}
              {filtered.length}
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor={pageSizeId} className="text-xs text-stone-600">
                Rows:
              </label>
              <select
                id={pageSizeId}
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="min-h-[40px] px-2.5 border border-stone-300 rounded-lg bg-white text-sm"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[40px] px-3 border border-stone-300 rounded-lg bg-white disabled:opacity-50"
              >
                Prev
              </button>
              <span className="text-xs font-mono">
                {currentPage}/{totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[40px] px-3 border border-stone-300 rounded-lg bg-white disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </>
      )}

      {builderMode && (
        <QuoteInvoiceBuilder
          initialType={builderMode}
          editingDoc={editingDoc}
          onClose={() => {
            setBuilderMode(null);
            setEditingDoc(null);
          }}
        />
      )}

      {selectedDoc && (
        <DocumentModal
          doc={documents.find((d) => d.id === selectedDoc.id) || selectedDoc}
          onClose={closeDocument}
          onOpenPayment={(d) => {
            closeDocument();
            setPayDoc(d);
          }}
          onEditDraft={(d) => {
            closeDocument();
            setEditingDoc(d);
            setBuilderMode(d.type === 'quote' ? 'quote' : 'invoice');
          }}
        />
      )}

      {payDoc && <PaymentModal doc={payDoc} onClose={() => setPayDoc(null)} />}
    </div>
  );
}
