import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertTriangle, Check, Edit3, RefreshCw, Search, ShieldAlert, Sparkles, X } from 'lucide-react';
import type { AIStatusDTO } from '@smart-inventory/shared';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import { DataTable, type DataColumn } from '../components/ui/DataTable';
import { NativeDialog } from '../components/ui/NativeDialog';
import { Badge, EmptyState, FormField, PageHeader } from '../components/ui/Primitives';

interface AssistantAnswer {
  answer: string;
  dataSufficiency: string;
  usedLLM: boolean;
  dateRange: { start: string; end: string };
  filtersUsed: { locationId: string | null; locationName: string; days: number };
  groundedData: Array<Record<string, unknown>>;
  disclaimer: string;
}

interface NlSearchResult {
  target: string;
  filters: Record<string, unknown>;
  humanSummary: string;
  usedLLM: boolean;
  blocked: boolean;
}

interface ForecastResponse {
  forecast: {
    id?: string;
    method: string;
    dataSufficiency: string;
    predictedDemand: number;
    averageDailyDemand: number;
    confidenceLow: number;
    confidenceHigh: number;
    horizonDays: number;
    lookbackDays: number;
    explanation: string;
    advisoryNotice: string;
    dailyForecasts: Array<{ date: string; predictedQty: number; lowQty: number; highQty: number }>;
  };
  historicalSeries: Array<{ date: string; actualQty: number }>;
}

interface RecommendationRow {
  id: string;
  type: 'reorder' | 'anomaly' | 'insight';
  title: string;
  summary: string;
  recommendedQuantity?: number;
  recommendedTiming?: string;
  urgency?: string;
  confidence: string;
  method: string;
  status: 'pending' | 'accepted' | 'edited' | 'rejected';
  calculationInputs: Record<string, unknown>;
}

interface AnomalyRow {
  id: string;
  sku: string;
  productName: string;
  anomalyType: string;
  severity: 'critical' | 'warning';
  confidence: string;
  title: string;
  explanation: string;
  evidence: {
    observedValue: number;
    baselineMean: number;
    zScore: number | null;
    windowDays: number;
  };
}

interface InsightResponse {
  methodology: { windowDays: number; thresholds: Record<string, number> };
  counts: {
    fast_moving: number;
    slow_moving: number;
    dead_stock: number;
    seasonal: number;
    lowConfidence: number;
  };
  items: Array<{
    productId: string;
    sku: string;
    name: string;
    category: string;
    classification: 'fast_moving' | 'slow_moving' | 'dead_stock' | 'seasonal';
    confidence: 'high' | 'moderate' | 'low';
    onHand: number;
    stockValue: number;
    outboundUnits90d: number;
    avgDailySales: number;
    daysOfSupply: number | null;
    reason: string;
  }>;
}

const SAMPLE_QUESTIONS = [
  'Which items may run out this month?',
  'What is our inventory valuation by category?',
  'Any unusual stock shrinkage or demand spikes lately?',
  'Which items are slow-moving or dead stock?',
];

