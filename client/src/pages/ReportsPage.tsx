import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, Info } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest, downloadCsv } from '../lib/api';
import { DataTable, type DataColumn } from '../components/ui/DataTable';
import { EmptyState, PageHeader, StatCard } from '../components/ui/Primitives';

interface ReportResponse {
  reportType: string;
  title: string;
  definition: string;
  summary: Record<string, number>;
  rows: Array<Record<string, unknown>>;
}

const REPORT_TABS = [
  { id: 'valuation', label: 'Inventory Valuation' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'expiry', label: 'Expiry & Batches' },
  { id: 'movements', label: 'Stock Movements' },
  { id: 'sales', label: 'Sales & Margin' },
  { id: 'purchases', label: 'Purchases' },
  { id: 'suppliers', label: 'Suppliers' },
];

export function ReportsPage() {
  const { activeOrg, activeLocationId, can } = useAuth();
  const { pushToast } = useToast();

  const [reportType, setReportType] = useState('valuation');
  const [category, setCategory] = useState('');
  const [supplierId, setSupplierId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [data, setData] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!activeOrg) return;
    apiRequest<string[]>('/products/categories').then(setCategories).catch(() => {});
    if (can('suppliers:read')) {
      apiRequest<Array<{ id: string; name: string }>>('/suppliers').then(setSuppliers).catch(() => {});
    }
  }, [activeOrg, can]);

  const buildQuery = useCallback(() => {
    const qs = new URLSearchParams();
    if (activeLocationId) qs.set('locationId', activeLocationId);
    if (category) qs.set('category', category);
    if (supplierId) qs.set('supplierId', supplierId);
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);
    return qs.toString();
  }, [activeLocationId, category, supplierId, startDate, endDate]);

  const loadReport = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = buildQuery();
      const res = await apiRequest<ReportResponse>(`/reports/${reportType}${qs ? `?${qs}` : ''}`);
      setData(res);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to run report',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, reportType, buildQuery, pushToast]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const columns: DataColumn<Record<string, unknown>>[] = useMemo(() => {
    if (!data || data.rows.length === 0) return [];
    const keys = Object.keys(data.rows[0]);
    return keys.map((k, idx) => ({
      key: k,
      header: k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()),
      rowHeader: idx === 0,
      sortable: true,
      sortValue: (row) => {
        const val = row[k];
        return typeof val === 'number' ? val : String(val ?? '');
      },
      align: typeof data.rows[0][k] === 'number' ? 'right' : 'left',
      render: (row) => String(row[k] ?? '—'),
    }));
  }, [data]);

  const handleExport = () => {
    const qs = buildQuery();
    downloadCsv(`/reports/${reportType}/export${qs ? `?${qs}` : ''}`, `smart-inventory-${reportType}.csv`);
  };

  return (
    <div>
      <PageHeader
        title="Operational Reports"
        subtitle="Audit-ready inventory, purchasing, sales, expiry, and supplier analytics with CSV export"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Reports' }]}
        actions={
          can('reports:export') && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              Export CSV
            </button>
          )
        }
      />

      <div role="tablist" aria-label="Report types" className="mb-5 flex flex-wrap gap-2">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={reportType === t.id}
            onClick={() => setReportType(t.id)}
            className={`min-h-9 rounded-lg px-3.5 py-1.5 text-sm font-medium ${
              reportType === t.id
                ? 'bg-teal-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Filters */}
      <search className="mb-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label htmlFor="rep-cat" className="mb-1 block text-xs font-medium text-slate-600">
            Category
          </label>
          <select
            id="rep-cat"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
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
          <label htmlFor="rep-sup" className="mb-1 block text-xs font-medium text-slate-600">
            Supplier
          </label>
          <select
            id="rep-sup"
            value={supplierId}
            onChange={(e) => setSupplierId(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm"
          >
            <option value="">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="rep-start" className="mb-1 block text-xs font-medium text-slate-600">
            Start Date
          </label>
          <input
            id="rep-start"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>

        <div>
          <label htmlFor="rep-end" className="mb-1 block text-xs font-medium text-slate-600">
            End Date
          </label>
          <input
            id="rep-end"
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
      </search>

      {data && (
        <div className="space-y-5">
          {/* Report definition */}
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-100/70 p-4 text-sm text-slate-700">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
            <div>
              <strong className="text-slate-900">{data.title}:</strong> {data.definition}
            </div>
          </div>

          {/* Summary KPI strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(data.summary).map(([key, val]) => (
              <StatCard
                key={key}
                label={key.replace(/([A-Z])/g, ' $1')}
                value={typeof val === 'number' ? val.toLocaleString('en-US') : String(val)}
              />
            ))}
          </div>

          <DataTable
            caption={data.title}
            columns={columns}
            rows={data.rows}
            rowKey={(_row, idx = Math.random()) => String(idx) + JSON.stringify(_row).slice(0, 40)}
            loading={loading}
            emptyState={
              <EmptyState
                icon={<BarChart3 className="h-6 w-6" aria-hidden="true" />}
                title="No rows for selected filters"
                description="Try clearing the category, supplier, or date filters to inspect all organization records."
              />
            }
          />
        </div>
      )}
    </div>
  );
}

