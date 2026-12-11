import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus, RotateCcw, ShoppingCart, Upload, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDateTime } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataColumn } from '../components/ui/DataTable';
import { NativeDialog } from '../components/ui/NativeDialog';
import { Badge, EmptyState, FormField, PageHeader, Pagination } from '../components/ui/Primitives';

interface SaleLineRow {
  id: string;
  sku: string;
  productName: string;
  quantity: number;
  returnedQty: number;
  unitPrice: number;
  lineTotal: number;
}

interface SaleRow {
  id: string;
  orderNumber: string;
  locationName: string;
  channel: string;
  status: 'pending' | 'fulfilled' | 'partially_returned' | 'returned' | 'cancelled';
  customerName: string;
  subtotal: number;
  totalCost: number;
  createdAt: string;
  lines: SaleLineRow[];
}

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  sellingPrice: number;
}

export function SalesPage() {
  const { activeOrg, activeLocationId, locations, can } = useAuth();
  const { pushToast } = useToast();

  const [items, setItems] = useState<SaleRow[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<ProductOption[]>([]);

  const [createOpen, setCreateOpen] = useState(false);
  const [saleForm, setSaleForm] = useState({
    locationId: '',
    channel: 'direct' as 'direct' | 'pos' | 'ecommerce' | 'wholesale',
    customerName: 'Direct Customer',
    fulfillImmediately: true,
    lines: [{ productId: '', quantity: '1', unitPrice: '0' }],
  });

  const [returnTarget, setReturnTarget] = useState<SaleRow | null>(null);
  const [returnReason, setReturnReason] = useState('Customer return');
  const [returnRestock, setReturnRestock] = useState(true);
  const [returnQtys, setReturnQtys] = useState<Record<string, string>>({});

  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'sku,locationCode,quantity,unitPrice,customerName,channel\nELEC-101,MAIN,2,49.99,Retail Walk-In,pos'
  );
  const [csvPreview, setCsvPreview] = useState<{
    totalRows: number;
    validCount: number;
    errorCount: number;
    rows: Array<{ rowNumber: number; sku: string; locationName: string; quantity: number; valid: boolean; errors: string[] }>;
  } | null>(null);

  const [cancelTarget, setCancelTarget] = useState<SaleRow | null>(null);
  const [busy, setBusy] = useState(false);

  const loadSales = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: '20' });
      if (activeLocationId) qs.set('locationId', activeLocationId);
      if (statusFilter) qs.set('status', statusFilter);
      const res = await apiRequest<{ items: SaleRow[]; total: number; totalPages: number }>(
        `/sales?${qs.toString()}`
      );
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to load sales',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, page, activeLocationId, statusFilter, pushToast]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  useEffect(() => {
    if (!activeOrg) return;
    apiRequest<{ items: ProductOption[] }>('/products?limit=100')
      .then((r) => setProducts(r.items))
      .catch(() => {});
  }, [activeOrg]);

  const openNewSale = () => {
    setSaleForm({
      locationId: activeLocationId || locations[0]?.id || '',
      channel: 'direct',
      customerName: 'Direct Customer',
      fulfillImmediately: true,
      lines: [
        {
          productId: products[0]?.id || '',
          quantity: '1',
          unitPrice: String(products[0]?.sellingPrice ?? 0),
        },
      ],
    });
    setCreateOpen(true);
  };

  const handleCreateSale = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/sales', {
        method: 'POST',
        body: JSON.stringify({
          locationId: saleForm.locationId,
          channel: saleForm.channel,
          customerName: saleForm.customerName,
          fulfillImmediately: saleForm.fulfillImmediately,
          lines: saleForm.lines.map((l) => ({
            productId: l.productId,
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
          })),
        }),
      });
      pushToast({ tone: 'success', title: 'Sale order recorded' });
      setCreateOpen(false);
      await loadSales();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to record sale',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFulfill = async (sale: SaleRow) => {
    setBusy(true);
    try {
      await apiRequest(`/sales/${sale.id}/fulfill`, { method: 'POST', body: JSON.stringify({}) });
      pushToast({ tone: 'success', title: `Order ${sale.orderNumber} fulfilled` });
      await loadSales();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Fulfillment failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelSale = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/sales/${cancelTarget.id}/cancel`, { method: 'POST' });
      pushToast({ tone: 'info', title: `Order ${cancelTarget.orderNumber} cancelled` });
      setCancelTarget(null);
      await loadSales();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Cancel failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const openReturnModal = (sale: SaleRow) => {
    setReturnTarget(sale);
    const initial: Record<string, string> = {};
    for (const l of sale.lines) {
      initial[l.id] = String(Math.max(0, l.quantity - l.returnedQty));
    }
    setReturnQtys(initial);
  };

  const handleProcessReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    const lines = returnTarget.lines
      .map((l) => ({ saleLineId: l.id, quantity: Number(returnQtys[l.id] || 0) }))
      .filter((l) => l.quantity > 0);
    if (lines.length === 0) return;

    setBusy(true);
    try {
      await apiRequest(`/sales/${returnTarget.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ reason: returnReason, restock: returnRestock, lines }),
      });
      pushToast({ tone: 'success', title: `Return processed for ${returnTarget.orderNumber}` });
      setReturnTarget(null);
      await loadSales();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Return failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewCsv = async () => {
    setBusy(true);
    try {
      const locId = activeLocationId || locations[0]?.id;
      const preview = await apiRequest<typeof csvPreview>('/sales/import/preview', {
        method: 'POST',
        body: JSON.stringify({ csv: csvText, defaultLocationId: locId, fulfillImmediately: true }),
      });
      setCsvPreview(preview);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Preview failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCsv = async () => {
    setBusy(true);
    try {
      const locId = activeLocationId || locations[0]?.id;
      const res = await apiRequest<{ importedCount: number; failedCount: number }>('/sales/import/confirm', {
        method: 'POST',
        body: JSON.stringify({ csv: csvText, defaultLocationId: locId, fulfillImmediately: true }),
      });
      pushToast({
        tone: 'success',
        title: 'Sales imported',
        message: `${res.importedCount} order(s) imported${res.failedCount ? `, ${res.failedCount} skipped` : ''}`,
      });
      setImportOpen(false);
      setCsvPreview(null);
      await loadSales();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Import failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const currency = activeOrg?.currency || 'USD';

  const columns: DataColumn<SaleRow>[] = [
    {
      key: 'orderNumber',
      header: 'Order #',
      rowHeader: true,
      render: (r) => (
        <div>
          <div className="font-mono font-semibold text-slate-900">{r.orderNumber}</div>
          <div className="text-xs text-slate-500">{formatDateTime(r.createdAt)}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer & Channel',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{r.customerName}</div>
          <div className="text-xs text-slate-500">
            {r.locationName} · <span className="uppercase">{r.channel}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'items',
      header: 'Items',
      render: (r) => (
        <div className="text-xs">
          {r.lines.map((l) => `${l.sku} × ${l.quantity}`).join(', ')}
        </div>
      ),
    },
    {
      key: 'subtotal',
      header: 'Subtotal (Margin)',
      align: 'right',
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{formatCurrency(r.subtotal, currency)}</div>
          <div className="text-xs text-emerald-700">
            Margin {formatCurrency(r.subtotal - r.totalCost, currency)}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => {
        const tone =
          r.status === 'fulfilled'
            ? 'success'
            : r.status === 'cancelled' || r.status === 'returned'
              ? 'danger'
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
          {r.status === 'pending' && can('sales:write') && (
            <button
              type="button"
              onClick={() => handleFulfill(r)}
              className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Fulfill
            </button>
          )}
          {['fulfilled', 'partially_returned'].includes(r.status) && can('sales:return') && (
            <button
              type="button"
              onClick={() => openReturnModal(r)}
              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Return
            </button>
          )}
          {['pending', 'fulfilled'].includes(r.status) && can('sales:write') && (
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

  return (
    <div>
      <PageHeader
        title="Sales & Order Fulfillment"
        subtitle="Record sales orders, deduct stock atomically, process returns, and import sales CSVs"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Sales & Orders' }]}
        actions={
          <>
            {can('sales:import') && (
              <button
                type="button"
                onClick={() => {
                  setCsvPreview(null);
                  setImportOpen(true);
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Import Sales CSV
              </button>
            )}
            {can('sales:write') && (
              <button
                type="button"
                onClick={openNewSale}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                New Sale Order
              </button>
            )}
          </>
        }
      />

      <search className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="sales-status" className="text-sm font-medium text-slate-700">
          Status:
        </label>
        <select
          id="sales-status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
        >
          <option value="">All Orders</option>
          <option value="fulfilled">Fulfilled</option>
          <option value="pending">Pending</option>
          <option value="partially_returned">Partially Returned</option>
          <option value="returned">Returned</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </search>

      <DataTable
        caption="Sales orders"
        columns={columns}
        rows={items}
        rowKey={(r) => r.id}
        loading={loading}
        emptyState={
          <EmptyState
            icon={<ShoppingCart className="h-6 w-6" aria-hidden="true" />}
            title="No sales orders found"
            description="Record a sale or import historical orders via CSV."
          />
        }
      />

      <Pagination page={page} totalPages={totalPages} total={total} onPageChange={setPage} />

      {/* New Sale Dialog */}
      <NativeDialog open={createOpen} onClose={() => setCreateOpen(false)} title="Record Sale Order" wide>
        <form onSubmit={handleCreateSale} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="Fulfillment Location" htmlFor="s-loc" required>
              <select
                id="s-loc"
                value={saleForm.locationId}
                onChange={(e) => setSaleForm({ ...saleForm, locationId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Channel" htmlFor="s-channel">
              <select
                id="s-channel"
                value={saleForm.channel}
                onChange={(e) =>
                  setSaleForm({ ...saleForm, channel: e.target.value as typeof saleForm.channel })
                }
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="direct">Direct</option>
                <option value="pos">POS</option>
                <option value="ecommerce">Ecommerce</option>
                <option value="wholesale">Wholesale</option>
              </select>
            </FormField>
            <FormField label="Customer Name" htmlFor="s-cust">
              <input
                id="s-cust"
                type="text"
                value={saleForm.customerName}
                onChange={(e) => setSaleForm({ ...saleForm, customerName: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">Line Items</span>
              <button
                type="button"
                onClick={() =>
                  setSaleForm({
                    ...saleForm,
                    lines: [
                      ...saleForm.lines,
                      {
                        productId: products[0]?.id || '',
                        quantity: '1',
                        unitPrice: String(products[0]?.sellingPrice ?? 0),
                      },
                    ],
                  })
                }
                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium"
              >
                + Add Line
              </button>
            </div>
            {saleForm.lines.map((l, idx) => (
              <div key={idx} className="grid grid-cols-4 gap-2">
                <select
                  aria-label={`Sale item ${idx + 1}`}
                  value={l.productId}
                  onChange={(e) => {
                    const copy = [...saleForm.lines];
                    const prod = products.find((p) => p.id === e.target.value);
                    copy[idx].productId = e.target.value;
                    if (prod) copy[idx].unitPrice = String(prod.sellingPrice);
                    setSaleForm({ ...saleForm, lines: copy });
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
                  aria-label={`Sale qty ${idx + 1}`}
                  value={l.quantity}
                  onChange={(e) => {
                    const copy = [...saleForm.lines];
                    copy[idx].quantity = e.target.value;
                    setSaleForm({ ...saleForm, lines: copy });
                  }}
                  className="rounded border border-slate-300 px-2 py-2 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  aria-label={`Sale price ${idx + 1}`}
                  value={l.unitPrice}
                  onChange={(e) => {
                    const copy = [...saleForm.lines];
                    copy[idx].unitPrice = e.target.value;
                    setSaleForm({ ...saleForm, lines: copy });
                  }}
                  className="rounded border border-slate-300 px-2 py-2 text-xs"
                />
              </div>
            ))}
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={saleForm.fulfillImmediately}
              onChange={(e) => setSaleForm({ ...saleForm, fulfillImmediately: e.target.checked })}
              className="h-4 w-4 accent-teal-700"
            />
            <span>Fulfill immediately and deduct stock</span>
          </label>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {busy ? 'Recording…' : 'Create Order'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* Process Return Dialog */}
      <NativeDialog
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title={returnTarget ? `Return Items for ${returnTarget.orderNumber}` : ''}
      >
        {returnTarget && (
          <form onSubmit={handleProcessReturn} className="space-y-4">
            <FormField label="Return Reason" htmlFor="ret-reason" required>
              <input
                id="ret-reason"
                type="text"
                required
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <div className="space-y-2">
              {returnTarget.lines.map((l) => {
                const max = l.quantity - l.returnedQty;
                return (
                  <div key={l.id} className="flex items-center justify-between gap-2 rounded border p-2.5 text-xs">
                    <div>
                      <div className="font-semibold">{l.sku} — {l.productName}</div>
                      <div className="text-slate-500">Returnable: {max}</div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={max}
                      aria-label={`Return quantity for ${l.sku}`}
                      value={returnQtys[l.id] || '0'}
                      onChange={(e) => setReturnQtys({ ...returnQtys, [l.id]: e.target.value })}
                      className="w-24 rounded border border-slate-300 px-2 py-1.5"
                    />
                  </div>
                );
              })}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={returnRestock}
                onChange={(e) => setReturnRestock(e.target.checked)}
                className="h-4 w-4 accent-teal-700"
              />
              <span>Restock returned units back into location inventory</span>
            </label>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800"
              >
                {busy ? 'Processing…' : 'Confirm Return'}
              </button>
            </div>
          </form>
        )}
      </NativeDialog>

      {/* Sales CSV Import */}
      <NativeDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Sales History (CSV)"
        description="Preview SKU & location validation before deducting stock."
        wide
      >
        <div className="space-y-4">
          <textarea
            aria-label="Sales CSV"
            rows={5}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setCsvPreview(null);
            }}
            className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs"
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handlePreviewCsv}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50"
            >
              Validate Preview
            </button>
            {csvPreview && csvPreview.validCount > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmCsv}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Import {csvPreview.validCount} Sale(s)
              </button>
            )}
          </div>
          {csvPreview && (
            <div className="rounded-lg border bg-slate-50 p-3 text-xs">
              <p className="mb-2 font-medium">
                Valid: {csvPreview.validCount} / {csvPreview.totalRows} (Errors: {csvPreview.errorCount})
              </p>
              {csvPreview.rows.map((r) => (
                <div key={r.rowNumber} className="flex justify-between border-t py-1">
                  <span>
                    Row {r.rowNumber}: {r.sku} × {r.quantity} ({r.locationName || 'Unknown loc'})
                  </span>
                  <span className={r.valid ? 'text-emerald-700' : 'text-rose-700'}>
                    {r.valid ? 'Ready' : r.errors.join('; ')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </NativeDialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelSale}
        title="Cancel order?"
        message={`Cancel order ${cancelTarget?.orderNumber}? If already fulfilled, stock will be automatically restored via a return movement.`}
        confirmLabel="Cancel Order"
        destructive
        busy={busy}
      />
    </div>
  );
}

