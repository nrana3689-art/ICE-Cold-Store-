import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, FileText, Banknote, ShoppingCart, RotateCcw, Printer, X } from 'lucide-react';
import { apiFetch, formatMoney, todayDate } from '../lib/api';
import PrintModal from './PrintModal';
import type { SupplierRow } from '../types';

interface PurchaseRow {
  id: number;
  supplier_id: number;
  supplier_name: string;
  purchase_date: string;
  invoice_no: string;
  description: string;
  total_amount: number;
  paid_amount: number;
  returned_amount: number;
  payable_amount: number;
}

interface SupplierPaymentRow {
  id: number;
  supplier_name: string;
  payment_date: string;
  amount: number;
  method: string;
  notes: string;
}

interface SupplierStatementResponse {
  supplier: { id: number; name: string; opening_payable: number };
  summary: { openingPayable: number; totalPurchases: number; paidAtPurchase: number; settlements: number; closingPayable: number };
  statement: Array<{ date: string; type: string; reference: string; description: string; billed: number; paid: number; runningPayable: number }>;
}

export default function SuppliersView({ businessName }: { businessName?: string | null }) {
  const [subTab, setSubTab] = useState<'suppliers' | 'purchases' | 'payments'>('suppliers');
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [payments, setPayments] = useState<SupplierPaymentRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Add Supplier
  const [showAddSup, setShowAddSup] = useState(false);
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supCat, setSupCat] = useState('');
  const [supOpening, setSupOpening] = useState('0');
  const [supAddress, setSupAddress] = useState('');

  // Add Purchase
  const [pSupId, setPSupId] = useState('');
  const [pDate, setPDate] = useState(todayDate());
  const [pInvoice, setPInvoice] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pTotal, setPTotal] = useState('');
  const [pPaid, setPPaid] = useState('0');

  // Purchase Return
  const [retPurch, setRetPurch] = useState<PurchaseRow | null>(null);
  const [retAmt, setRetAmt] = useState('');
  const [retReason, setRetReason] = useState('');

  // Add Payment
  const [paySupId, setPaySupId] = useState('');
  const [payDate, setPayDate] = useState(todayDate());
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');
  const [payNotes, setPayNotes] = useState('');

  // Statement modal & print
  const [statementData, setStatementData] = useState<SupplierStatementResponse | null>(null);
  const [printStatement, setPrintStatement] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [supRes, purRes, payRes] = await Promise.all([
        apiFetch<{ suppliers: SupplierRow[] }>('/api/suppliers'),
        apiFetch<{ purchases: PurchaseRow[] }>('/api/purchases'),
        apiFetch<{ payments: SupplierPaymentRow[] }>('/api/supplier-payments'),
      ]);
      setSuppliers(supRes.suppliers);
      setPurchases(purRes.purchases);
      setPayments(payRes.payments);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load suppliers' });
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleAddSupplier(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          name: supName,
          phone: supPhone,
          category: supCat,
          address: supAddress,
          opening_payable: Number(supOpening || 0),
        }),
      });
      setSupName('');
      setSupPhone('');
      setSupCat('');
      setSupAddress('');
      setSupOpening('0');
      setShowAddSup(false);
      setFeedback({ type: 'ok', msg: 'Supplier added.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to add supplier' });
    }
  }

  async function handleAddPurchase(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(pSupId),
          purchase_date: pDate,
          invoice_no: pInvoice,
          description: pDesc,
          total_amount: Number(pTotal),
          paid_amount: Number(pPaid || 0),
        }),
      });
      setPInvoice('');
      setPDesc('');
      setPTotal('');
      setPPaid('0');
      setFeedback({ type: 'ok', msg: 'Supplier purchase recorded & posted to accounting.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Purchase failed' });
    }
  }

  async function handlePurchaseReturn(e: FormEvent) {
    e.preventDefault();
    if (!retPurch) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/purchases/${retPurch.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          return_date: todayDate(),
          amount: Number(retAmt),
          reason: retReason,
        }),
      });
      setRetPurch(null);
      setRetAmt('');
      setRetReason('');
      setFeedback({ type: 'ok', msg: 'Purchase return recorded & payable reduced.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Return failed' });
    }
  }

  async function handleAddPayment(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/supplier-payments', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(paySupId),
          payment_date: payDate,
          amount: Number(payAmount),
          method: payMethod,
          notes: payNotes,
        }),
      });
      setPayAmount('');
      setPayNotes('');
      setFeedback({ type: 'ok', msg: 'Supplier settlement posted.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Settlement failed' });
    }
  }

  async function openStatement(supplierId: number) {
    try {
      const res = await apiFetch<SupplierStatementResponse>(`/api/suppliers/${supplierId}/statement`);
      setStatementData(res);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load statement' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Suppliers, Purchases, Returns &amp; Payables
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track supplier bills, purchase returns, settlements, and printable payable statements.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {[
            { id: 'suppliers', label: `Suppliers (${suppliers.length})` },
            { id: 'purchases', label: 'Purchases' },
            { id: 'payments', label: 'Settlements' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id as typeof subTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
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

      {subTab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAddSup((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Supplier</span>
            </button>
          </div>
          {showAddSup && (
            <form
              onSubmit={handleAddSupplier}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <input
                  type="text"
                  required
                  value={supName}
                  onChange={(e) => setSupName(e.target.value)}
                  placeholder="Supplier Name"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <input
                  type="text"
                  value={supCat}
                  onChange={(e) => setSupCat(e.target.value)}
                  placeholder="Category (Salt, Ammonia...)"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <input
                  type="text"
                  value={supPhone}
                  onChange={(e) => setSupPhone(e.target.value)}
                  placeholder="Phone"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={supOpening}
                  onChange={(e) => setSupOpening(e.target.value)}
                  placeholder="Opening Payable"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
                <input
                  type="text"
                  value={supAddress}
                  onChange={(e) => setSupAddress(e.target.value)}
                  placeholder="Address"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="flex justify-end">
                <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
                  Save Supplier
                </button>
              </div>
            </form>
          )}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Phone</th>
                    <th className="py-3 px-4 text-right">Total Purchases</th>
                    <th className="py-3 px-4 text-right">Current Payable</th>
                    <th className="py-3 px-4 text-right">Statement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="py-3 px-4 font-medium">{s.name}</td>
                      <td className="py-3 px-4">{s.category || '—'}</td>
                      <td className="py-3 px-4 font-mono text-xs">{s.phone || '—'}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(s.total_purchases)}</td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">{formatMoney(s.current_payable)}</td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void openStatement(s.id)}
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
          </section>
        </div>
      )}

      {subTab === 'purchases' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddPurchase}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <ShoppingCart className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold">Record Supplier Purchase</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
              <div className="lg:col-span-2">
                <select
                  required
                  value={pSupId}
                  onChange={(e) => setPSupId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="">Select supplier...</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <input
                type="date"
                required
                value={pDate}
                onChange={(e) => setPDate(e.target.value)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <input
                type="text"
                value={pInvoice}
                onChange={(e) => setPInvoice(e.target.value)}
                placeholder="Invoice No"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={pTotal}
                onChange={(e) => setPTotal(e.target.value)}
                placeholder="Total (Rs.)"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
              />
              <input
                type="number"
                step="0.01"
                min="0"
                value={pPaid}
                onChange={(e) => setPPaid(e.target.value)}
                placeholder="Paid Now"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
              />
              <div className="lg:col-span-5">
                <input
                  type="text"
                  required
                  value={pDesc}
                  onChange={(e) => setPDesc(e.target.value)}
                  placeholder="Description (e.g. Ammonia gas, Industrial salt...)"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
              >
                Post Purchase
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Supplier</th>
                    <th className="py-2.5 px-4">Description</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                    <th className="py-2.5 px-4 text-right">Paid</th>
                    <th className="py-2.5 px-4 text-right">Returned</th>
                    <th className="py-2.5 px-4 text-right">Payable</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{p.purchase_date}</td>
                      <td className="py-2.5 px-4 font-medium">{p.supplier_name}</td>
                      <td className="py-2.5 px-4">{p.description}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">{formatMoney(p.total_amount)}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">{formatMoney(p.paid_amount)}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-amber-700 dark:text-amber-400 tabular-nums">{formatMoney(p.returned_amount || 0)}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">{formatMoney(p.payable_amount)}</td>
                      <td className="py-2.5 px-4 text-right">
                        {p.payable_amount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setRetPurch(p);
                              setRetAmt('');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Return</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'payments' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddPayment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <Banknote className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold">Record Supplier Settlement</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="lg:col-span-2">
                <select
                  required
                  value={paySupId}
                  onChange={(e) => setPaySupId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="">Select supplier...</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} (Payable: {formatMoney(s.current_payable)})
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="date"
                required
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                placeholder="Amount"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
              />
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
              <div className="lg:col-span-4">
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Optional reference..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
                Post Settlement
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Supplier</th>
                    <th className="py-2.5 px-4">Method</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {payments.map((pm) => (
                    <tr key={pm.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{pm.payment_date}</td>
                      <td className="py-2.5 px-4 font-medium">{pm.supplier_name}</td>
                      <td className="py-2.5 px-4">{pm.method}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-red-700 dark:text-red-400 tabular-nums">
                        {formatMoney(pm.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {retPurch && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handlePurchaseReturn}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Purchase Return · PUR-{retPurch.id}</h3>
              <button type="button" onClick={() => setRetPurch(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">Max returnable payable: {formatMoney(retPurch.payable_amount)}</p>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={retPurch.payable_amount}
              required
              value={retAmt}
              onChange={(e) => setRetAmt(e.target.value)}
              placeholder="Return amount"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
            />
            <input
              type="text"
              value={retReason}
              onChange={(e) => setRetReason(e.target.value)}
              placeholder="Reason"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRetPurch(null)} className="px-4 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
                Confirm Return
              </button>
            </div>
          </form>
        </div>
      )}

      {statementData && !printStatement && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-4xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">Supplier Statement · {statementData.supplier.name}</h3>
                <p className="text-xs text-slate-500 tabular-nums">
                  Closing Payable: {formatMoney(statementData.summary.closingPayable)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPrintStatement(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
                <button type="button" onClick={() => setStatementData(null)} className="cursor-pointer">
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
                    <th className="py-2.5 px-4 text-right">Billed</th>
                    <th className="py-2.5 px-4 text-right">Paid</th>
                    <th className="py-2.5 px-4 text-right">Payable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {statementData.statement.map((l, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{l.date}</td>
                      <td className="py-2.5 px-4 text-xs">{l.type} · {l.reference}</td>
                      <td className="py-2.5 px-4">{l.description}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">{l.billed > 0 ? formatMoney(l.billed) : '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">{l.paid > 0 ? formatMoney(l.paid) : '—'}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">{formatMoney(l.runningPayable)}</td>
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
        title={`Supplier Payable Statement — ${statementData?.supplier.name || ''}`}
        businessName={businessName}
        docNumber={`SUP-${statementData?.supplier.id || ''}`}
        docDate={todayDate()}
      >
        {statementData && (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-400">
                <th className="py-2">Date</th>
                <th className="py-2">Ref</th>
                <th className="py-2">Description</th>
                <th className="py-2 text-right">Billed</th>
                <th className="py-2 text-right">Paid</th>
                <th className="py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {statementData.statement.map((l, i) => (
                <tr key={i}>
                  <td className="py-1.5 font-mono tabular-nums">{l.date}</td>
                  <td className="py-1.5">{l.reference}</td>
                  <td className="py-1.5">{l.description}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{l.billed > 0 ? formatMoney(l.billed) : '—'}</td>
                  <td className="py-1.5 text-right font-mono tabular-nums">{l.paid > 0 ? formatMoney(l.paid) : '—'}</td>
                  <td className="py-1.5 text-right font-mono font-semibold tabular-nums">{formatMoney(l.runningPayable)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PrintModal>
    </div>
  );
}
