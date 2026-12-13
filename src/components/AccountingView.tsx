import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Plus, Printer, X } from 'lucide-react';
import { apiFetch, formatMoney, todayDate } from '../lib/api';
import PrintModal from './PrintModal';
import type { AccountRow, JournalEntryRow } from '../types';

interface TrialBalanceResp {
  asOf: string;
  lines: Array<{ id: number; code: string; name: string; account_type: string; debit: number; credit: number }>;
  totalDebit: number;
  totalCredit: number;
  balanced: boolean;
}

interface ProfitLossResp {
  startDate: string;
  endDate: string;
  revenues: Array<{ code: string; name: string; amount: number }>;
  expenses: Array<{ code: string; name: string; amount: number }>;
  totalRevenue: number;
  totalExpense: number;
  netProfit: number;
}

interface BalanceSheetResp {
  asOf: string;
  assets: Array<{ code: string; name: string; amount: number }>;
  liabilities: Array<{ code: string; name: string; amount: number }>;
  equity: Array<{ code: string; name: string; amount: number }>;
  totalAssets: number;
  totalLiabilities: number;
  totalEquity: number;
  totalLiabilitiesAndEquity: number;
}

export default function AccountingView({ businessName }: { businessName?: string | null }) {
  const [subTab, setSubTab] = useState<'coa' | 'vouchers' | 'ledger' | 'trial' | 'pl' | 'bs'>('coa');
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [journals, setJournals] = useState<JournalEntryRow[]>([]);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceResp | null>(null);
  const [plReport, setPlReport] = useState<ProfitLossResp | null>(null);
  const [bsReport, setBsReport] = useState<BalanceSheetResp | null>(null);

  // Filters
  const [asOfDate, setAsOfDate] = useState(todayDate());
  const [startDate, setStartDate] = useState(`${todayDate().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(todayDate());
  const [ledgerAccountId, setLedgerAccountId] = useState('');
  const [ledgerData, setLedgerData] = useState<{
    account: AccountRow;
    ledger: Array<{ entry_date: string; voucher_no: string; voucher_type: string; narration: string; debit: number; credit: number; runningBalance: number }>;
    closingBalance: number;
  } | null>(null);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [printMode, setPrintMode] = useState<'trial' | 'pl' | 'bs' | 'ledger' | null>(null);

  // New Account
  const [accCode, setAccCode] = useState('');
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<AccountRow['account_type']>('asset');

  // Voucher lines
  const [vDate, setVDate] = useState(todayDate());
  const [vType, setVType] = useState<'journal' | 'receipt' | 'payment' | 'contra'>('journal');
  const [vNarration, setVNarration] = useState('');
  const [vLines, setVLines] = useState<Array<{ account_id: string; debit: string; credit: string }>>([
    { account_id: '', debit: '', credit: '' },
    { account_id: '', debit: '', credit: '' },
  ]);

  const loadCore = useCallback(async () => {
    try {
      const [accRes, jeRes, tbRes, plRes, bsRes] = await Promise.all([
        apiFetch<{ accounts: AccountRow[] }>('/api/accounts'),
        apiFetch<{ journals: JournalEntryRow[] }>('/api/journals'),
        apiFetch<TrialBalanceResp>(`/api/accounting/trial-balance?as_of=${asOfDate}`),
        apiFetch<ProfitLossResp>(`/api/accounting/profit-loss?start_date=${startDate}&end_date=${endDate}`),
        apiFetch<BalanceSheetResp>(`/api/accounting/balance-sheet?as_of=${asOfDate}`),
      ]);
      setAccounts(accRes.accounts);
      setJournals(jeRes.journals);
      setTrialBalance(tbRes);
      setPlReport(plRes);
      setBsReport(bsRes);
      if (!ledgerAccountId && accRes.accounts.length > 0) {
        setLedgerAccountId(String(accRes.accounts[0].id));
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load accounting' });
    }
  }, [asOfDate, startDate, endDate, ledgerAccountId]);

  useEffect(() => {
    void loadCore();
  }, [loadCore]);

  useEffect(() => {
    if (!ledgerAccountId) return;
    apiFetch<{
      account: AccountRow;
      ledger: Array<{ entry_date: string; voucher_no: string; voucher_type: string; narration: string; debit: number; credit: number; runningBalance: number }>;
      closingBalance: number;
    }>(`/api/accounting/ledger?account_id=${ledgerAccountId}&start_date=${startDate}&end_date=${endDate}`)
      .then(setLedgerData)
      .catch(() => {
        // ignore until selected
      });
  }, [ledgerAccountId, startDate, endDate]);

  async function handleAddAccount(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/accounts', {
        method: 'POST',
        body: JSON.stringify({ code: accCode, name: accName, account_type: accType }),
      });
      setAccCode('');
      setAccName('');
      setFeedback({ type: 'ok', msg: 'Account added to Chart of Accounts.' });
      await loadCore();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Add account failed' });
    }
  }

  async function handlePostVoucher(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/journals', {
        method: 'POST',
        body: JSON.stringify({
          entry_date: vDate,
          voucher_type: vType,
          narration: vNarration,
          lines: vLines.map((l) => ({
            account_id: Number(l.account_id),
            debit: Number(l.debit || 0),
            credit: Number(l.credit || 0),
          })),
        }),
      });
      setVNarration('');
      setVLines([
        { account_id: '', debit: '', credit: '' },
        { account_id: '', debit: '', credit: '' },
      ]);
      setFeedback({ type: 'ok', msg: 'Balanced voucher posted to General Ledger.' });
      await loadCore();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Voucher rejected' });
    }
  }

  const totalDebit = vLines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const totalCredit = vLines.reduce((s, l) => s + Number(l.credit || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Double-Entry Accounting &amp; Financial Statements
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Chart of Accounts, balanced vouchers, General Ledger, Trial Balance, P&amp;L, and Balance Sheet.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start overflow-x-auto">
          {[
            { id: 'coa', label: 'Chart of Accounts' },
            { id: 'vouchers', label: 'Vouchers' },
            { id: 'ledger', label: 'General Ledger' },
            { id: 'trial', label: 'Trial Balance' },
            { id: 'pl', label: 'Profit & Loss' },
            { id: 'bs', label: 'Balance Sheet' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                subTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 text-sm rounded-lg border flex items-center justify-between gap-4 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {subTab === 'coa' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddAccount}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <BookOpen className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold">Add Account to Chart of Accounts</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <input
                type="text"
                required
                value={accCode}
                onChange={(e) => setAccCode(e.target.value)}
                placeholder="Code (e.g. 5400)"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <input
                type="text"
                required
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="Account Name"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <select
                value={accType}
                onChange={(e) => setAccType(e.target.value as AccountRow['account_type'])}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="asset">Asset</option>
                <option value="liability">Liability</option>
                <option value="equity">Equity</option>
                <option value="revenue">Revenue</option>
                <option value="expense">Expense</option>
              </select>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
              >
                Add Account
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-4">Account Name</th>
                  <th className="py-2.5 px-4">Type</th>
                  <th className="py-2.5 px-4 text-right">Debit</th>
                  <th className="py-2.5 px-4 text-right">Credit</th>
                  <th className="py-2.5 px-4 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {accounts.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2.5 px-4 font-mono text-xs">{a.code}</td>
                    <td className="py-2.5 px-4 font-medium">{a.name}</td>
                    <td className="py-2.5 px-4 capitalize text-xs text-slate-500">{a.account_type}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(a.total_debit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(a.total_credit)}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">{formatMoney(a.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {subTab === 'vouchers' && (
        <div className="space-y-6">
          <form
            onSubmit={handlePostVoucher}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-sm font-semibold">Post Double-Entry Voucher</h3>
              <span
                className={`text-xs font-mono tabular-nums ${
                  Math.abs(totalDebit - totalCredit) < 0.01 && totalDebit > 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
              >
                Dr: {formatMoney(totalDebit)} · Cr: {formatMoney(totalCredit)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <input
                type="date"
                required
                value={vDate}
                onChange={(e) => setVDate(e.target.value)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <select
                value={vType}
                onChange={(e) => setVType(e.target.value as typeof vType)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="journal">Journal Voucher</option>
                <option value="receipt">Receipt Voucher</option>
                <option value="payment">Payment Voucher</option>
                <option value="contra">Contra Voucher</option>
              </select>
              <input
                type="text"
                required
                value={vNarration}
                onChange={(e) => setVNarration(e.target.value)}
                placeholder="Voucher narration..."
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>

            <div className="space-y-2">
              {vLines.map((line, idx) => (
                <div key={idx} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <select
                    required
                    value={line.account_id}
                    onChange={(e) =>
                      setVLines((prev) => prev.map((x, i) => (i === idx ? { ...x, account_id: e.target.value } : x)))
                    }
                    className="sm:col-span-2 px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">Select account...</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={line.debit}
                    onChange={(e) =>
                      setVLines((prev) => prev.map((x, i) => (i === idx ? { ...x, debit: e.target.value, credit: e.target.value ? '0' : x.credit } : x)))
                    }
                    placeholder="Debit"
                    className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={line.credit}
                    onChange={(e) =>
                      setVLines((prev) => prev.map((x, i) => (i === idx ? { ...x, credit: e.target.value, debit: e.target.value ? '0' : x.debit } : x)))
                    }
                    placeholder="Credit"
                    className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setVLines((prev) => [...prev, { account_id: '', debit: '', credit: '' }])}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Line</span>
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
              >
                Post Balanced Voucher
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {journals.map((j) => (
              <div key={j.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold">
                    {j.voucher_no} · {j.entry_date} · {j.voucher_type}
                  </span>
                  <span className="text-slate-500">By {j.created_by}</span>
                </div>
                <div className="text-sm font-medium">{j.narration}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs font-mono text-slate-600 dark:text-slate-300">
                  {j.lines.map((l) => (
                    <div key={l.id} className="flex justify-between pr-4">
                      <span>{l.code} {l.name}</span>
                      <span className="tabular-nums">
                        {l.debit > 0 ? `Dr ${formatMoney(l.debit)}` : `Cr ${formatMoney(l.credit)}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>
      )}

      {subTab === 'ledger' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={ledgerAccountId}
                onChange={(e) => setLedgerAccountId(e.target.value)}
                className="px-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{a.code} · {a.name}</option>
                ))}
              </select>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <button
              type="button"
              onClick={() => setPrintMode('ledger')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Ledger</span>
            </button>
          </div>
          {ledgerData && (
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-2">Date</th>
                  <th className="py-2">Voucher</th>
                  <th className="py-2">Narration</th>
                  <th className="py-2 text-right">Debit</th>
                  <th className="py-2 text-right">Credit</th>
                  <th className="py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {ledgerData.ledger.map((r, i) => (
                  <tr key={i}>
                    <td className="py-2 font-mono text-xs tabular-nums">{r.entry_date}</td>
                    <td className="py-2 font-mono text-xs">{r.voucher_no}</td>
                    <td className="py-2">{r.narration}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums">{r.debit > 0 ? formatMoney(r.debit) : '—'}</td>
                    <td className="py-2 text-right font-mono text-xs tabular-nums">{r.credit > 0 ? formatMoney(r.credit) : '—'}</td>
                    <td className="py-2 text-right font-mono text-xs font-semibold tabular-nums">{formatMoney(r.runningBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {subTab === 'trial' && trialBalance && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <span className="text-sm font-semibold">Trial Balance as of</span>
              <input
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <span className={`text-xs font-semibold ${trialBalance.balanced ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700'}`}>
                {trialBalance.balanced ? 'Balanced' : 'Out of Balance'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPrintMode('trial')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Trial Balance</span>
            </button>
          </div>
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                <th className="py-2">Code</th>
                <th className="py-2">Account</th>
                <th className="py-2 text-right">Debit</th>
                <th className="py-2 text-right">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {trialBalance.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 font-mono text-xs">{l.code}</td>
                  <td className="py-2">{l.name}</td>
                  <td className="py-2 text-right font-mono text-xs tabular-nums">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                  <td className="py-2 text-right font-mono text-xs tabular-nums">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                </tr>
              ))}
              <tr className="font-semibold border-t-2 border-slate-400">
                <td className="py-2.5" colSpan={2}>Totals</td>
                <td className="py-2.5 text-right font-mono text-xs tabular-nums">{formatMoney(trialBalance.totalDebit)}</td>
                <td className="py-2.5 text-right font-mono text-xs tabular-nums">{formatMoney(trialBalance.totalCredit)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      )}

      {subTab === 'pl' && plReport && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold">Profit &amp; Loss</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg" />
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg" />
            </div>
            <button type="button" onClick={() => setPrintMode('pl')} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
              <Printer className="w-3.5 h-3.5" />
              <span>Print P&amp;L</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
            <div>
              <h4 className="font-semibold mb-2">Revenues</h4>
              {plReport.revenues.map((r) => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span>{r.code} · {r.name}</span>
                  <span className="font-mono tabular-nums">{formatMoney(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between pt-2 font-semibold">
                <span>Total Revenue</span>
                <span className="font-mono tabular-nums">{formatMoney(plReport.totalRevenue)}</span>
              </div>
            </div>
            <div>
              <h4 className="font-semibold mb-2">Expenses</h4>
              {plReport.expenses.map((r) => (
                <div key={r.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span>{r.code} · {r.name}</span>
                  <span className="font-mono tabular-nums">{formatMoney(r.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between pt-2 font-semibold">
                <span>Total Expenses</span>
                <span className="font-mono tabular-nums">{formatMoney(plReport.totalExpense)}</span>
              </div>
            </div>
          </div>
          <div className="pt-4 border-t border-slate-300 dark:border-slate-700 flex justify-between text-base font-bold">
            <span>Net Profit / (Loss)</span>
            <span className={`font-mono tabular-nums ${plReport.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
              {formatMoney(plReport.netProfit)}
            </span>
          </div>
        </section>
      )}

      {subTab === 'bs' && bsReport && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-3">
              <span className="text-sm font-semibold">Balance Sheet as of</span>
              <input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg" />
            </div>
            <button type="button" onClick={() => setPrintMode('bs')} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
              <Printer className="w-3.5 h-3.5" />
              <span>Print Balance Sheet</span>
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
            <div>
              <h4 className="font-semibold mb-2">Assets</h4>
              {bsReport.assets.map((a) => (
                <div key={a.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                  <span>{a.code} · {a.name}</span>
                  <span className="font-mono tabular-nums">{formatMoney(a.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between pt-2 font-bold">
                <span>Total Assets</span>
                <span className="font-mono tabular-nums">{formatMoney(bsReport.totalAssets)}</span>
              </div>
            </div>
            <div className="space-y-4">
              <div>
                <h4 className="font-semibold mb-2">Liabilities</h4>
                {bsReport.liabilities.map((l) => (
                  <div key={l.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span>{l.code} · {l.name}</span>
                    <span className="font-mono tabular-nums">{formatMoney(l.amount)}</span>
                  </div>
                ))}
              </div>
              <div>
                <h4 className="font-semibold mb-2">Equity</h4>
                {bsReport.equity.map((e) => (
                  <div key={e.code} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                    <span>{e.code} · {e.name}</span>
                    <span className="font-mono tabular-nums">{formatMoney(e.amount)}</span>
                  </div>
                ))}
              </div>
              <div className="flex justify-between pt-2 font-bold border-t border-slate-300 dark:border-slate-700">
                <span>Total Liabilities &amp; Equity</span>
                <span className="font-mono tabular-nums">{formatMoney(bsReport.totalLiabilitiesAndEquity)}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      <PrintModal
        open={Boolean(printMode)}
        onClose={() => setPrintMode(null)}
        title={
          printMode === 'trial'
            ? 'Trial Balance'
            : printMode === 'pl'
              ? 'Profit & Loss Statement'
              : printMode === 'bs'
                ? 'Balance Sheet'
                : `General Ledger — ${ledgerData?.account.name || ''}`
        }
        businessName={businessName}
        docDate={printMode === 'pl' ? `${startDate} to ${endDate}` : asOfDate}
      >
        {printMode === 'trial' && trialBalance && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-400">
                <th className="py-1.5">Code</th>
                <th className="py-1.5">Account</th>
                <th className="py-1.5 text-right">Debit</th>
                <th className="py-1.5 text-right">Credit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {trialBalance.lines.map((l) => (
                <tr key={l.id}>
                  <td className="py-1.5 font-mono">{l.code}</td>
                  <td className="py-1.5">{l.name}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                </tr>
              ))}
              <tr className="font-bold border-t-2 border-slate-500">
                <td className="py-2" colSpan={2}>Total</td>
                <td className="py-2 text-right font-mono tabular-nums">{formatMoney(trialBalance.totalDebit)}</td>
                <td className="py-2 text-right font-mono tabular-nums">{formatMoney(trialBalance.totalCredit)}</td>
              </tr>
            </tbody>
          </table>
        )}
        {printMode === 'pl' && plReport && (
          <div className="space-y-4 text-xs">
            <div>Total Revenue: <strong className="font-mono">{formatMoney(plReport.totalRevenue)}</strong></div>
            <div>Total Expenses: <strong className="font-mono">{formatMoney(plReport.totalExpense)}</strong></div>
            <div className="text-base font-bold pt-2 border-t border-slate-400">
              Net Profit / (Loss): {formatMoney(plReport.netProfit)}
            </div>
          </div>
        )}
        {printMode === 'bs' && bsReport && (
          <div className="space-y-4 text-xs">
            <div>Total Assets: <strong className="font-mono">{formatMoney(bsReport.totalAssets)}</strong></div>
            <div>Total Liabilities: <strong className="font-mono">{formatMoney(bsReport.totalLiabilities)}</strong></div>
            <div>Total Equity: <strong className="font-mono">{formatMoney(bsReport.totalEquity)}</strong></div>
            <div className="text-base font-bold pt-2 border-t border-slate-400">
              Liabilities + Equity: {formatMoney(bsReport.totalLiabilitiesAndEquity)}
            </div>
          </div>
        )}
        {printMode === 'ledger' && ledgerData && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-400">
                <th className="py-1.5">Date</th>
                <th className="py-1.5">Voucher</th>
                <th className="py-1.5">Narration</th>
                <th className="py-1.5 text-right">Debit</th>
                <th className="py-1.5 text-right">Credit</th>
                <th className="py-1.5 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {ledgerData.ledger.map((r, i) => (
                <tr key={i}>
                  <td className="py-1.5 font-mono">{r.entry_date}</td>
                  <td className="py-1.5 font-mono">{r.voucher_no}</td>
                  <td className="py-1.5">{r.narration}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{r.debit > 0 ? formatMoney(r.debit) : '—'}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{r.credit > 0 ? formatMoney(r.credit) : '—'}</td>
                  <td className="py-1.5 text-right font-mono font-semibold tabular-nums">{formatMoney(r.runningBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PrintModal>
    </div>
  );
}
