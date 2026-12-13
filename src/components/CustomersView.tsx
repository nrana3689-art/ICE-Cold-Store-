import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Search, FileText, X, Receipt, Printer } from 'lucide-react';
import { apiFetch, formatMoney, todayDate } from '../lib/api';
import PrintModal from './PrintModal';
import type { CustomerRow } from '../types';

interface ReceiptRow {
  id: number;
  customer_id: number;
  customer_name: string;
  receipt_date: string;
  target: 'ice' | 'rent';
  amount: number;
  method: string;
  allocation_summary: string;
  notes: string;
}

interface StatementResponse {
  customer: { id: number; name: string; customer_code?: string; cnic?: string; phone?: string; opening_balance: number };
  summary: { openingBalance: number; iceDue: number; rentDue: number; closingBalance: number };
  statement: Array<{
    date: string;
    type: string;
    reference: string;
    description: string;
    debit: number;
    credit: number;
    runningBalance: number;
  }>;
}

export default function CustomersView({ businessName }: { businessName?: string | null }) {
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [receipts, setReceipts] = useState<ReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Add customer form
  const [showAdd, setShowAdd] = useState(false);
  const [custCode, setCustCode] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [cnic, setCnic] = useState('');
  const [address, setAddress] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [notes, setNotes] = useState('');

  // Receipt form
  const [showReceipt, setShowReceipt] = useState(false);
  const [recCustomerId, setRecCustomerId] = useState('');
  const [recDate, setRecDate] = useState(todayDate());
  const [recTarget, setRecTarget] = useState<'ice' | 'rent'>('ice');
  const [recAmount, setRecAmount] = useState('');
  const [recMethod, setRecMethod] = useState('Cash');
  const [recNotes, setRecNotes] = useState('');

  // Modals
  const [statementData, setStatementData] = useState<StatementResponse | null>(null);
  const [printStatement, setPrintStatement] = useState(false);
  const [printReceipt, setPrintReceipt] = useState<ReceiptRow | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [custRes, recRes] = await Promise.all([
        apiFetch<{ customers: CustomerRow[] }>('/api/customers'),
        apiFetch<{ receipts: ReceiptRow[] }>('/api/customer-receipts'),
      ]);
      setCustomers(custRes.customers);
      setReceipts(recRes.receipts);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load customers' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleAddCustomer(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          customer_code: custCode,
          name,
          phone,
          cnic,
          address,
          opening_balance: Number(openingBalance || 0),
          notes,
        }),
      });
      setCustCode('');
      setName('');
      setPhone('');
      setCnic('');
      setAddress('');
      setOpeningBalance('0');
      setNotes('');
      setShowAdd(false);
      setFeedback({ type: 'ok', msg: 'Customer added to ledger.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to add customer' });
    }
  }

  async function handleAddReceipt(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/customer-receipts', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: Number(recCustomerId),
          receipt_date: recDate,
          target: recTarget,
          amount: Number(recAmount),
          method: recMethod,
          notes: recNotes,
        }),
      });
      setRecAmount('');
      setRecNotes('');
      setShowReceipt(false);
      setFeedback({ type: 'ok', msg: 'Receipt allocated and posted to accounting & cashbook.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to record receipt' });
    }
  }

  async function openStatement(customerId: number) {
    setFeedback(null);
    try {
      const res = await apiFetch<StatementResponse>(`/api/customers/${customerId}/statement`);
      setStatementData(res);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load statement' });
    }
  }

  const selectedCustForReceipt = customers.find((c) => String(c.id) === recCustomerId);
  const filtered = customers.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      (c.customer_code || '').toLowerCase().includes(q) ||
      (c.cnic || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Customers, Receipts &amp; Running Statements
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            FIFO invoice allocation, CNIC &amp; customer codes, and printable statements/receipts.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowReceipt((v) => !v);
              setShowAdd(false);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
          >
            <Receipt className="w-4 h-4" />
            <span>Receive Payment</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAdd((v) => !v);
              setShowReceipt(false);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add Customer</span>
          </button>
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

      {showAdd && (
        <form
          onSubmit={handleAddCustomer}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-sm font-semibold">New Customer Profile</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Code</label>
              <input
                type="text"
                value={custCode}
                onChange={(e) => setCustCode(e.target.value)}
                placeholder="CUST-001"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium mb-1">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">CNIC (Optional)</label>
              <input
                type="text"
                value={cnic}
                onChange={(e) => setCnic(e.target.value)}
                placeholder="35202-..."
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Opening Balance</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-xs font-medium mb-1">Address / City</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="lg:col-span-3">
              <label className="block text-xs font-medium mb-1">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              Save Customer
            </button>
          </div>
        </form>
      )}

      {showReceipt && (
        <form
          onSubmit={handleAddReceipt}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
            <h3 className="text-sm font-semibold">Record Customer Payment Receipt</h3>
            {selectedCustForReceipt && (
              <span className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                Ice Due: {formatMoney(selectedCustForReceipt.ice_due)} · Rent Due:{' '}
                {formatMoney(selectedCustForReceipt.rent_due)}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium mb-1">Customer</label>
              <select
                required
                value={recCustomerId}
                onChange={(e) => setRecCustomerId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} (Due: {formatMoney(c.total_due)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Allocate To</label>
              <select
                value={recTarget}
                onChange={(e) => setRecTarget(e.target.value as 'ice' | 'rent')}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="ice">Ice Invoices (FIFO)</option>
                <option value="rent">Cold Storage Rent</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Amount (Rs.)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={recAmount}
                onChange={(e) => setRecAmount(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Date</label>
              <input
                type="date"
                required
                value={recDate}
                onChange={(e) => setRecDate(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Method</label>
              <select
                value={recMethod}
                onChange={(e) => setRecMethod(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Notes</label>
              <input
                type="text"
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowReceipt(false)}
              className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              Post Receipt
            </button>
          </div>
        </form>
      )}

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">Customer Ledger Balances</h3>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search code, name, phone, CNIC..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-500">Loading customers...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No customers match your view.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Phone / CNIC</th>
                  <th className="py-3 px-4 text-right">Opening</th>
                  <th className="py-3 px-4 text-right">Ice Due</th>
                  <th className="py-3 px-4 text-right">Rent Due</th>
                  <th className="py-3 px-4 text-right">Total Balance</th>
                  <th className="py-3 px-4 text-right">Statement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filtered.map((c) => (
                  <tr key={c.id}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {c.customer_code}
                    </td>
                    <td className="py-3 px-4 font-medium">{c.name}</td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                      {c.phone || '—'}
                      {c.cnic ? ` · ${c.cnic}` : ''}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {formatMoney(c.opening_balance)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {formatMoney(c.ice_due)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {formatMoney(c.rent_due)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                      {formatMoney(c.total_due)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void openStatement(c.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-700 dark:text-sky-400 border border-sky-200 dark:border-sky-800 rounded-md cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Statement</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold">Recent Customer Receipts</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Customer</th>
                <th className="py-2.5 px-4">Target</th>
                <th className="py-2.5 px-4">Allocation</th>
                <th className="py-2.5 px-4 text-right">Amount</th>
                <th className="py-2.5 px-4 text-right">Print</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {receipts.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{r.receipt_date}</td>
                  <td className="py-2.5 px-4 font-medium">{r.customer_name}</td>
                  <td className="py-2.5 px-4 text-xs">
                    {r.target === 'ice' ? 'Ice Invoices' : 'Cold Storage Rent'} · {r.method}
                  </td>
                  <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                    {r.allocation_summary}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {formatMoney(r.amount)}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => setPrintReceipt(r)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                    >
                      <Printer className="w-3 h-3" />
                      <span>Receipt</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {statementData && !printStatement && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">
                  Customer Statement · {statementData.customer.name}
                </h3>
                <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                  Ice Due: {formatMoney(statementData.summary.iceDue)} · Rent Due:{' '}
                  {formatMoney(statementData.summary.rentDue)} · Closing Balance:{' '}
                  {formatMoney(statementData.summary.closingBalance)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPrintStatement(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Statement</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStatementData(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Description</th>
                    <th className="py-2.5 px-4 text-right">Debit</th>
                    <th className="py-2.5 px-4 text-right">Credit</th>
                    <th className="py-2.5 px-4 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {statementData.statement.map((line, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{line.date}</td>
                      <td className="py-2.5 px-4 text-xs">{line.type} · {line.reference}</td>
                      <td className="py-2.5 px-4">{line.description}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                        {line.debit > 0 ? formatMoney(line.debit) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {line.credit > 0 ? formatMoney(line.credit) : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatMoney(line.runningBalance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <PrintModal
        open={Boolean(statementData && printStatement)}
        onClose={() => setPrintStatement(false)}
        title={`Customer Ledger Statement — ${statementData?.customer.name || ''}`}
        businessName={businessName}
        docNumber={`STMT-${statementData?.customer.id || ''}`}
        docDate={todayDate()}
      >
        {statementData && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-4 text-xs border border-slate-300 p-3 rounded">
              <div>Ice Due: <strong className="tabular-nums">{formatMoney(statementData.summary.iceDue)}</strong></div>
              <div>Rent Due: <strong className="tabular-nums">{formatMoney(statementData.summary.rentDue)}</strong></div>
              <div>Closing Balance: <strong className="tabular-nums">{formatMoney(statementData.summary.closingBalance)}</strong></div>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-400">
                  <th className="py-2">Date</th>
                  <th className="py-2">Ref</th>
                  <th className="py-2">Description</th>
                  <th className="py-2 text-right">Debit</th>
                  <th className="py-2 text-right">Credit</th>
                  <th className="py-2 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {statementData.statement.map((l, i) => (
                  <tr key={i}>
                    <td className="py-1.5 font-mono tabular-nums">{l.date}</td>
                    <td className="py-1.5">{l.reference}</td>
                    <td className="py-1.5">{l.description}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{l.debit > 0 ? formatMoney(l.debit) : '—'}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{l.credit > 0 ? formatMoney(l.credit) : '—'}</td>
                    <td className="py-1.5 text-right font-mono font-semibold tabular-nums">{formatMoney(l.runningBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PrintModal>

      <PrintModal
        open={Boolean(printReceipt)}
        onClose={() => setPrintReceipt(null)}
        title="Customer Payment Receipt"
        businessName={businessName}
        docNumber={printReceipt ? `CREC-${printReceipt.id}` : ''}
        docDate={printReceipt?.receipt_date}
      >
        {printReceipt && (
          <div className="space-y-4 text-sm">
            <div>Customer: <strong>{printReceipt.customer_name}</strong></div>
            <div>Applied Toward: <strong>{printReceipt.target === 'ice' ? 'Ice Sales Invoices' : 'Cold Storage Rent'}</strong></div>
            <div>Method: <strong>{printReceipt.method}</strong></div>
            <div>Allocation: {printReceipt.allocation_summary}</div>
            <div className="pt-4 border-t border-slate-300 text-lg font-bold tabular-nums">
              Amount Received: {formatMoney(printReceipt.amount)}
            </div>
          </div>
        )}
      </PrintModal>
    </div>
  );
}
