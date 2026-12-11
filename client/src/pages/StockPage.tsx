import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, ClipboardCheck, Plus, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '../lib/format';
import { DataTable, type DataColumn } from '../components/ui/DataTable';
import { NativeDialog } from '../components/ui/NativeDialog';
import {
  Badge,
  BarcodeScannerInput,
  EmptyState,
  FormField,
  PageHeader,
  Pagination,
} from '../components/ui/Primitives';

interface BalanceRow {
  id: string;
  productId: string;
  variantId?: string | null;
  sku: string;
  productName: string;
  category: string;
  unit: string;
  locationId: string;
  locationName: string;
  locationCode: string;
  batchNumber: string;
  expiryDate?: string | null;
  onHand: number;
  reserved: number;
  available: number;
  reorderPoint: number;
  averageCost: number;
  valuation: number;
  isLowStock: boolean;
  isExpiringSoon: boolean;
}

interface MovementRow {
  id: string;
  sku: string;
  productName: string;
  locationName: string;
  type: string;
  quantityDelta: number;
  onHandBefore: number;
  onHandAfter: number;
  reservedBefore: number;
  reservedAfter: number;
  unitCost: number;
  totalValueImpact: number;
  reason: string;
  reference: string;
  batchNumber: string;
  performedByEmail: string;
  createdAt: string;
}

interface StockCountRow {
  id: string;
  countNumber: string;
  locationName: string;
  status: string;
  notes: string;
  createdAt: string;
  lines: Array<{
    sku: string;
    productName: string;
    expectedQuantity: number;
    countedQuantity: number;
    variance: number;
  }>;
}

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  unit: string;
  costPrice: number;
  trackBatch: boolean;
  trackExpiry: boolean;
  variants: Array<{ _id: string; sku: string; name: string }>;
}

