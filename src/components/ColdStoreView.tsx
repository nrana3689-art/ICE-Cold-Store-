import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Calculator, Receipt, X, CheckCircle2, ArrowLeftRight, Printer } from 'lucide-react';
import { apiFetch, formatMoney, formatQty, todayDate } from '../lib/api';
import PrintModal from './PrintModal';
import type { AssignmentRow, CustomerRow, PattiMovementRow, PattiRow } from '../types';

interface RentEntryRow {
  id: number;
  assignment_id: number;
  customer_name: string;
  patti_code: string;
  rent_mode: 'daily' | 'monthly';
  period_start: string;
  period_end: string;
  occupied_days: number;
  rate_applied: number;
  amount: number;
  calculation_detail: string;
}

interface RentReceiptRow {
  id: number;
  customer_name: string;
  receipt_date: string;
  amount: number;
  method: string;
  notes: string;
}

export default function ColdStoreView({ businessName }: { businessName?: string | null }) {
  const [subTab, setSubTab] = useState<'assignments' | 'movements' | 'pattis' | 'rent'>('assignments');
  const [pattis, setPattis] = useState<PattiRow[]>([]);
  const [assignments, setAssignments] = useState<AssignmentRow[]>([]);
  const [movements, setMovements] = useState<PattiMovementRow[]>([]);
  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [rentEntries, setRentEntries] = useState<RentEntryRow[]>([]);
  const [rentReceipts, setRentReceipts] = useState<RentReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Add Patti
  const [showPattiForm, setShowPattiForm] = useState(false);
  const [pattiCode, setPattiCode] = useState('');
  const [chamber, setChamber] = useState('');
  const [capacityNote, setCapacityNote] = useState('');

  // Add Assignment
  const [showAssignForm, setShowAssignForm] = useState(false);
  const [assignPattiId, setAssignPattiId] = useState('');
  const [assignCustId, setAssignCustId] = useState('');
  const [commodity, setCommodity] = useState('');
  const [quantityNote, setQuantityNote] = useState('');
  const [locationNote, setLocationNote] = useState('');
  const [initialQty, setInitialQty] = useState('1');
  const [rentMode, setRentMode] = useState<'daily' | 'monthly'>('monthly');
  const [ratePerPatti, setRatePerPatti] = useState('');
  const [graceDays, setGraceDays] = useState('0');
  const [startDate, setStartDate] = useState(todayDate());
  const [endDate, setEndDate] = useState('');

  // Patti Movement Form
  const [movAssignId, setMovAssignId] = useState('');
  const [movDate, setMovDate] = useState(todayDate());
  const [movType, setMovType] = useState<'receive' | 'deliver' | 'damage' | 'missing'>('deliver');
  const [movQty, setMovQty] = useState('');
  const [movWeight, setMovWeight] = useState('0');
  const [movChallan, setMovChallan] = useState('');
  const [movVehicle, setMovVehicle] = useState('');
  const [movNotes, setMovNotes] = useState('');

  // Close Assignment
  const [closingAssign, setClosingAssign] = useState<AssignmentRow | null>(null);
  const [closeDate, setCloseDate] = useState(todayDate());

  // Generate Rent
  const [genAssignId, setGenAssignId] = useState('');
  const [genStart, setGenStart] = useState(`${todayDate().slice(0, 7)}-01`);
  const [genEnd, setGenEnd] = useState(todayDate());

  // Rent Receipt
  const [recCustId, setRecCustId] = useState('');
  const [recDate, setRecDate] = useState(todayDate());
  const [recAmount, setRecAmount] = useState('');
  const [recMethod, setRecMethod] = useState('Cash');
  const [recNotes, setRecNotes] = useState('');

  // Print states
  const [printChallan, setPrintChallan] = useState<PattiMovementRow | null>(null);
  const [printRentReceipt, setPrintRentReceipt] = useState<RentReceiptRow | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [patRes, assRes, movRes, custRes, entRes, recRes] = await Promise.all([
        apiFetch<{ pattis: PattiRow[] }>('/api/pattis'),
        apiFetch<{ assignments: AssignmentRow[] }>('/api/assignments'),
        apiFetch<{ movements: PattiMovementRow[] }>('/api/patti-movements'),
        apiFetch<{ customers: CustomerRow[] }>('/api/customers'),
        apiFetch<{ entries: RentEntryRow[] }>('/api/rent/entries'),
        apiFetch<{ receipts: RentReceiptRow[] }>('/api/rent/receipts'),
      ]);
      setPattis(patRes.pattis);
      setAssignments(assRes.assignments);
      setMovements(movRes.movements);
      setCustomers(custRes.customers);
      setRentEntries(entRes.entries);
      setRentReceipts(recRes.receipts);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load cold store' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreatePatti(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/pattis', {
        method: 'POST',
        body: JSON.stringify({ patti_code: pattiCode, chamber, capacity_note: capacityNote }),
      });
      setPattiCode('');
      setChamber('');
      setCapacityNote('');
      setShowPattiForm(false);
      setFeedback({ type: 'ok', msg: 'Patti added to register.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create patti' });
    }
  }

  async function handleCreateAssignment(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/assignments', {
        method: 'POST',
        body: JSON.stringify({
          patti_id: Number(assignPattiId),
          customer_id: Number(assignCustId),
          commodity,
          quantity_note: quantityNote,
          location_note: locationNote,
          initial_patti_qty: Number(initialQty || 1),
          rent_mode: rentMode,
          rate_per_patti: Number(ratePerPatti),
          grace_days: Number(graceDays || 0),
          start_date: startDate,
          end_date: endDate || null,
        }),
      });
      setCommodity('');
      setQuantityNote('');
      setLocationNote('');
      setRatePerPatti('');
      setEndDate('');
      setShowAssignForm(false);
      setFeedback({ type: 'ok', msg: 'Storage assignment and receiving challan created.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create assignment' });
    }
  }

  async function handleAddMovement(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/patti-movements', {
        method: 'POST',
        body: JSON.stringify({
          assignment_id: Number(movAssignId),
          movement_date: movDate,
          movement_type: movType,
          patti_qty: Number(movQty),
          weight_kg: Number(movWeight || 0),
          challan_no: movChallan,
          vehicle_no: movVehicle,
          notes: movNotes,
        }),
      });
      setMovQty('');
      setMovChallan('');
      setMovVehicle('');
      setMovNotes('');
      setFeedback({ type: 'ok', msg: `Patti ${movType} movement recorded.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Movement failed' });
    }
  }

  async function handleCloseAssignment(e: FormEvent) {
    e.preventDefault();
    if (!closingAssign) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/assignments/${closingAssign.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ end_date: closeDate }),
      });
      setClosingAssign(null);
      setFeedback({ type: 'ok', msg: `Closed Patti ${closingAssign.patti_code} on ${closeDate}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Close failed' });
    }
  }

  async function handleGenerateRent(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const res = await apiFetch<{ createdCount: number; skippedDuplicates: number; totalAmount: number }>(
        '/api/rent/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            assignment_id: genAssignId ? Number(genAssignId) : null,
            period_start: genStart,
            period_end: genEnd,
          }),
        }
      );
      setFeedback({
        type: 'ok',
        msg: `Generated ${res.createdCount} entries totaling ${formatMoney(res.totalAmount)} (${res.skippedDuplicates} duplicates skipped).`,
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Rent generation failed' });
    }
  }

  async function handleRentReceipt(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/rent/receipts', {
        method: 'POST',
        body: JSON.stringify({
          customer_id: Number(recCustId),
          receipt_date: recDate,
          amount: Number(recAmount),
          method: recMethod,
          notes: recNotes,
        }),
      });
      setRecAmount('');
      setRecNotes('');
      setFeedback({ type: 'ok', msg: 'Rent receipt posted to cashbook & accounting.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to post rent receipt' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Cold Store · Pattis, Movements, Challans &amp; Rent
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Receive, deliver, track damaged/missing pattis, apply grace days, and print challans &amp; receipts.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start overflow-x-auto">
          {[
            { id: 'assignments', label: 'Assignments' },
            { id: 'movements', label: 'Patti Movements & Challans' },
            { id: 'pattis', label: `Pattis (${pattis.length})` },
            { id: 'rent', label: 'Rent & Receipts' },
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

      {subTab === 'pattis' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowPattiForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Patti</span>
            </button>
          </div>
          {showPattiForm && (
            <form
              onSubmit={handleCreatePatti}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Patti Code</label>
                  <input
                    type="text"
                    required
                    value={pattiCode}
                    onChange={(e) => setPattiCode(e.target.value)}
                    placeholder="e.g. C1-P01"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Chamber / Room</label>
                  <input
                    type="text"
                    value={chamber}
                    onChange={(e) => setChamber(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Capacity Note</label>
                  <input
                    type="text"
                    value={capacityNote}
                    onChange={(e) => setCapacityNote(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
                  Save Patti
                </button>
              </div>
            </form>
          )}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-6 text-sm text-slate-500">Loading pattis...</div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Patti Code</th>
                    <th className="py-3 px-4">Chamber</th>
                    <th className="py-3 px-4">Capacity</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Current Occupant</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {pattis.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 px-4 font-mono font-medium">{p.patti_code}</td>
                      <td className="py-3 px-4">{p.chamber || '—'}</td>
                      <td className="py-3 px-4">{p.capacity_note || '—'}</td>
                      <td className="py-3 px-4">
                        <span className={p.active_assignment_id ? 'text-amber-700 dark:text-amber-400 font-medium' : 'text-emerald-700 dark:text-emerald-400 font-medium'}>
                          {p.active_assignment_id ? 'Occupied' : 'Available'}
                        </span>
                      </td>
                      <td className="py-3 px-4">{p.occupant_name || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}

      {subTab === 'assignments' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAssignForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Assign &amp; Receive Patti</span>
            </button>
          </div>

          {showAssignForm && (
            <form
              onSubmit={handleCreateAssignment}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <h3 className="text-sm font-semibold">New Storage Assignment &amp; Patti Receiving</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                <div>
                  <label className="block text-xs font-medium mb-1">Patti</label>
                  <select
                    required
                    value={assignPattiId}
                    onChange={(e) => setAssignPattiId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">Select patti...</option>
                    {pattis.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.patti_code} {p.chamber ? `(${p.chamber})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Customer</label>
                  <select
                    required
                    value={assignCustId}
                    onChange={(e) => setAssignCustId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">Select customer...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Rent Mode</label>
                  <select
                    value={rentMode}
                    onChange={(e) => setRentMode(e.target.value as 'daily' | 'monthly')}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="monthly">Monthly (Prorated)</option>
                    <option value="daily">Daily</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Rate / Patti (Rs.)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={ratePerPatti}
                    onChange={(e) => setRatePerPatti(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Grace Days</label>
                  <input
                    type="number"
                    min="0"
                    value={graceDays}
                    onChange={(e) => setGraceDays(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Start Date</label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">End Date (Optional)</label>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Commodity</label>
                  <input
                    type="text"
                    value={commodity}
                    onChange={(e) => setCommodity(e.target.value)}
                    placeholder="Potatoes, Apples..."
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Initial Qty</label>
                  <input
                    type="number"
                    min="1"
                    value={initialQty}
                    onChange={(e) => setInitialQty(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Rack / Location</label>
                  <input
                    type="text"
                    value={locationNote}
                    onChange={(e) => setLocationNote(e.target.value)}
                    placeholder="Row B / Rack 2"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAssignForm(false)}
                  className="px-4 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
                >
                  Save Assignment
                </button>
              </div>
            </form>
          )}

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Patti</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Goods &amp; Location</th>
                    <th className="py-3 px-4 text-right">Qty Balance</th>
                    <th className="py-3 px-4">Rate / Grace</th>
                    <th className="py-3 px-4">Period</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {assignments.map((a) => (
                    <tr key={a.id}>
                      <td className="py-3 px-4 font-mono font-medium">{a.patti_code}</td>
                      <td className="py-3 px-4 font-medium">{a.customer_name}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                        {a.commodity || '—'} {a.location_note ? `· ${a.location_note}` : ''}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        {a.remaining_patti_qty} / {a.initial_patti_qty}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">
                        {a.rent_mode} · {formatMoney(a.rate_per_patti)}
                        {a.grace_days > 0 ? ` (${a.grace_days}d grace)` : ''}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums">
                        {a.start_date} → {a.end_date || 'Ongoing'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {a.status === 'active' ? (
                          <button
                            type="button"
                            onClick={() => {
                              setClosingAssign(a);
                              setCloseDate(todayDate());
                            }}
                            className="px-2.5 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                          >
                            Close
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Closed</span>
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

      {subTab === 'movements' && (
        <div className="space-y-6">
          <form
            onSubmit={handleAddMovement}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <ArrowLeftRight className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold">
                Patti Receiving, Partial Delivery, Damage or Missing Record
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
              <div className="lg:col-span-2">
                <label className="block text-xs font-medium mb-1">Active Assignment</label>
                <select
                  required
                  value={movAssignId}
                  onChange={(e) => setMovAssignId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="">Select patti assignment...</option>
                  {assignments.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.patti_code} · {a.customer_name} (Bal: {a.remaining_patti_qty})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Type</label>
                <select
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as typeof movType)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="receive">Receive (+)</option>
                  <option value="deliver">Deliver (-)</option>
                  <option value="damage">Damage (-)</option>
                  <option value="missing">Missing (-)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Patti Qty</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={movQty}
                  onChange={(e) => setMovQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Weight (kg)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={movWeight}
                  onChange={(e) => setMovWeight(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={movDate}
                  onChange={(e) => setMovDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Challan No</label>
                <input
                  type="text"
                  value={movChallan}
                  onChange={(e) => setMovChallan(e.target.value)}
                  placeholder="Auto"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Vehicle No</label>
                <input
                  type="text"
                  value={movVehicle}
                  onChange={(e) => setMovVehicle(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="lg:col-span-3">
                <label className="block text-xs font-medium mb-1">Notes</label>
                <input
                  type="text"
                  value={movNotes}
                  onChange={(e) => setMovNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
                >
                  Post Movement
                </button>
              </div>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold">Receiving &amp; Delivery Challan Register</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Challan</th>
                    <th className="py-2.5 px-4">Patti &amp; Customer</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4 text-right">Qty / Weight</th>
                    <th className="py-2.5 px-4 text-right">Print</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{m.movement_date}</td>
                      <td className="py-2.5 px-4 font-mono text-xs">{m.challan_no}</td>
                      <td className="py-2.5 px-4">
                        {m.patti_code} · {m.customer_name}
                      </td>
                      <td className="py-2.5 px-4 capitalize text-xs font-medium">{m.movement_type}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums">
                        {m.patti_qty} {m.weight_kg > 0 ? `(${formatQty(m.weight_kg)} kg)` : ''}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setPrintChallan(m)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                        >
                          <Printer className="w-3 h-3" />
                          <span>Challan</span>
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

      {subTab === 'rent' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleGenerateRent}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Calculator className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h3 className="text-sm font-semibold">Generate Storage Rent</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-3">
                  <select
                    value={genAssignId}
                    onChange={(e) => setGenAssignId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">All Assignments</option>
                    {assignments.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.patti_code} · {a.customer_name} ({a.rent_mode})
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="date"
                  required
                  value={genStart}
                  onChange={(e) => setGenStart(e.target.value)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <input
                  type="date"
                  required
                  value={genEnd}
                  onChange={(e) => setGenEnd(e.target.value)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
                >
                  Run Generation
                </button>
              </div>
            </form>

            <form
              onSubmit={handleRentReceipt}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold">Record Direct Rent Receipt</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  required
                  value={recCustId}
                  onChange={(e) => setRecCustId(e.target.value)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="">Select customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Rent Due: {formatMoney(c.rent_due)})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={recAmount}
                  onChange={(e) => setRecAmount(e.target.value)}
                  placeholder="Amount (Rs.)"
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                />
                <input
                  type="date"
                  required
                  value={recDate}
                  onChange={(e) => setRecDate(e.target.value)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <select
                  value={recMethod}
                  onChange={(e) => setRecMethod(e.target.value)}
                  className="px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
                <div className="sm:col-span-2 flex gap-2">
                  <input
                    type="text"
                    value={recNotes}
                    onChange={(e) => setRecNotes(e.target.value)}
                    placeholder="Optional receipt notes..."
                    className="flex-1 px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg cursor-pointer"
                  >
                    Post Receipt
                  </button>
                </div>
              </div>
            </form>
          </div>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold">Rent Calculation Ledger</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Patti</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Period</th>
                    <th className="py-2.5 px-4">Transparent Calculation</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {rentEntries.map((re) => (
                    <tr key={re.id}>
                      <td className="py-2.5 px-4 font-mono text-xs">{re.patti_code}</td>
                      <td className="py-2.5 px-4">{re.customer_name}</td>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">
                        {re.period_start === re.period_end ? re.period_start : `${re.period_start} → ${re.period_end}`}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                        {re.calculation_detail || `${re.occupied_days}d @ ${formatMoney(re.rate_applied)}`}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold tabular-nums">
                        {formatMoney(re.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold">Rent Receipts</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Method</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4 text-right">Print</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {rentReceipts.map((rr) => (
                    <tr key={rr.id}>
                      <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{rr.receipt_date}</td>
                      <td className="py-2.5 px-4 font-medium">{rr.customer_name}</td>
                      <td className="py-2.5 px-4">{rr.method}</td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {formatMoney(rr.amount)}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setPrintRentReceipt(rr)}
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
        </div>
      )}

      {closingAssign && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleCloseAssignment}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Close Patti {closingAssign.patti_code}</h3>
              <button type="button" onClick={() => setClosingAssign(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="date"
              required
              min={closingAssign.start_date}
              value={closeDate}
              onChange={(e) => setCloseDate(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setClosingAssign(null)} className="px-4 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="inline-flex items-center gap-1 px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Confirm Close</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <PrintModal
        open={Boolean(printChallan)}
        onClose={() => setPrintChallan(null)}
        title={`Cold Store ${printChallan?.movement_type === 'receive' ? 'Receiving Receipt' : 'Delivery Challan'}`}
        businessName={businessName}
        docNumber={printChallan?.challan_no}
        docDate={printChallan?.movement_date}
      >
        {printChallan && (
          <div className="space-y-3 text-sm">
            <div>Customer: <strong>{printChallan.customer_name}</strong></div>
            <div>Patti / Chamber: <strong>{printChallan.patti_code} ({printChallan.chamber || 'Main'})</strong></div>
            <div>Commodity: <strong>{printChallan.commodity || 'Stored Goods'}</strong></div>
            <div>Movement Type: <strong className="uppercase">{printChallan.movement_type}</strong></div>
            <div>Quantity: <strong className="tabular-nums">{printChallan.patti_qty} patti</strong> {printChallan.weight_kg > 0 ? `(${printChallan.weight_kg} kg)` : ''}</div>
            {printChallan.vehicle_no && <div>Vehicle No: {printChallan.vehicle_no}</div>}
            {printChallan.notes && <div>Notes: {printChallan.notes}</div>}
          </div>
        )}
      </PrintModal>

      <PrintModal
        open={Boolean(printRentReceipt)}
        onClose={() => setPrintRentReceipt(null)}
        title="Cold Storage Rent Receipt"
        businessName={businessName}
        docNumber={printRentReceipt ? `RREC-${printRentReceipt.id}` : ''}
        docDate={printRentReceipt?.receipt_date}
      >
        {printRentReceipt && (
          <div className="space-y-3 text-sm">
            <div>Customer: <strong>{printRentReceipt.customer_name}</strong></div>
            <div>Payment Method: <strong>{printRentReceipt.method}</strong></div>
            {printRentReceipt.notes && <div>Notes: {printRentReceipt.notes}</div>}
            <div className="pt-4 border-t border-slate-300 text-lg font-bold tabular-nums">
              Rent Received: {formatMoney(printRentReceipt.amount)}
            </div>
          </div>
        )}
      </PrintModal>
    </div>
  );
}
