import React, { useCallback, useEffect, useState } from 'react';
import { PackageCheck, Plus, Send, Sparkles, Truck, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDate, formatDateTime, formatNumber } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataColumn } from '../components/ui/DataTable';
import { NativeDialog } from '../components/ui/NativeDialog';
import { Badge, EmptyState, FormField, PageHeader } from '../components/ui/Primitives';

interface SupplierRow {
  id: string;
  name: string;
  code: string;
  contactName: string;
  email: string;
  phone: string;
  paymentTerms: string;
  leadTimeDays: number;
  notes: string;
  linkedSkus: number;
  poCount: number;
  totalSpend: number;
  isActive: boolean;
}

interface PoLineRow {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  orderedQty: number;
  receivedQty: number;
  unitCost: number;
  lineTotal: number;
}

interface PoRow {
  id: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  locationId: string;
  locationName: string;
  status: 'draft' | 'submitted' | 'partially_received' | 'received' | 'cancelled';
  expectedDate?: string | null;
  totalAmount: number;
  createdAt: string;
  lines: PoLineRow[];
}

interface ReorderSuggestion {
  productId: string;
  sku: string;
  name: string;
  supplierId: string | null;
  supplierName: string | null;
  availableStock: number;
  incomingOnOrder: number;
  reorderPoint: number;
  avgDailyDemand: number;
  daysOfCover: number | null;
  suggestedQuantity: number;
  estimatedCost: number;
  urgency: 'immediate' | 'soon' | 'watch';
  calculationFormula: string;
}

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  costPrice: number;
  supplierId?: { _id: string } | string | null;
}