export function StockPage() {
  const { activeOrg, activeLocationId, locations, can } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'balances' | 'movements' | 'counts'>('balances');
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [expiringOnly, setExpiringOnly] = useState(false);
  const [movType, setMovType] = useState('');

  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [balPage, setBalPage] = useState(1);
  const [balTotal, setBalTotal] = useState(0);
  const [balTotalPages, setBalTotalPages] = useState(1);

  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [movPage, setMovPage] = useState(1);
  const [movTotal, setMovTotal] = useState(0);
  const [movTotalPages, setMovTotalPages] = useState(1);

  const [counts, setCounts] = useState<StockCountRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [movModalOpen, setMovModalOpen] = useState(false);
  const [movForm, setMovForm] = useState({
    productId: '',
    variantId: '',
    locationId: '',
    type: 'receive' as 'receive' | 'issue' | 'adjust' | 'reserve' | 'release',
    quantity: '10',
    unitCost: '',
    reason: '',
    reference: '',
    batchNumber: '',
    expiryDate: '',
    allowNegativeOverride: false,
  });

  const [countModalOpen, setCountModalOpen] = useState(false);
  const [countLocId, setCountLocId] = useState('');
  const [countNotes, setCountNotes] = useState('');
  const [countLines, setCountLines] = useState<
    Array<{ productId: string; countedQuantity: string; batchNumber: string; notes: string }>
  >([]);
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      if (tab === 'balances') {
        const qs = new URLSearchParams({
          page: String(balPage),
          limit: '20',
          lowStockOnly: String(lowOnly),
          expiringOnly: String(expiringOnly),
        });
        if (activeLocationId) qs.set('locationId', activeLocationId);
        if (search.trim()) qs.set('search', search.trim());
        const res = await apiRequest<{ items: BalanceRow[]; total: number; totalPages: number }>(
          `/stock/balances?${qs.toString()}`
        );
        setBalances(res.items);
        setBalTotal(res.total);
        setBalTotalPages(res.totalPages);
      } else if (tab === 'movements') {
        const qs = new URLSearchParams({ page: String(movPage), limit: '20' });
        if (activeLocationId) qs.set('locationId', activeLocationId);
        if (movType) qs.set('type', movType);
        if (search.trim()) qs.set('search', search.trim());
        const res = await apiRequest<{ items: MovementRow[]; total: number; totalPages: number }>(
          `/stock/movements?${qs.toString()}`
        );
        setMovements(res.items);
        setMovTotal(res.total);
        setMovTotalPages(res.totalPages);
      } else {
        const res = await apiRequest<StockCountRow[]>('/stock/counts');
        setCounts(res);
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to load stock data',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, tab, balPage, movPage, lowOnly, expiringOnly, movType, search, activeLocationId, pushToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!activeOrg) return;
    apiRequest<{ items: ProductOption[] }>('/products?limit=100')
      .then((res) => setProducts(res.items))
      .catch(() => {});
  }, [activeOrg]);

  const openMovementDialog = (
    type: 'receive' | 'issue' | 'adjust' | 'reserve' | 'release',
    bal?: BalanceRow
  ) => {
    setMovForm({
      productId: bal?.productId || products[0]?.id || '',
      variantId: bal?.variantId || '',
      locationId: bal?.locationId || activeLocationId || locations[0]?.id || '',
      type,
      quantity: type === 'adjust' ? '0' : '1',
      unitCost: '',
      reason:
        type === 'receive'
          ? 'Manual stock receipt'
          : type === 'issue'
            ? 'Operational stock issue'
            : type === 'adjust'
              ? 'Cycle count variance adjustment'
              : type === 'reserve'
                ? 'Customer order reservation'
                : 'Release expired reservation',
      reference: '',
      batchNumber: bal?.batchNumber || '',
      expiryDate: bal?.expiryDate ? bal.expiryDate.slice(0, 10) : '',
      allowNegativeOverride: false,
    });
    setMovModalOpen(true);
  };

  const handleSubmitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/stock/movements', {
        method: 'POST',
        body: JSON.stringify({
          productId: movForm.productId,
          variantId: movForm.variantId || null,
          locationId: movForm.locationId,
          type: movForm.type,
          quantity: Number(movForm.quantity),
          ...(movForm.unitCost !== '' ? { unitCost: Number(movForm.unitCost) } : {}),
          reason: movForm.reason,
          reference: movForm.reference,
          batchNumber: movForm.batchNumber,
          expiryDate: movForm.expiryDate || null,
          allowNegativeOverride: movForm.allowNegativeOverride,
        }),
      });
      pushToast({ tone: 'success', title: 'Stock movement recorded' });
      setMovModalOpen(false);
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Movement rejected',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const openCountDialog = () => {
    const loc = activeLocationId || locations[0]?.id || '';
    setCountLocId(loc);
    setCountNotes('');
    setCountLines([
      {
        productId: products[0]?.id || '',
        countedQuantity: '0',
        batchNumber: '',
        notes: '',
      },
    ]);
    setCountModalOpen(true);
  };

  const handleSubmitCount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/stock/counts', {
        method: 'POST',
        body: JSON.stringify({
          locationId: countLocId,
          notes: countNotes,
          applyImmediately: true,
          lines: countLines.map((l) => ({
            productId: l.productId,
            countedQuantity: Number(l.countedQuantity),
            batchNumber: l.batchNumber,
            notes: l.notes,
          })),
        }),
      });
      pushToast({ tone: 'success', title: 'Stock count reconciled', message: 'Adjustments posted to ledger.' });
      setCountModalOpen(false);
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Reconciliation failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const currency = activeOrg?.currency || 'USD';
  const selectedProduct = products.find((p) => p.id === movForm.productId);

  const balanceCols: DataColumn<BalanceRow>[] = [
    {
      key: 'sku',
      header: 'Product / Batch',
      rowHeader: true,
      sortable: true,
      sortValue: (r) => r.sku,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.productName}</div>
          <div className="text-xs text-slate-500">
            <span className="font-mono">{r.sku}</span>
            {r.batchNumber && <span> · Batch {r.batchNumber}</span>}
            {r.expiryDate && <span> · Exp {formatDate(r.expiryDate)}</span>}
          </div>
        </div>
      ),
    },
    {
      key: 'location',
      header: 'Location',
      sortable: true,
      sortValue: (r) => r.locationName,
      render: (r) => (
        <span>
          {r.locationName} <span className="text-xs text-slate-400">({r.locationCode})</span>
        </span>
      ),
    },
    {
      key: 'onHand',
      header: 'On Hand',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.onHand,
      render: (r) => (
        <span>
          {formatNumber(r.onHand)} {r.unit}
        </span>
      ),
    },
    {
      key: 'reserved',
      header: 'Reserved',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.reserved,
      render: (r) => formatNumber(r.reserved),
    },
    {
      key: 'available',
      header: 'Available',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.available,
      render: (r) => (
        <div className="flex items-center justify-end gap-1.5">
          <span className="font-semibold text-slate-900">{formatNumber(r.available)}</span>
          {r.isLowStock && <Badge tone={r.available <= 0 ? 'danger' : 'warning'}>{r.available <= 0 ? 'Out' : 'Low'}</Badge>}
          {r.isExpiringSoon && <Badge tone="warning">Expiring</Badge>}
        </div>
      ),
    },
    {
      key: 'valuation',
      header: 'Valuation',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.valuation,
      render: (r) => formatCurrency(r.valuation, currency),
    },
    {
      key: 'actions',
      header: 'Quick Ops',
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-1">
          {can('stock:receive') && (
            <button
              type="button"
              onClick={() => openMovementDialog('receive', r)}
              className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
            >
              +Recv
            </button>
          )}
          {can('stock:issue') && (
            <button
              type="button"
              onClick={() => openMovementDialog('issue', r)}
              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              -Issue
            </button>
          )}
          {can('stock:adjust') && (
            <button
              type="button"
              onClick={() => openMovementDialog('adjust', r)}
              className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
            >
              Adj
            </button>
          )}
        </div>
      ),
    },
  ];

  const movementCols: DataColumn<MovementRow>[] = [
    {
      key: 'createdAt',
      header: 'Timestamp',
      render: (r) => <span className="text-xs text-slate-600">{formatDateTime(r.createdAt)}</span>,
    },
    {
      key: 'sku',
      header: 'SKU & Product',
      rowHeader: true,
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.productName}</div>
          <div className="font-mono text-xs text-slate-500">{r.sku}</div>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      render: (r) => (
        <Badge tone={r.quantityDelta > 0 ? 'success' : r.quantityDelta < 0 ? 'warning' : 'info'}>
          {r.type.replace(/_/g, ' ')}
        </Badge>
      ),
    },
    {
      key: 'location',
      header: 'Location',
      render: (r) => r.locationName,
    },
    {
      key: 'delta',
      header: 'Delta (Before → After)',
      align: 'right',
      render: (r) => (
        <div>
          <span
            className={`font-bold ${r.quantityDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}
          >
            {r.quantityDelta > 0 ? `+${r.quantityDelta}` : r.quantityDelta}
          </span>
          <div className="text-xs text-slate-500">
            {r.onHandBefore} → {r.onHandAfter}
          </div>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Reason & User',
      render: (r) => (
        <div className="max-w-xs">
          <div className="truncate text-slate-800">{r.reason}</div>
          <div className="text-xs text-slate-500">
            {r.performedByEmail}
            {r.reference && ` · Ref: ${r.reference}`}
          </div>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Stock Control & Audit Ledger"
        subtitle="Track balances by location & batch, post movements, and reconcile physical counts"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Stock Control' }]}
        actions={
          <>
            {can('stock:count') && (
              <button
                type="button"
                onClick={openCountDialog}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                Stock Count
              </button>
            )}
            {(can('stock:receive') || can('stock:issue') || can('stock:adjust') || can('stock:reserve')) && (
              <button
                type="button"
                onClick={() => openMovementDialog('receive')}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Record Movement
              </button>
            )}
          </>
        }
      />

      {/* Section Tabs */}
      <div role="tablist" aria-label="Stock views" className="mb-5 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'balances', label: 'Stock Balances' },
          { id: 'movements', label: 'Immutable Movement Ledger' },
          { id: 'counts', label: 'Stock Counts & Reconciliations' },
        ].map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`min-h-10 rounded-lg px-4 py-2 text-sm font-medium ${
              tab === t.id
                ? 'bg-teal-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab !== 'counts' && (
        <search className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="min-w-60 flex-1">
            <label htmlFor="stock-search" className="sr-only">
              Search stock by SKU, product, batch, or reference
            </label>
            <BarcodeScannerInput
              id="stock-search"
              value={search}
              onChange={(v) => {
                setSearch(v);
                setBalPage(1);
                setMovPage(1);
              }}
              placeholder="Scan barcode or search SKU, product, batch, reference…"
            />
          </div>

          {tab === 'balances' ? (
            <>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
                <input
                  type="checkbox"
                  checked={lowOnly}
                  onChange={(e) => {
                    setLowOnly(e.target.checked);
                    setBalPage(1);
                  }}
                  className="h-4 w-4 accent-teal-700"
                />
                <span>Low stock only</span>
              </label>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
                <input
                  type="checkbox"
                  checked={expiringOnly}
                  onChange={(e) => {
                    setExpiringOnly(e.target.checked);
                    setBalPage(1);
                  }}
                  className="h-4 w-4 accent-teal-700"
                />
                <span>Expiring soon</span>
              </label>
            </>
          ) : (
            <select
              aria-label="Filter movement type"
              value={movType}
              onChange={(e) => {
                setMovType(e.target.value);
                setMovPage(1);
              }}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="">All Movement Types</option>
              {[
                'receive',
                'issue',
                'sale',
                'return',
                'transfer_out',
                'transfer_in',
                'adjust',
                'reserve',
                'release',
                'count_reconciliation',
              ].map((mt) => (
                <option key={mt} value={mt}>
                  {mt.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={loadData}
            aria-label="Refresh stock data"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </button>
        </search>
      )}

      {tab === 'balances' && (
        <>
          <DataTable
            caption="Inventory stock balances by product and location"
            columns={balanceCols}
            rows={balances}
            rowKey={(r) => r.id}
            loading={loading}
            emptyState={
              <EmptyState
                icon={<ArrowLeftRight className="h-6 w-6" aria-hidden="true" />}
                title="No inventory balances found"
                description="Receive stock against a product and location to create an initial inventory balance."
              />
            }
          />
          <Pagination page={balPage} totalPages={balTotalPages} total={balTotal} onPageChange={setBalPage} />
        </>
      )}

      {tab === 'movements' && (
        <>
          <DataTable
            caption="Immutable stock movement audit trail"
            columns={movementCols}
            rows={movements}
            rowKey={(r) => r.id}
            loading={loading}
            emptyState={
              <EmptyState
                title="No movements recorded"
                description="Stock receipts, sales, transfers, and adjustments appear here as an uneditable audit trail."
              />
            }
          />
          <Pagination page={movPage} totalPages={movTotalPages} total={movTotal} onPageChange={setMovPage} />
        </>
      )}

      {tab === 'counts' && (
        <div className="space-y-4">
          {counts.length === 0 ? (
            <EmptyState
              icon={<ClipboardCheck className="h-6 w-6" aria-hidden="true" />}
              title="No stock counts yet"
              description="Run a cycle count to reconcile physical shelf counts with system quantities."
            />
          ) : (
            counts.map((c) => (
              <div key={c.id} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <span className="font-mono text-sm font-bold text-slate-900">{c.countNumber}</span>
                    <span className="ml-2 text-sm text-slate-600">at {c.locationName}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={c.status === 'completed' ? 'success' : 'warning'}>{c.status}</Badge>
                    <span className="text-xs text-slate-500">{formatDateTime(c.createdAt)}</span>
                  </div>
                </div>
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-slate-500">
                      <tr>
                        <th className="py-1 pr-3">SKU</th>
                        <th className="py-1 pr-3">Product</th>
                        <th className="py-1 pr-3 text-right">Expected</th>
                        <th className="py-1 pr-3 text-right">Counted</th>
                        <th className="py-1 text-right">Variance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {c.lines.map((l, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 pr-3 font-mono">{l.sku}</td>
                          <td className="py-1.5 pr-3">{l.productName}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{l.expectedQuantity}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{l.countedQuantity}</td>
                          <td
                            className={`py-1.5 text-right font-semibold tabular-nums ${
                              l.variance === 0
                                ? 'text-slate-500'
                                : l.variance > 0
                                  ? 'text-emerald-700'
                                  : 'text-rose-700'
                            }`}
                          >
                            {l.variance > 0 ? `+${l.variance}` : l.variance}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Record Movement Modal */}
      <NativeDialog
        open={movModalOpen}
        onClose={() => setMovModalOpen(false)}
        title="Record Stock Movement"
        description="Creates an immutable movement record and atomically updates location balance."
      >
        <form onSubmit={handleSubmitMovement} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Operation Type" htmlFor="m-type" required>
              <select
                id="m-type"
                value={movForm.type}
                onChange={(e) =>
                  setMovForm({
                    ...movForm,
                    type: e.target.value as typeof movForm.type,
                  })
                }
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {can('stock:receive') && <option value="receive">Receive (+ stock)</option>}
                {can('stock:issue') && <option value="issue">Issue (- stock)</option>}
                {can('stock:adjust') && <option value="adjust">Adjust (+/- delta)</option>}
                {can('stock:reserve') && <option value="reserve">Reserve (+ reserved)</option>}
                {can('stock:reserve') && <option value="release">Release (- reserved)</option>}
              </select>
            </FormField>

            <FormField label="Location" htmlFor="m-loc" required>
              <select
                id="m-loc"
                required
                value={movForm.locationId}
                onChange={(e) => setMovForm({ ...movForm, locationId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <FormField label="Product" htmlFor="m-prod" required>
            <select
              id="m-prod"
              required
              value={movForm.productId}
              onChange={(e) => setMovForm({ ...movForm, productId: e.target.value, variantId: '' })}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name}
                </option>
              ))}
            </select>
          </FormField>

          {selectedProduct && selectedProduct.variants.length > 0 && (
            <FormField label="Variant (optional)" htmlFor="m-var">
              <select
                id="m-var"
                value={movForm.variantId}
                onChange={(e) => setMovForm({ ...movForm, variantId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">Base product</option>
                {selectedProduct.variants.map((v) => (
                  <option key={v._id} value={v._id}>
                    {v.sku} — {v.name}
                  </option>
                ))}
              </select>
            </FormField>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label={movForm.type === 'adjust' ? 'Adjustment Delta (+/-)' : 'Quantity'}
              htmlFor="m-qty"
              hint={movForm.type === 'adjust' ? 'Use negative numbers for shrinkage or write-offs' : undefined}
              required
            >
              <input
                id="m-qty"
                type="number"
                step="any"
                required
                value={movForm.quantity}
                onChange={(e) => setMovForm({ ...movForm, quantity: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>

            <FormField label="Unit Cost (optional)" htmlFor="m-cost">
              <input
                id="m-cost"
                type="number"
                step="0.01"
                min="0"
                placeholder={selectedProduct ? String(selectedProduct.costPrice) : '0.00'}
                value={movForm.unitCost}
                onChange={(e) => setMovForm({ ...movForm, unitCost: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label="Batch / Lot Number"
              htmlFor="m-batch"
              required={Boolean(selectedProduct?.trackBatch && movForm.type === 'receive')}
            >
              <input
                id="m-batch"
                type="text"
                required={Boolean(selectedProduct?.trackBatch && movForm.type === 'receive')}
                value={movForm.batchNumber}
                onChange={(e) => setMovForm({ ...movForm, batchNumber: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>

            <FormField
              label="Expiry Date"
              htmlFor="m-exp"
              required={Boolean(selectedProduct?.trackExpiry && movForm.type === 'receive')}
            >
              <input
                id="m-exp"
                type="date"
                required={Boolean(selectedProduct?.trackExpiry && movForm.type === 'receive')}
                value={movForm.expiryDate}
                onChange={(e) => setMovForm({ ...movForm, expiryDate: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Reason" htmlFor="m-reason" required>
              <input
                id="m-reason"
                type="text"
                required
                value={movForm.reason}
                onChange={(e) => setMovForm({ ...movForm, reason: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>

            <FormField label="Reference (PO / Invoice / Ticket)" htmlFor="m-ref">
              <input
                id="m-ref"
                type="text"
                value={movForm.reference}
                onChange={(e) => setMovForm({ ...movForm, reference: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>

          {activeOrg?.allowNegativeStock && can('stock:negative_override') && (
            <label className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
              <input
                type="checkbox"
                checked={movForm.allowNegativeOverride}
                onChange={(e) => setMovForm({ ...movForm, allowNegativeOverride: e.target.checked })}
                className="h-4 w-4 accent-amber-700"
              />
              <span>Authorize negative stock override if available stock goes below zero</span>
            </label>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setMovModalOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {busy ? 'Posting…' : 'Post Movement'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* Stock Count Modal */}
      <NativeDialog
        open={countModalOpen}
        onClose={() => setCountModalOpen(false)}
        title="Physical Stock Count & Reconciliation"
        description="Enter actual counted units per product; variances automatically post audit-logged reconciliation movements."
        wide
      >
        <form onSubmit={handleSubmitCount} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Location" htmlFor="cnt-loc" required>
              <select
                id="cnt-loc"
                value={countLocId}
                onChange={(e) => setCountLocId(e.target.value)}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Count Notes" htmlFor="cnt-notes">
              <input
                id="cnt-notes"
                type="text"
                value={countNotes}
                onChange={(e) => setCountNotes(e.target.value)}
                placeholder="e.g., Q4 cycle count aisle B"
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Counted Items</h2>
              <button
                type="button"
                onClick={() =>
                  setCountLines([
                    ...countLines,
                    { productId: products[0]?.id || '', countedQuantity: '0', batchNumber: '', notes: '' },
                  ])
                }
                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
              >
                + Add Line
              </button>
            </div>
            {countLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <select
                  aria-label={`Line ${idx + 1} product`}
                  value={line.productId}
                  onChange={(e) => {
                    const next = [...countLines];
                    next[idx].productId = e.target.value;
                    setCountLines(next);
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="0"
                  step="any"
                  required
                  aria-label={`Line ${idx + 1} counted quantity`}
                  value={line.countedQuantity}
                  onChange={(e) => {
                    const next = [...countLines];
                    next[idx].countedQuantity = e.target.value;
                    setCountLines(next);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
                <input
                  type="text"
                  placeholder="Batch (optional)"
                  aria-label={`Line ${idx + 1} batch`}
                  value={line.batchNumber}
                  onChange={(e) => {
                    const next = [...countLines];
                    next[idx].batchNumber = e.target.value;
                    setCountLines(next);
                  }}
                  className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setCountModalOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {busy ? 'Reconciling…' : 'Complete & Reconcile'}
            </button>
          </div>
        </form>
      </NativeDialog>
    </div>
  );
}

