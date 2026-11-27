import React, { useId, useMemo, useState } from 'react';
import { Download, Plus, Receipt, Search, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { Expense, ExpenseCategory } from '../types';
import { formatDisplayDate, formatZAR, getTodayISO } from '../utils/format';

const CATEGORIES: ExpenseCategory[] = ['Rent', 'Stock', 'Fuel', 'Data', 'Salaries', 'Marketing'];

export function ExpensesPage() {
  const { expenses, isOwner, addExpense, toggleExpensePaid, uploadFile } = useApp();

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<string>('all');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [date, setDate] = useState(getTodayISO());
  const [category, setCategory] = useState<ExpenseCategory>('Rent');
  const [supplier, setSupplier] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [vatAmount, setVatAmount] = useState('0');
  const [paid, setPaid] = useState(true);
  const [receiptName, setReceiptName] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);

  const [confirmToggle, setConfirmToggle] = useState<Expense | null>(null);

  const searchId = useId();
  const catFilterId = useId();
  const pageSizeId = useId();
  const dateId = useId();
  const catId = useId();
  const supplierId = useId();
  const descId = useId();
  const amountId = useId();
  const vatId = useId();
  const paidId = useId();
  const receiptId = useId();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((e) => {
      if (catFilter !== 'all' && e.category !== catFilter) return false;
      if (!q) return true;
      return (
        e.supplier.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.category.toLowerCase().includes(q)
      );
    });
  }, [expenses, search, catFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const totalAmount = filtered.reduce((s, e) => s + e.amount, 0);
  const totalVat = filtered.reduce((s, e) => s + (e.vatAmount || 0), 0);

  const handleReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormErr('');
    const res = await uploadFile(file, 'receipt');
    if (!res.ok) {
      setFormErr(res.error);
      return;
    }
    setReceiptName(res.data.fileName);
    setReceiptUrl(res.data.url);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    const amtNum = Number(amount);
    const vatNum = Number(vatAmount) || 0;
    if (!supplier.trim() || !Number.isFinite(amtNum) || amtNum <= 0) {
      setFormErr('Supplier name and a positive total amount are required.');
      return;
    }
    if (vatNum < 0 || vatNum > amtNum) {
      setFormErr('Input VAT must be between R 0 and the total expense amount.');
      return;
    }

    setBusy(true);
    try {
      const res = await addExpense({
        date,
        category,
        supplier: supplier.trim(),
        description: description.trim() || `${category} - ${supplier.trim()}`,
        amount: amtNum,
        vatAmount: vatNum,
        paid,
        receiptName: receiptName || undefined,
        receiptDataUrl: receiptUrl || undefined,
      });
      if (!res.ok) {
        setFormErr(res.error);
        return;
      }
      setAddOpen(false);
      setSupplier('');
      setDescription('');
      setAmount('');
      setVatAmount('0');
      setReceiptName('');
      setReceiptUrl('');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmToggle = async () => {
    if (!confirmToggle) return;
    setBusy(true);
    try {
      await toggleExpensePaid(confirmToggle.id);
      setConfirmToggle(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Expenses &amp; Input VAT
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Track supplier bills, claimable input VAT, and receipt uploads.
          </p>
        </div>

        {isOwner && (
          <button
            type="button"
            onClick={() => {
              setFormErr('');
              setAddOpen(true);
            }}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> Log Expense
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase text-stone-600">Filtered Total (Incl. VAT)</div>
          <div className="text-xl font-bold font-mono text-[#231F1B] mt-1">{formatZAR(totalAmount)}</div>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase text-stone-600">Recorded Input VAT Claimable</div>
          <div className="text-xl font-bold font-mono text-[#A0431C] mt-1">{formatZAR(totalVat)}</div>
        </div>
      </div>

      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-sm">
          <label htmlFor={searchId} className="sr-only">
            Search expenses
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
            placeholder="Search supplier or description..."
            className="w-full pl-9 pr-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
          />
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor={catFilterId} className="text-xs font-medium text-stone-600">
            Category:
          </label>
          <select
            id={catFilterId}
            value={catFilter}
            onChange={(e) => {
              setCatFilter(e.target.value);
              setPage(1);
            }}
            className="min-h-[44px] px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-stone-200 rounded-xl p-10 text-center space-y-3">
          <Receipt className="w-10 h-10 text-stone-500 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#231F1B]">No expenses found</h2>
          <p className="text-sm text-stone-600">Log your supplier expenses and tax invoice receipts here.</p>
          {isOwner && (
            <button
              type="button"
              onClick={() => {
                setFormErr('');
                setAddOpen(true);
              }}
              className="min-h-[44px] px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
            >
              Log First Expense
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {paginated.map((e) => (
              <div key={e.id} className="bg-white border border-stone-200 rounded-xl p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-base font-bold text-[#231F1B]">{e.supplier}</div>
                    <div className="text-xs text-stone-600">
                      {formatDisplayDate(e.date)} · {e.category}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 text-xs font-semibold rounded-md ${
                      e.paid ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'
                    }`}
                  >
                    {e.paid ? 'Paid' : 'Unpaid'}
                  </span>
                </div>
                <p className="text-sm text-stone-700">{e.description}</p>
                {e.receiptDataUrl && (
                  <a
                    href={e.receiptDataUrl}
                    download={e.receiptName || 'receipt'}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#A0431C] hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    {e.receiptName || 'Download receipt'}
                  </a>
                )}
                <div className="flex items-center justify-between pt-2 border-t border-stone-100">
                  <div className="font-mono font-bold text-[#231F1B]">{formatZAR(e.amount)}</div>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => setConfirmToggle(e)}
                      className="min-h-[44px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 text-[#231F1B]"
                    >
                      Mark {e.paid ? 'Unpaid' : 'Paid'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[65vh]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Date</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Supplier &amp; Notes</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Category</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Amount</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Input VAT</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Status</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-sm">
                  {paginated.map((e) => (
                    <tr key={e.id} className="hover:bg-stone-50/70">
                      <td className="px-4 py-3 text-xs text-stone-600">{formatDisplayDate(e.date)}</td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#231F1B]">{e.supplier}</div>
                        <div className="text-xs text-stone-600">{e.description}</div>
                        {e.receiptDataUrl && (
                          <a
                            href={e.receiptDataUrl}
                            download={e.receiptName || 'receipt'}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#A0431C] hover:underline mt-0.5"
                          >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            {e.receiptName || 'Download receipt'}
                          </a>
                        )}
                      </td>
                      <td className="px-4 py-3 text-stone-700">{e.category}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-[#231F1B]">
                        {formatZAR(e.amount)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-stone-700">
                        {formatZAR(e.vatAmount || 0)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block px-2.5 py-0.5 text-xs font-semibold rounded-md ${
                            e.paid ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900'
                          }`}
                        >
                          {e.paid ? 'Paid' : 'Unpaid'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isOwner ? (
                          <button
                            type="button"
                            onClick={() => setConfirmToggle(e)}
                            className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                          >
                            Mark {e.paid ? 'Unpaid' : 'Paid'}
                          </button>
                        ) : (
                          <span className="text-xs text-stone-600">View only</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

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

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Log Expense"
        size="md"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-expense-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save Expense'}
            </button>
          </>
        }
      >
        <form id="add-expense-form" onSubmit={handleCreate} className="space-y-4">
          {formErr && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {formErr}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={dateId} className="block text-sm font-medium text-stone-800 mb-1">
                Date
              </label>
              <input
                id={dateId}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={catId} className="block text-sm font-medium text-stone-800 mb-1">
                Category
              </label>
              <select
                id={catId}
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor={supplierId} className="block text-sm font-medium text-stone-800 mb-1">
              Supplier <span className="text-red-700">*</span>
            </label>
            <input
              id={supplierId}
              type="text"
              required
              data-autofocus
              value={supplier}
              onChange={(e) => setSupplier(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor={descId} className="block text-sm font-medium text-stone-800 mb-1">
              Description
            </label>
            <input
              id={descId}
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={amountId} className="block text-sm font-medium text-stone-800 mb-1">
                Total Amount (Incl. VAT) <span className="text-red-700">*</span>
              </label>
              <input
                id={amountId}
                type="text"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={vatId} className="block text-sm font-medium text-stone-800 mb-1">
                Input VAT Portion (ZAR)
              </label>
              <input
                id={vatId}
                type="text"
                inputMode="decimal"
                value={vatAmount}
                onChange={(e) => setVatAmount(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <label htmlFor={paidId} className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
            <input
              id={paidId}
              type="checkbox"
              checked={paid}
              onChange={(e) => setPaid(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Mark as already paid</span>
          </label>

          <div>
            <label htmlFor={receiptId} className="block text-sm font-medium text-stone-800 mb-1">
              Upload Tax Receipt (optional)
            </label>
            <label
              htmlFor={receiptId}
              className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 border border-stone-300 rounded-lg text-sm text-stone-700 hover:bg-stone-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              {receiptName ? `Uploaded: ${receiptName}` : 'Upload PNG/JPG/WEBP/PDF'}
            </label>
            <input
              id={receiptId}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              onChange={handleReceiptChange}
              className="sr-only"
            />
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(confirmToggle)}
        title={confirmToggle?.paid ? 'Mark expense as Unpaid?' : 'Mark expense as Paid?'}
        message={
          confirmToggle
            ? `Confirm changing payment status for "${confirmToggle.supplier}" (${formatZAR(confirmToggle.amount)}).`
            : ''
        }
        confirmLabel={confirmToggle?.paid ? 'Mark Unpaid' : 'Mark Paid'}
        tone="primary"
        busy={busy}
        onCancel={() => setConfirmToggle(null)}
        onConfirm={handleConfirmToggle}
      />
    </div>
  );
}
