import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Boxes, DollarSign, PackageX, TrendingUp, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDateTime, formatNumber } from '../lib/format';
import { Badge, PageHeader, StatCard } from '../components/ui/Primitives';

interface DashboardData {
  kpis: {
    totalInventoryValue: number;
    totalRetailValue: number;
    totalUnitsOnHand: number;
    skuCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    openPurchaseOrders: number;
    salesRevenue: number;
    grossMargin: number;
    orderCount: number;
    inboundUnits: number;
    outboundUnits: number;
  };
  charts: {
    dailyTrend: Array<{
      date: string;
      salesRevenue: number;
      inboundUnits: number;
      outboundUnits: number;
    }>;
    stockHealth: Array<{ name: string; value: number }>;
    categoryValuation: Array<{ category: string; value: number; units: number }>;
  };
  recentActivity: Array<{
    id: string;
    sku: string;
    productName: string;
    locationName: string;
    type: string;
    quantityDelta: number;
    reason: string;
    performedByEmail: string;
    createdAt: string;
  }>;
  alerts: Array<{
    id: string;
    type: string;
    severity: 'info' | 'warning' | 'critical';
    title: string;
    message: string;
    createdAt: string;
    read: boolean;
  }>;
}

const HEALTH_COLORS = ['#059669', '#d97706', '#e11d48'];