export function AIPage() {
  const { activeOrg, activeLocationId, locations, can } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<'assistant' | 'forecast' | 'reorder' | 'insights' | 'anomalies'>('assistant');
  const [aiStatus, setAiStatus] = useState<AIStatusDTO | null>(null);
  const [products, setProducts] = useState<Array<{ id: string; sku: string; name: string }>>([]);

  // Assistant state
  const [question, setQuestion] = useState('Which items may run out this month?');
  const [assistantDays, setAssistantDays] = useState(30);
  const [assistantRes, setAssistantRes] = useState<AssistantAnswer | null>(null);
  const [asking, setAsking] = useState(false);

  // NL search preview state
  const [nlPhrase, setNlPhrase] = useState('low stock electronics under $100');
  const [nlPreview, setNlPreview] = useState<NlSearchResult | null>(null);

  // Forecast state
  const [forecastProdId, setForecastProdId] = useState('');
  const [forecastHorizon, setForecastHorizon] = useState(30);
  const [forecastData, setForecastData] = useState<ForecastResponse | null>(null);
  const [forecastBusy, setForecastBusy] = useState(false);

  // Recommendations, anomalies, insights
  const [recommendations, setRecommendations] = useState<RecommendationRow[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyRow[]>([]);
  const [insights, setInsights] = useState<InsightResponse | null>(null);

  // Edit/Approve dialog
  const [editRec, setEditRec] = useState<RecommendationRow | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editLocId, setEditLocId] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const loadMetaAndLists = useCallback(async () => {
    if (!activeOrg) return;
    try {
      const [status, prods, recs, anoms, ins] = await Promise.all([
        apiRequest<AIStatusDTO>('/ai/status'),
        apiRequest<{ items: Array<{ id: string; sku: string; name: string }> }>('/products?limit=100'),
        apiRequest<RecommendationRow[]>('/ai/recommendations?type=reorder'),
        apiRequest<AnomalyRow[]>('/ai/anomalies'),
        apiRequest<InsightResponse>(
          `/ai/insights${activeLocationId ? `?locationId=${activeLocationId}` : ''}`
        ),
      ]);
      setAiStatus(status);
      setProducts(prods.items);
      if (prods.items[0] && !forecastProdId) setForecastProdId(prods.items[0].id);
      setRecommendations(recs);
      setAnomalies(anoms);
      setInsights(ins);
    } catch {
      // Handle quietly on first load
    }
  }, [activeOrg, activeLocationId, forecastProdId]);

  useEffect(() => {
    loadMetaAndLists();
  }, [loadMetaAndLists]);

  const handleAskAssistant = async (e?: React.FormEvent, customQ?: string) => {
    e?.preventDefault();
    const q = customQ ?? question;
    if (!q.trim()) return;
    setAsking(true);
    try {
      const res = await apiRequest<AssistantAnswer>('/ai/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          locationId: activeLocationId || null,
          days: assistantDays,
        }),
      });
      setAssistantRes(res);
      apiRequest<AIStatusDTO>('/ai/status').then(setAiStatus).catch(() => {});
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Assistant request failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setAsking(false);
    }
  };

  const handleNlSearchPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<NlSearchResult>('/ai/nl-search', {
        method: 'POST',
        body: JSON.stringify({ query: nlPhrase, target: 'products' }),
      });
      setNlPreview(res);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Search interpretation failed',
        message: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleRunForecast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forecastProdId) return;
    setForecastBusy(true);
    try {
      const res = await apiRequest<ForecastResponse>('/ai/forecast', {
        method: 'POST',
        body: JSON.stringify({
          productId: forecastProdId,
          locationId: activeLocationId || null,
          horizonDays: forecastHorizon,
          lookbackDays: 90,
        }),
      });
      setForecastData(res);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Forecast failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setForecastBusy(false);
    }
  };

  const handleRefreshRecommendations = async () => {
    setBusy(true);
    try {
      await apiRequest('/ai/recommendations/refresh', {
        method: 'POST',
        body: JSON.stringify({ locationId: activeLocationId || null }),
      });
      pushToast({ tone: 'success', title: 'Reorder & anomaly analysis refreshed' });
      await loadMetaAndLists();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Refresh failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const submitDecision = async (
    recId: string,
    decision: 'accepted' | 'edited' | 'rejected',
    opts?: { editedQuantity?: number; locationId?: string; notes?: string }
  ) => {
    setBusy(true);
    try {
      const res = await apiRequest<{ draftPO?: { poNumber: string } | null }>(
        `/ai/recommendations/${recId}/decide`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            ...opts,
          }),
        }
      );
      pushToast({
        tone: 'success',
        title: `Recommendation ${decision}`,
        message: res.draftPO ? `Created Draft PO ${res.draftPO.poNumber} for review.` : undefined,
      });
      setEditRec(null);
      await loadMetaAndLists();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Decision failed',
        message: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusy(false);
    }
  };

  const insightCols: DataColumn<InsightResponse['items'][number]>[] = [
    {
      key: 'sku',
      header: 'SKU & Product',
      rowHeader: true,
      sortable: true,
      sortValue: (r) => r.sku,
      render: (r) => (
        <div>
          <div className="font-semibold text-slate-900">{r.name}</div>
          <div className="font-mono text-xs text-slate-500">{r.sku} · {r.category}</div>
        </div>
      ),
    },
    {
      key: 'classification',
      header: 'Segment',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            tone={
              r.classification === 'fast_moving'
                ? 'success'
                : r.classification === 'dead_stock'
                  ? 'danger'
                  : r.classification === 'seasonal'
                    ? 'info'
                    : 'warning'
            }
          >
            {r.classification.replace(/_/g, ' ')}
          </Badge>
          {r.confidence === 'low' && <Badge tone="neutral">Low confidence</Badge>}
        </div>
      ),
    },
    {
      key: 'outbound',
      header: '90d Outbound',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.outboundUnits90d,
      render: (r) => r.outboundUnits90d,
    },
    {
      key: 'onHand',
      header: 'On Hand',
      align: 'right',
      sortable: true,
      sortValue: (r) => r.onHand,
      render: (r) => r.onHand,
    },
    {
      key: 'reason',
      header: 'Explanation',
      render: (r) => <span className="text-xs text-slate-600">{r.reason}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title="AI Operations & Forecasting"
        subtitle="Explainable demand forecasts, grounded natural-language Q&A, reorder approvals, and anomaly detection"
        breadcrumbs={[{ label: activeOrg?.name || 'Organization' }, { label: 'AI Assistant' }]}
      />

      {/* AI Provider & Usage Safeguard Status Banner */}
      {aiStatus && (
        <div
          className={`mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm ${
            aiStatus.configured
              ? 'border-teal-200 bg-teal-50/70 text-teal-950'
              : 'border-amber-200 bg-amber-50/70 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              {aiStatus.configured ? (
                <>
                  <strong>External LLM Connected ({aiStatus.provider} · {aiStatus.model}):</strong>{' '}
                  Natural-language summaries use server-side API calls; numeric forecasts remain computed deterministically.
                </>
              ) : (
                <>
                  <strong>Statistical &amp; Rule-Based Mode (No External LLM Key Configured):</strong>{' '}
                  External LLM narration is unavailable, while deterministic forecasting, reorder math, anomaly detection, and grounded inventory Q&amp;A remain 100% operational.
                </>
              )}
            </div>
          </div>
          <div className="text-xs font-semibold tabular-nums">
            Daily Org AI Quota: {aiStatus.usedToday} / {aiStatus.dailyLimit}
          </div>
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" aria-label="AI Capabilities" className="mb-6 flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'assistant', label: 'Inventory Assistant & NL Search' },
          { id: 'forecast', label: 'Demand Forecasting' },
          { id: 'reorder', label: `Reorder Approvals (${recommendations.filter((r) => r.status === 'pending').length})` },
          { id: 'insights', label: 'Velocity Insights' },
          { id: 'anomalies', label: `Anomalies (${anomalies.length})` },
        ].map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`min-h-10 rounded-lg px-3.5 py-2 text-sm font-medium ${
              tab === t.id
                ? 'bg-teal-700 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Assistant & NL Search */}
      {tab === 'assistant' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-5 lg:col-span-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-base font-bold text-slate-900">Ask Smart Inventory Assistant</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Answers strictly from your organization’s authorized data and displays date ranges, filters, and grounded rows.
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                {SAMPLE_QUESTIONS.map((sq) => (
                  <button
                    key={sq}
                    type="button"
                    onClick={() => {
                      setQuestion(sq);
                      handleAskAssistant(undefined, sq);
                    }}
                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:border-teal-500 hover:bg-teal-50"
                  >
                    {sq}
                  </button>
                ))}
              </div>

              <form onSubmit={(e) => handleAskAssistant(e)} className="mt-4 flex flex-col gap-3 sm:flex-row">
                <label htmlFor="ai-question" className="sr-only">
                  Ask a question about your inventory
                </label>
                <input
                  id="ai-question"
                  type="text"
                  required
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  className="min-h-11 flex-1 rounded-lg border border-slate-300 px-3.5 text-sm"
                  placeholder="Ask e.g. Which items may run out this month?"
                />
                <select
                  aria-label="Lookback days"
                  value={assistantDays}
                  onChange={(e) => setAssistantDays(Number(e.target.value))}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value={30}>30d window</option>
                  <option value={60}>60d window</option>
                  <option value={90}>90d window</option>
                </select>
                <button
                  type="submit"
                  disabled={asking}
                  className="min-h-11 rounded-lg bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                >
                  {asking ? 'Analyzing…' : 'Ask'}
                </button>
              </form>

              {assistantRes && (
                <div className="mt-5 space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                    <Badge tone="info">
                      Window: {assistantRes.dateRange.start} → {assistantRes.dateRange.end}
                    </Badge>
                    <Badge tone="neutral">Scope: {assistantRes.filtersUsed.locationName}</Badge>
                    <Badge tone="neutral">Data: {assistantRes.dataSufficiency}</Badge>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-900">{assistantRes.answer}</p>
                  {assistantRes.groundedData.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b bg-slate-50 text-slate-600">
                          <tr>
                            {Object.keys(assistantRes.groundedData[0]).map((k) => (
                              <th key={k} className="px-3 py-2">
                                {k}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {assistantRes.groundedData.map((row, idx) => (
                            <tr key={idx}>
                              {Object.values(row).map((val, cidx) => (
                                <td key={cidx} className="px-3 py-2 tabular-nums">
                                  {String(val ?? '—')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="text-[11px] text-slate-500">{assistantRes.disclaimer}</p>
                </div>
              )}
            </section>
          </div>

          {/* Natural-Language Search Filter Helper */}
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="text-base font-bold text-slate-900">Natural-Language Filter Helper</h2>
            <p className="mt-1 text-xs text-slate-600">
              Translates plain English into validated, schema-checked filters you preview before applying.
            </p>
            <form onSubmit={handleNlSearchPreview} className="mt-4 space-y-3">
              <FormField label="Describe what to find" htmlFor="nl-query">
                <input
                  id="nl-query"
                  type="text"
                  value={nlPhrase}
                  onChange={(e) => setNlPhrase(e.target.value)}
                  placeholder="e.g., low stock electronics under $50"
                  className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
                />
              </FormField>
              <button
                type="submit"
                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium hover:bg-slate-50"
              >
                <Search className="h-4 w-4" aria-hidden="true" />
                Preview Validated Filters
              </button>
            </form>

            {nlPreview && (
              <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="font-semibold text-slate-900">{nlPreview.humanSummary}</div>
                <pre className="overflow-x-auto rounded bg-white p-2 text-[11px] text-slate-700">
                  {JSON.stringify(nlPreview.filters, null, 2)}
                </pre>
                {!nlPreview.blocked && (
                  <button
                    type="button"
                    onClick={() => navigate('/products')}
                    className="w-full rounded-lg bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    Open Product Catalog
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Demand Forecasting */}
      {tab === 'forecast' && (
        <div className="space-y-6">
          <form
            onSubmit={handleRunForecast}
            className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="min-w-60 flex-1">
              <FormField label="Select Product" htmlFor="fc-prod">
                <select
                  id="fc-prod"
                  value={forecastProdId}
                  onChange={(e) => setForecastProdId(e.target.value)}
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </select>
              </FormField>
            </div>
            <div>
              <FormField label="Horizon" htmlFor="fc-horizon">
                <select
                  id="fc-horizon"
                  value={forecastHorizon}
                  onChange={(e) => setForecastHorizon(Number(e.target.value))}
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value={14}>14 Days</option>
                  <option value={30}>30 Days</option>
                  <option value={60}>60 Days</option>
                </select>
              </FormField>
            </div>
            <button
              type="submit"
              disabled={forecastBusy}
              className="min-h-10 rounded-lg bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800"
            >
              {forecastBusy ? 'Forecasting…' : 'Generate Forecast'}
            </button>
          </form>

          {forecastData && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {forecastData.forecast.horizonDays}-Day Demand Projection:{' '}
                    {forecastData.forecast.predictedDemand} units
                  </h2>
                  <p className="text-xs text-slate-500">
                    Method: {forecastData.forecast.method} · Confidence Range:{' '}
                    {forecastData.forecast.confidenceLow} – {forecastData.forecast.confidenceHigh} units
                  </p>
                </div>
                <Badge
                  tone={
                    forecastData.forecast.dataSufficiency === 'high'
                      ? 'success'
                      : forecastData.forecast.dataSufficiency === 'moderate'
                        ? 'info'
                        : 'warning'
                  }
                >
                  Data Sufficiency: {forecastData.forecast.dataSufficiency}
                </Badge>
              </div>

              <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
                {forecastData.forecast.explanation}
              </p>

              <figure>
                <figcaption className="mb-2 text-xs font-medium text-slate-600">
                  Daily Predicted Demand with Confidence Band (Low–High)
                </figcaption>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={forecastData.forecast.dailyForecasts}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tickFormatter={(v) => String(v).slice(5)} fontSize={12} />
                      <YAxis fontSize={12} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="highQty"
                        name="Upper Confidence"
                        stroke="#94a3b8"
                        fill="#e2e8f0"
                      />
                      <Area
                        type="monotone"
                        dataKey="predictedQty"
                        name="Predicted Demand"
                        stroke="#0f766e"
                        fill="#99f6e4"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="lowQty"
                        name="Lower Confidence"
                        stroke="#64748b"
                        fill="#ffffff"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </figure>

              <p className="text-xs font-medium text-amber-800">
                Advisory Notice: {forecastData.forecast.advisoryNotice}
              </p>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Reorder Recommendations with Human-in-the-loop Confirmation */}
      {tab === 'reorder' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              AI recommendations never submit orders automatically. Accepting or editing creates a{' '}
              <strong>Draft Purchase Order</strong> for human review.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={handleRefreshRecommendations}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Recalculate Recommendations
            </button>
          </div>

          {recommendations.length === 0 ? (
            <EmptyState
              title="No reorder recommendations"
              description="Click Recalculate Recommendations to evaluate current stock levels against lead times."
            />
          ) : (
            <div className="space-y-3">
              {recommendations.map((rec) => (
                <div
                  key={rec.id}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={
                          rec.urgency === 'immediate'
                            ? 'danger'
                            : rec.urgency === 'soon'
                              ? 'warning'
                              : 'info'
                        }
                      >
                        {rec.urgency || 'watch'}
                      </Badge>
                      <Badge
                        tone={
                          rec.status === 'accepted' || rec.status === 'edited'
                            ? 'success'
                            : rec.status === 'rejected'
                              ? 'danger'
                              : 'neutral'
                        }
                      >
                        {rec.status}
                      </Badge>
                      <span className="text-xs text-slate-500">Confidence: {rec.confidence}</span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900">{rec.title}</h3>
                    <p className="text-xs text-slate-600">{rec.summary}</p>
                    {rec.recommendedTiming && (
                      <p className="text-xs font-medium text-teal-800">{rec.recommendedTiming}</p>
                    )}
                  </div>

                  {rec.status === 'pending' && can('ai:decide') && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => submitDecision(rec.id, 'accepted')}
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Accept (Draft PO)
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setEditRec(rec);
                          setEditQty(String(rec.recommendedQuantity || 10));
                          setEditLocId(activeLocationId || locations[0]?.id || '');
                          setEditNotes('');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Edit Qty
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          submitDecision(rec.id, 'rejected', { notes: 'Dismissed by operator' })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Inventory Insights */}
      {tab === 'insights' && insights && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
            <strong>Window &amp; Thresholds ({insights.methodology.windowDays} days):</strong>{' '}
            Fast-moving ≥ {insights.methodology.thresholds.fastMovingMinUnits90d} units; Slow-moving &gt;{' '}
            {insights.methodology.thresholds.slowMovingMaxDaysOfCover} days of supply; Dead stock = 0 outbound in{' '}
            {insights.methodology.windowDays}d; Seasonal = CV ≥{' '}
            {insights.methodology.thresholds.seasonalMinCoeffOfVariation} across ≥{' '}
            {insights.methodology.thresholds.seasonalMinActiveDays} active days.
          </div>

          <DataTable
            caption="SKU velocity and seasonality classification"
            columns={insightCols}
            rows={insights.items}
            rowKey={(r) => r.productId}
            emptyState={
              <EmptyState
                title="Insufficient sales history"
                description="Record stock movements or sales to classify fast, slow, dead, and seasonal items."
              />
            }
          />
        </div>
      )}

      {/* TAB 5: Anomaly Detection */}
      {tab === 'anomalies' && (
        <div className="space-y-3">
          {anomalies.length === 0 ? (
            <EmptyState
              icon={<ShieldAlert className="h-6 w-6" aria-hidden="true" />}
              title="No statistical anomalies detected"
              description="Recent stock adjustments, shrinkage ratios, and sales velocity remain within historical baselines."
            />
          ) : (
            anomalies.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <AlertTriangle
                      className={`h-4 w-4 ${a.severity === 'critical' ? 'text-rose-600' : 'text-amber-600'}`}
                      aria-hidden="true"
                    />
                    <Badge tone={a.severity === 'critical' ? 'danger' : 'warning'}>{a.severity}</Badge>
                    <span className="font-mono text-xs text-slate-500">{a.sku}</span>
                    <span className="text-xs text-slate-500">Confidence: {a.confidence}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{a.title}</h3>
                  <p className="text-xs text-slate-700">{a.explanation}</p>
                  <p className="text-[11px] text-slate-500">
                    Observed: {a.evidence.observedValue} · Baseline mean: {a.evidence.baselineMean}/day
                    {a.evidence.zScore !== null ? ` · Z-score: ${a.evidence.zScore}` : ''}
                  </p>
                </div>
                {can('ai:decide') && (
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => navigate('/stock')}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium hover:bg-slate-50"
                    >
                      Investigate Ledger
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        submitDecision(a.id, 'rejected', { notes: 'Dismissed after review' })
                      }
                      className="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* Edit Reorder Quantity Dialog */}
      <NativeDialog
        open={Boolean(editRec)}
        onClose={() => setEditRec(null)}
        title="Review & Create Draft Purchase Order"
      >
        {editRec && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitDecision(editRec.id, 'edited', {
                editedQuantity: Number(editQty),
                locationId: editLocId || undefined,
                notes: editNotes,
              });
            }}
            className="space-y-4"
          >
            <p className="text-sm text-slate-700">{editRec.title}</p>
            <FormField label="Order Quantity" htmlFor="edit-rec-qty" required>
              <input
                id="edit-rec-qty"
                type="number"
                min="1"
                required
                value={editQty}
                onChange={(e) => setEditQty(e.target.value)}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <FormField label="Receiving Location" htmlFor="edit-rec-loc">
              <select
                id="edit-rec-loc"
                value={editLocId}
                onChange={(e) => setEditLocId(e.target.value)}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.code})
                  </option>
                ))}
              </select>
            </FormField>
            <FormField label="Decision Notes" htmlFor="edit-rec-notes">
              <input
                id="edit-rec-notes"
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm"
              />
            </FormField>
            <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setEditRec(null)}
                className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="min-h-10 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800"
              >
                {busy ? 'Creating Draft…' : 'Create Draft PO'}
              </button>
            </div>
          </form>
        )}
      </NativeDialog>
    </div>
  );
}

