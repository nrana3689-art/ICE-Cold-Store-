import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  LogOut,
  Plus,
  Search,
  KeyRound,
  Power,
  PencilLine,
  Trash2,
  CreditCard,
  Megaphone,
  LifeBuoy,
  DatabaseBackup,
  Settings,
  Sun,
  Moon,
  Languages,
  X,
} from 'lucide-react';
import { apiFetch, downloadAuthenticatedBackup, formatMoney, todayDate } from '../lib/api';
import { translate, type LangCode, type ThemeMode } from '../lib/i18n';
import type {
  AnnouncementRow,
  AuthUser,
  SubscriptionPaymentRow,
  SupportTicketRow,
  TenantBusiness,
} from '../types';

interface OwnerPanelProps {
  user: AuthUser;
  onLogout: () => void;
  lang: LangCode;
  onToggleLang: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

interface AuditLogRow {
  id: number;
  actor_username: string;
  action: string;
  entity_type: string;
  summary: string;
  created_at: string;
}

interface PlatformSummary {
  total_businesses: number;
  active_businesses: number;
  suspended_businesses: number;
  subscription_revenue: number;
  open_tickets: number;
  total_customers: number;
  total_employees: number;
}

export default function OwnerPanel({
  user,
  onLogout,
  lang,
  onToggleLang,
  theme,
  onToggleTheme,
}: OwnerPanelProps) {
  const [tab, setTab] = useState<
    'tenants' | 'subscriptions' | 'announcements' | 'tickets' | 'settings' | 'audit'
  >('tenants');
  const [businesses, setBusinesses] = useState<TenantBusiness[]>([]);
  const [payments, setPayments] = useState<SubscriptionPaymentRow[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementRow[]>([]);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [summary, setSummary] = useState<PlatformSummary | null>(null);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Create Tenant Form
  const [showCreate, setShowCreate] = useState(false);
  const [bizName, setBizName] = useState('');
  const [moduleScope, setModuleScope] = useState('Cold Store + Ice Factory');
  const [plan, setPlan] = useState('Pro');
  const [expiry, setExpiry] = useState('');
  const [adminUser, setAdminUser] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit Tenant Modal
  const [editingBiz, setEditingBiz] = useState<TenantBusiness | null>(null);
  const [editName, setEditName] = useState('');
  const [editPlan, setEditPlan] = useState('Pro');
  const [editExpiry, setEditExpiry] = useState('');
  const [editScope, setEditScope] = useState('Cold Store + Ice Factory');

  // Reset Password Modal
  const [resetBiz, setResetBiz] = useState<TenantBusiness | null>(null);
  const [newPassword, setNewPassword] = useState('');

  // Subscription Payment Form
  const [payBizId, setPayBizId] = useState('');
  const [payDate, setPayDate] = useState(todayDate());
  const [payAmount, setPayAmount] = useState('');
  const [payPlan, setPayPlan] = useState('Pro');
  const [payMonths, setPayMonths] = useState('1');
  const [payMethod, setPayMethod] = useState('Bank Transfer');
  const [payRef, setPayRef] = useState('');
  const [extendExpiry, setExtendExpiry] = useState(true);

  // Announcement Form
  const [annTitle, setAnnTitle] = useState('');
  const [annMessage, setAnnMessage] = useState('');
  const [annSeverity, setAnnSeverity] = useState<'info' | 'warning' | 'urgent'>('info');

  // Ticket reply
  const [replyTicket, setReplyTicket] = useState<SupportTicketRow | null>(null);
  const [replyStatus, setReplyStatus] = useState<'open' | 'in_progress' | 'resolved'>('resolved');
  const [replyText, setReplyText] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [bizRes, sumRes, payRes, annRes, tickRes, setRes, audRes] = await Promise.all([
        apiFetch<{ businesses: TenantBusiness[] }>('/api/platform/businesses'),
        apiFetch<{ summary: PlatformSummary }>('/api/platform/summary'),
        apiFetch<{ payments: SubscriptionPaymentRow[] }>('/api/platform/payments'),
        apiFetch<{ announcements: AnnouncementRow[] }>('/api/platform/announcements'),
        apiFetch<{ tickets: SupportTicketRow[] }>('/api/platform/tickets'),
        apiFetch<{ settings: Record<string, string> }>('/api/platform/settings'),
        apiFetch<{ logs: AuditLogRow[] }>('/api/platform/audit'),
      ]);
      setBusinesses(bizRes.businesses);
      setSummary(sumRes.summary);
      setPayments(payRes.payments);
      setAnnouncements(annRes.announcements);
      setTickets(tickRes.tickets);
      setSettings(setRes.settings);
      setAuditLogs(audRes.logs);
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to load platform control center',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateTenant(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setCreating(true);
    try {
      await apiFetch('/api/platform/businesses', {
        method: 'POST',
        body: JSON.stringify({
          name: bizName,
          module_scope: moduleScope,
          plan,
          subscription_expiry: expiry || null,
          admin_username: adminUser,
          admin_password: adminPass,
        }),
      });
      setBizName('');
      setExpiry('');
      setAdminUser('');
      setAdminPass('');
      setShowCreate(false);
      setFeedback({ type: 'ok', msg: 'Customer business and Business Admin created.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Create failed' });
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleStatus(biz: TenantBusiness) {
    setFeedback(null);
    const nextStatus = biz.status === 'active' ? 'suspended' : 'active';
    try {
      await apiFetch(`/api/platform/businesses/${biz.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setFeedback({ type: 'ok', msg: `${biz.name} is now ${nextStatus}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Status update failed' });
    }
  }

  async function handleDeleteTenant(biz: TenantBusiness) {
    setFeedback(null);
    try {
      await apiFetch(`/api/platform/businesses/${biz.id}`, { method: 'DELETE' });
      setFeedback({ type: 'ok', msg: `Deleted tenant "${biz.name}".` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Delete failed' });
    }
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingBiz) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/platform/businesses/${editingBiz.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          plan: editPlan,
          subscription_expiry: editExpiry || null,
          module_scope: editScope,
        }),
      });
      setEditingBiz(null);
      setFeedback({ type: 'ok', msg: 'Business details updated.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Update failed' });
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetBiz) return;
    setFeedback(null);
    try {
      await apiFetch(`/api/platform/businesses/${resetBiz.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ new_password: newPassword }),
      });
      setResetBiz(null);
      setNewPassword('');
      setFeedback({ type: 'ok', msg: `Password reset for ${resetBiz.admin_username || resetBiz.name}.` });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Password reset failed' });
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/platform/payments', {
        method: 'POST',
        body: JSON.stringify({
          business_id: Number(payBizId),
          payment_date: payDate,
          amount: Number(payAmount),
          plan: payPlan,
          period_months: Number(payMonths),
          method: payMethod,
          reference_no: payRef,
          extend_expiry: extendExpiry,
        }),
      });
      setPayAmount('');
      setPayRef('');
      setFeedback({ type: 'ok', msg: 'Subscription payment recorded.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Payment failed' });
    }
  }

  async function handlePublishAnnouncement(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/platform/announcements', {
        method: 'POST',
        body: JSON.stringify({ title: annTitle, message: annMessage, severity: annSeverity }),
      });
      setAnnTitle('');
      setAnnMessage('');
      setFeedback({ type: 'ok', msg: 'Global announcement published.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Publish failed' });
    }
  }

  async function handleToggleAnnouncement(a: AnnouncementRow) {
    try {
      await apiFetch(`/api/platform/announcements/${a.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: a.active ? 0 : 1 }),
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Toggle failed' });
    }
  }

  async function handleReplyTicket(e: FormEvent) {
    e.preventDefault();
    if (!replyTicket) return;
    try {
      await apiFetch(`/api/platform/tickets/${replyTicket.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: replyStatus, owner_reply: replyText }),
      });
      setReplyTicket(null);
      setReplyText('');
      setFeedback({ type: 'ok', msg: 'Ticket updated.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Ticket update failed' });
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/platform/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setFeedback({ type: 'ok', msg: 'System settings saved.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Save failed' });
    }
  }

  const today = todayDate();
  const filtered = businesses.filter((b) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      b.name.toLowerCase().includes(q) ||
      (b.admin_username || '').toLowerCase().includes(q) ||
      b.plan.toLowerCase().includes(q)
    );
  });

  const expiredCount = businesses.filter((b) => b.subscription_expiry && b.subscription_expiry < today).length;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 sm:px-8 py-4 flex items-center justify-between gap-4 overflow-x-auto">
        <span className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          {translate(lang, 'appTitle')}
        </span>

        <nav className="flex items-center gap-5 text-sm font-medium shrink-0">
          {[
            { id: 'tenants', label: 'Businesses' },
            { id: 'subscriptions', label: 'Subscriptions' },
            { id: 'announcements', label: 'Announcements' },
            { id: 'tickets', label: `Support (${summary?.open_tickets ?? 0})` },
            { id: 'settings', label: 'Settings & Backup' },
            { id: 'audit', label: 'Audit Logs' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as typeof tab)}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === item.id
                  ? 'border-sky-700 dark:border-sky-400 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{lang === 'en' ? 'اردو' : 'EN'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="p-1.5 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <span className="hidden xl:inline text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap px-1">
            Super Admin · {user.username}
          </span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{translate(lang, 'signOut')}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 sm:px-8 py-8 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Super Admin Console · SaaS Platform Administration
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Platform Operations &amp; Tenant Governance
            </h1>
          </div>
          {tab === 'tenants' && (
            <button
              type="button"
              onClick={() => setShowCreate((prev) => !prev)}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{showCreate ? 'Close Form' : 'Register Business'}</span>
            </button>
          )}
        </div>

        {feedback && (
          <div
            role="status"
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

        <div className="grid grid-cols-2 lg:grid-cols-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Total Businesses</div>
            <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
              {summary?.total_businesses ?? businesses.length}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Active</div>
            <div className="mt-1 text-2xl font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
              {summary?.active_businesses ?? 0}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Expired Subscriptions</div>
            <div className="mt-1 text-2xl font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
              {expiredCount}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Subscription Revenue</div>
            <div className="mt-1 text-2xl font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
              {formatMoney(summary?.subscription_revenue ?? 0)}
            </div>
          </div>
          <div className="p-5">
            <div className="text-xs text-slate-500 dark:text-slate-400">Platform Footprint</div>
            <div className="mt-1 text-sm font-medium text-slate-700 dark:text-slate-300 tabular-nums">
              {summary?.total_customers ?? 0} customers · {summary?.total_employees ?? 0} staff
            </div>
          </div>
        </div>

        {tab === 'tenants' && showCreate && (
          <form
            onSubmit={handleCreateTenant}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-slate-800 pb-3">
              Register New Customer Business
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Business Name
                </label>
                <input
                  type="text"
                  required
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="e.g. Al-Noor Ice & Cold Storage"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Operations Scope
                </label>
                <select
                  value={moduleScope}
                  onChange={(e) => setModuleScope(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="Cold Store + Ice Factory">Cold Store + Ice Factory</option>
                  <option value="Cold Store Only">Cold Store Only</option>
                  <option value="Ice Factory Only">Ice Factory Only</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subscription Plan
                </label>
                <select
                  value={plan}
                  onChange={(e) => setPlan(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  <option value="Starter">Starter</option>
                  <option value="Standard">Standard</option>
                  <option value="Pro">Pro</option>
                  <option value="Enterprise">Enterprise</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subscription Expiry (Optional)
                </label>
                <input
                  type="date"
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Business Admin Username
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={adminUser}
                  onChange={(e) => setAdminUser(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Temporary Password (min 12 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={12}
                  value={adminPass}
                  onChange={(e) => setAdminPass(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                {creating ? 'Creating...' : 'Create Tenant Business'}
              </button>
            </div>
          </form>
        )}

        {tab === 'tenants' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Registered Businesses &amp; Usage Stats
              </h2>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search business, admin, or plan..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            </div>

            {loading ? (
              <div className="p-8 text-sm text-slate-500">Loading tenant directory...</div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">No businesses found.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="py-3 px-4">Business</th>
                      <th className="py-3 px-4">Admin</th>
                      <th className="py-3 px-4">Scope &amp; Plan</th>
                      <th className="py-3 px-4">Usage</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4">Expiry</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {filtered.map((b) => {
                      const isExpired = Boolean(b.subscription_expiry && b.subscription_expiry < today);
                      return (
                        <tr key={b.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">{b.name}</td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                            {b.admin_username || '—'}
                          </td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                            {b.module_scope} · <span className="font-medium">{b.plan}</span>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {b.customer_count ?? 0} cust · {b.patti_count ?? 0} patti · {b.sales_count ?? 0} sales
                          </td>
                          <td className="py-3 px-4">
                            <span
                              className={`font-medium ${
                                b.status === 'active'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-700 dark:text-red-400'
                              }`}
                            >
                              {b.status === 'active' ? 'Active' : 'Suspended'}
                            </span>
                            {isExpired && (
                              <span className="ml-1.5 text-xs text-amber-700 dark:text-amber-400 font-medium">
                                · Expired
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                            {b.subscription_expiry || 'No expiry'}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBiz(b);
                                  setEditName(b.name);
                                  setEditPlan(b.plan);
                                  setEditExpiry(b.subscription_expiry || '');
                                  setEditScope(b.module_scope);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                              >
                                <PencilLine className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setResetBiz(b);
                                  setNewPassword('');
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>Password</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleStatus(b)}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border rounded-md cursor-pointer ${
                                  b.status === 'active'
                                    ? 'text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800'
                                    : 'text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                                }`}
                              >
                                <Power className="w-3.5 h-3.5" />
                                <span>{b.status === 'active' ? 'Suspend' : 'Activate'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteTenant(b)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'subscriptions' && (
          <div className="space-y-6">
            <form
              onSubmit={handleRecordPayment}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <CreditCard className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Record Subscription Payment &amp; Renewal
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business
                  </label>
                  <select
                    required
                    value={payBizId}
                    onChange={(e) => setPayBizId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="">Select business...</option>
                    {businesses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} ({b.plan})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Amount (Rs.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Plan &amp; Months
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={payPlan}
                      onChange={(e) => setPayPlan(e.target.value)}
                      className="flex-1 px-2 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                    >
                      <option value="Starter">Starter</option>
                      <option value="Standard">Standard</option>
                      <option value="Pro">Pro</option>
                      <option value="Enterprise">Enterprise</option>
                    </select>
                    <input
                      type="number"
                      min="1"
                      max="36"
                      value={payMonths}
                      onChange={(e) => setPayMonths(e.target.value)}
                      className="w-16 px-2 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Method / Ref
                  </label>
                  <input
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="Ref # / Bank"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={extendExpiry}
                    onChange={(e) => setExtendExpiry(e.target.checked)}
                  />
                  <span>Automatically extend business expiry by {payMonths} month(s) and reactivate</span>
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    className="px-3 py-2 text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Online Card">Online Card</option>
                  </select>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
                  >
                    Record Payment
                  </button>
                </div>
              </div>
            </form>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Subscription Payment History
                </h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Business</th>
                      <th className="py-2.5 px-4">Plan &amp; Period</th>
                      <th className="py-2.5 px-4">Method &amp; Ref</th>
                      <th className="py-2.5 px-4 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums">{p.payment_date}</td>
                        <td className="py-2.5 px-4 font-medium">{p.business_name}</td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {p.plan} · {p.period_months} mo
                        </td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {p.method} {p.reference_no ? `· ${p.reference_no}` : ''}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                          {formatMoney(p.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {tab === 'announcements' && (
          <div className="space-y-6">
            <form
              onSubmit={handlePublishAnnouncement}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <Megaphone className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Broadcast Global Announcement to All Tenant Dashboards
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Title
                  </label>
                  <input
                    type="text"
                    required
                    value={annTitle}
                    onChange={(e) => setAnnTitle(e.target.value)}
                    placeholder="e.g. Scheduled Maintenance Window"
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Severity
                  </label>
                  <select
                    value={annSeverity}
                    onChange={(e) => setAnnSeverity(e.target.value as 'info' | 'warning' | 'urgent')}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  >
                    <option value="info">Info</option>
                    <option value="warning">Warning</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Message
                </label>
                <textarea
                  required
                  rows={2}
                  value={annMessage}
                  onChange={(e) => setAnnMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
                >
                  Publish Announcement
                </button>
              </div>
            </form>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
              {announcements.map((a) => (
                <div key={a.id} className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {a.title} · <span className="text-xs font-normal text-slate-500">{a.severity}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{a.message}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleAnnouncement(a)}
                    className="px-3 py-1 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                  >
                    {a.active ? 'Disable' : 'Activate'}
                  </button>
                </div>
              ))}
            </section>
          </div>
        )}

        {tab === 'tickets' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
              <LifeBuoy className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Customer Business Support &amp; Complaint Tickets
              </h2>
            </div>
            {tickets.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No support tickets yet.</div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {tickets.map((t) => (
                  <div key={t.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white">
                        #{t.id} · {t.subject}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {t.business_name} · Submitted by {t.submitted_by} · Status: {t.status}
                      </div>
                      <p className="text-sm text-slate-700 dark:text-slate-300">{t.message}</p>
                      {t.owner_reply && (
                        <p className="text-xs text-sky-700 dark:text-sky-400">
                          Super Admin Reply: {t.owner_reply}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTicket(t);
                        setReplyStatus(t.status);
                        setReplyText(t.owner_reply || '');
                      }}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg self-start cursor-pointer"
                    >
                      Respond / Resolve
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {tab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSaveSettings}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <Settings className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">System Settings</h2>
              </div>
              {Object.entries(settings).map(([k, v]) => (
                <div key={k}>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {k}
                  </label>
                  <input
                    type="text"
                    value={v}
                    onChange={(e) => setSettings((prev) => ({ ...prev, [k]: e.target.value }))}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                  />
                </div>
              ))}
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                Save System Settings
              </button>
            </form>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <DatabaseBackup className="w-4 h-4 text-sky-700 dark:text-sky-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Database Backup &amp; Export
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Download a complete, point-in-time JSON snapshot of all tenant businesses, ledgers,
                journals, pattis, ice production, attendance, and payroll tables.
              </p>
              <button
                type="button"
                onClick={() => void downloadAuthenticatedBackup()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                <DatabaseBackup className="w-4 h-4" />
                <span>Download Full Database Backup (JSON)</span>
              </button>
            </section>
          </div>
        )}

        {tab === 'audit' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Platform Audit Trail
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Summary</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {auditLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {log.created_at}
                      </td>
                      <td className="py-3 px-4 font-medium">{log.actor_username}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-400">
                        {log.action} · {log.entity_type}
                      </td>
                      <td className="py-3 px-4">{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {editingBiz && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Edit Business · {editingBiz.name}</h3>
              <button type="button" onClick={() => setEditingBiz(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Business Name</label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Operations Scope</label>
              <select
                value={editScope}
                onChange={(e) => setEditScope(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="Cold Store + Ice Factory">Cold Store + Ice Factory</option>
                <option value="Cold Store Only">Cold Store Only</option>
                <option value="Ice Factory Only">Ice Factory Only</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Plan</label>
              <select
                value={editPlan}
                onChange={(e) => setEditPlan(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="Starter">Starter</option>
                <option value="Standard">Standard</option>
                <option value="Pro">Pro</option>
                <option value="Enterprise">Enterprise</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subscription Expiry</label>
              <input
                type="date"
                value={editExpiry}
                onChange={(e) => setEditExpiry(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingBiz(null)}
                className="px-4 py-2 text-xs font-medium border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {resetBiz && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleResetPassword}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Reset Password · {resetBiz.admin_username}</h3>
              <button type="button" onClick={() => setResetBiz(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="password"
              required
              minLength={12}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 12 chars)"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setResetBiz(null)}
                className="px-4 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
              >
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}

      {replyTicket && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleReplyTicket}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold">Ticket #{replyTicket.id}</h3>
              <button type="button" onClick={() => setReplyTicket(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Status</label>
              <select
                value={replyStatus}
                onChange={(e) => setReplyStatus(e.target.value as 'open' | 'in_progress' | 'resolved')}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              >
                <option value="open">Open</option>
                <option value="in_progress">In Progress</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Response</label>
              <textarea
                rows={3}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReplyTicket(null)}
                className="px-4 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg cursor-pointer"
              >
                Save Reply
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
