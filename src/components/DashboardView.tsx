import { useEffect, useState } from 'react';
import { ArrowRight, AlertTriangle, Megaphone } from 'lucide-react';
import { apiFetch, formatMoney, formatQty } from '../lib/api';
import { translate, type LangCode } from '../lib/i18n';
import { loadOfflineSnapshot, saveOfflineSnapshot } from '../lib/pwa';

interface DashboardData {
  customerCount: number;
  stock: {
    block: { hasMovements: boolean; balance: number };
    kg: { hasMovements: boolean; balance: number };
  };
  pattis: { total_pattis: number; occupied_pattis: number; total_stored_patti_qty: number };
  todayPattiMovements: { received_today: number; delivered_today: number };
  monthlyRent: number;
  pendingRent: number;
  dailySales: { total: number; cash: number; credit: number };
  monthlyProductionQty: number;
  dailyExpenses: number;
  monthlyNetProfit: number;
  totalReceivables: number;
  totalPayables: number;
  cashbook: { receipts: number; payments: number; netBalance: number };
  attendanceToday: {
    date: string;
    totalActive: number;
    present: number;
    late: number;
    absent: number;
    pending: number;
  };
  alerts: Array<{ severity: 'warning' | 'danger' | 'info'; message: string }>;
  announcements: Array<{ id: number; title: string; message: string; severity: string; created_at: string }>;
  recentAudit: Array<{
    id: number;
    actor_username: string;
    action: string;
    entity_type: string;
    summary: string;
    created_at: string;
  }>;
}

interface DashboardViewProps {
  businessId: number | null;
  moduleScope: string;
  lang: LangCode;
  onNavigate: (tab: string) => void;
}

