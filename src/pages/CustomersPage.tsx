import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Edit3, Mail, MapPin, Phone, Plus, Search, Users } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Modal } from '../components/Modal';
import { Customer } from '../types';
import { calcDocumentTotals, centsToRands, formatZAR, getDocumentBalance } from '../utils/format';

export function CustomersPage() {
  const {
    customers,
    documents,
    canWrite,
    isAccountant,
    routeParam,
    setActivePage,
    addCustomer,
    updateCustomer,
  } = useApp();

  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'company' | 'owed'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [vatNumber, setVatNumber] = useState('');
  const [vatRegistered, setVatRegistered] = useState(true);
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  const searchId = useId();
  const pageSizeId = useId();
  const nameId = useId();
  const companyId = useId();
  const phoneId = useId();
  const emailId = useId();
  const addressId = useId();
  const vatId = useId();
  const vatRegId = useId();
  const notesId = useId();

  const handledParamRef = useRef<string | null>(null);

  useEffect(() => {
    if (!routeParam) {
      handledParamRef.current = null;
      return;
    }
    if (handledParamRef.current === routeParam) return;
    const match = customers.find((c) => c.id === routeParam);
    if (match && canWrite) {
      handledParamRef.current = routeParam;
      openEditModal(match);
    }
  }, [routeParam, customers, canWrite]);

  const metricsByCustomer = useMemo(() => {
    const centMap = new Map<string, { billedCents: number; owedCents: number }>();
    for (const d of documents) {
      if (d.status === 'Draft' || d.status === 'Voided') continue;
      if (d.type === 'invoice') {
        const prev = centMap.get(d.customerId) || { billedCents: 0, owedCents: 0 };
        const totCents = calcDocumentTotals(d).totalCents;
        const dueCents = getDocumentBalance(d, documents).balanceCents;
        centMap.set(d.customerId, {
          billedCents: prev.billedCents + totCents,
          owedCents: prev.owedCents + dueCents,
        });
      } else if (d.type === 'credit_note') {
        const prev = centMap.get(d.customerId) || { billedCents: 0, owedCents: 0 };
        const cnCents = calcDocumentTotals(d).totalCents;
        centMap.set(d.customerId, {
          billedCents: Math.max(0, prev.billedCents - cnCents),
          owedCents: prev.owedCents,
        });
      }
    }
    const map = new Map<string, { billed: number; owed: number }>();
    for (const [cid, v] of centMap.entries()) {
      map.set(cid, {
        billed: centsToRands(v.billedCents),
        owed: centsToRands(v.owedCents),
      });
    }
    return map;
  }, [documents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = customers.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.company.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.vatNumber || '').includes(q)
      );
    });
    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'company') cmp = (a.company || a.name).localeCompare(b.company || b.name);
      else cmp = (metricsByCustomer.get(a.id)?.owed || 0) - (metricsByCustomer.get(b.id)?.owed || 0);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [customers, search, sortBy, sortDir, metricsByCustomer]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setCompany('');
    setPhone('');
    setEmail('');
    setAddress('');
    setVatNumber('');
    setVatRegistered(true);
    setNotes('');
    setFormError('');
    setModalOpen(true);
  };

  function openEditModal(c: Customer) {
    setEditing(c);
    setName(c.name);
    setCompany(c.company || '');
    setPhone(c.phone);
    setEmail(c.email || '');
    setAddress(c.address || '');
    setVatNumber(c.vatNumber || '');
    setVatRegistered(c.vatRegistered !== false);
    setNotes(c.notes || '');
    setFormError('');
    setModalOpen(true);
  }

  const closeModal = () => {
    setModalOpen(false);
    setEditing(null);
    if (routeParam) setActivePage('customers', null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setBusy(true);
    try {
      if (editing) {
        const res = await updateCustomer({
          ...editing,
          name: name.trim(),
          company: company.trim(),
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          vatNumber: vatRegistered ? vatNumber.trim() : '',
          vatRegistered,
          notes: isAccountant ? editing.notes : notes.trim(),
        });
        if (!res.ok) {
          setFormError(res.error);
          return;
        }
        closeModal();
        return;
      }

      const res = await addCustomer({
        name: name.trim(),
        company: company.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        vatNumber: vatRegistered ? vatNumber.trim() : '',
        vatRegistered,
        notes: notes.trim(),
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      closeModal();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Customers &amp; Debtors
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Track client physical addresses and VAT numbers for SARS Tax Invoices of R 5 000+.
          </p>
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> Add Customer
          </button>
        )}
      </div>

      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <label htmlFor={searchId} className="sr-only">
            Search customers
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
            placeholder="Search name, company, email, VAT..."
            className="w-full pl-9 pr-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
          />
        </div>
        <div className="text-xs font-medium text-stone-600">{filtered.length} customer(s)</div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-stone-200 rounded-xl p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-stone-500 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#231F1B]">No customers found</h2>
          <p className="text-sm text-stone-600">Add a customer to start issuing quotes and invoices.</p>
          {canWrite && (
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[44px] px-4 py-2 bg-[#231F1B] text-white text-sm font-semibold rounded-lg"
            >
              Add Customer
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {paginated.map((c) => {
              const m = metricsByCustomer.get(c.id) || { billed: 0, owed: 0 };
              return (
                <div key={c.id} className="bg-white border border-stone-200 rounded-xl p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-[#231F1B]">{c.company || c.name}</div>
                      {c.company && <div className="text-sm text-stone-700">{c.name}</div>}
                    </div>
                    {canWrite && (
                      <button
                        type="button"
                        onClick={() => openEditModal(c)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-stone-300 text-stone-700"
                        aria-label={`Edit ${c.name}`}
                      >
                        <Edit3 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-stone-600 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5" aria-hidden="true" /> {c.phone}
                    </div>
                    {c.email && (
                      <div className="flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5" aria-hidden="true" /> {c.email}
                      </div>
                    )}
                    {c.address && (
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5" aria-hidden="true" /> {c.address}
                      </div>
                    )}
                  </div>
                  <div className="flex justify-between pt-2 border-t border-stone-100 text-sm">
                    <span className="text-stone-600">Outstanding</span>
                    <span className="font-mono font-bold text-[#A0431C]">{formatZAR(m.owed)}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto max-h-[65vh]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">
                      <button
                        type="button"
                        onClick={() => {
                          setSortBy('company');
                          setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                        }}
                      >
                        Customer / Company {sortBy === 'company' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Contact &amp; Address</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">VAT No.</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Billed</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSortBy('owed');
                          setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                        }}
                      >
                        Outstanding {sortBy === 'owed' ? (sortDir === 'asc' ? '↑' : '↓') : ''}
                      </button>
                    </th>
                    {canWrite && (
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-sm">
                  {paginated.map((c) => {
                    const m = metricsByCustomer.get(c.id) || { billed: 0, owed: 0 };
                    return (
                      <tr key={c.id} className="hover:bg-stone-50/70">
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#231F1B]">{c.company || c.name}</div>
                          <div className="text-xs text-stone-600">{c.name}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-stone-700 space-y-0.5">
                          <div>{c.phone}</div>
                          {c.email && <div className="text-[#A0431C]">{c.email}</div>}
                          {c.address && <div className="text-stone-600">{c.address}</div>}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-stone-700">
                          {c.vatRegistered === false ? (
                            <span className="text-stone-500">Non-VAT</span>
                          ) : (
                            c.vatNumber || '—'
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-stone-700">
                          {formatZAR(m.billed)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-[#A0431C]">
                          {formatZAR(m.owed)}
                        </td>
                        {canWrite && (
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                            >
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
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
        open={modalOpen}
        onClose={closeModal}
        title={editing ? `Edit Customer · ${editing.name}` : 'Add Customer'}
        size="md"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={closeModal}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="customer-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Saving...' : editing ? 'Save Changes' : 'Create Customer'}
            </button>
          </>
        }
      >
        <form id="customer-form" onSubmit={handleSave} className="space-y-4">
          {formError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={nameId} className="block text-sm font-medium text-stone-800 mb-1">
                Contact Name <span className="text-red-700">*</span>
              </label>
              <input
                id={nameId}
                type="text"
                required
                data-autofocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={companyId} className="block text-sm font-medium text-stone-800 mb-1">
                Company / Trading Name
              </label>
              <input
                id={companyId}
                type="text"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="Optional for sole individuals"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={phoneId} className="block text-sm font-medium text-stone-800 mb-1">
                Phone Number <span className="text-red-700">*</span>
              </label>
              <input
                id={phoneId}
                type="tel"
                required
                inputMode="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+27 82 441 9021"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={emailId} className="block text-sm font-medium text-stone-800 mb-1">
                Email Address
              </label>
              <input
                id={emailId}
                type="email"
                inputMode="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="accounts@client.co.za"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <label htmlFor={vatRegId} className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
            <input
              id={vatRegId}
              type="checkbox"
              checked={vatRegistered}
              onChange={(e) => setVatRegistered(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Customer is VAT-registered (requires VAT No. on Full Tax Invoices &gt; R 5 000)</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor={addressId} className="block text-sm font-medium text-stone-800 mb-1">
                Physical Address (SARS Tax Invoices &gt; R 5 000)
              </label>
              <input
                id={addressId}
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street, Suburb, City, Postal Code"
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={vatId} className="block text-sm font-medium text-stone-800 mb-1">
                Customer VAT No.
              </label>
              <input
                id={vatId}
                type="text"
                inputMode="numeric"
                disabled={!vatRegistered}
                value={vatRegistered ? vatNumber : ''}
                onChange={(e) => setVatNumber(e.target.value)}
                placeholder={vatRegistered ? '4XXXXXXXXX' : 'Non-VAT vendor'}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg disabled:bg-stone-100"
              />
            </div>
          </div>

          {!isAccountant && (
            <div>
              <label htmlFor={notesId} className="block text-sm font-medium text-stone-800 mb-1">
                Internal Notes
              </label>
              <textarea
                id={notesId}
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
