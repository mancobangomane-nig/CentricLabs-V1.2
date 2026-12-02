import React, { useId, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  MapPin,
  Package,
  Plus,
  Search,
  Truck,
  Upload,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Modal } from '../components/Modal';
import { Product, PurchaseOrder, Supplier } from '../types';
import {
  centsToRands,
  computeProductValuationCents,
  formatDisplayDate,
  formatZAR,
  roundHalfUpCents,
  sumCents,
} from '../utils/format';

export function StockPage() {
  const {
    products,
    stockMovements,
    locations,
    suppliers,
    purchaseOrders,
    goodsReceivedNotes,
    stocktakes,
    stockAdjustments,
    canWrite,
    isOwner,
    settings,
    addProduct,
    updateProduct,
    adjustStock,
    decideStockAdjustment,
    transferStock,
    createLocation,
    addSupplier,
    updateSupplier,
    createPurchaseOrder,
    receivePurchaseOrder,
    createStocktake,
    uploadFile,
  } = useApp();

  const [tab, setTab] = useState<'catalog' | 'movements' | 'suppliers' | 'stocktakes' | 'locations'>('catalog');
  const [search, setSearch] = useState('');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  // Add / Edit Product modal
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [pName, setPName] = useState('');
  const [pCategory, setPCategory] = useState('General');
  const [pBarcode, setPBarcode] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [pCost, setPCost] = useState('');
  const [pQty, setPQty] = useState('0');
  const [pLow, setPLow] = useState('5');
  const [pService, setPService] = useState(false);
  const [pLocId, setPLocId] = useState('');
  const [pPhotoUrl, setPPhotoUrl] = useState('');
  const [pError, setPError] = useState('');

  // Adjust Stock modal
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjType, setAdjType] = useState<'in' | 'out' | 'adjustment'>('in');
  const [adjDelta, setAdjDelta] = useState('1');
  const [adjReason, setAdjReason] = useState('');
  const [adjLocId, setAdjLocId] = useState('');
  const [adjBackorder, setAdjBackorder] = useState(Boolean(settings.allowBackorder));
  const [adjApproveNow, setAdjApproveNow] = useState(true);
  const [adjError, setAdjError] = useState('');

  // Transfer Stock modal
  const [transferTarget, setTransferTarget] = useState<Product | null>(null);
  const [trFromLoc, setTrFromLoc] = useState('');
  const [trToLoc, setTrToLoc] = useState('');
  const [trQty, setTrQty] = useState('1');
  const [trReason, setTrReason] = useState('');
  const [trError, setTrError] = useState('');

  // Supplier modal
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [sName, setSName] = useState('');
  const [sContact, setSContact] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sAddress, setSAddress] = useState('');
  const [sVat, setSVat] = useState('');
  const [sTerms, setSTerms] = useState('30');
  const [sError, setSError] = useState('');

  // Purchase Order modal
  const [poOpen, setPoOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poLocId, setPoLocId] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<Array<{ productId: string; quantityOrdered: string; unitCost: string }>>([]);
  const [poError, setPoError] = useState('');

  // Receive GRN modal
  const [receivePoTarget, setReceivePoTarget] = useState<PurchaseOrder | null>(null);
  const [grnLocId, setGrnLocId] = useState('');
  const [grnNotes, setGrnNotes] = useState('');
  const [grnQtys, setGrnQtys] = useState<Record<string, { qty: string; cost: string }>>({});
  const [grnError, setGrnError] = useState('');

  // Stocktake modal
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [stLocId, setStLocId] = useState('');
  const [stApply, setStApply] = useState(true);
  const [stNotes, setStNotes] = useState('');
  const [stCounts, setStCounts] = useState<Record<string, string>>({});
  const [stError, setStError] = useState('');

  // Location modal
  const [locOpen, setLocOpen] = useState(false);
  const [locCode, setLocCode] = useState('');
  const [locName, setLocName] = useState('');
  const [locAddr, setLocAddr] = useState('');
  const [locDefault, setLocDefault] = useState(false);
  const [locError, setLocError] = useState('');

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
  const adjApproveId = useId();

  const defaultLocId = useMemo(
    () => locations.find((l) => l.isDefault)?.id || locations[0]?.id || '',
    [locations]
  );

  const valuationMethod = settings.valuationMethod || 'weighted_average';

  const totalInventoryValuation = useMemo(() => {
    const cents = sumCents(
      products.map((p) => centsToRands(computeProductValuationCents(p, valuationMethod)))
    );
    return centsToRands(cents);
  }, [products, valuationMethod]);

  const pendingAdjustments = useMemo(
    () => stockAdjustments.filter((a) => a.status === 'Pending Approval'),
    [stockAdjustments]
  );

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

  const locationLabel = (locId?: string) => {
    if (!locId) return 'Default';
    const match = locations.find((l) => l.id === locId);
    return match ? `${match.code}` : locId;
  };

  const openAddProduct = () => {
    setEditingProduct(null);
    setPName('');
    setPCategory('General');
    setPBarcode('');
    setPPrice('');
    setPCost('');
    setPQty('0');
    setPLow('5');
    setPService(false);
    setPLocId(defaultLocId);
    setPPhotoUrl('');
    setPError('');
    setProductModalOpen(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProduct(p);
    setPName(p.name);
    setPCategory(p.category);
    setPBarcode(p.barcode || '');
    setPPrice(String(p.price));
    setPCost(String(p.cost));
    setPQty(String(p.quantity));
    setPLow(String(p.lowStockLevel));
    setPService(Boolean(p.isService));
    setPLocId(defaultLocId);
    setPPhotoUrl(p.photoUrl || '');
    setPError('');
    setProductModalOpen(true);
  };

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

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setPError('');
    setBusy(true);
    try {
      if (editingProduct) {
        const res = await updateProduct(editingProduct.id, {
          name: pName.trim(),
          category: pCategory.trim() || 'General',
          barcode: pBarcode.trim(),
          price: Number(pPrice) || 0,
          cost: Number(pCost) || 0,
          lowStockLevel: editingProduct.isService ? 0 : Number(pLow) || 0,
          photoUrl: pPhotoUrl || undefined,
          expectedVersion: editingProduct.version,
        });
        if (!res.ok) {
          setPError(res.error);
          return;
        }
        setProductModalOpen(false);
        return;
      }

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
        locationId: pLocId || undefined,
      });
      if (!res.ok) {
        setPError(res.error);
        return;
      }
      setProductModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const openAdjustModal = (product: Product) => {
    setAdjustTarget(product);
    setAdjType('in');
    setAdjDelta('1');
    setAdjReason('');
    setAdjLocId(defaultLocId);
    setAdjBackorder(Boolean(settings.allowBackorder));
    setAdjApproveNow(isOwner);
    setAdjError('');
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
      const res = await adjustStock(
        adjustTarget.id,
        num,
        adjType,
        adjReason.trim() || 'Manual adjustment',
        adjBackorder,
        {
          locationId: adjLocId || undefined,
          expectedVersion: adjustTarget.version,
          approveImmediately: isOwner ? adjApproveNow : false,
        }
      );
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

  const openTransferModal = (product: Product) => {
    setTransferTarget(product);
    const first = locations[0]?.id || '';
    const second = locations[1]?.id || first;
    setTrFromLoc(first);
    setTrToLoc(second);
    setTrQty('1');
    setTrReason('Inter-warehouse transfer');
    setTrError('');
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferTarget) return;
    setTrError('');
    const qty = Number(trQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setTrError('Enter a positive transfer quantity.');
      return;
    }
    if (!trFromLoc || !trToLoc || trFromLoc === trToLoc) {
      setTrError('Select two different warehouse locations.');
      return;
    }
    setBusy(true);
    try {
      const res = await transferStock(transferTarget.id, trFromLoc, trToLoc, qty, trReason.trim());
      if (!res.ok) {
        setTrError(res.error);
        return;
      }
      setTransferTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const openSupplierModal = (sup?: Supplier) => {
    setEditingSupplier(sup || null);
    setSName(sup?.name || '');
    setSContact(sup?.contactName || '');
    setSEmail(sup?.email || '');
    setSPhone(sup?.phone || '');
    setSAddress(sup?.address || '');
    setSVat(sup?.vatNumber || '');
    setSTerms(String(sup?.paymentTermsDays ?? 30));
    setSError('');
    setSupplierOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setSError('');
    if (!sName.trim()) {
      setSError('Supplier name is required.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: sName.trim(),
        contactName: sContact.trim() || undefined,
        email: sEmail.trim() || undefined,
        phone: sPhone.trim() || undefined,
        address: sAddress.trim() || undefined,
        vatNumber: sVat.trim() || undefined,
        paymentTermsDays: Number(sTerms) || 30,
      };
      const res = editingSupplier
        ? await updateSupplier({ ...editingSupplier, ...payload })
        : await addSupplier(payload);
      if (!res.ok) {
        setSError(res.error);
        return;
      }
      setSupplierOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const openPoModal = () => {
    const firstSup = suppliers[0]?.id || '';
    const firstProd = products.find((p) => !p.isService);
    setPoSupplierId(firstSup);
    setPoLocId(defaultLocId);
    setPoNotes('');
    setPoLines(
      firstProd
        ? [{ productId: firstProd.id, quantityOrdered: '5', unitCost: String(firstProd.cost || 0) }]
        : []
    );
    setPoError('');
    setPoOpen(true);
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setPoError('');
    if (!poSupplierId) {
      setPoError('Select a supplier.');
      return;
    }
    const items = poLines
      .map((l) => ({
        productId: l.productId,
        quantityOrdered: Number(l.quantityOrdered) || 0,
        unitCost: Number(l.unitCost) || 0,
      }))
      .filter((l) => l.productId && l.quantityOrdered > 0);

    if (items.length === 0) {
      setPoError('Add at least one product line with a positive quantity.');
      return;
    }
    setBusy(true);
    try {
      const res = await createPurchaseOrder({
        supplierId: poSupplierId,
        locationId: poLocId || undefined,
        notes: poNotes.trim() || undefined,
        items,
      });
      if (!res.ok) {
        setPoError(res.error);
        return;
      }
      setPoOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const openReceivePo = (po: PurchaseOrder) => {
    setReceivePoTarget(po);
    setGrnLocId(po.locationId || defaultLocId);
    setGrnNotes('');
    const map: Record<string, { qty: string; cost: string }> = {};
    for (const item of po.items) {
      const remaining = Math.max(0, item.quantityOrdered - item.quantityReceived);
      map[item.id] = { qty: String(remaining), cost: String(item.unitCost) };
    }
    setGrnQtys(map);
    setGrnError('');
  };

  const handleReceiveGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivePoTarget) return;
    setGrnError('');
    const items = receivePoTarget.items
      .map((it) => {
        const entry = grnQtys[it.id];
        return {
          poItemId: it.id,
          quantityReceived: Number(entry?.qty) || 0,
          unitCost: Number(entry?.cost) || it.unitCost,
        };
      })
      .filter((x) => x.quantityReceived > 0);
    if (items.length === 0) {
      setGrnError('Enter at least one received quantity > 0.');
      return;
    }
    setBusy(true);
    try {
      const res = await receivePurchaseOrder(receivePoTarget.id, {
        locationId: grnLocId || undefined,
        notes: grnNotes.trim() || undefined,
        items,
      });
      if (!res.ok) {
        setGrnError(res.error);
        return;
      }
      setReceivePoTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const openStocktakeModal = () => {
    setStLocId(defaultLocId);
    setStApply(isOwner);
    setStNotes('');
    const init: Record<string, string> = {};
    for (const p of products) {
      if (p.isService) continue;
      const qty = defaultLocId && p.locationStock ? (p.locationStock[defaultLocId] ?? p.quantity) : p.quantity;
      init[p.id] = String(qty);
    }
    setStCounts(init);
    setStError('');
    setStocktakeOpen(true);
  };

  const handleCreateStocktake = async (e: React.FormEvent) => {
    e.preventDefault();
    setStError('');
    const items = products
      .filter((p) => !p.isService)
      .map((p) => ({
        productId: p.id,
        countedQty: Math.max(0, Number(stCounts[p.id] ?? p.quantity) || 0),
      }));
    if (items.length === 0) {
      setStError('No physical inventory products available for stocktake.');
      return;
    }
    setBusy(true);
    try {
      const res = await createStocktake({
        locationId: stLocId || undefined,
        applyVariances: isOwner ? stApply : false,
        notes: stNotes.trim() || undefined,
        items,
      });
      if (!res.ok) {
        setStError(res.error);
        return;
      }
      setStocktakeOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocError('');
    if (!locCode.trim() || !locName.trim()) {
      setLocError('Warehouse code and name are required.');
      return;
    }
    setBusy(true);
    try {
      const res = await createLocation({
        code: locCode.trim().toUpperCase(),
        name: locName.trim(),
        address: locAddr.trim() || undefined,
        isDefault: locDefault,
      });
      if (!res.ok) {
        setLocError(res.error);
        return;
      }
      setLocOpen(false);
      setLocCode('');
      setLocName('');
      setLocAddr('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 tabIndex={-1} className="text-2xl font-bold text-[#231F1B] outline-none">
            Stock, Warehouses &amp; Procurement
          </h1>
          <p className="text-sm text-stone-600 mt-0.5">
            Multi-location inventory ({valuationMethod === 'fifo' ? 'FIFO' : 'Weighted Avg Cost'}), Purchase Orders &amp;
            GRNs, stocktakes, and adjustment approvals.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canWrite && (
            <button
              type="button"
              onClick={openAddProduct}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
            >
              <Plus className="w-4 h-4" aria-hidden="true" /> Add Product / Service
            </button>
          )}
        </div>
      </div>

      {/* Live Valuation & Pending Approvals Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase text-stone-600">
            Stock Valuation ({valuationMethod === 'fifo' ? 'FIFO' : 'Weighted Avg'})
          </div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#231F1B] mt-1">
            {formatZAR(totalInventoryValuation)}
          </div>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase text-stone-600">Active Warehouses</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#231F1B] mt-1">{locations.length || 1}</div>
        </div>
        <div className="bg-white border border-stone-200 rounded-xl p-4">
          <div className="text-xs font-semibold uppercase text-stone-600">Pending Stock Approvals</div>
          <div className="text-xl font-bold font-mono tabular-nums text-[#A0431C] mt-1">
            {pendingAdjustments.length}
          </div>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="bg-white border border-stone-200 rounded-xl p-4 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'catalog', label: `Catalog (${products.length})` },
              { id: 'movements', label: `Movements (${stockMovements.length})` },
              { id: 'suppliers', label: `Suppliers & POs (${purchaseOrders.length})` },
              {
                id: 'stocktakes',
                label: `Stocktakes & Approvals${pendingAdjustments.length > 0 ? ` (${pendingAdjustments.length})` : ''}`,
              },
              { id: 'locations', label: `Locations (${locations.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`min-h-[42px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg border ${
                tab === t.id
                  ? 'bg-[#231F1B] text-white border-[#231F1B]'
                  : 'bg-stone-50 text-stone-700 border-stone-200 hover:bg-stone-100'
              }`}
            >
              {t.label}
            </button>
          ))}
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

      {tab === 'catalog' &&
        (filteredProducts.length === 0 ? (
          <div className="bg-white border border-stone-200 rounded-xl p-10 text-center space-y-3">
            <Package className="w-10 h-10 text-stone-500 mx-auto" aria-hidden="true" />
            <h2 className="text-base font-bold text-[#231F1B]">No products in catalog</h2>
            <p className="text-sm text-stone-600">
              Add inventory products or service items to speed up invoicing and track stock on hand.
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={openAddProduct}
                className="min-h-[44px] px-4 py-2 bg-[#231F1B] hover:bg-[#0F0D0B] text-white text-sm font-semibold rounded-lg"
              >
                Add First Product
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="space-y-3 md:hidden">
              {paginatedProducts.map((p) => {
                const valAmt = centsToRands(computeProductValuationCents(p, valuationMethod));
                return (
                  <div key={p.id} className="bg-white border border-stone-200 rounded-xl p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-base font-bold text-[#231F1B]">{p.name}</div>
                        <div className="text-xs font-mono text-stone-600">
                          {p.sku} {p.barcode ? `· EAN ${p.barcode}` : ''}
                        </div>
                      </div>
                      {canWrite && (
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditProduct(p)}
                            className="min-h-[40px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
                          >
                            Edit
                          </button>
                          {!p.isService && (
                            <button
                              type="button"
                              onClick={() => openAdjustModal(p)}
                              className="min-h-[40px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
                            >
                              Adjust
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex justify-between text-sm pt-2 border-t border-stone-100">
                      <span className="font-mono tabular-nums font-bold text-[#231F1B]">{formatZAR(p.price)}</span>
                      <span
                        className={
                          !p.isService && p.quantity <= p.lowStockLevel ? 'text-red-700 font-semibold' : 'text-stone-700'
                        }
                      >
                        {p.isService ? 'Service item' : `On hand: ${p.quantity} (${formatZAR(valAmt)})`}
                      </span>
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
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Product</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">SKU / EAN-13</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Locations</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Sell / Cost</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">On Hand</th>
                      <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Stock Value</th>
                      {canWrite && (
                        <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase text-right">Actions</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {paginatedProducts.map((p) => {
                      const valAmt = centsToRands(computeProductValuationCents(p, valuationMethod));
                      return (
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
                              <div>
                                <div>{p.name}</div>
                                <div className="text-xs text-stone-500">{p.category}</div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs text-stone-600">
                            <div>{p.sku}</div>
                            {p.barcode && <div>{p.barcode}</div>}
                          </td>
                          <td className="px-4 py-3 text-xs text-stone-600">
                            {p.isService
                              ? 'Service'
                              : p.locationStock && Object.keys(p.locationStock).length > 0
                              ? Object.entries(p.locationStock)
                                  .filter(([, q]) => q !== 0)
                                  .map(([lid, q]) => `${locationLabel(lid)}: ${q}`)
                                  .join(' · ') || '0'
                              : `Main: ${p.quantity}`}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-[#231F1B]">{formatZAR(p.price)}</div>
                            <div className="text-xs text-stone-500">Cost: {formatZAR(p.cost)}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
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
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-stone-700">
                            {p.isService ? '—' : formatZAR(valAmt)}
                          </td>
                          {canWrite && (
                            <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => openEditProduct(p)}
                                className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                              >
                                <Edit3 className="w-3.5 h-3.5" aria-hidden="true" /> Edit
                              </button>
                              {!p.isService && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openAdjustModal(p)}
                                    className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                                  >
                                    <ArrowDownUp className="w-3.5 h-3.5" aria-hidden="true" /> Adjust
                                  </button>
                                  {locations.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => openTransferModal(p)}
                                      className="min-h-[38px] inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B] hover:bg-stone-100"
                                    >
                                      <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" /> Transfer
                                    </button>
                                  )}
                                </>
                              )}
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
        ))}

      {tab === 'movements' && (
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
                    <th className="px-4 py-3 text-xs font-semibold text-stone-700 uppercase">Location</th>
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
                      <td className="px-4 py-3 text-xs font-mono text-stone-600">{locationLabel(m.locationId)}</td>
                      <td className="px-4 py-3 text-stone-700">{m.reason}</td>
                      <td
                        className={`px-4 py-3 text-right font-mono tabular-nums font-bold ${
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

      {tab === 'suppliers' && (
        <div className="space-y-5">
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                <Truck className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                Purchase Orders &amp; Goods Received ({purchaseOrders.length})
              </h2>
              {canWrite && (
                <button
                  type="button"
                  disabled={suppliers.length === 0 || products.filter((p) => !p.isService).length === 0}
                  onClick={openPoModal}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-45"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Create Purchase Order
                </button>
              )}
            </div>

            {purchaseOrders.length === 0 ? (
              <p className="text-sm text-stone-600">
                Add a supplier below, then issue Purchase Orders and post Goods Received Notes (GRNs) to update
                weighted-average / FIFO unit cost.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-stone-50 border-b border-stone-200">
                    <tr>
                      <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">PO Number</th>
                      <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Supplier</th>
                      <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Warehouse</th>
                      <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Status</th>
                      <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase">Items</th>
                      <th className="px-3 py-2.5 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {purchaseOrders.map((po) => (
                      <tr key={po.id}>
                        <td className="px-3 py-2.5 font-mono font-bold text-[#231F1B]">{po.poNumber}</td>
                        <td className="px-3 py-2.5 text-stone-800">{po.supplierName}</td>
                        <td className="px-3 py-2.5 text-xs font-mono text-stone-600">
                          {locationLabel(po.locationId)}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold">{po.status}</td>
                        <td className="px-3 py-2.5 text-xs text-stone-600">
                          {po.items
                            .map((i) => `${i.productName} (${i.quantityReceived}/${i.quantityOrdered})`)
                            .join(', ')}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          {canWrite && po.status !== 'Received' && po.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => openReceivePo(po)}
                              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#A0431C] hover:bg-[#6E2D10] text-white"
                            >
                              Receive GRN
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {goodsReceivedNotes.length > 0 && (
              <div className="pt-3 border-t border-stone-200">
                <div className="text-xs font-bold uppercase text-stone-600 mb-2">
                  Recent Goods Received Notes ({goodsReceivedNotes.length})
                </div>
                <div className="space-y-1.5 text-xs text-stone-700">
                  {goodsReceivedNotes.slice(0, 5).map((g) => (
                    <div key={g.id} className="flex flex-wrap justify-between gap-2 bg-stone-50 px-3 py-2 rounded-lg">
                      <span>
                        <strong className="font-mono text-[#231F1B]">{g.grnNumber}</strong> · PO {g.poNumber} ·{' '}
                        {g.supplierName}
                      </span>
                      <span className="text-stone-500">
                        {formatDisplayDate(g.receivedDate)} by {g.receivedBy}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#231F1B]">Suppliers ({suppliers.length})</h2>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => openSupplierModal()}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-stone-300 bg-white text-[#231F1B]"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Supplier
                </button>
              )}
            </div>
            {suppliers.length === 0 ? (
              <p className="text-sm text-stone-600">No suppliers added yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-stone-50 border-b border-stone-200">
                    <tr>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Supplier</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Contact</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">VAT / Terms</th>
                      {canWrite && (
                        <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {suppliers.map((s) => (
                      <tr key={s.id}>
                        <td className="px-3 py-2.5 font-semibold text-[#231F1B]">{s.name}</td>
                        <td className="px-3 py-2.5 text-xs text-stone-600">
                          {[s.contactName, s.email, s.phone].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-mono text-stone-600">
                          {s.vatNumber || 'No VAT'} · {s.paymentTermsDays ?? 30}d
                        </td>
                        {canWrite && (
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => openSupplierModal(s)}
                              className="min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg border border-stone-300 bg-white"
                            >
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'stocktakes' && (
        <div className="space-y-5">
          {/* Material Stock Adjustment Approval Queue */}
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#231F1B]">
                Material Stock Adjustment Approval Queue ({stockAdjustments.length})
              </h2>
              <p className="text-xs text-stone-600 mt-0.5">
                Adjustments exceeding {formatZAR(settings.materialAdjustmentThreshold ?? 5000)} require Owner sign-off
                before changing quantities on hand.
              </p>
            </div>
            {stockAdjustments.length === 0 ? (
              <p className="text-sm text-stone-600">No pending or historical material adjustment requests.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-stone-50 border-b border-stone-200">
                    <tr>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Product</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Delta</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Est. Value</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Reason / Requester</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Status</th>
                      {isOwner && (
                        <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">Action</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {stockAdjustments.map((adj) => (
                      <tr key={adj.id}>
                        <td className="px-3 py-2.5 font-semibold text-[#231F1B]">
                          {adj.productName} ({locationLabel(adj.locationId)})
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-bold">
                          {adj.delta >= 0 ? `+${adj.delta}` : adj.delta}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                          {formatZAR(adj.estimatedValue)}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-stone-600">
                          <div>{adj.reason}</div>
                          <div>By {adj.requestedBy}</div>
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold">{adj.status}</td>
                        {isOwner && (
                          <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                            {adj.status === 'Pending Approval' && (
                              <>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await decideStockAdjustment(adj.id, 'Approved');
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#A0431C] text-white"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await decideStockAdjustment(adj.id, 'Declined', 'Declined by owner');
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border border-red-200 bg-red-50 text-red-800"
                                >
                                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" /> Decline
                                </button>
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Stocktakes */}
          <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
                Physical Stocktakes ({stocktakes.length})
              </h2>
              {canWrite && (
                <button
                  type="button"
                  disabled={products.filter((p) => !p.isService).length === 0}
                  onClick={openStocktakeModal}
                  className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-45"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Record Stocktake
                </button>
              )}
            </div>
            {stocktakes.length === 0 ? (
              <p className="text-sm text-stone-600">No physical stocktakes recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-stone-50 border-b border-stone-200">
                    <tr>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Number</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Date</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Warehouse</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase">Status</th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">
                        Variance Units
                      </th>
                      <th className="px-3 py-2 text-xs font-semibold text-stone-700 uppercase text-right">
                        Variance Value
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 text-sm">
                    {stocktakes.map((st) => (
                      <tr key={st.id}>
                        <td className="px-3 py-2.5 font-mono font-bold text-[#231F1B]">{st.number}</td>
                        <td className="px-3 py-2.5 text-xs text-stone-600">{formatDisplayDate(st.date)}</td>
                        <td className="px-3 py-2.5 text-xs font-mono text-stone-600">
                          {locationLabel(st.locationId)}
                        </td>
                        <td className="px-3 py-2.5 text-xs font-semibold">{st.status}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums">{st.totalVarianceUnits}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold">
                          {formatZAR(st.totalVarianceValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'locations' && (
        <div className="bg-white border border-stone-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#231F1B] flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#A0431C]" aria-hidden="true" />
              Warehouse &amp; Store Locations ({locations.length})
            </h2>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setLocError('');
                  setLocOpen(true);
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#231F1B] text-white"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Add Location
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {locations.map((l) => (
              <div key={l.id} className="p-4 rounded-xl border border-stone-200 bg-stone-50/70 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-sm text-[#231F1B]">{l.code}</span>
                  {l.isDefault && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800">
                      Default
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold text-stone-800">{l.name}</div>
                {l.address && <div className="text-xs text-stone-600">{l.address}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add / Edit Product Modal */}
      <Modal
        open={productModalOpen}
        onClose={() => setProductModalOpen(false)}
        title={editingProduct ? `Edit Product · ${editingProduct.sku}` : 'Add Product or Service'}
        size="md"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setProductModalOpen(false)}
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
              {busy ? 'Saving...' : editingProduct ? 'Save Changes' : 'Save Item'}
            </button>
          </>
        }
      >
        <form id="add-product-form" onSubmit={handleSaveProduct} className="space-y-4">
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

          {!editingProduct && (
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
          )}

          {!pService && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {!editingProduct && (
                <>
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
                  {locations.length > 0 && (
                    <div>
                      <label className="block text-sm font-medium text-stone-800 mb-1">Warehouse</label>
                      <select
                        value={pLocId}
                        onChange={(e) => setPLocId(e.target.value)}
                        className="w-full px-3 py-2.5 text-sm border border-stone-300 rounded-lg bg-white"
                      >
                        {locations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.code} — {l.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </>
              )}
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
            <input
              id={photoId}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handlePhotoSelect}
              className="sr-only"
            />
          </div>
        </form>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? `Adjust Stock · ${adjustTarget.name}` : 'Adjust Stock'}
        subtitle={adjustTarget ? `Current total on hand: ${adjustTarget.quantity}` : undefined}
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
          {locations.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Warehouse Location</label>
              <select
                value={adjLocId}
                onChange={(e) => setAdjLocId(e.target.value)}
                className="w-full px-3 py-2.5 text-sm border border-stone-300 rounded-lg bg-white"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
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
              placeholder="e.g. Damaged units or Stocktake variance"
              className="w-full px-3 py-2.5 text-base sm:text-sm border border-stone-300 rounded-lg"
            />
          </div>
          {isOwner && (
            <div className="space-y-2">
              <label htmlFor={adjApproveId} className="flex items-center gap-2 text-sm text-stone-700 cursor-pointer">
                <input
                  id={adjApproveId}
                  type="checkbox"
                  checked={adjApproveNow}
                  onChange={(e) => setAdjApproveNow(e.target.checked)}
                  className="w-4 h-4 accent-[#A0431C]"
                />
                <span>Owner immediate approval if above material threshold</span>
              </label>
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
            </div>
          )}
        </form>
      </Modal>

      {/* Transfer Stock Modal */}
      <Modal
        open={Boolean(transferTarget)}
        onClose={() => setTransferTarget(null)}
        title={transferTarget ? `Transfer Stock · ${transferTarget.name}` : 'Transfer Stock'}
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setTransferTarget(null)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="transfer-stock-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Transferring...' : 'Transfer Stock'}
            </button>
          </>
        }
      >
        <form id="transfer-stock-form" onSubmit={handleTransferSubmit} className="space-y-3">
          {trError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {trError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">From Warehouse</label>
            <select
              value={trFromLoc}
              onChange={(e) => setTrFromLoc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} — {l.name} (qty: {transferTarget?.locationStock?.[l.id] ?? 0})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">To Warehouse</label>
            <select
              value={trToLoc}
              onChange={(e) => setTrToLoc(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} — {l.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">Quantity</label>
            <input
              type="text"
              inputMode="decimal"
              required
              value={trQty}
              onChange={(e) => setTrQty(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">Transfer Reference</label>
            <input
              type="text"
              value={trReason}
              onChange={(e) => setTrReason(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      {/* Supplier Modal */}
      <Modal
        open={supplierOpen}
        onClose={() => setSupplierOpen(false)}
        title={editingSupplier ? `Edit Supplier · ${editingSupplier.name}` : 'Add Supplier'}
        size="md"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setSupplierOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="supplier-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Saving...' : 'Save Supplier'}
            </button>
          </>
        }
      >
        <form id="supplier-form" onSubmit={handleSaveSupplier} className="space-y-3">
          {sError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {sError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">
              Supplier Name <span className="text-red-700">*</span>
            </label>
            <input
              type="text"
              required
              data-autofocus
              value={sName}
              onChange={(e) => setSName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Contact Name</label>
              <input
                type="text"
                value={sContact}
                onChange={(e) => setSContact(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Phone</label>
              <input
                type="tel"
                value={sPhone}
                onChange={(e) => setSPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Email</label>
              <input
                type="email"
                value={sEmail}
                onChange={(e) => setSEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">VAT Number</label>
              <input
                type="text"
                value={sVat}
                onChange={(e) => setSVat(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Terms (Days)</label>
              <input
                type="number"
                value={sTerms}
                onChange={(e) => setSTerms(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">Address</label>
            <input
              type="text"
              value={sAddress}
              onChange={(e) => setSAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      {/* Create Purchase Order Modal */}
      <Modal
        open={poOpen}
        onClose={() => setPoOpen(false)}
        title="Create Purchase Order"
        size="lg"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setPoOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="create-po-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Issuing...' : 'Issue Purchase Order'}
            </button>
          </>
        }
      >
        <form id="create-po-form" onSubmit={handleCreatePo} className="space-y-4">
          {poError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {poError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Supplier</label>
              <select
                value={poSupplierId}
                onChange={(e) => setPoSupplierId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Destination Warehouse</label>
              <select
                value={poLocId}
                onChange={(e) => setPoLocId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[#231F1B]">Order Line Items</span>
              <button
                type="button"
                onClick={() => {
                  const p = products.find((x) => !x.isService);
                  if (p) {
                    setPoLines((prev) => [
                      ...prev,
                      { productId: p.id, quantityOrdered: '1', unitCost: String(p.cost || 0) },
                    ]);
                  }
                }}
                className="text-xs font-semibold text-[#A0431C] hover:underline"
              >
                + Add Line
              </button>
            </div>
            {poLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={line.productId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    const p = products.find((x) => x.id === pid);
                    setPoLines((prev) =>
                      prev.map((l, i) =>
                        i === idx ? { ...l, productId: pid, unitCost: String(p?.cost ?? l.unitCost) } : l
                      )
                    );
                  }}
                  className="col-span-6 px-2.5 py-2 text-xs border border-stone-300 rounded-lg bg-white"
                >
                  {products
                    .filter((p) => !p.isService)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} · {p.name}
                      </option>
                    ))}
                </select>
                <input
                  type="text"
                  inputMode="decimal"
                  value={line.quantityOrdered}
                  onChange={(e) =>
                    setPoLines((prev) => prev.map((l, i) => (i === idx ? { ...l, quantityOrdered: e.target.value } : l)))
                  }
                  placeholder="Qty"
                  className="col-span-2 px-2 py-2 text-xs font-mono border border-stone-300 rounded-lg"
                />
                <input
                  type="text"
                  inputMode="decimal"
                  value={line.unitCost}
                  onChange={(e) =>
                    setPoLines((prev) => prev.map((l, i) => (i === idx ? { ...l, unitCost: e.target.value } : l)))
                  }
                  placeholder="Unit Cost"
                  className="col-span-3 px-2 py-2 text-xs font-mono border border-stone-300 rounded-lg"
                />
                {poLines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setPoLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-xs text-red-700 font-bold"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
          </div>

          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">PO Notes</label>
            <input
              type="text"
              value={poNotes}
              onChange={(e) => setPoNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      {/* Receive GRN Modal */}
      <Modal
        open={Boolean(receivePoTarget)}
        onClose={() => setReceivePoTarget(null)}
        title={receivePoTarget ? `Receive Stock (GRN) · ${receivePoTarget.poNumber}` : 'Receive GRN'}
        size="md"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setReceivePoTarget(null)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="receive-grn-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#A0431C] text-white disabled:opacity-60"
            >
              {busy ? 'Posting GRN...' : 'Post GRN & Update Stock'}
            </button>
          </>
        }
      >
        <form id="receive-grn-form" onSubmit={handleReceiveGrn} className="space-y-4">
          {grnError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {grnError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">Receiving Warehouse</label>
            <select
              value={grnLocId}
              onChange={(e) => setGrnLocId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
            >
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.code} — {l.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            {receivePoTarget?.items.map((it) => {
              const remaining = Math.max(0, it.quantityOrdered - it.quantityReceived);
              const val = grnQtys[it.id] || { qty: String(remaining), cost: String(it.unitCost) };
              return (
                <div key={it.id} className="grid grid-cols-12 gap-2 items-center border-b border-stone-100 pb-2">
                  <div className="col-span-6 text-xs">
                    <div className="font-semibold text-[#231F1B]">{it.productName}</div>
                    <div className="text-stone-500">Remaining: {remaining}</div>
                  </div>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={val.qty}
                    onChange={(e) =>
                      setGrnQtys((prev) => ({ ...prev, [it.id]: { ...val, qty: e.target.value } }))
                    }
                    className="col-span-3 px-2 py-1.5 text-xs font-mono border border-stone-300 rounded"
                    aria-label={`Qty received for ${it.productName}`}
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    value={val.cost}
                    onChange={(e) =>
                      setGrnQtys((prev) => ({ ...prev, [it.id]: { ...val, cost: e.target.value } }))
                    }
                    className="col-span-3 px-2 py-1.5 text-xs font-mono border border-stone-300 rounded"
                    aria-label={`Unit cost for ${it.productName}`}
                  />
                </div>
              );
            })}
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">Delivery Waybill / Notes</label>
            <input
              type="text"
              value={grnNotes}
              onChange={(e) => setGrnNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
        </form>
      </Modal>

      {/* Record Stocktake Modal */}
      <Modal
        open={stocktakeOpen}
        onClose={() => setStocktakeOpen(false)}
        title="Record Physical Stocktake"
        size="lg"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setStocktakeOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="stocktake-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Posting...' : 'Save Stocktake'}
            </button>
          </>
        }
      >
        <form id="stocktake-form" onSubmit={handleCreateStocktake} className="space-y-4">
          {stError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {stError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Warehouse</label>
              <select
                value={stLocId}
                onChange={(e) => {
                  const nextLoc = e.target.value;
                  setStLocId(nextLoc);
                  const nextMap: Record<string, string> = {};
                  for (const p of products) {
                    if (p.isService) continue;
                    const q = nextLoc && p.locationStock ? (p.locationStock[nextLoc] ?? 0) : p.quantity;
                    nextMap[p.id] = String(q);
                  }
                  setStCounts(nextMap);
                }}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg bg-white"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-stone-800 mb-1">Count Notes</label>
              <input
                type="text"
                value={stNotes}
                onChange={(e) => setStNotes(e.target.value)}
                placeholder="e.g. Month-end physical count"
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
              />
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto border border-stone-200 rounded-lg divide-y divide-stone-100">
            {products
              .filter((p) => !p.isService)
              .map((p) => {
                const expected = stLocId && p.locationStock ? (p.locationStock[stLocId] ?? 0) : p.quantity;
                return (
                  <div key={p.id} className="px-3 py-2 flex items-center justify-between gap-3 text-sm">
                    <div className="min-w-0">
                      <div className="font-medium text-[#231F1B] truncate">{p.name}</div>
                      <div className="text-xs text-stone-500">
                        {p.sku} · System qty: {expected}
                      </div>
                    </div>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={stCounts[p.id] ?? String(expected)}
                      onChange={(e) => setStCounts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      className="w-24 px-2.5 py-1.5 text-sm font-mono text-right border border-stone-300 rounded-lg"
                    />
                  </div>
                );
              })}
          </div>

          {isOwner && (
            <label className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
              <input
                type="checkbox"
                checked={stApply}
                onChange={(e) => setStApply(e.target.checked)}
                className="w-4 h-4 accent-[#A0431C]"
              />
              <span>Immediately post stocktake variances to warehouse inventory</span>
            </label>
          )}
        </form>
      </Modal>

      {/* Add Location Modal */}
      <Modal
        open={locOpen}
        onClose={() => setLocOpen(false)}
        title="Add Warehouse / Store Location"
        size="sm"
        closeDisabled={busy}
        footer={
          <>
            <button
              type="button"
              onClick={() => setLocOpen(false)}
              disabled={busy}
              className="min-h-[44px] px-4 py-2 text-sm border border-stone-300 rounded-lg bg-white text-stone-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-location-form"
              disabled={busy}
              className="min-h-[44px] px-5 py-2 text-sm font-semibold rounded-lg bg-[#231F1B] text-white disabled:opacity-60"
            >
              {busy ? 'Creating...' : 'Create Location'}
            </button>
          </>
        }
      >
        <form id="add-location-form" onSubmit={handleCreateLocation} className="space-y-3">
          {locError && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-900">
              {locError}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">
              Location Code <span className="text-red-700">*</span>
            </label>
            <input
              type="text"
              required
              data-autofocus
              value={locCode}
              onChange={(e) => setLocCode(e.target.value)}
              placeholder="e.g. CPT-WH1"
              className="w-full px-3 py-2 text-sm font-mono uppercase border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">
              Location Name <span className="text-red-700">*</span>
            </label>
            <input
              type="text"
              required
              value={locName}
              onChange={(e) => setLocName(e.target.value)}
              placeholder="Cape Town Hub"
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-stone-800 mb-1">Address</label>
            <input
              type="text"
              value={locAddr}
              onChange={(e) => setLocAddr(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-lg"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-stone-800 cursor-pointer">
            <input
              type="checkbox"
              checked={locDefault}
              onChange={(e) => setLocDefault(e.target.checked)}
              className="w-4 h-4 accent-[#A0431C]"
            />
            <span>Set as default dispatch warehouse</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
