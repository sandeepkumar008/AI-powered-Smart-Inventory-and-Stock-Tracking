import { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, RefreshCw, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { Badge, EmptyState, PageHeader } from '../components/ui/Primitives';

interface AlertItem {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'critical';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export function AlertsPage() {
  const { activeOrg, can } = useAuth();
  const { pushToast } = useToast();
  const [items, setItems] = useState<AlertItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [typeFilter, setTypeFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadAlerts = useCallback(async () => {
    if (!activeOrg) return;
    setLoading(true);
    try {
      const qs = typeFilter ? `?type=${encodeURIComponent(typeFilter)}` : '';
      const res = await apiRequest<{ items: AlertItem[]; unreadCount: number }>(`/alerts${qs}`);
      setItems(res.items);
      setUnreadCount(res.unreadCount);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Failed to load alerts',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLoading(false);
    }
  }, [activeOrg, typeFilter, pushToast]);

  useEffect(() => {
    loadAlerts();
  }, [loadAlerts]);

  const handleScan = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ scannedPairs: number }>('/alerts/evaluate', { method: 'POST' });
      pushToast({
        tone: 'success',
        title: 'Alert scan complete',
        message: `Evaluated ${res.scannedPairs} product/location balance(s).`,
      });
      await loadAlerts();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Scan failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const markRead = async (id: string) => {
    await apiRequest(`/alerts/${id}/read`, { method: 'PATCH' });
    await loadAlerts();
  };

  const markAllRead = async () => {
    await apiRequest('/alerts/read-all', { method: 'POST' });
    pushToast({ tone: 'success', title: 'All alerts marked as read' });
    await loadAlerts();
  };

  const dismissAlert = async (id: string) => {
    await apiRequest(`/alerts/${id}/dismiss`, { method: 'PATCH' });
    pushToast({ tone: 'info', title: 'Alert dismissed' });
    await loadAlerts();
  };

  return (
    <div>
      <PageHeader
        title="Notification & Alert Center"
        subtitle={`${unreadCount} unread alert(s) across low stock, expirations, anomalies, transfers, and POs`}
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'Alerts' }]}
        actions={
          <>
            {can('alerts:manage') && (
              <button
                type="button"
                disabled={busy}
                onClick={handleScan}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Run Stock &amp; Expiry Scan
              </button>
            )}
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
              >
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                Mark All Read
              </button>
            )}
          </>
        }
      />

      <search className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <label htmlFor="alert-type-filter" className="text-sm font-medium text-slate-700">
          Alert Category:
        </label>
        <select
          id="alert-type-filter"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
        >
          <option value="">All Alert Types</option>
          <option value="out_of_stock">Out of Stock</option>
          <option value="low_stock">Low Stock</option>
          <option value="expired">Expired Stock</option>
          <option value="expiring_soon">Expiring Soon</option>
          <option value="unusual_movement">Unusual Movement</option>
          <option value="purchase_order">Purchase Orders</option>
          <option value="transfer">Transfers</option>
        </select>
      </search>

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
          Loading alerts…
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6" aria-hidden="true" />}
          title="No active alerts"
          description="You're caught up. Threshold and expiry alerts will appear here automatically."
        />
      ) : (
        <ul className="space-y-3">
          {items.map((a) => (
            <li
              key={a.id}
              className={`flex flex-col justify-between gap-3 rounded-xl border p-4 sm:flex-row sm:items-center ${
                a.read ? 'border-slate-200 bg-white' : 'border-teal-300 bg-teal-50/30'
              }`}
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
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
                  {!a.read && <Badge tone="info">Unread</Badge>}
                  <span className="text-xs text-slate-500">{formatDateTime(a.createdAt)}</span>
                </div>
                <h2 className="text-sm font-bold text-slate-900">{a.title}</h2>
                <p className="text-sm text-slate-700">{a.message}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {!a.read && (
                  <button
                    type="button"
                    onClick={() => markRead(a.id)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Mark read
                  </button>
                )}
                {can('alerts:manage') && (
                  <button
                    type="button"
                    onClick={() => dismissAlert(a.id)}
                    aria-label={`Dismiss ${a.title}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Dismiss
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