export default function DashboardView({
  businessId,
  moduleScope,
  lang,
  onNavigate,
}: DashboardViewProps) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<DashboardData>('/api/dashboard')
      .then((res) => {
        if (!active) return;
        setData(res);
        setCachedAt(null);
        saveOfflineSnapshot(businessId, 'dashboard', res);
      })
      .catch((err) => {
        if (!active) return;
        const cached = loadOfflineSnapshot<DashboardData>(businessId, 'dashboard');
        if (cached) {
          setData(cached.data);
          setCachedAt(cached.savedAt);
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load dashboard');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [businessId]);

  const showColdStore = moduleScope !== 'Ice Factory Only';
  const showIceFactory = moduleScope !== 'Cold Store Only';

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 rounded-xl text-sm">
        {error || 'Unable to load dashboard.'}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {cachedAt && (
        <div className="px-4 py-2 text-xs bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 rounded-lg">
          Showing cached offline snapshot (last synced: {new Date(cachedAt).toLocaleString()})
        </div>
      )}

      {data.announcements.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {data.announcements.map((a) => (
            <div key={a.id} className="px-5 py-3 flex items-start gap-3 text-sm">
              <Megaphone className="w-4 h-4 text-sky-700 dark:text-sky-400 mt-0.5 shrink-0" />
              <div>
                <span className="font-semibold text-slate-900 dark:text-white">{a.title}</span>
                <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
                <span className="text-slate-600 dark:text-slate-300">{a.message}</span>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Row 1: Financial & Cash KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {translate(lang, 'customerReceivables')}
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatMoney(data.totalReceivables)}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-sky-700 dark:text-sky-400 cursor-pointer"
          >
            <span>{data.customerCount} Customers</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {translate(lang, 'supplierPayables')}
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatMoney(data.totalPayables)}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('suppliers')}
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-sky-700 dark:text-sky-400 cursor-pointer"
          >
            <span>Manage Payables</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {translate(lang, 'cashbookBalance')}
          </div>
          <div className="mt-1.5 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatMoney(data.cashbook.netBalance)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            In {formatMoney(data.cashbook.receipts)} · Out {formatMoney(data.cashbook.payments)}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {translate(lang, 'monthlyNetProfit')}
          </div>
          <div
            className={`mt-1.5 text-2xl font-semibold tabular-nums ${
              data.monthlyNetProfit >= 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {formatMoney(data.monthlyNetProfit)}
          </div>
          <div className="mt-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {translate(lang, 'dailyExpenses')}: {formatMoney(data.dailyExpenses)}
          </div>
        </div>
      </div>

      {/* Row 2: Cold Store + Ice Factory + HR Attendance */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {showColdStore && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Cold Storage Operations
              </div>
              <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">
                Patti &amp; Rent Summary
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {translate(lang, 'occupiedPattis')}
                  </div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {data.pattis.occupied_pattis} / {data.pattis.total_pattis}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {formatQty(data.pattis.total_stored_patti_qty)} qty stored
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {translate(lang, 'todayPattiActivity')}
                  </div>
                  <div className="mt-1 text-sm font-medium tabular-nums">
                    +{formatQty(data.todayPattiMovements.received_today)} Rcv · -
                    {formatQty(data.todayPattiMovements.delivered_today)} Del
                  </div>
                  <div className="text-xs text-amber-700 dark:text-amber-400 mt-1 tabular-nums">
                    {translate(lang, 'pendingRent')}: {formatMoney(data.pendingRent)}
                  </div>
                </div>
              </div>
              <div className="mt-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {translate(lang, 'monthlyRent')}: {formatMoney(data.monthlyRent)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('cold_store')}
              className="self-start px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              Open Cold Store
            </button>
          </section>
        )}

        {showIceFactory && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Ice Factory Operations
              </div>
              <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-white">
                Production, Stock &amp; Daily Sales
              </h2>
              <div className="mt-4 grid grid-cols-2 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">Stock On Hand</div>
                  <div className="mt-1 text-base font-semibold tabular-nums">
                    {formatQty(data.stock.block.balance)} blocks
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    {formatQty(data.stock.kg.balance)} kg
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {translate(lang, 'dailyIceSales')}
                  </div>
                  <div className="mt-1 text-base font-semibold tabular-nums">
                    {formatMoney(data.dailySales.total)}
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums">
                    Cash {formatMoney(data.dailySales.cash)} · Credit {formatMoney(data.dailySales.credit)}
                  </div>
                </div>
              </div>
              <div className="mt-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {translate(lang, 'monthlyProduction')}: {formatQty(data.monthlyProductionQty)} units
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('ice_factory')}
              className="self-start px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              Open Ice Factory
            </button>
          </section>
        )}

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {translate(lang, 'attendanceToday')} ({data.attendanceToday.date})
            </div>
            <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
              {data.attendanceToday.present + data.attendanceToday.late} / {data.attendanceToday.totalActive} Present
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-3 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs tabular-nums">
              <div>
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  {data.attendanceToday.present}
                </span>{' '}
                Present
              </div>
              <div>
                <span className="text-amber-700 dark:text-amber-400 font-semibold">
                  {data.attendanceToday.late}
                </span>{' '}
                Late Today
              </div>
              <div>
                <span className="text-red-700 dark:text-red-400 font-semibold">
                  {data.attendanceToday.absent}
                </span>{' '}
                Absent Today
              </div>
              <div>
                <span className="text-slate-600 dark:text-slate-300 font-semibold">
                  {data.attendanceToday.pending}
                </span>{' '}
                Pending
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('hr')}
            className="self-start px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
          >
            Open HR &amp; Attendance
          </button>
        </section>
      </div>

      {data.alerts.length > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>{translate(lang, 'importantAlerts')}</span>
          </h3>
          <ul className="space-y-1.5 text-sm">
            {data.alerts.map((al, i) => (
              <li
                key={i}
                className={
                  al.severity === 'danger'
                    ? 'text-red-700 dark:text-red-400'
                    : al.severity === 'warning'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-700 dark:text-slate-300'
                }
              >
                • {al.message}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Recent Operational Activity
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('accounting')}
            className="text-xs font-medium text-sky-700 dark:text-sky-400 cursor-pointer"
          >
            Open Accounting Ledgers
          </button>
        </div>

        {data.recentAudit.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No operational entries recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Module</th>
                  <th className="py-2.5 px-4">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {data.recentAudit.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {row.created_at}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                      {row.entity_type} · {row.action}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{row.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
