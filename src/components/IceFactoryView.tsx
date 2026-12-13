import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, SlidersHorizontal, ShoppingBag, Printer, RotateCcw, X } from 'lucide-react';
import { apiFetch, formatMoney, formatQty, todayDate } from '../lib/api';
import PrintModal from './PrintModal';
import type { CustomerRow } from '../types';

interface ProductionBatch {
  id: number;
  production_date: string;
  shift: string;
  batch_no: string;
  unit: 'block' | 'kg';
  produced_qty: number;
  wastage_qty: number;
  damaged_qty: number;
  good_qty: number;
  weight_kg: number;
  utility_cost: number;
  notes: string;
}

interface StockMovement {
  id: number;
  movement_date: string;
  unit: 'block' | 'kg';
  movement_type: string;
  qty_delta: number;
  notes: string;
}

interface IceSaleRow {
  id: number;
  customer_id: number | null;
  customer_name: string;
  sale_date: string;
  unit: 'block' | 'kg';
  price_tier: string;
  quantity: number;
  returned_qty: number;
  rate_per_unit: number;
  discount_amount: number;
  total_amount: number;
  paid_amount: number;
  balance_due: number;
  payment_method: string;
  notes: string;
}

export default function IceFactoryView({ businessName }: { businessName?: string | null }) {
  const [subTab, setSubTab] = useState<'sales' | 'production' | 'stock'>('sales');
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [sales, setSales] = useState<IceSaleRow[]>([]);
  const [stockSummary, setStockSummary] = useState<{
    block: { hasMovements: boolean; balance: number };
    kg: { hasMovements: boolean; balance: number };
    movements: StockMovement[];
  }>({
    block: { hasMovements: false, balance: 0 },
    kg: { hasMovements: false, balance: 0 },
    movements: [],
  });
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Sale Form
  const [saleCustomerId, setSaleCustomerId] = useState('');
  const [saleDate, setSaleDate] = useState(todayDate());
  const [saleUnit, setSaleUnit] = useState<'block' | 'kg'>('block');
  const [priceTier, setPriceTier] = useState<'retail' | 'wholesale'>('retail');
  const [saleQty, setSaleQty] = useState('');
  const [saleRate, setSaleRate] = useState('');
  const [saleDiscount, setSaleDiscount] = useState('0');
  const [salePaid, setSalePaid] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [saleNotes, setSaleNotes] = useState('');

  // Sale Return Modal
  const [returnSale, setReturnSale] = useState<IceSaleRow | null>(null);
  const [retQty, setRetQty] = useState('');
  const [retReason, setRetReason] = useState('');

  // Print Invoice
  const [printInvoice, setPrintInvoice] = useState<IceSaleRow | null>(null);

  // Production Form
  const [prodDate, setProdDate] = useState(todayDate());
  const [prodShift, setProdShift] = useState('Day');
  const [batchNo, setBatchNo] = useState('');
  const [prodUnit, setProdUnit] = useState<'block' | 'kg'>('block');
  const [producedQty, setProducedQty] = useState('');
  const [wastageQty, setWastageQty] = useState('0');
  const [damagedQty, setDamagedQty] = useState('0');
  const [weightKg, setWeightKg] = useState('0');
  const [utilityCost, setUtilityCost] = useState('0');
  const [prodNotes, setProdNotes] = useState('');

  // Stock Adjustment Form
  const [adjDate, setAdjDate] = useState(todayDate());
  const [adjUnit, setAdjUnit] = useState<'block' | 'kg'>('block');
  const [adjType, setAdjType] = useState<'adjustment' | 'damage'>('adjustment');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjNotes, setAdjNotes] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [custRes, batchRes, saleRes, stockRes] = await Promise.all([
        apiFetch<{ customers: CustomerRow[] }>('/api/customers'),
        apiFetch<{ batches: ProductionBatch[] }>('/api/production'),
        apiFetch<{ sales: IceSaleRow[] }>('/api/sales'),
        apiFetch<{
          block: { hasMovements: boolean; balance: number };
          kg: { hasMovements: boolean; balance: number };
          movements: StockMovement[];
        }>('/api/stock/summary'),
      ]);
      setCustomers(custRes.customers);
      setBatches(batchRes.batches);
      setSales(saleRes.sales);
      setStockSummary(stockRes);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load ice factory' });
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleRecordSale(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: saleCustomerId ? Number(saleCustomerId) : null,
          sale_date: saleDate,
          unit: saleUnit,
          price_tier: priceTier,
          quantity: Number(saleQty),
          rate_per_unit: Number(saleRate),
          discount_amount: Number(saleDiscount || 0),
          paid_amount: Number(salePaid || 0),
          payment_method: paymentMethod,
          notes: saleNotes,
        }),
      });
      setSaleQty('');
      setSaleRate('');
      setSaleDiscount('0');
      setSalePaid('');
      setSaleNotes('');
      setFeedback({ type: 'ok', msg: 'Ice sale recorded & posted to accounting.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Sale failed' });
    }
  }

  async function handleSaleReturn(e: FormEvent) {
    e.preventDefault();
    if (!returnSale) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/sales/${returnSale.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          return_date: todayDate(),
          quantity: Number(retQty),
          reason: retReason,
        }),
      });
      setReturnSale(null);
      setRetQty('');
      setRetReason('');
      setFeedback({ type: 'ok', msg: 'Ice sale return processed & stock restored.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Return failed' });
    }
  }

  async function handleRecordProduction(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/production', {
        method: 'POST',
        body: JSON.stringify({
          production_date: prodDate,
          shift: prodShift,
          batch_no: batchNo,
          unit: prodUnit,
          produced_qty: Number(producedQty),
          wastage_qty: Number(wastageQty || 0),
          damaged_qty: Number(damagedQty || 0),
          weight_kg: Number(weightKg || 0),
          utility_cost: Number(utilityCost || 0),
          notes: prodNotes,
        }),
      });
      setBatchNo('');
      setProducedQty('');
      setWastageQty('0');
      setDamagedQty('0');
      setProdNotes('');
      setFeedback({ type: 'ok', msg: 'Production batch posted to stock ledger.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Production failed' });
    }
  }

  async function handleAdjustStock(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/stock/adjust', {
        method: 'POST',
        body: JSON.stringify({
          movement_date: adjDate,
          unit: adjUnit,
          movement_type: adjType,
          qty_delta: Number(adjDelta),
          notes: adjNotes,
        }),
      });
      setAdjDelta('');
      setAdjNotes('');
      setFeedback({ type: 'ok', msg: 'Stock adjustment posted.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Adjustment failed' });
    }
  }

  const computedTotal = Math.max(
    0,
    Number(saleQty || 0) * Number(saleRate || 0) - Number(saleDiscount || 0)
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Ice Factory · Production, Stock, Sales &amp; Returns
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track shift batches, damaged ice, retail/wholesale billing, sale returns, and printable invoices.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {[
            { id: 'sales', label: 'Ice Sales' },
            { id: 'production', label: 'Production' },
            { id: 'stock', label: 'Stock Ledger' },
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

      <div className="grid grid-cols-1 sm:grid-cols-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
        <div className="p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Block / Silli Stock</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {formatQty(stockSummary.block.balance)} blocks
            </div>
          </div>
          <span
            className={`text-xs font-medium ${
              stockSummary.block.hasMovements && stockSummary.block.balance <= 20
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-500'
            }`}
          >
            {stockSummary.block.hasMovements
              ? stockSummary.block.balance <= 20
                ? 'Low Stock Alert'
                : 'Tracked Stock'
              : 'Untracked'}
          </span>
        </div>
        <div className="p-5 flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Crushed / Kg Stock</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">
              {formatQty(stockSummary.kg.balance)} kg
            </div>
          </div>
          <span
            className={`text-xs font-medium ${
              stockSummary.kg.hasMovements && stockSummary.kg.balance <= 200
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-500'
            }`}
          >
            {stockSummary.kg.hasMovements
              ? stockSummary.kg.balance <= 200
                ? 'Low Stock Alert'
                : 'Tracked Stock'
              : 'Untracked'}
          </span>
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

      {subTab === 'sales' && (
        <div className="space-y-6">
          <form
            onSubmit={handleRecordSale}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h3 className="text-sm font-semibold">Record Ice Sale</h3>
              </div>
              <span className="text-xs font-mono font-semibold tabular-nums">
                Net Total: {formatMoney(computedTotal)}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium mb-1">Customer</label>
                <select
                  value={saleCustomerId}
                  onChange={(e) => setSaleCustomerId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="">Walk-in Cash Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={saleDate}
                  onChange={(e) => setSaleDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Unit</label>
                <select
                  value={saleUnit}
                  onChange={(e) => setSaleUnit(e.target.value as 'block' | 'kg')}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="block">Block / Silli</option>
                  <option value="kg">Kilogram (kg)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Price Tier</label>
                <select
                  value={priceTier}
                  onChange={(e) => setPriceTier(e.target.value as 'retail' | 'wholesale')}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="retail">Retail</option>
                  <option value="wholesale">Wholesale</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Quantity</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={saleQty}
                  onChange={(e) => setSaleQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Rate / Unit</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={saleRate}
                  onChange={(e) => setSaleRate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Discount (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={saleDiscount}
                  onChange={(e) => setSaleDiscount(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Paid Now (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={salePaid}
                  onChange={(e) => setSalePaid(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Payment Method</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>
              <div className="lg:col-span-4">
                <input
                  type="text"
                  value={saleNotes}
                  onChange={(e) => setSaleNotes(e.target.value)}
                  placeholder="Optional invoice notes..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <button
                  type="submit"
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
                >
                  Post Ice Sale
                </button>
              </div>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold">Ice Sales Register</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4 text-right">Qty / Tier</th>
                    <th className="py-2.5 px-4 text-right">Net Total</th>
                    <th className="py-2.5 px-4 text-right">Paid</th>
                    <th className="py-2.5 px-4 text-right">Due</th>
                    <th className="py-2.5 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {sales.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{s.sale_date}</td>
                      <td className="py-2.5 px-4 font-medium">{s.customer_name}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                        {formatQty(s.quantity)} {s.unit} · {s.price_tier || 'retail'}
                        {s.returned_qty > 0 ? ` (-${s.returned_qty} ret)` : ''}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                        {formatMoney(s.total_amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatMoney(s.paid_amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatMoney(s.balance_due)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPrintInvoice(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            <span>Invoice</span>
                          </button>
                          {s.quantity - (s.returned_qty || 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setReturnSale(s);
                                setRetQty('');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Return</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'production' && (
        <div className="space-y-6">
          <form
            onSubmit={handleRecordProduction}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <Plus className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold">Log Ice Production Batch</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={prodDate}
                  onChange={(e) => setProdDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Shift</label>
                <select
                  value={prodShift}
                  onChange={(e) => setProdShift(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="Day">Day Shift</option>
                  <option value="Night">Night Shift</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Batch No</label>
                <input
                  type="text"
                  required
                  value={batchNo}
                  onChange={(e) => setBatchNo(e.target.value)}
                  placeholder="B-101"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Unit</label>
                <select
                  value={prodUnit}
                  onChange={(e) => setProdUnit(e.target.value as 'block' | 'kg')}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="block">Block / Silli</option>
                  <option value="kg">Kilogram (kg)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Produced Qty</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={producedQty}
                  onChange={(e) => setProducedQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Wastage Qty</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={wastageQty}
                  onChange={(e) => setWastageQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Damaged Qty</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={damagedQty}
                  onChange={(e) => setDamagedQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Weight (kg)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={weightKg}
                  onChange={(e) => setWeightKg(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Utility Cost (Rs.)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={utilityCost}
                  onChange={(e) => setUtilityCost(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
                >
                  Post Batch
                </button>
              </div>
            </div>
            <input
              type="text"
              value={prodNotes}
              onChange={(e) => setProdNotes(e.target.value)}
              placeholder="Raw material / ammonia / notes..."
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date &amp; Shift</th>
                    <th className="py-2.5 px-4">Batch</th>
                    <th className="py-2.5 px-4 text-right">Produced</th>
                    <th className="py-2.5 px-4 text-right">Waste / Dmg</th>
                    <th className="py-2.5 px-4 text-right">Good Posted</th>
                    <th className="py-2.5 px-4 text-right">Utility Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {batches.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">
                        {b.production_date} · {b.shift || 'Day'}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-medium">
                        {b.batch_no} ({b.unit})
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                        {formatQty(b.produced_qty)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-red-700 dark:text-red-400 tabular-nums">
                        {formatQty(b.wastage_qty)} / {formatQty(b.damaged_qty || 0)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatQty(b.good_qty)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                        {formatMoney(b.utility_cost || 0)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {subTab === 'stock' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAdjustStock}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <SlidersHorizontal className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold">Stock Adjustment or Damage Write-off</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
              <input
                type="date"
                required
                value={adjDate}
                onChange={(e) => setAdjDate(e.target.value)}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <select
                value={adjUnit}
                onChange={(e) => setAdjUnit(e.target.value as 'block' | 'kg')}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="block">Block / Silli</option>
                <option value="kg">Kilogram (kg)</option>
              </select>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as 'adjustment' | 'damage')}
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="adjustment">Adjustment (+/-)</option>
                <option value="damage">Damaged Ice (-)</option>
              </select>
              <input
                type="number"
                step="0.01"
                required
                value={adjDelta}
                onChange={(e) => setAdjDelta(e.target.value)}
                placeholder="Qty"
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
              />
              <input
                type="text"
                value={adjNotes}
                onChange={(e) => setAdjNotes(e.target.value)}
                placeholder="Reason..."
                className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
              >
                Apply
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Unit</th>
                    <th className="py-2.5 px-4 text-right">Change</th>
                    <th className="py-2.5 px-4">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {stockSummary.movements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{m.movement_date}</td>
                      <td className="py-2.5 px-4 capitalize">{m.movement_type.replace('_', ' ')}</td>
                      <td className="py-2.5 px-4">{m.unit}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums ${
                          m.qty_delta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                        }`}
                      >
                        {m.qty_delta > 0 ? `+${formatQty(m.qty_delta)}` : formatQty(m.qty_delta)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{m.notes || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {returnSale && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaleReturn}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Return Ice · Invoice #{returnSale.id}</h3>
              <button type="button" onClick={() => setReturnSale(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Max returnable: {formatQty(returnSale.quantity - (returnSale.returned_qty || 0))} {returnSale.unit}
            </p>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={returnSale.quantity - (returnSale.returned_qty || 0)}
              required
              value={retQty}
              onChange={(e) => setRetQty(e.target.value)}
              placeholder="Return quantity"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
            />
            <input
              type="text"
              value={retReason}
              onChange={(e) => setRetReason(e.target.value)}
              placeholder="Return reason"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReturnSale(null)} className="px-4 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
                Process Return
              </button>
            </div>
          </form>
        </div>
      )}

      <PrintModal
        open={Boolean(printInvoice)}
        onClose={() => setPrintInvoice(null)}
        title="Ice Sale Tax / Delivery Invoice"
        businessName={businessName}
        docNumber={printInvoice ? `ICE-${printInvoice.id}` : ''}
        docDate={printInvoice?.sale_date}
      >
        {printInvoice && (
          <div className="space-y-4 text-sm">
            <div>Customer: <strong>{printInvoice.customer_name}</strong></div>
            <div>Price Tier: <strong className="capitalize">{printInvoice.price_tier || 'retail'}</strong> · Method: <strong>{printInvoice.payment_method || 'Cash'}</strong></div>
            <table className="w-full text-left border-collapse text-xs border-y border-slate-300">
              <thead>
                <tr className="border-b border-slate-300">
                  <th className="py-2">Description</th>
                  <th className="py-2 text-right">Qty</th>
                  <th className="py-2 text-right">Rate</th>
                  <th className="py-2 text-right">Discount</th>
                  <th className="py-2 text-right">Net Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="py-2">Ice ({printInvoice.unit})</td>
                  <td className="py-2 text-right font-mono tabular-nums">{formatQty(printInvoice.quantity)}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{formatMoney(printInvoice.rate_per_unit)}</td>
                  <td className="py-2 text-right font-mono tabular-nums">{formatMoney(printInvoice.discount_amount || 0)}</td>
                  <td className="py-2 text-right font-mono font-semibold tabular-nums">{formatMoney(printInvoice.total_amount)}</td>
                </tr>
              </tbody>
            </table>
            <div className="text-right space-y-1 text-xs tabular-nums">
              <div>Paid: <strong>{formatMoney(printInvoice.paid_amount)}</strong></div>
              <div>Balance Due: <strong>{formatMoney(printInvoice.balance_due)}</strong></div>
            </div>
          </div>
        )}
      </PrintModal>
    </div>
  );
}