export function SuppliersPurchasingPage() {
  const { activeOrg, activeLocationId, locations, can } = useAuth();
  const { pushToast } = useToast();

  const [tab, setTab] = useState<'orders' | 'reorder' | 'suppliers'>('orders');
  const [orders, setOrders] = useState<PoRow[]>([]);
  const [suggestions, setSuggestions] = useState<ReorderSuggestion[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [poModalOpen, setPoModalOpen] = useState(false);
  const [poForm, setPoForm] = useState({
    supplierId: '',
    locationId: '',
    expectedDate: '',
    notes: '',
    status: 'draft' as 'draft' | 'submitted',
    lines: [{ productId: '', orderedQty: '10', unitCost: '10' }],
  });

  const [receivePo, setReceivePo] = useState<PoRow | null>(null);
  const [receiveLines, setReceiveLines] = useState<
    Array<{ lineId: string; sku: string; remaining: number; receivedQty: string; batchNumber: string; expiryDate: string }>
  >([]);

  const [supModalOpen, setSupModalOpen] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    code: '',
    contactName: '',
    email: '',
    phone: '',
    paymentTerms: 'Net 30',
    leadTimeDays: '7',
    notes: '',
  });

  const [cancelTarget, setCancelTarget] = useState<PoRow | null>(null);
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const [poRes, supRes, sugRes] = await Promise.all([
        apiRequest<{ items: PoRow[] }>('/purchase-orders?limit=50'),
        apiRequest<SupplierRow[]>('/suppliers'),
        apiRequest<ReorderSuggestion[]>(
          `/purchase-orders/reorder-suggestions${activeLocationId ? `?locationId=${activeLocationId}` : ''}`
        ),
      ]);
      setOrders(poRes.items);
      setSuppliers(supRes);
      setSuggestions(sugRes);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to load purchasing data',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, activeLocationId, pushToast]);

  useEffect(() => {
    loadData();
    apiRequest<{ items: ProductOption[] }>('/products?limit=100')
      .then((r) => setProducts(r.items))
      .catch(() => {});
  }, [loadData]);

  const openNewPoModal = (prefill?: ReorderSuggestion) => {
    const firstProd = prefill
      ? products.find((p) => p.id === prefill.productId)
      : products[0];
    setPoForm({
      supplierId: prefill?.supplierId || suppliers[0]?.id || '',
      locationId: activeLocationId || locations[0]?.id || '',
      expectedDate: '',
      notes: prefill ? `From reorder suggestion (${prefill.calculationFormula})` : '',
      status: 'draft',
      lines: [
        {
          productId: prefill?.productId || firstProd?.id || '',
          orderedQty: String(prefill?.suggestedQuantity || 10),
          unitCost: String(firstProd?.costPrice ?? 10),
        },
      ],
    });
    setPoModalOpen(true);
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: poForm.supplierId,
          locationId: poForm.locationId,
          expectedDate: poForm.expectedDate || null,
          notes: poForm.notes,
          status: poForm.status,
          lines: poForm.lines.map((l) => ({
            productId: l.productId,
            orderedQty: Number(l.orderedQty),
            unitCost: Number(l.unitCost),
          })),
        }),
      });
      pushToast({ tone: 'success', title: 'Purchase order created' });
      setPoModalOpen(false);
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not create purchase order',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitPo = async (po: PoRow) => {
    setBusy(true);
    try {
      await apiRequest(`/purchase-orders/${po.id}/submit`, { method: 'POST' });
      pushToast({ tone: 'success', title: `PO ${po.poNumber} submitted` });
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to submit PO',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPo = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/purchase-orders/${cancelTarget.id}/cancel`, { method: 'POST' });
      pushToast({ tone: 'info', title: `PO ${cancelTarget.poNumber} cancelled` });
      setCancelTarget(null);
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to cancel PO',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const openReceiveModal = (po: PoRow) => {
    setReceivePo(po);
    setReceiveLines(
      po.lines
        .filter((l) => l.orderedQty - l.receivedQty > 0)
        .map((l) => ({
          lineId: l.id,
          sku: `${l.sku} — ${l.productName}`,
          remaining: l.orderedQty - l.receivedQty,
          receivedQty: String(l.orderedQty - l.receivedQty),
          batchNumber: '',
          expiryDate: '',
        }))
    );
  };

  const handleReceivePo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receivePo) return;
    setBusy(true);
    try {
      const payloadLines = receiveLines
        .filter((l) => Number(l.receivedQty) > 0)
        .map((l) => ({
          lineId: l.lineId,
          receivedQty: Number(l.receivedQty),
          batchNumber: l.batchNumber,
          expiryDate: l.expiryDate || null,
        }));
      await apiRequest(`/purchase-orders/${receivePo.id}/receive`, {
        method: 'POST',
        body: JSON.stringify({ lines: payloadLines }),
      });
      pushToast({ tone: 'success', title: `Stock received for ${receivePo.poNumber}` });
      setReceivePo(null);
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Receipt failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          ...supForm,
          leadTimeDays: Number(supForm.leadTimeDays),
        }),
      });
      pushToast({ tone: 'success', title: 'Supplier created', message: supForm.name });
      setSupModalOpen(false);
      await loadData();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to create supplier',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const currency = activeOrg?.currency || 'USD';

  const poColumns: DataColumn<PoRow>[] = [
    {
      key: 'poNumber',
      header: 'PO Number',
      rowHeader: true,
      render: (r) => (
        <div>
          <div className="font-mono font-semibold text-slate-900">{r.poNumber}</div>
          <div className="text-xs text-slate-500">{formatDateTime(r.createdAt)}</div>
        </div>
      ),
    },
    {
      key: 'supplier',
      header: 'Supplier & Destination',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.supplierName}</div>
          <div className="text-xs text-slate-500">To: {r.locationName}</div>
        </div>
      ),
    },
    {
      key: 'lines',
      header: 'Progress',
      render: (r) => {
        const ordered = r.lines.reduce((s, l) => s + l.orderedQty, 0);
        const received = r.lines.reduce((s, l) => s + l.receivedQty, 0);
        return (
          <span className="tabular-nums">
            {received} / {ordered} units ({r.lines.length} line{r.lines.length === 1 ? '' : 's'})
          </span>
        );
      },
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (r) => formatCurrency(r.totalAmount, currency),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => {
        const tone =
          r.status === 'received'
            ? 'success'
            : r.status === 'cancelled'
              ? 'danger'
              : r.status === 'partially_received' || r.status === 'submitted'
                ? 'info'
                : 'warning';
        return <Badge tone={tone}>{r.status.replace(/_/g, ' ')}</Badge>;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          {r.status === 'draft' && can('purchases:write') && (
            <button
              type="button"
              onClick={() => handleSubmitPo(r)}
              className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Submit
            </button>
          )}
          {['draft', 'submitted', 'partially_received'].includes(r.status) &&
            can('purchases:receive') && (
              <button
                type="button"
                onClick={() => openReceiveModal(r)}
                className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Receive
              </button>
            )}
          {['draft', 'submitted'].includes(r.status) && can('purchases:write') && (
            <button
              type="button"
              onClick={() => setCancelTarget(r)}
              className="inline-flex items-center gap-1 rounded border border-rose-200 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Cancel
            </button>
          )}
        </div>
      ),
    },
  ];

  const supplierCols: DataColumn<SupplierRow>[] = [
    {
      key: 'name',
      header: 'Supplier',
      rowHeader: true,
      sortable: true,
      sortValue: (r) => r.name,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          <div className="font-mono text-xs text-slate-500">
            {r.code} · {r.paymentTerms} · {r.leadTimeDays}d lead
          </div>
        </div>
      ),
    },
    {
      key: 'contact',
      header: 'Contact',
      render: (r) => (
        <div className="text-xs">
          <div>{r.contactName || '—'}</div>
          <div className="text-slate-500">{r.email || r.phone || ''}</div>
        </div>
      ),
    },
    {
      key: 'linkedSkus',
      header: 'Linked SKUs',
      align: 'right',
      render: (r) => r.linkedSkus,
    },
    {
      key: 'poCount',
      header: 'POs',
      align: 'right',
      render: (r) => r.poCount,
    },
    {
      key: 'totalSpend',
      header: 'Total Spend',
      align: 'right',
      render: (r) => formatCurrency(r.totalSpend, currency),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Suppliers & Purchasing"
        subtitle="Manage suppliers, purchase order lifecycle, stock receipts, and reorder suggestions"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Purchasing' }]}
        actions={
          <>
            {can('suppliers:write') && (
              <button
                type="button"
                onClick={() => setSupModalOpen(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Supplier
              </button>
            )}
            {can('purchases:write') && (
              <button
                type="button"
                onClick={() => openNewPoModal()}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New Purchase Order
              </button>
            )}
          </>
        }
      />

      <div role="tablist" aria-label="Purchasing views" className="mb-5 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'orders', label: `Purchase Orders (${orders.length})` },
          { id: 'reorder', label: `Reorder Suggestions (${suggestions.length})` },
          { id: 'suppliers', label: `Suppliers (${suppliers.length})` },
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

      {tab === 'orders' && (
        <DataTable
          caption="Purchase orders"
          columns={poColumns}
          rows={orders}
          rowKey={(r) => r.id}
          loading={loading}
          emptyState={
            <EmptyState
              icon={<Truck className="h-6 w-6" aria-hidden="true" />}
              title="No purchase orders yet"
              description="Create a draft purchase order from scratch or convert a reorder suggestion."
            />
          }
        />
      )}

      {tab === 'reorder' && (
        <div className="space-y-3">
          {suggestions.length === 0 ? (
            <EmptyState
              icon={<Sparkles className="h-6 w-6" aria-hidden="true" />}
              title="No items currently require reordering"
              description="All active SKUs have available + incoming stock above their dynamic reorder points."
            />
          ) : (
            suggestions.map((s) => (
              <div
                key={s.productId}
                className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-slate-900">{s.sku}</span>
                    <span className="font-semibold text-slate-900">{s.name}</span>
                    <Badge tone={s.urgency === 'immediate' ? 'danger' : s.urgency === 'soon' ? 'warning' : 'info'}>
                      {s.urgency}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-600">
                    Available: <strong>{s.availableStock}</strong> · Incoming on PO: <strong>{s.incomingOnOrder}</strong> ·
                    ROP: <strong>{s.reorderPoint}</strong> · Daily Demand: <strong>{s.avgDailyDemand}</strong> ·
                    Cover: <strong>{s.daysOfCover !== null ? `${s.daysOfCover}d` : 'N/A'}</strong> ·
                    Supplier: <strong>{s.supplierName || 'Unassigned'}</strong>
                  </p>
                  <p className="text-[11px] text-slate-500">{s.calculationFormula}</p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <div className="text-right">
                    <div className="text-sm font-bold text-slate-900 tabular-nums">
                      Order {formatNumber(s.suggestedQuantity)}
                    </div>
                    <div className="text-xs text-slate-500">
                      Est. {formatCurrency(s.estimatedCost, currency)}
                    </div>
                  </div>
                  {can('purchases:write') && (
                    <button
                      type="button"
                      onClick={() => openNewPoModal(s)}
                      className="min-h-10 rounded-lg bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                    >
                      Create Draft PO
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'suppliers' && (
        <DataTable
          caption="Supplier directory"
          columns={supplierCols}
          rows={suppliers}
          rowKey={(r) => r.id}
          loading={loading}
          emptyState={
            <EmptyState title="No suppliers yet" description="Add suppliers to link SKUs and purchase orders." />
          }
        />
      )}

      {/* Create PO Modal */}
      <NativeDialog
        open={poModalOpen}
        onClose={() => setPoModalOpen(false)}
        title="Create Purchase Order"
        wide
      >
        <form onSubmit={handleCreatePo} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Supplier" htmlFor="po-sup" required>
              <select
                id="po-sup"
                required
                value={poForm.supplierId}
                onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Destination Location" htmlFor="po-loc" required>
              <select
                id="po-loc"
                required
                value={poForm.locationId}
                onChange={(e) => setPoForm({ ...poForm, locationId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Initial Status" htmlFor="po-status">
              <select
                id="po-status"
                value={poForm.status}
                onChange={(e) => setPoForm({ ...poForm, status: e.target.value as 'draft' | 'submitted' })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="draft">Save as Draft</option>
                <option value="submitted">Submit to Supplier</option>
              </select>
            </FormField>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Line Items</span>
              <button
                type="button"
                onClick={() =>
                  setPoForm({
                    ...poForm,
                    lines: [
                      ...poForm.lines,
                      {
                        productId: products[0]?.id || '',
                        orderedQty: '10',
                        unitCost: String(products[0]?.costPrice ?? 10),
                      },
                    ],
                  })
                }
                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium"
              >
                + Add Line
              </button>
            </div>
            {poForm.lines.map((l, idx) => (
              <div key={idx} className="grid grid-cols-4 gap-2">
                <select
                  aria-label={`PO line ${idx + 1} product`}
                  value={l.productId}
                  onChange={(e) => {
                    const copy = [...poForm.lines];
                    const prod = products.find((p) => p.id === e.target.value);
                    copy[idx].productId = e.target.value;
                    if (prod) copy[idx].unitCost = String(prod.costPrice);
                    setPoForm({ ...poForm, lines: copy });
                  }}
                  className="col-span-2 rounded border border-slate-300 bg-white px-2.5 py-2 text-xs"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min="1"
                  required
                  aria-label={`PO line ${idx + 1} quantity`}
                  value={l.orderedQty}
                  onChange={(e) => {
                    const copy = [...poForm.lines];
                    copy[idx].orderedQty = e.target.value;
                    setPoForm({ ...poForm, lines: copy });
                  }}
                  className="rounded border border-slate-300 px-2 py-2 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  aria-label={`PO line ${idx + 1} unit cost`}
                  value={l.unitCost}
                  onChange={(e) => {
                    const copy = [...poForm.lines];
                    copy[idx].unitCost = e.target.value;
                    setPoForm({ ...poForm, lines: copy });
                  }}
                  className="rounded border border-slate-300 px-2 py-2 text-xs"
                />
              </div>
            ))}
          </div>

          <FormField label="Notes" htmlFor="po-notes">
            <input
              id="po-notes"
              type="text"
              value={poForm.notes}
              onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })}
              className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setPoModalOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {busy ? 'Saving…' : 'Create Purchase Order'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* Receive PO Modal */}
      <NativeDialog
        open={Boolean(receivePo)}
        onClose={() => setReceivePo(null)}
        title={receivePo ? `Receive Stock for ${receivePo.poNumber}` : ''}
        description="Updates received quantities and posts immutable stock receipts into inventory."
        wide
      >
        <form onSubmit={handleReceivePo} className="space-y-4">
          {receiveLines.map((rl, idx) => (
            <div key={rl.lineId} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <div className="text-xs font-semibold text-slate-900">{rl.sku}</div>
                <div className="text-[11px] text-slate-500">Remaining to receive: {rl.remaining}</div>
              </div>
              <input
                type="number"
                min="0"
                max={rl.remaining}
                step="any"
                aria-label={`Receive quantity for ${rl.sku}`}
                value={rl.receivedQty}
                onChange={(e) => {
                  const copy = [...receiveLines];
                  copy[idx].receivedQty = e.target.value;
                  setReceiveLines(copy);
                }}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
              <input
                type="text"
                placeholder="Batch # (if tracked)"
                aria-label={`Batch number for ${rl.sku}`}
                value={rl.batchNumber}
                onChange={(e) => {
                  const copy = [...receiveLines];
                  copy[idx].batchNumber = e.target.value;
                  setReceiveLines(copy);
                }}
                className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          ))}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setReceivePo(null)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800"
            >
              {busy ? 'Receiving…' : 'Confirm Receipt'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* Add Supplier Modal */}
      <NativeDialog open={supModalOpen} onClose={() => setSupModalOpen(false)} title="Add Supplier">
        <form onSubmit={handleCreateSupplier} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Supplier Name" htmlFor="sup-name" required>
              <input
                id="sup-name"
                type="text"
                required
                value={supForm.name}
                onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <FormField label="Code" htmlFor="sup-code" required>
              <input
                id="sup-code"
                type="text"
                required
                value={supForm.code}
                onChange={(e) => setSupForm({ ...supForm, code: e.target.value.toUpperCase() })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm uppercase"
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Contact Name" htmlFor="sup-contact">
              <input
                id="sup-contact"
                type="text"
                value={supForm.contactName}
                onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <FormField label="Email" htmlFor="sup-email">
              <input
                id="sup-email"
                type="email"
                value={supForm.email}
                onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Payment Terms" htmlFor="sup-terms">
              <input
                id="sup-terms"
                type="text"
                value={supForm.paymentTerms}
                onChange={(e) => setSupForm({ ...supForm, paymentTerms: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <FormField label="Lead Time (Days)" htmlFor="sup-lead">
              <input
                id="sup-lead"
                type="number"
                min="0"
                value={supForm.leadTimeDays}
                onChange={(e) => setSupForm({ ...supForm, leadTimeDays: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setSupModalOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {busy ? 'Saving…' : 'Create Supplier'}
            </button>
          </div>
        </form>
      </NativeDialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelPo}
        title="Cancel purchase order?"
        message={`Cancel PO ${cancelTarget?.poNumber} (${formatDate(cancelTarget?.createdAt)})?`}
        confirmLabel="Cancel PO"
        destructive
        busy={busy}
      />
    </div>
  );
}