export function DashboardPage() {
  const { activeOrg, activeLocationId } = useAuth();
  const [days, setDays] = useState(30);
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!activeOrg) return;
    apiRequest<string[]>('/products/categories').then(setCategories).catch(() => {});
  }, [activeOrg]);

  useEffect(() => {
    if (!activeOrg) return;
    let mounted = true;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams({ days: String(days) });
    if (activeLocationId) qs.set('locationId', activeLocationId);
    if (category) qs.set('category', category);

    apiRequest<DashboardData>(`/dashboard?${qs.toString()}`)
      .then((res) => {
        if (mounted) setData(res);
      })
      .catch((err) => {
        if (mounted) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeOrg, activeLocationId, days, category]);

  const currency = activeOrg?.currency || 'USD';

  return (
    <div>
      <PageHeader
        title="Operations Dashboard"
        subtitle="Real-time inventory valuation, stock health, sales velocity, and risk alerts"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Dashboard' }]}
        actions={
          <search className="flex flex-wrap items-center gap-2">
            <label htmlFor="dash-category" className="sr-only">
              Filter by category
            </label>
            <select
              id="dash-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <label htmlFor="dash-days" className="sr-only">
              Date range
            </label>
            <select
              id="dash-days"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </search>
        }
      />

      {error && (
        <div role="alert" className="mb-6 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          {error}
        </div>
      )}

      {loading || !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Primary KPI Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Inventory Valuation (Cost)"
              value={formatCurrency(data.kpis.totalInventoryValue, currency)}
              hint={`Retail value: ${formatCurrency(data.kpis.totalRetailValue, currency)}`}
              icon={<DollarSign className="h-5 w-5" aria-hidden="true" />}
            />
            <StatCard
              label="Active SKUs / Units"
              value={`${formatNumber(data.kpis.skuCount)} SKUs`}
              hint={`${formatNumber(data.kpis.totalUnitsOnHand)} total units on hand`}
              icon={<Boxes className="h-5 w-5" aria-hidden="true" />}
            />
            <StatCard
              label="Low & Out-of-Stock"
              value={`${data.kpis.lowStockCount} low · ${data.kpis.outOfStockCount} out`}
              hint={`${data.kpis.openPurchaseOrders} open purchase order(s)`}
              tone={
                data.kpis.outOfStockCount > 0
                  ? 'danger'
                  : data.kpis.lowStockCount > 0
                    ? 'warning'
                    : 'success'
              }
              icon={
                data.kpis.outOfStockCount > 0 ? (
                  <PackageX className="h-5 w-5 text-rose-600" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
                )
              }
            />
            <StatCard
              label={`Sales (${days}d)`}
              value={formatCurrency(data.kpis.salesRevenue, currency)}
              hint={`${data.kpis.orderCount} orders · Margin ${formatCurrency(data.kpis.grossMargin, currency)}`}
              tone="success"
              icon={<TrendingUp className="h-5 w-5 text-emerald-600" aria-hidden="true" />}
            />
          </div>

          {/* Movement summary strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <span className="text-slate-500">Inbound ({days}d): </span>
                <strong className="text-emerald-700 tabular-nums">+{formatNumber(data.kpis.inboundUnits)} units</strong>
              </div>
              <div>
                <span className="text-slate-500">Outbound ({days}d): </span>
                <strong className="text-slate-900 tabular-nums">-{formatNumber(data.kpis.outboundUnits)} units</strong>
              </div>
            </div>
            <Link
              to="/ai"
              className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline"
            >
              Ask AI Assistant about stock risks →
            </Link>
          </div>

          {/* Charts Row */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <figure className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
              <figcaption className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Sales Revenue &amp; Stock Flow ({days}d)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Daily revenue vs inbound &amp; outbound unit movements
                  </p>
                </div>
              </figcaption>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.charts.dailyTrend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tickFormatter={(v) => String(v).slice(5)} fontSize={12} />
                    <YAxis fontSize={12} />
                    <Tooltip />
                    <Legend />
                    <Area
                      type="monotone"
                      dataKey="salesRevenue"
                      name="Sales Revenue"
                      stroke="#0f766e"
                      fill="#ccfbf1"
                      strokeWidth={2}
                    />
                    <Area
                      type="monotone"
                      dataKey="outboundUnits"
                      name="Outbound Units"
                      stroke="#d97706"
                      fill="#fef3c7"
                      strokeWidth={2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </figure>

            <figure className="rounded-xl border border-slate-200 bg-white p-5">
              <figcaption className="mb-4">
                <h2 className="text-base font-semibold text-slate-900">SKU Stock Health</h2>
                <p className="text-xs text-slate-500">Distribution against reorder points</p>
              </figcaption>
              <div className="h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.charts.stockHealth}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={78}
                      paddingAngle={3}
                    >
                      {data.charts.stockHealth.map((entry, idx) => (
                        <Cell key={entry.name} fill={HEALTH_COLORS[idx % HEALTH_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
                {data.charts.stockHealth.map((item) => (
                  <div key={item.name} className="rounded-lg bg-slate-50 p-2">
                    <div className="font-bold text-slate-900 tabular-nums">{item.value}</div>
                    <div className="text-slate-600">{item.name}</div>
                  </div>
                ))}
              </div>
            </figure>
          </div>

          {/* Category Valuation + Recent Activity + Alerts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <figure className="rounded-xl border border-slate-200 bg-white p-5">
              <figcaption className="mb-4">
                <h2 className="text-base font-semibold text-slate-900">Inventory Value by Category</h2>
                <p className="text-xs text-slate-500">Top categories valued at average cost</p>
              </figcaption>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.charts.categoryValuation} layout="vertical" margin={{ left: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" fontSize={12} />
                    <YAxis dataKey="category" type="category" width={90} fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="value" name="Cost Valuation" fill="#0f766e" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </figure>

            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Recent Stock Movements</h2>
                <Link to="/stock" className="text-xs font-medium text-teal-700 hover:underline">
                  View ledger
                </Link>
              </div>
              {data.recentActivity.length === 0 ? (
                <p className="text-sm text-slate-500">No stock movements in this period.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {data.recentActivity.slice(0, 6).map((m) => (
                    <li key={m.id} className="flex items-start justify-between gap-2 py-2.5">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-900">
                          {m.sku} · {m.productName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {m.type.replace(/_/g, ' ')} at {m.locationName} · {formatDateTime(m.createdAt)}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-semibold tabular-nums ${
                          m.quantityDelta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Active Alerts</h2>
                <Link to="/alerts" className="text-xs font-medium text-teal-700 hover:underline">
                  Notification center
                </Link>
              </div>
              {data.alerts.length === 0 ? (
                <div className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
                  All monitored stock thresholds and expiry checks look healthy.
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {data.alerts.slice(0, 5).map((a) => (
                    <li key={a.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          tone={
                            a.severity === 'critical'
                              ? 'danger'
                              : a.severity === 'warning'
                                ? 'warning'
                                : 'info'
                          }
                        >
                          {a.type.replace(/_/g, ' ')}
                        </Badge>
                        <span className="text-[11px] text-slate-500">{formatDateTime(a.createdAt)}</span>
                      </div>
                      <p className="mt-1.5 text-xs font-semibold text-slate-900">{a.title}</p>
                      <p className="mt-0.5 text-xs text-slate-600">{a.message}</p>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
                <Truck className="h-4 w-4 text-slate-400" aria-hidden="true" />
                <Link to="/purchasing" className="text-xs font-medium text-teal-700 hover:underline">
                  Review reorder suggestions &amp; open POs →
                </Link>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

