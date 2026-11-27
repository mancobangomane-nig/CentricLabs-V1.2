import React, { useId, useMemo, useState } from 'react';
import { ArrowDownUp, Package, Plus, Search, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Modal } from '../components/Modal';
import { Product } from '../types';
import { formatDisplayDate, formatZAR } from '../utils/format';

export function StockPage() {
  const { products, stockMovements, canWrite, isOwner, settings, addProduct, adjustStock, uploadFile } = useApp();

  const [tab, setTab] = useState<'catalog' | 'movements'>('catalog');
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  // Add Product modal
  const [addOpen, setAddOpen] = useState(false);
  const [pName, setPName] = useState('');
  const [pCategory, setPCategory] = useState('General');
  const [pBarcode, setPBarcode] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [pCost, setPCost] = useState('');
  const [pQty, setPQty] = useState('0');
  const [pLow, setPLow] = useState('5');
  const [pService, setPService] = useState(false);
  const [pPhotoUrl, setPPhotoUrl] = useState('');
  const [pError, setPError] = useState('');
  const [busy, setBusy] = useState(false);

  // Adjust Stock modal
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjType, setAdjType] = useState<'in' | 'out' | 'adjustment'>('in');
  const [adjDelta, setAdjDelta] = useState('1');
  const [adjReason, setAdjReason] = useState('');
  const [adjBackorder, setAdjBackorder] = useState(Boolean(settings.allowBackorder));
  const [adjError, setAdjError] = useState('');

  const searchId = useId();
  const pageSizeId = useId();
  const nameId = useId();
  const catId = useId();
  const barcodeId = useId();
  const priceId = useId();
  const costId = useId();
  const qtyId = useId();
  const lowId = useId();
  const serviceId = useId();
  const photoId = useId();
  const adjTypeId = useId();
  const adjDeltaId = useId();
  const adjReasonId = useId();
  const adjBackId = useId();

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
      );
    });
  }, [products, search]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedProducts = filteredProducts.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPError('');
    const res = await uploadFile(file, 'product-photo');
    if (!res.ok) {
      setPError(res.error);
      return;
    }
    setPPhotoUrl(res.data.url);
  };

  const openAdjustModal = (product: Product) => {
    setAdjustTarget(product);
    setAdjType('in');
    setAdjDelta('1');
    setAdjReason('');
    setAdjBackorder(Boolean(settings.allowBackorder));
    setAdjError('');
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setPError('');
    setBusy(true);
    try {
      const res = await addProduct({
        sku: '',
        barcode: pBarcode.trim(),
        name: pName.trim(),
        category: pCategory.trim() || 'General',
        price: Number(pPrice) || 0,
        cost: Number(pCost) || 0,
        quantity: pService ? 99 : Number(pQty) || 0,
        lowStockLevel: pService ? 0 : Number(pLow) || 0,
        isService: pService,
        photoUrl: pPhotoUrl || undefined,
      });
      if (!res.ok) {
        setPError(res.error);
        return;
      }
      setAddOpen(false);
      setPName('');
      setPBarcode('');
      setPPrice('');
      setPCost('');
      setPQty('0');
      setPPhotoUrl('');
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setAdjError('');
    const num = Number(adjDelta);
    if (!adjDelta.trim() || !Number.isFinite(num) || num === 0) {
      setAdjError('Enter a non-zero quantity change.');
      return;
    }
    setBusy(true);
    try {
      const res = await adjustStock(adjustTarget.id, num, adjType, adjReason.trim() || 'Manual adjustment', adjBackorder);
      if (!res.ok) {
        setAdjError(res.error);
        return;
      }
      setAdjustTarget(null);
      setAdjDelta('1');
      setAdjReason('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Stock &amp; Product Catalog
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Sequential SKUs, optional validated EAN-13 barcodes, and invoice-linked movement history.
          </p>
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={() => {
              setPError('');
              setAddOpen(true);
            }}
            className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> Add Product / Service
          </button>
        )}
      </div>

      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
              tab === 'catalog'
                ? 'bg-[#231F1B] text-white border-[#231F1B]'
                : 'bg-stone-50 text-stone-700 border-stone-200'
            }`}
          >
            Catalog ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('movements')}
            className={`min-h-[44px] px-4 py-2 text-sm font-semibold rounded-lg border ${
              tab === 'movements'
                ? 'bg-[#231F1B] text-white border-[#231F1B]'
                : 'bg-stone-50 text-stone-700 border-stone-200'
            }`}
          >
            Stock Movements ({stockMovements.length})
          </button>
        </div>

        {tab === 'catalog' && (
          <div className="relative flex-1 max-w-sm">
            <label htmlFor={searchId} className="sr-only">
              Search or scan EAN-13 barcode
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
              placeholder="Search name, SKU, or scan EAN-13..."
              className="w-full pl-9 pr-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
        )}
      </div>

      {tab === 'catalog' ? (
        filteredProducts.length === 0 ? (
          <div className="bg-white border border-stone-200 rounded-xl p-10 text-center space-y-3">
            <Package className="w-10 h-10 text-stone-500 mx-auto" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#231F1B]">No products in catalog</h2>
            <p className="text-sm text-stone-600">
              Add inventory products or service items to speed up invoicing and track stock on hand.
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={() => {
                  setPError('');
                  setAddOpen(true);
                }}
                className="min-h-[44px] px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
              >
                Add First Product
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {paginatedProducts.map((p) => (
                <div key={p.id} className="bg-white border border-stone-200 rounded-xl p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-[#231F1B]">{p.name}</div>
                      <div className="text-xs font-mono text-stone-600">
                        {p.sku} {p.barcode ? `· EAN ${p.barcode}` : ''}
                      </div>
                    </div>
                    {canWrite && !p.isService && (
                      <button
                        type="button"
                        onClick={() => openAdjustModal(p)}
                        className="min-h-[44px] px-3 py-2 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
                      >
                        Adjust
                      </button>
                    )}
                  </div>
                  <div className="flex justify-between text-sm pt-2 border-t border-stone-100">
                    <span className="font-mono font-bold text-[#231F1B]">{formatZAR(p.price)}</span>
                    <span className={!p.isService && p.quantity <= p.lowStockLevel ? 'text-red-700 font-semibold' : 'text-stone-700'}>
                      {p.isService ? 'Service item' : `On hand: ${p.quantity}`}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block bg-white border border-stone-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto max-h-[65vh]">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-stone-50 border-b border-stone-200 sticky top-0 z-10">
                    <tr>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Product</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">SKU / EAN-13</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Category</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Sell Price</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">On Hand</th>
                      {canWrite && (
                        <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {paginatedProducts.map((p) => (
                      <tr key={p.id} className="hover:bg-stone-50/70">
                        <td className="px-4 py-3 font-medium text-[#231F1B]">
                          <div className="flex items-center gap-3">
                            {p.photoUrl && (
                              <img
                                src={p.photoUrl}
                                alt={p.name}
                                width={36}
                                height={36}
                                className="w-9 h-9 rounded-lg object-cover border border-stone-200"
                              />
                            )}
                            <span>{p.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-stone-600">
                          <div>{p.sku}</div>
                          {p.barcode && <div>{p.barcode}</div>}
                        </td>
                        <td className="px-4 py-3 text-stone-700">{p.category}</td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-[#231F1B]">
                          {formatZAR(p.price)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          {p.isService ? (
                            <span className="text-xs text-stone-600">Service</span>
                          ) : (
                            <span
                              className={
                                p.quantity <= p.lowStockLevel ? 'font-bold text-red-700' : 'font-semibold text-[#231F1B]'
                              }
                            >
                              {p.quantity}
                            </span>
                          )}
                        </td>
                        {canWrite && (
                          <td className="px-4 py-3 text-right">
                            {!p.isService && (
                              <button
                                type="button"
                                onClick={() => openAdjustModal(p)}
                                className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                              >
                                <ArrowDownUp className="w-3.5 h-3.5" aria-hidden="true" /> Adjust
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-stone-700">
              <div>
                Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filteredProducts.length)} of{' '}
                {filteredProducts.length}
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
        )
      ) : (
        <div className="bg-white border border-stone-200 rounded-xl overflow-hidden">
          {stockMovements.length === 0 ? (
            <div className="p-8 text-center text-sm text-stone-600">No stock movements recorded yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-stone-50 border-b border-stone-200">
                  <tr>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Date</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Product</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Reason</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Qty Change</th>
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Recorded By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 text-sm">
                  {stockMovements.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3 text-xs text-stone-600">{formatDisplayDate(m.date)}</td>
                      <td className="px-4 py-3 font-medium text-[#231F1B]">{m.productName}</td>
                      <td className="px-4 py-3 text-stone-700">{m.reason}</td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-bold ${
                          m.quantityChange >= 0 ? 'text-[#A0431C]' : 'text-red-700'
                        }`}
                      >
                        {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                      </td>
                      <td className="px-4 py-3 text-xs text-stone-600">{m.recordedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Add Product Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Product or Service"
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
              form="add-product-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save Item'}
            </button>
          </>
        }
      >
        <form id="add-product-form" onSubmit={handleCreateProduct} className="space-y-4">
          {pError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {pError}
            </div>
          )}

          <div>
            <label htmlFor={nameId} className="block text-sm font-medium text-stone-800 mb-1">
              Product / Service Name <span className="text-red-700">*</span>
            </label>
            <input
              id={nameId}
              type="text"
              required
              data-autofocus
              value={pName}
              onChange={(e) => setPName(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor={catId} className="block text-sm font-medium text-stone-800 mb-1">
                Category
              </label>
              <input
                id={catId}
                type="text"
                value={pCategory}
                onChange={(e) => setPCategory(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={barcodeId} className="block text-sm font-medium text-stone-800 mb-1">
                EAN-13 Barcode (optional)
              </label>
              <input
                id={barcodeId}
                type="text"
                inputMode="numeric"
                value={pBarcode}
                onChange={(e) => setPBarcode(e.target.value)}
                placeholder="13-digit GS1 EAN-13"
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={priceId} className="block text-sm font-medium text-stone-800 mb-1">
                Selling Price (ZAR) <span className="text-red-700">*</span>
              </label>
              <input
                id={priceId}
                type="text"
                inputMode="decimal"
                required
                value={pPrice}
                onChange={(e) => setPPrice(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor={costId} className="block text-sm font-medium text-stone-800 mb-1">
                Unit Cost (ZAR) <span className="text-red-700">*</span>
              </label>
              <input
                id={costId}
                type="text"
                inputMode="decimal"
                required
                value={pCost}
                onChange={(e) => setPCost(e.target.value)}
                className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <label htmlFor={serviceId} className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
            <input
              id={serviceId}
              type="checkbox"
              checked={pService}
              onChange={(e) => setPService(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Service item (does not track physical stock quantity)</span>
          </label>

          {!pService && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor={qtyId} className="block text-sm font-medium text-stone-800 mb-1">
                  Opening Stock
                </label>
                <input
                  id={qtyId}
                  type="text"
                  inputMode="decimal"
                  value={pQty}
                  onChange={(e) => setPQty(e.target.value)}
                  className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor={lowId} className="block text-sm font-medium text-stone-800 mb-1">
                  Low Stock Threshold
                </label>
                <input
                  id={lowId}
                  type="text"
                  inputMode="numeric"
                  value={pLow}
                  onChange={(e) => setPLow(e.target.value)}
                  className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor={photoId} className="block text-sm font-medium text-stone-800 mb-1">
              Product Photo (optional)
            </label>
            <label
              htmlFor={photoId}
              className="min-h-[44px] inline-flex items-center gap-2 px-3.5 py-2 border border-stone-300 rounded-lg text-sm text-stone-700 hover:bg-stone-50 cursor-pointer"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              {pPhotoUrl ? 'Photo uploaded ✓' : 'Upload PNG/JPG/WEBP'}
            </label>
            <input id={photoId} type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoSelect} className="sr-only" />
          </div>
        </form>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? `Adjust Stock · ${adjustTarget.name}` : 'Adjust Stock'}
        subtitle={adjustTarget ? `Current quantity on hand: ${adjustTarget.quantity}` : undefined}
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setAdjustTarget(null)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="adjust-stock-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Updating...' : 'Apply Adjustment'}
            </button>
          </>
        }
      >
        <form id="adjust-stock-form" onSubmit={handleAdjustSubmit} className="space-y-4">
          {adjError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {adjError}
            </div>
          )}
          <div>
            <label htmlFor={adjTypeId} className="block text-sm font-medium text-stone-800 mb-1">
              Movement Type
            </label>
            <select
              id={adjTypeId}
              value={adjType}
              onChange={(e) => setAdjType(e.target.value as 'in' | 'out' | 'adjustment')}
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg bg-white"
            >
              <option value="in">Stock In (Supplier Delivery)</option>
              <option value="out">Stock Out (Write-off / Usage)</option>
              <option value="adjustment">Manual Count Adjustment (+/-)</option>
            </select>
          </div>
          <div>
            <label htmlFor={adjDeltaId} className="block text-sm font-medium text-stone-800 mb-1">
              Quantity Change <span className="text-red-700">*</span>
            </label>
            <input
              id={adjDeltaId}
              type="text"
              inputMode="decimal"
              required
              data-autofocus
              value={adjDelta}
              onChange={(e) => setAdjDelta(e.target.value)}
              className="w-full px-3 py-2.5 text-base sm:text-sm font-mono border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor={adjReasonId} className="block text-sm font-medium text-stone-800 mb-1">
              Reason / Reference
            </label>
            <input
              id={adjReasonId}
              type="text"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="e.g. Supplier GRN-104 or Stocktake variance"
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
          {isOwner && (
            <label htmlFor={adjBackId} className="flex items-center gap-2 text-sm text-stone-700 cursor-pointer">
              <input
                id={adjBackId}
                type="checkbox"
                checked={adjBackorder}
                onChange={(e) => setAdjBackorder(e.target.checked)}
                className="w-4 h-4 accent-[#A0431C]"
              />
              <span>Owner override: allow stock below zero</span>
            </label>
          )}
        </form>
      </Modal>
    </div>
  );
}
