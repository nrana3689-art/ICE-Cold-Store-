import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Download, Plus, Wallet, X, ClipboardList, Printer, WifiOff } from 'lucide-react';
import {
  apiFetch,
  downloadAuthenticatedCsv,
  formatMoney,
  todayDate,
} from '../lib/api';
import { enqueueOfflineTx, useOnlineStatus } from '../lib/pwa';
import PrintModal from './PrintModal';

interface ExpenseRow {
  id: number;
  expense_date: string;
  category: string;
  description: string;
  amount: number;
  payment_method: string;
  payment_status: 'paid' | 'unpaid';
}

interface CashbookRow {
  id: number;
  entry_date: string;
  entry_type: 'receipt' | 'payment';
  category: string;
  description: string;
  amount: number;
  reference_type: string;
  running_balance: number;
}

interface ReportSummaryResponse {
  startDate: string;
  endDate: string;
  notice: string;
  summary: {
    iceSalesBilled: number;
    iceReceiptsCollected: number;
    rentCharged: number;
    rentCollected: number;
    totalExpenses: number;
    paidExpenses: number;
    totalPurchases: number;
    supplierCashPaid: number;
    payrollPaid: number;
    cashIn: number;
    cashOut: number;
    netCashFlow: number;
  };
}

interface AuditRow {
  id: number;
  actor_username: string;
  action: string;
  entity_type: string;
  summary: string;
  created_at: string;
}

const CSV_EXPORTS = [
  { type: 'sales', label: 'Ice Sales CSV' },
  { type: 'rent', label: 'Cold Store Rent CSV' },
  { type: 'expenses', label: 'Expenses CSV' },
  { type: 'purchases', label: 'Supplier Purchases CSV' },
  { type: 'cashbook', label: 'Cashbook CSV' },
  { type: 'attendance', label: 'Attendance CSV' },
  { type: 'salary_payments', label: 'Salary Payments CSV' },
];

