import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRightLeft, Check, MapPin, Plus, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDateTime, formatNumber } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { DataTable, type DataColumn } from '../components/ui/DataTable';
import { NativeDialog } from '../components/ui/NativeDialog';
import { Badge, EmptyState, FormField, PageHeader } from '../components/ui/Primitives';

interface LocationItem {
  id: string;
  name: string;
  code: string;
  type: string;
  address: string;
  isDefault: boolean;
  isActive: boolean;
  skuCount: number;
  totalUnits: number;
  totalValue: number;
}

interface TransferItem {
  id: string;
  transferNumber: string;
  fromLocationName: string;
  toLocationName: string;
  status: 'pending' | 'completed' | 'cancelled';
  lines: Array<{ sku: string; productName: string; quantity: number }>;
  notes: string;
  createdAt: string;
}

interface LocationReport {
  location: LocationItem;
  summary: { totalUnits: number; totalValue: number; skuCount: number };
  items: Array<{
    id: string;
    sku: string;
    productName: string;
    onHand: number;
    available: number;
    totalValue: number;
  }>;
}

interface ProductOption {
  id: string;
  sku: string;
  name: string;
}

export function LocationsPage() {
  const { activeOrg, can, reloadLocations } = useAuth();
  const { pushToast } = useToast();

  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [locModalOpen, setLocModalOpen] = useState(false);
  const [locForm, setLocForm] = useState({
    name: '',
    code: '',
    type: 'warehouse',
    address: '',
    isDefault: false,
  });

  const [trfModalOpen, setTrfModalOpen] = useState(false);
  const [trfForm, setTrfForm] = useState({
    fromLocationId: '',
    toLocationId: '',
    notes: '',
    lines: [{ productId: '', quantity: '1' }],
  });

  const [reportModal, setReportModal] = useState<LocationReport | null>(null);
  const [cancelTarget, setCancelTarget] = useState<TransferItem | null>(null);
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const [locs, trfs] = await Promise.all([
        apiRequest<LocationItem[]>('/locations'),
        apiRequest<TransferItem[]>('/stock/transfers'),
      ]);
      setLocations(locs);
      setTransfers(trfs);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to load locations',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, pushToast]);

  useEffect(() => {
    loadAll();
    apiRequest<{ items: ProductOption[] }>('/products?limit=100')
      .then((r) => setProducts(r.items))
      .catch(() => {});
  }, [loadAll]);

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/locations', {
        method: 'POST',
        body: JSON.stringify(locForm),
      });
      pushToast({ tone: 'success', title: 'Location created', message: locForm.name });
      setLocModalOpen(false);
      await loadAll();
      await reloadLocations();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to create location',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const openTransferModal = () => {
    setTrfForm({
      fromLocationId: locations[0]?.id || '',
      toLocationId: locations[1]?.id || locations[0]?.id || '',
      notes: '',
      lines: [{ productId: products[0]?.id || '', quantity: '1' }],
    });
    setTrfModalOpen(true);
  };

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/stock/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromLocationId: trfForm.fromLocationId,
          toLocationId: trfForm.toLocationId,
          notes: trfForm.notes,
          lines: trfForm.lines.map((l) => ({
            productId: l.productId,
            quantity: Number(l.quantity),
          })),
        }),
      });
      pushToast({ tone: 'success', title: 'Transfer created', message: 'Pending completion.' });
      setTrfModalOpen(false);
      await loadAll();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Transfer creation failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCompleteTransfer = async (trf: TransferItem) => {
    setBusy(true);
    try {
      await apiRequest(`/stock/transfers/${trf.id}/complete`, { method: 'POST' });
      pushToast({ tone: 'success', title: `Transfer ${trf.transferNumber} completed` });
      await loadAll();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Transfer completion failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCancelTransfer = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/stock/transfers/${cancelTarget.id}/cancel`, { method: 'POST' });
      pushToast({ tone: 'info', title: `Transfer ${cancelTarget.transferNumber} cancelled` });
      setCancelTarget(null);
      await loadAll();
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

  const openReport = async (locId: string) => {
    try {
      const rep = await apiRequest<LocationReport>(`/locations/${locId}/report`);
      setReportModal(rep);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Could not load report',
        message: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const currency = activeOrg?.currency || 'USD';

  const transferCols: DataColumn<TransferItem>[] = [
    {
      key: 'transferNumber',
      header: 'Transfer #',
      rowHeader: true,
      render: (r) => <span className="font-mono font-semibold">{r.transferNumber}</span>,
    },
    {
      key: 'route',
      header: 'Route',
      render: (r) => (
        <span>
          {r.fromLocationName} → <strong>{r.toLocationName}</strong>
        </span>
      ),
    },
    {
      key: 'items',
      header: 'Items',
      render: (r) =>
        r.lines.map((l) => `${l.sku} (${l.quantity})`).join(', '),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => (
        <Badge
          tone={r.status === 'completed' ? 'success' : r.status === 'cancelled' ? 'danger' : 'warning'}
        >
          {r.status}
        </Badge>
      ),
    },
    {
      key: 'createdAt',
      header: 'Created',
      render: (r) => <span className="text-xs text-slate-500">{formatDateTime(r.createdAt)}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) =>
        r.status === 'pending' && can('stock:transfer') ? (
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleCompleteTransfer(r)}
              className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-800"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Complete
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setCancelTarget(r)}
              className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Cancel
            </button>
          </div>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Locations & Inter-Location Transfers"
        subtitle="Manage warehouses, retail stores, location inventory reports, and stock transfers"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Locations' }]}
        actions={
          <>
            {can('stock:transfer') && locations.length >= 2 && (
              <button
                type="button"
                onClick={openTransferModal}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                New Transfer
              </button>
            )}
            {can('locations:write') && (
              <button
                type="button"
                onClick={() => setLocModalOpen(true)}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Location
              </button>
            )}
          </>
        }
      />

      {/* Locations Grid */}
      <div className="mb-8 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {locations.map((loc) => (
          <div key={loc.id} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">{loc.name}</h2>
                    {loc.isDefault && <Badge tone="info">Default</Badge>}
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">
                    {loc.code} · {loc.type}
                  </p>
                </div>
                <MapPin className="h-5 w-5 text-teal-700" aria-hidden="true" />
              </div>
              {loc.address && <p className="mt-2 text-xs text-slate-600">{loc.address}</p>}
              <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 text-center">
                <div>
                  <div className="text-sm font-bold text-slate-900 tabular-nums">{loc.skuCount}</div>
                  <div className="text-[11px] text-slate-500">SKUs</div>
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 tabular-nums">
                    {formatNumber(loc.totalUnits)}
                  </div>
                  <div className="text-[11px] text-slate-500">Units</div>
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900 tabular-nums">
                    {formatCurrency(loc.totalValue, currency)}
                  </div>
                  <div className="text-[11px] text-slate-500">Value</div>
                </div>
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => openReport(loc.id)}
                className="text-xs font-semibold text-teal-700 hover:underline"
              >
                View location inventory report →
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Transfers Table */}
      <h2 className="mb-3 text-lg font-semibold text-slate-900">Stock Transfers</h2>
      <DataTable
        caption="Inter-location stock transfers"
        columns={transferCols}
        rows={transfers}
        rowKey={(r) => r.id}
        loading={loading}
        emptyState={
          <EmptyState
            title="No transfers yet"
            description="Create a transfer to move stock between warehouses or retail stores."
          />
        }
      />

      {/* Add Location Dialog */}
      <NativeDialog open={locModalOpen} onClose={() => setLocModalOpen(false)} title="Add Stock Location">
        <form onSubmit={handleCreateLocation} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Location Name" htmlFor="loc-name" required>
              <input
                id="loc-name"
                type="text"
                required
                value={locForm.name}
                onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <FormField label="Location Code" htmlFor="loc-code" required>
              <input
                id="loc-code"
                type="text"
                required
                value={locForm.code}
                onChange={(e) => setLocForm({ ...locForm, code: e.target.value.toUpperCase() })}
                placeholder="WEST-01"
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm uppercase"
              />
            </FormField>
          </div>
          <FormField label="Location Type" htmlFor="loc-type">
            <select
              id="loc-type"
              value={locForm.type}
              onChange={(e) => setLocForm({ ...locForm, type: e.target.value })}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
            >
              <option value="warehouse">Warehouse</option>
              <option value="store">Retail Store</option>
              <option value="fulfillment">Fulfillment Center</option>
              <option value="transit">Transit</option>
              <option value="other">Other</option>
            </select>
          </FormField>
          <FormField label="Address" htmlFor="loc-addr">
            <textarea
              id="loc-addr"
              rows={2}
              value={locForm.address}
              onChange={(e) => setLocForm({ ...locForm, address: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </FormField>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={locForm.isDefault}
              onChange={(e) => setLocForm({ ...locForm, isDefault: e.target.checked })}
              className="h-4 w-4 accent-teal-700"
            />
            <span>Set as default organization location</span>
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setLocModalOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {busy ? 'Creating…' : 'Create Location'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* New Transfer Dialog */}
      <NativeDialog
        open={trfModalOpen}
        onClose={() => setTrfModalOpen(false)}
        title="Create Inter-Location Transfer"
        description="Creates a pending transfer; completing it atomically deducts source stock and credits destination stock."
      >
        <form onSubmit={handleCreateTransfer} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="From Location" htmlFor="trf-from" required>
              <select
                id="trf-from"
                value={trfForm.fromLocationId}
                onChange={(e) => setTrfForm({ ...trfForm, fromLocationId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="To Location" htmlFor="trf-to" required>
              <select
                id="trf-to"
                value={trfForm.toLocationId}
                onChange={(e) => setTrfForm({ ...trfForm, toLocationId: e.target.value })}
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

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-800">Transfer Items</span>
              <button
                type="button"
                onClick={() =>
                  setTrfForm({
                    ...trfForm,
                    lines: [...trfForm.lines, { productId: products[0]?.id || '', quantity: '1' }],
                  })
                }
                className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
              >
                + Add Item
              </button>
            </div>
            {trfForm.lines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-3 gap-2">
                <select
                  aria-label={`Transfer item ${idx + 1}`}
                  value={line.productId}
                  onChange={(e) => {
                    const copy = [...trfForm.lines];
                    copy[idx].productId = e.target.value;
                    setTrfForm({ ...trfForm, lines: copy });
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
                  aria-label={`Transfer quantity ${idx + 1}`}
                  value={line.quantity}
                  onChange={(e) => {
                    const copy = [...trfForm.lines];
                    copy[idx].quantity = e.target.value;
                    setTrfForm({ ...trfForm, lines: copy });
                  }}
                  className="rounded border border-slate-300 px-2.5 py-2 text-xs"
                />
              </div>
            ))}
          </div>

          <FormField label="Notes" htmlFor="trf-notes">
            <input
              id="trf-notes"
              type="text"
              value={trfForm.notes}
              onChange={(e) => setTrfForm({ ...trfForm, notes: e.target.value })}
              className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
            />
          </FormField>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setTrfModalOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {busy ? 'Creating…' : 'Create Pending Transfer'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* Location Inventory Report Dialog */}
      <NativeDialog
        open={Boolean(reportModal)}
        onClose={() => setReportModal(null)}
        title={reportModal ? `${reportModal.location.name} (${reportModal.location.code}) Report` : ''}
        wide
      >
        {reportModal && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3 rounded-lg bg-slate-50 p-3 text-center text-sm">
              <div>
                <div className="font-bold text-slate-900">{reportModal.summary.skuCount}</div>
                <div className="text-xs text-slate-500">Tracked Balances</div>
              </div>
              <div>
                <div className="font-bold text-slate-900">{formatNumber(reportModal.summary.totalUnits)}</div>
                <div className="text-xs text-slate-500">Total Units</div>
              </div>
              <div>
                <div className="font-bold text-slate-900">
                  {formatCurrency(reportModal.summary.totalValue, currency)}
                </div>
                <div className="text-xs text-slate-500">Cost Value</div>
              </div>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="border-b bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2">SKU</th>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2 text-right">On Hand</th>
                  <th className="px-3 py-2 text-right">Available</th>
                  <th className="px-3 py-2 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {reportModal.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-3 py-2 font-mono">{item.sku}</td>
                    <td className="px-3 py-2">{item.productName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{item.onHand}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{item.available}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatCurrency(item.totalValue, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </NativeDialog>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={handleCancelTransfer}
        title="Cancel pending transfer?"
        message={`Cancel stock transfer ${cancelTarget?.transferNumber}? No stock quantities will be moved.`}
        confirmLabel="Cancel Transfer"
        destructive
        busy={busy}
      />
    </div>
  );
}

