import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Download, Edit3, Package, Plus, RotateCcw, Upload } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest, downloadCsv } from '../lib/api';
import { formatCurrency, formatNumber } from '../lib/format';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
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

interface ProductVariantRow {
  _id?: string;
  sku: string;
  barcode: string;
  name: string;
  costPrice?: number;
  sellingPrice?: number;
}

interface ProductRow {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  description: string;
  category: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  supplierId?: { _id: string; name: string; code: string } | string | null;
  tags: string[];
  reorderPoint: number;
  safetyStock: number;
  leadTimeDays: number;
  trackExpiry: boolean;
  trackBatch: boolean;
  hasVariants: boolean;
  isArchived: boolean;
  variants: ProductVariantRow[];
  stock: { onHand: number; reserved: number; available: number };
  stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock';
}

interface SupplierOption {
  id: string;
  name: string;
  code: string;
}

interface CsvPreviewResult {
  totalRows: number;
  validCount: number;
  errorCount: number;
  createCount: number;
  updateCount: number;
  rows: Array<{
    rowNumber: number;
    sku: string;
    name: string;
    category: string;
    costPrice: unknown;
    sellingPrice: unknown;
    valid: boolean;
    action: string;
    errors: string[];
  }>;
}

export function ProductsPage() {
  const { activeOrg, activeLocationId, can } = useAuth();
  const { pushToast } = useToast();

  const [items, setItems] = useState<ProductRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [stockStatus, setStockStatus] = useState('');
  const [archived, setArchived] = useState(false);
  const [sortBy, setSortBy] = useState('name');
  const [sortDir, setSortDir] = useState<'ascending' | 'descending'>('ascending');

  const [categories, setCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRow | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ProductRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'sku,barcode,name,category,unit,costPrice,sellingPrice,reorderPoint,safetyStock,leadTimeDays\nSKU-NEW-01,8901001001,Ergonomic Wrist Rest,Accessories,pcs,8.50,19.99,15,5,5'
  );
  const [csvPreview, setCsvPreview] = useState<CsvPreviewResult | null>(null);
  const [busy, setBusy] = useState(false);

  // Form state
  const [formState, setFormState] = useState({
    sku: '',
    barcode: '',
    name: '',
    description: '',
    category: '',
    unit: 'pcs',
    costPrice: '0',
    sellingPrice: '0',
    supplierId: '',
    tagsText: '',
    reorderPoint: '10',
    safetyStock: '5',
    leadTimeDays: '7',
    trackExpiry: false,
    trackBatch: false,
    variants: [] as Array<{ sku: string; barcode: string; name: string; costPrice: string; sellingPrice: string }>,
  });

  const loadProducts = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '15',
        sortBy,
        sortDir: sortDir === 'descending' ? 'desc' : 'asc',
        archived: String(archived),
      });
      if (search.trim()) qs.set('search', search.trim());
      if (category) qs.set('category', category);
      if (stockStatus) qs.set('stockStatus', stockStatus);
      if (activeLocationId) qs.set('locationId', activeLocationId);

      const res = await apiRequest<{
        items: ProductRow[];
        total: number;
        totalPages: number;
      }>(`/products?${qs.toString()}`);

      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to load products',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, page, sortBy, sortDir, archived, search, category, stockStatus, activeLocationId, pushToast]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (!activeOrg) return;
    apiRequest<string[]>('/products/categories').then(setCategories).catch(() => {});
    if (can('suppliers:read')) {
      apiRequest<SupplierOption[]>('/suppliers').then(setSuppliers).catch(() => {});
    }
  }, [activeOrg, can]);

  const openCreateModal = () => {
    setEditing(null);
    setFormState({
      sku: '',
      barcode: '',
      name: '',
      description: '',
      category: categories[0] || 'General',
      unit: 'pcs',
      costPrice: '0',
      sellingPrice: '0',
      supplierId: '',
      tagsText: '',
      reorderPoint: '10',
      safetyStock: '5',
      leadTimeDays: '7',
      trackExpiry: false,
      trackBatch: false,
      variants: [],
    });
    setFormOpen(true);
  };

  const openEditModal = (row: ProductRow) => {
    setEditing(row);
    const supId =
      typeof row.supplierId === 'object' && row.supplierId ? row.supplierId._id : row.supplierId || '';
    setFormState({
      sku: row.sku,
      barcode: row.barcode || '',
      name: row.name,
      description: row.description || '',
      category: row.category,
      unit: row.unit,
      costPrice: String(row.costPrice),
      sellingPrice: String(row.sellingPrice),
      supplierId: String(supId),
      tagsText: (row.tags || []).join(', '),
      reorderPoint: String(row.reorderPoint),
      safetyStock: String(row.safetyStock),
      leadTimeDays: String(row.leadTimeDays),
      trackExpiry: row.trackExpiry,
      trackBatch: row.trackBatch,
      variants: (row.variants || []).map((v) => ({
        sku: v.sku,
        barcode: v.barcode || '',
        name: v.name,
        costPrice: v.costPrice !== undefined ? String(v.costPrice) : '',
        sellingPrice: v.sellingPrice !== undefined ? String(v.sellingPrice) : '',
      })),
    });
    setFormOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const payload = {
        sku: formState.sku,
        barcode: formState.barcode,
        name: formState.name,
        description: formState.description,
        category: formState.category,
        unit: formState.unit,
        costPrice: Number(formState.costPrice),
        sellingPrice: Number(formState.sellingPrice),
        supplierId: formState.supplierId || null,
        tags: formState.tagsText
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        reorderPoint: Number(formState.reorderPoint),
        safetyStock: Number(formState.safetyStock),
        leadTimeDays: Number(formState.leadTimeDays),
        trackExpiry: formState.trackExpiry,
        trackBatch: formState.trackBatch,
        hasVariants: formState.variants.length > 0,
        variants: formState.variants.map((v) => ({
          sku: v.sku,
          barcode: v.barcode,
          name: v.name,
          ...(v.costPrice !== '' ? { costPrice: Number(v.costPrice) } : {}),
          ...(v.sellingPrice !== '' ? { sellingPrice: Number(v.sellingPrice) } : {}),
        })),
      };

      if (editing) {
        await apiRequest(`/products/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        pushToast({ tone: 'success', title: 'Product updated', message: payload.sku });
      } else {
        await apiRequest('/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        pushToast({ tone: 'success', title: 'Product created', message: payload.sku });
      }
      setFormOpen(false);
      await loadProducts();
      apiRequest<string[]>('/products/categories').then(setCategories).catch(() => {});
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Save failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    setBusy(true);
    try {
      await apiRequest(`/products/${archiveTarget.id}/archive`, {
        method: 'POST',
        body: JSON.stringify({ isArchived: !archiveTarget.isArchived }),
      });
      pushToast({
        tone: 'success',
        title: archiveTarget.isArchived ? 'Product restored' : 'Product archived',
        message: archiveTarget.sku,
      });
      setArchiveTarget(null);
      await loadProducts();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Action failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePreviewCsv = async () => {
    setBusy(true);
    try {
      const preview = await apiRequest<CsvPreviewResult>('/products/import/preview', {
        method: 'POST',
        body: JSON.stringify({ csv: csvText, updateExisting: true }),
      });
      setCsvPreview(preview);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'CSV preview failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmCsv = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ created: number; updated: number; skippedErrors: number }>(
        '/products/import/confirm',
        {
          method: 'POST',
          body: JSON.stringify({ csv: csvText, updateExisting: true }),
        }
      );
      pushToast({
        tone: 'success',
        title: 'Catalog imported',
        message: `${res.created} created, ${res.updated} updated`,
      });
      setImportOpen(false);
      setCsvPreview(null);
      await loadProducts();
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

  const columns: DataColumn<ProductRow>[] = [
    {
      key: 'sku',
      header: 'SKU & Product',
      sortable: true,
      rowHeader: true,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          <div className="text-xs text-slate-500">
            <span className="font-mono">{r.sku}</span>
            {r.barcode && <span> · Barcode {r.barcode}</span>}
            {r.variants.length > 0 && <span> · {r.variants.length} variant(s)</span>}
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      sortable: true,
      render: (r) => (
        <div>
          <div>{r.category}</div>
          {r.trackBatch || r.trackExpiry ? (
            <div className="text-[11px] text-teal-700">
              {r.trackBatch ? 'Batch ' : ''}
              {r.trackExpiry ? 'Expiry' : ''}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'costPrice',
      header: 'Cost / Price',
      sortable: true,
      align: 'right',
      render: (r) => (
        <div>
          <div className="font-medium text-slate-900">{formatCurrency(r.sellingPrice, currency)}</div>
          <div className="text-xs text-slate-500">Cost {formatCurrency(r.costPrice, currency)}</div>
        </div>
      ),
    },
    {
      key: 'available',
      header: 'Available Stock',
      align: 'right',
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">
            {formatNumber(r.stock.available)} {r.unit}
          </div>
          <div className="text-xs text-slate-500">
            ROP {r.reorderPoint} · Res {formatNumber(r.stock.reserved)}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => {
        if (r.isArchived) return <Badge tone="neutral">Archived</Badge>;
        if (r.stockStatus === 'out_of_stock') return <Badge tone="danger">Out of stock</Badge>;
        if (r.stockStatus === 'low_stock') return <Badge tone="warning">Low stock</Badge>;
        return <Badge tone="success">In stock</Badge>;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          {can('products:write') && (
            <>
              <button
                type="button"
                onClick={() => openEditModal(r)}
                aria-label={`Edit ${r.name}`}
                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => setArchiveTarget(r)}
                aria-label={`${r.isArchived ? 'Restore' : 'Archive'} ${r.name}`}
                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {r.isArchived ? (
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {r.isArchived ? 'Restore' : 'Archive'}
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Product Catalog"
        subtitle="Manage SKUs, barcodes, variants, reorder thresholds, and CSV catalog imports"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Products' }]}
        actions={
          <>
            <button
              type="button"
              onClick={() => downloadCsv('/products/export', 'products-catalog.csv')}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
            {can('products:import') && (
              <button
                type="button"
                onClick={() => {
                  setCsvPreview(null);
                  setImportOpen(true);
                }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Import CSV
              </button>
            )}
            {can('products:write') && (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Product
              </button>
            )}
          </>
        }
      />

      {/* Search & Filter Bar */}
      <search className="mb-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <label htmlFor="prod-search" className="sr-only">
            Search products by SKU, barcode, name, or tag
          </label>
          <BarcodeScannerInput
            id="prod-search"
            value={search}
            onChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            onScanSubmit={() => setPage(1)}
            placeholder="Scan barcode or search SKU, name, tags…"
          />
        </div>

        <div>
          <label htmlFor="prod-cat-filter" className="sr-only">
            Filter by category
          </label>
          <select
            id="prod-cat-filter"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="prod-stock-filter" className="sr-only">
            Filter by stock status
          </label>
          <select
            id="prod-stock-filter"
            value={stockStatus}
            onChange={(e) => {
              setStockStatus(e.target.value);
              setPage(1);
            }}
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
          >
            <option value="">All Stock Levels</option>
            <option value="low_or_out">Low or Out of Stock</option>
            <option value="low_stock">Low Stock Only</option>
            <option value="out_of_stock">Out of Stock Only</option>
          </select>
        </div>

        <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => {
              setArchived(e.target.checked);
              setPage(1);
            }}
            className="h-4 w-4 accent-teal-700"
          />
          <span>Show archived</span>
        </label>
      </search>

      <DataTable
        caption="Product catalog inventory list"
        columns={columns}
        rows={items}
        rowKey={(r) => r.id}
        loading={loading}
        sortKey={sortBy}
        sortDirection={sortDir}
        onSortServer={(k, dir) => {
          setSortBy(k);
          setSortDir(dir);
          setPage(1);
        }}
        emptyState={
          <EmptyState
            icon={<Package className="h-6 w-6" aria-hidden="true" />}
            title="No products match your filters"
            description="Adjust your search or filters, or add your first SKU to begin tracking inventory."
            action={
              can('products:write') ? (
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
                >
                  Add Product
                </button>
              ) : undefined
            }
          />
        }
      />

      <Pagination page={page} totalPages={totalPages} total={total} onPageChange={setPage} />

      {/* Product Create / Edit Dialog */}
      <NativeDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit Product (${editing.sku})` : 'Add New Product'}
        wide
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="SKU" htmlFor="p-sku" required>
              <input
                id="p-sku"
                type="text"
                required
                spellCheck={false}
                value={formState.sku}
                onChange={(e) => setFormState({ ...formState, sku: e.target.value.toUpperCase() })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm uppercase"
              />
            </FormField>
            <FormField label="Barcode" htmlFor="p-barcode">
              <input
                id="p-barcode"
                type="text"
                spellCheck={false}
                value={formState.barcode}
                onChange={(e) => setFormState({ ...formState, barcode: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
            <FormField label="Category" htmlFor="p-cat" required>
              <input
                id="p-cat"
                type="text"
                required
                value={formState.category}
                onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <FormField label="Product Name" htmlFor="p-name" required>
                <input
                  id="p-name"
                  type="text"
                  required
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                  className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              </FormField>
            </div>
            <FormField label="Unit" htmlFor="p-unit" required>
              <input
                id="p-unit"
                type="text"
                required
                value={formState.unit}
                onChange={(e) => setFormState({ ...formState, unit: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
          </div>

          <FormField label="Description" htmlFor="p-desc">
            <textarea
              id="p-desc"
              rows={2}
              value={formState.description}
              onChange={(e) => setFormState({ ...formState, description: e.target.value })}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </FormField>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <FormField label="Cost Price" htmlFor="p-cost" required>
              <input
                id="p-cost"
                type="number"
                step="0.01"
                min="0"
                required
                value={formState.costPrice}
                onChange={(e) => setFormState({ ...formState, costPrice: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
            <FormField label="Selling Price" htmlFor="p-price" required>
              <input
                id="p-price"
                type="number"
                step="0.01"
                min="0"
                required
                value={formState.sellingPrice}
                onChange={(e) => setFormState({ ...formState, sellingPrice: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
            <FormField label="Reorder Point" htmlFor="p-rop">
              <input
                id="p-rop"
                type="number"
                min="0"
                value={formState.reorderPoint}
                onChange={(e) => setFormState({ ...formState, reorderPoint: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
            <FormField label="Safety Stock" htmlFor="p-safety">
              <input
                id="p-safety"
                type="number"
                min="0"
                value={formState.safetyStock}
                onChange={(e) => setFormState({ ...formState, safetyStock: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
            <FormField label="Lead Time (d)" htmlFor="p-lead">
              <input
                id="p-lead"
                type="number"
                min="0"
                value={formState.leadTimeDays}
                onChange={(e) => setFormState({ ...formState, leadTimeDays: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label="Primary Supplier" htmlFor="p-supplier">
              <select
                id="p-supplier"
                value={formState.supplierId}
                onChange={(e) => setFormState({ ...formState, supplierId: e.target.value })}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">Unassigned</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Tags (comma separated)" htmlFor="p-tags">
              <input
                id="p-tags"
                type="text"
                value={formState.tagsText}
                onChange={(e) => setFormState({ ...formState, tagsText: e.target.value })}
                placeholder="fast-mover, fragile"
                className="min-h-10 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </FormField>
          </div>

          <div className="flex flex-wrap gap-6 rounded-lg bg-slate-50 p-3 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={formState.trackBatch}
                onChange={(e) => setFormState({ ...formState, trackBatch: e.target.checked })}
                className="h-4 w-4 accent-teal-700"
              />
              <span>Require Batch / Lot tracking</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={formState.trackExpiry}
                onChange={(e) => setFormState({ ...formState, trackExpiry: e.target.checked })}
                className="h-4 w-4 accent-teal-700"
              />
              <span>Require Expiry date tracking</span>
            </label>
          </div>

          {/* Variants */}
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Product Variants (optional)</h2>
              <button
                type="button"
                onClick={() =>
                  setFormState({
                    ...formState,
                    variants: [
                      ...formState.variants,
                      {
                        sku: `${formState.sku || 'VAR'}-V${formState.variants.length + 1}`,
                        barcode: '',
                        name: '',
                        costPrice: '',
                        sellingPrice: '',
                      },
                    ],
                  })
                }
                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
              >
                + Add Variant
              </button>
            </div>
            {formState.variants.length === 0 ? (
              <p className="text-xs text-slate-500">No variants added. Product will track stock as a single SKU.</p>
            ) : (
              <div className="space-y-2">
                {formState.variants.map((v, idx) => (
                  <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-5">
                    <input
                      type="text"
                      placeholder="Variant SKU"
                      aria-label={`Variant ${idx + 1} SKU`}
                      required
                      value={v.sku}
                      onChange={(e) => {
                        const copy = [...formState.variants];
                        copy[idx].sku = e.target.value.toUpperCase();
                        setFormState({ ...formState, variants: copy });
                      }}
                      className="rounded border border-slate-300 px-2 py-1.5 text-xs uppercase"
                    />
                    <input
                      type="text"
                      placeholder="Variant Name (e.g. Blue / L)"
                      aria-label={`Variant ${idx + 1} Name`}
                      required
                      value={v.name}
                      onChange={(e) => {
                        const copy = [...formState.variants];
                        copy[idx].name = e.target.value;
                        setFormState({ ...formState, variants: copy });
                      }}
                      className="rounded border border-slate-300 px-2 py-1.5 text-xs sm:col-span-2"
                    />
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Selling Price"
                      aria-label={`Variant ${idx + 1} Price`}
                      value={v.sellingPrice}
                      onChange={(e) => {
                        const copy = [...formState.variants];
                        copy[idx].sellingPrice = e.target.value;
                        setFormState({ ...formState, variants: copy });
                      }}
                      className="rounded border border-slate-300 px-2 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setFormState({
                          ...formState,
                          variants: formState.variants.filter((_, i) => i !== idx),
                        })
                      }
                      className="rounded border border-rose-200 px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2.5 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="min-h-10 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="min-h-10 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
            >
              {busy ? 'Saving…' : editing ? 'Save Changes' : 'Create Product'}
            </button>
          </div>
        </form>
      </NativeDialog>

      {/* CSV Import Modal */}
      <NativeDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Products from CSV"
        description="Validate rows and review creates/updates before committing to the catalog."
        wide
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="csv-file-upload" className="text-sm font-medium text-slate-700">
              Upload CSV file or paste rows below:
            </label>
            <input
              id="csv-file-upload"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                file.text().then((txt) => {
                  setCsvText(txt);
                  setCsvPreview(null);
                });
              }}
              className="text-xs text-slate-600"
            />
          </div>

          <textarea
            aria-label="CSV contents"
            rows={6}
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
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              Validate &amp; Preview
            </button>
            {csvPreview && csvPreview.validCount > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmCsv}
                className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                Import {csvPreview.validCount} Valid Row(s)
              </button>
            )}
          </div>

          {csvPreview && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap gap-4 text-xs font-medium">
                <span>Total: {csvPreview.totalRows}</span>
                <span className="text-emerald-700">Create: {csvPreview.createCount}</span>
                <span className="text-teal-700">Update: {csvPreview.updateCount}</span>
                <span className="text-rose-700">Errors: {csvPreview.errorCount}</span>
              </div>
              <div className="max-h-56 overflow-auto rounded border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Row</th>
                      <th className="px-3 py-2">SKU</th>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Action</th>
                      <th className="px-3 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {csvPreview.rows.map((r) => (
                      <tr key={r.rowNumber}>
                        <td className="px-3 py-1.5">{r.rowNumber}</td>
                        <td className="px-3 py-1.5 font-mono">{r.sku}</td>
                        <td className="px-3 py-1.5">{r.name}</td>
                        <td className="px-3 py-1.5">
                          <Badge tone={r.valid ? (r.action === 'create' ? 'success' : 'info') : 'danger'}>
                            {r.action}
                          </Badge>
                        </td>
                        <td className="px-3 py-1.5 text-rose-700">{r.errors.join('; ') || 'Valid'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </NativeDialog>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={handleConfirmArchive}
        title={archiveTarget?.isArchived ? 'Restore product?' : 'Archive product?'}
        message={
          archiveTarget?.isArchived
            ? `Restore "${archiveTarget?.name}" (${archiveTarget?.sku}) to active catalog?`
            : `Archive "${archiveTarget?.name}" (${archiveTarget?.sku})? Historical stock movements remain intact, and the product can be restored later.`
        }
        confirmLabel={archiveTarget?.isArchived ? 'Restore' : 'Archive'}
        destructive={!archiveTarget?.isArchived}
        busy={busy}
      />
    </div>
  );
}