export default function FinanceView({
  businessId,
  businessName,
  onQueueChange,
}: {
  businessId: number | null;
  businessName?: string | null;
  onQueueChange?: () => void;
}) {
  const isOnline = useOnlineStatus();
  const [subTab, setSubTab] = useState<'cashbook' | 'expenses' | 'reports' | 'audit'>('cashbook');
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [cashbook, setCashbook] = useState<CashbookRow[]>([]);
  const [currentCashBalance, setCurrentCashBalance] = useState(0);
  const [auditLogs, setAuditLogs] = useState<AuditRow[]>([]);

  const [startDate, setStartDate] = useState(`${todayDate().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(todayDate());
  const [report, setReport] = useState<ReportSummaryResponse | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [printTarget, setPrintTarget] = useState<'cashbook' | 'summary' | null>(null);

  // Expense form
  const [expDate, setExpDate] = useState(todayDate());
  const [expCat, setExpCat] = useState('Electricity');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState('Cash');
  const [expStatus, setExpStatus] = useState<'paid' | 'unpaid'>('paid');

  // Manual cashbook form
  const [cbDate, setCbDate] = useState(todayDate());
  const [cbType, setCbType] = useState<'receipt' | 'payment'>('receipt');
  const [cbCat, setCbCat] = useState('Owner Capital / Other');
  const [cbDesc, setCbDesc] = useState('');
  const [cbAmount, setCbAmount] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [expRes, cbRes, repRes, audRes] = await Promise.all([
        apiFetch<{ expenses: ExpenseRow[] }>('/api/expenses'),
        apiFetch<{ entries: CashbookRow[]; currentBalance: number }>('/api/cashbook'),
        apiFetch<ReportSummaryResponse>(
          `/api/reports/summary?start_date=${startDate}&end_date=${endDate}`
        ),
        apiFetch<{ logs: AuditRow[] }>('/api/audit'),
      ]);
      setExpenses(expRes.expenses);
      setCashbook(cbRes.entries);
      setCurrentCashBalance(cbRes.currentBalance);
      setReport(repRes);
      setAuditLogs(audRes.logs);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to load finance data',
      });
    }
  }, [startDate, endDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleAddExpense(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);

    if (!isOnline && businessId) {
      enqueueOfflineTx(
        businessId,
        'expense',
        `Expense: ${expCat} - ${expDesc} (${formatMoney(Number(expAmount))})`,
        {
          expense_date: expDate,
          category: expCat,
          description: expDesc,
          amount: Number(expAmount),
        }
      );
      onQueueChange?.();
      setExpDesc('');
      setExpAmount('');
      setFeedback({
        type: 'ok',
        msg: 'Offline mode: expense queued locally for synchronization.',
      });
      return;
    }

    try {
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          expense_date: expDate,
          category: expCat,
          description: expDesc,
          amount: Number(expAmount),
          payment_method: expMethod,
          payment_status: expStatus,
        }),
      });
      setExpDesc('');
      setExpAmount('');
      setFeedback({ type: 'ok', msg: 'Expense recorded and posted to ledger.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to add expense',
      });
    }
  }

  async function handleManualCashbook(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/cashbook', {
        method: 'POST',
        body: JSON.stringify({
          entry_date: cbDate,
          entry_type: cbType,
          category: cbCat,
          description: cbDesc,
          amount: Number(cbAmount),
        }),
      });
      setCbDesc('');
      setCbAmount('');
      setFeedback({ type: 'ok', msg: 'Manual cashbook entry posted.' });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to post cashbook entry',
      });
    }
  }

  async function handleExport(type: string) {
    setFeedback(null);
    try {
      await downloadAuthenticatedCsv(type, startDate, endDate);
      setFeedback({ type: 'ok', msg: `Downloaded ${type} CSV export.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'CSV export failed',
      });
    }
  }

  const inputCls =
    'w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100';
  const labelCls = 'block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1';
  const cardCls =
    'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Expenses, Cashbook, Finance Summary &amp; CSV Exports
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Current cashbook balance:{' '}
            <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
              {formatMoney(currentCashBalance)}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start overflow-x-auto">
          {(['cashbook', 'expenses', 'reports', 'audit'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                subTab === tab
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab === 'cashbook'
                ? 'Cashbook'
                : tab === 'expenses'
                  ? 'Expenses'
                  : tab === 'reports'
                    ? 'Reports & Exports'
                    : 'Audit Log'}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 text-sm rounded-lg border flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {subTab === 'cashbook' && (
        <div className="space-y-6">
          <form onSubmit={handleManualCashbook} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <Wallet className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Manual Cashbook Entry
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
              <div>
                <label className={labelCls}>Date</label>
                <input
                  type="date"
                  required
                  value={cbDate}
                  onChange={(e) => setCbDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Type</label>
                <select
                  value={cbType}
                  onChange={(e) => setCbType(e.target.value as 'receipt' | 'payment')}
                  className={inputCls}
                >
                  <option value="receipt">Receipt (Cash In)</option>
                  <option value="payment">Payment (Cash Out)</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Category</label>
                <input
                  type="text"
                  required
                  value={cbCat}
                  onChange={(e) => setCbCat(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="lg:col-span-2">
                <label className={labelCls}>Description</label>
                <input
                  type="text"
                  required
                  value={cbDesc}
                  onChange={(e) => setCbDesc(e.target.value)}
                  placeholder="e.g. Opening cash float or bank deposit"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Amount (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={cbAmount}
                  onChange={(e) => setCbAmount(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                Post Cashbook Entry
              </button>
            </div>
          </form>

          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Cashbook Register
              </h3>
              <button
                type="button"
                onClick={() => setPrintTarget('cashbook')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Cashbook</span>
              </button>
            </div>
            {cashbook.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No cashbook entries recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-4">Description</th>
                      <th className="py-2.5 px-4 text-right">Receipt</th>
                      <th className="py-2.5 px-4 text-right">Payment</th>
                      <th className="py-2.5 px-4 text-right">Running Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {cashbook.map((c) => (
                      <tr key={c.id}>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                          {c.entry_date}
                        </td>
                        <td className="py-2.5 px-4 text-xs font-medium text-slate-700 dark:text-slate-300">
                          {c.category}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                          {c.description}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {c.entry_type === 'receipt' ? formatMoney(c.amount) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs text-red-700 dark:text-red-400 tabular-nums">
                          {c.entry_type === 'payment' ? formatMoney(c.amount) : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatMoney(c.running_balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'expenses' && (
        <div className="space-y-6">
          <form onSubmit={handleAddExpense} className={`${cardCls} p-6 space-y-4`}>
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Record Operational Expense
                </h3>
              </div>
              {!isOnline && (
                <span className="inline-flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400">
                  <WifiOff className="w-3.5 h-3.5" />
                  Offline Queue Active
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
              <div>
                <label className={labelCls}>Date</label>
                <input
                  type="date"
                  required
                  value={expDate}
                  onChange={(e) => setExpDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Category</label>
                <select
                  value={expCat}
                  onChange={(e) => setExpCat(e.target.value)}
                  className={inputCls}
                >
                  <option value="Electricity">Electricity</option>
                  <option value="Diesel / Fuel">Diesel / Fuel</option>
                  <option value="Ammonia / Consumables">Ammonia / Consumables</option>
                  <option value="Maintenance / Repairs">Maintenance / Repairs</option>
                  <option value="General">General</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className={labelCls}>Description</label>
                <input
                  type="text"
                  required
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                  placeholder="e.g. WAPDA bill / Compressor oil"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Amount (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value)}
                  className={`${inputCls} tabular-nums`}
                />
              </div>
              <div>
                <label className={labelCls}>Method</label>
                <select
                  value={expMethod}
                  onChange={(e) => setExpMethod(e.target.value)}
                  className={inputCls}
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Cheque">Cheque</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Status</label>
                <select
                  value={expStatus}
                  onChange={(e) => setExpStatus(e.target.value as 'paid' | 'unpaid')}
                  className={inputCls}
                >
                  <option value="paid">Paid (Posts to Cashbook)</option>
                  <option value="unpaid">Unpaid (Accrued AP)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                {isOnline ? 'Save Expense' : 'Queue Offline Expense'}
              </button>
            </div>
          </form>

          <section className={`${cardCls} overflow-hidden`}>
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Expenses Register
              </h3>
            </div>
            {expenses.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No expenses recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Category</th>
                      <th className="py-2.5 px-4">Description</th>
                      <th className="py-2.5 px-4">Method</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {expenses.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-2.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                          {ex.expense_date}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                          {ex.category}
                        </td>
                        <td className="py-2.5 px-4 text-slate-900 dark:text-white">
                          {ex.description}
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {ex.payment_method || 'Cash'}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-medium text-xs ${
                              ex.payment_status === 'paid'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {ex.payment_status === 'paid' ? 'Paid' : 'Unpaid'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                          {formatMoney(ex.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'reports' && (
        <div className="space-y-6">
          <div className={`${cardCls} p-6 space-y-5`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Date-Range Financial Management Summary
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {report?.notice ||
                    'Operational cash summary (see Accounting module for Double-Entry Trial Balance, P&L & Balance Sheet).'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
                {report && (
                  <button
                    type="button"
                    onClick={() => setPrintTarget('summary')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Summary</span>
                  </button>
                )}
              </div>
            </div>

            {report && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="text-xs text-slate-500 dark:text-slate-400">Ice Sales Billed</div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                    {formatMoney(report.summary.iceSalesBilled)}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Customer Receipts: {formatMoney(report.summary.iceReceiptsCollected)}
                  </div>
                </div>
                <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Cold Store Rent Charged
                  </div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                    {formatMoney(report.summary.rentCharged)}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Collected: {formatMoney(report.summary.rentCollected)}
                  </div>
                </div>
                <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Expenses &amp; Purchases
                  </div>
                  <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-white tabular-nums">
                    {formatMoney(report.summary.totalExpenses + report.summary.totalPurchases)}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Cash Paid: {formatMoney(report.summary.paidExpenses + report.summary.supplierCashPaid)}
                  </div>
                </div>
                <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Net Period Cash Flow
                  </div>
                  <div
                    className={`mt-1 text-lg font-semibold tabular-nums ${
                      report.summary.netCashFlow >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    {formatMoney(report.summary.netCashFlow)}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                    Payroll Paid: {formatMoney(report.summary.payrollPaid)}
                  </div>
                </div>
              </div>
            )}
          </div>

          <section className={`${cardCls} p-6 space-y-4`}>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Authenticated Register CSV Exports
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Exports are tenant-scoped to your active business for {startDate} to {endDate}.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {CSV_EXPORTS.map((exp) => (
                <button
                  key={exp.type}
                  type="button"
                  onClick={() => void handleExport(exp.type)}
                  className="flex items-center justify-between px-4 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors cursor-pointer"
                >
                  <span>{exp.label}</span>
                  <Download className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === 'audit' && (
        <section className={`${cardCls} overflow-hidden`}>
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-sky-700 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Business Audit Trail
            </h3>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No audit entries yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Actor</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {log.created_at}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-800 dark:text-slate-200">
                        {log.actor_username}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-400">
                        {log.action} · {log.entity_type}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                        {log.summary}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* PRINT MODAL */}
      <PrintModal
        open={printTarget !== null}
        onClose={() => setPrintTarget(null)}
        title={
          printTarget === 'cashbook'
            ? 'Cashbook Register'
            : `Operational Cash Summary (${startDate} to ${endDate})`
        }
        businessName={businessName}
        docNumber={printTarget === 'cashbook' ? 'CASHBOOK' : `SUM-${endDate}`}
        docDate={todayDate()}
      >
        {printTarget === 'cashbook' && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b-2 border-slate-800 font-semibold">
                <th className="py-2">Date</th>
                <th className="py-2">Category</th>
                <th className="py-2">Description</th>
                <th className="py-2 text-right">Receipt</th>
                <th className="py-2 text-right">Payment</th>
                <th className="py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {cashbook.map((c) => (
                <tr key={c.id}>
                  <td className="py-1.5 font-mono">{c.entry_date}</td>
                  <td className="py-1.5">{c.category}</td>
                  <td className="py-1.5">{c.description}</td>
                  <td className="py-1.5 text-right font-mono">
                    {c.entry_type === 'receipt' ? formatMoney(c.amount) : '—'}
                  </td>
                  <td className="py-1.5 text-right font-mono">
                    {c.entry_type === 'payment' ? formatMoney(c.amount) : '—'}
                  </td>
                  <td className="py-1.5 text-right font-mono font-semibold">
                    {formatMoney(c.running_balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {printTarget === 'summary' && report && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b-2 border-slate-800 font-semibold">
                <th className="py-2">Metric</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr>
                <td className="py-2">Ice Sales Billed</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.iceSalesBilled)}</td>
              </tr>
              <tr>
                <td className="py-2">Ice Customer Receipts</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.iceReceiptsCollected)}</td>
              </tr>
              <tr>
                <td className="py-2">Cold Store Rent Charged</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.rentCharged)}</td>
              </tr>
              <tr>
                <td className="py-2">Cold Store Rent Collected</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.rentCollected)}</td>
              </tr>
              <tr>
                <td className="py-2">Total Operational Expenses</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.totalExpenses)}</td>
              </tr>
              <tr>
                <td className="py-2">Supplier Cash Paid</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.supplierCashPaid)}</td>
              </tr>
              <tr>
                <td className="py-2">Payroll Disbursed</td>
                <td className="py-2 text-right font-mono">{formatMoney(report.summary.payrollPaid)}</td>
              </tr>
              <tr className="font-bold text-sm">
                <td className="py-2.5">Net Cash Flow</td>
                <td className="py-2.5 text-right font-mono">{formatMoney(report.summary.netCashFlow)}</td>
              </tr>
            </tbody>
          </table>
        )}
      </PrintModal>
    </div>
  );
}
