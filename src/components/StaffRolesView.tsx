import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck, LifeBuoy, Plus, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AuthUser, StaffRoleName, SupportTicketRow, UserPermissions } from '../types';

interface StaffRow {
  id: number;
  username: string;
  staff_role: StaffRoleName;
  permissions: UserPermissions;
  status: 'active' | 'disabled';
  created_at: string;
}

const ALL_MODULES = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'customers', label: 'Customers' },
  { id: 'cold_store', label: 'Cold Store' },
  { id: 'ice_factory', label: 'Ice Factory' },
  { id: 'suppliers', label: 'Suppliers' },
  { id: 'accounting', label: 'Accounting' },
  { id: 'hr', label: 'HR & Payroll' },
  { id: 'finance', label: 'Finance & Exports' },
  { id: 'support', label: 'Support' },
];

export default function StaffRolesView({ user }: { user: AuthUser }) {
  const isBusinessAdmin = user.role === 'business_admin';
  const [subTab, setSubTab] = useState<'staff' | 'support'>(isBusinessAdmin ? 'staff' : 'support');
  const [staffList, setStaffList] = useState<StaffRow[]>([]);
  const [presets, setPresets] = useState<Record<string, UserPermissions>>({});
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Create Staff form
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [staffRole, setStaffRole] = useState<StaffRoleName>('Manager');
  const [perms, setPerms] = useState<UserPermissions>({
    view: true,
    add: true,
    edit: true,
    delete: false,
    approve: true,
    print: true,
    export: true,
    attendance: true,
    modules: ['dashboard', 'customers', 'cold_store', 'ice_factory', 'suppliers', 'hr', 'accounting', 'finance'],
  });

  // Ticket form
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [presetRes, tickRes] = await Promise.all([
        apiFetch<{ presets: Record<string, UserPermissions> }>('/api/staff/roles'),
        apiFetch<{ tickets: SupportTicketRow[] }>('/api/support-tickets'),
      ]);
      setPresets(presetRes.presets);
      setTickets(tickRes.tickets);
      if (isBusinessAdmin) {
        const staffRes = await apiFetch<{ staff: StaffRow[] }>('/api/staff');
        setStaffList(staffRes.staff);
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to load data' });
    }
  }, [isBusinessAdmin]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function handleRoleChange(nextRole: StaffRoleName) {
    setStaffRole(nextRole);
    if (presets[nextRole]) {
      setPerms({ ...presets[nextRole], modules: [...presets[nextRole].modules] });
    }
  }

  async function handleCreateStaff(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/staff', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          staff_role: staffRole,
          permissions: perms,
        }),
      });
      setUsername('');
      setPassword('');
      setFeedback({ type: 'ok', msg: 'Staff user created with role permissions.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Create staff failed' });
    }
  }

  async function handleToggleStaff(row: StaffRow) {
    try {
      await apiFetch(`/api/staff/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: row.status === 'active' ? 'disabled' : 'active' }),
      });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Update failed' });
    }
  }

  async function handleSubmitTicket(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiFetch('/api/support-tickets', {
        method: 'POST',
        body: JSON.stringify({ subject, message }),
      });
      setSubject('');
      setMessage('');
      setFeedback({ type: 'ok', msg: 'Support ticket submitted to Platform Super Admin.' });
      await loadData();
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Submit ticket failed' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
            Staff Roles, Permissions &amp; Platform Support
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure role-based permissions, module access, and contact platform support.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg self-start">
          {isBusinessAdmin && (
            <button
              type="button"
              onClick={() => setSubTab('staff')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                subTab === 'staff'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Staff Accounts ({staffList.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('support')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
              subTab === 'support'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Support Tickets ({tickets.length})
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

      {subTab === 'staff' && isBusinessAdmin && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateStaff}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <ShieldCheck className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Create Staff Account &amp; Assign Permissions
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium mb-1">Username</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. cashier_ali"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Role Preset</label>
                <select
                  value={staffRole}
                  onChange={(e) => handleRoleChange(e.target.value as StaffRoleName)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
                >
                  {Object.keys(presets)
                    .filter((r) => r !== 'Business Admin')
                    .map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Action Permissions
              </div>
              <div className="flex flex-wrap gap-4 text-xs">
                {(['view', 'add', 'edit', 'delete', 'approve', 'print', 'export', 'attendance'] as const).map(
                  (key) => (
                    <label key={key} className="inline-flex items-center gap-1.5 capitalize">
                      <input
                        type="checkbox"
                        checked={perms[key]}
                        onChange={(e) => setPerms((p) => ({ ...p, [key]: e.target.checked }))}
                      />
                      <span>{key === 'attendance' ? 'Mark/Manage Attendance' : key}</span>
                    </label>
                  )
                )}
              </div>

              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 pt-2">
                Allowed Modules
              </div>
              <div className="flex flex-wrap gap-4 text-xs">
                {ALL_MODULES.map((m) => (
                  <label key={m.id} className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={perms.modules.includes(m.id)}
                      onChange={(e) =>
                        setPerms((p) => ({
                          ...p,
                          modules: e.target.checked
                            ? [...p.modules, m.id]
                            : p.modules.filter((x) => x !== m.id),
                        }))
                      }
                    />
                    <span>{m.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Staff User</span>
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Staff Users</h3>
            </div>
            {staffList.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No staff users created yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Username</th>
                      <th className="py-2.5 px-4">Role</th>
                      <th className="py-2.5 px-4">Permissions</th>
                      <th className="py-2.5 px-4">Status</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                    {staffList.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-4 font-mono font-medium">{s.username}</td>
                        <td className="py-2.5 px-4">{s.staff_role}</td>
                        <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {(['view', 'add', 'edit', 'delete', 'approve', 'export', 'attendance'] as const)
                            .filter((k) => s.permissions[k])
                            .join(' · ')}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`font-medium ${
                              s.status === 'active'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => void handleToggleStaff(s)}
                            className="px-2.5 py-1 text-xs border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer"
                          >
                            {s.status === 'active' ? 'Disable' : 'Enable'}
                          </button>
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

      {subTab === 'support' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSubmitTicket}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
              <LifeBuoy className="w-4 h-4 text-sky-700 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Contact Platform Super Admin Support
              </h3>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subject</label>
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g. Request plan upgrade or billing help"
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Message</label>
              <textarea
                required
                rows={3}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg cursor-pointer"
              >
                Submit Ticket
              </button>
            </div>
          </form>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {tickets.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">No support tickets submitted.</div>
            ) : (
              tickets.map((t) => (
                <div key={t.id} className="p-5 space-y-1">
                  <div className="flex items-center justify-between text-sm font-semibold">
                    <span>
                      #{t.id} · {t.subject}
                    </span>
                    <span className="text-xs font-medium capitalize text-sky-700 dark:text-sky-400">
                      {t.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300">{t.message}</p>
                  {t.owner_reply && (
                    <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-xs">
                      <span className="font-semibold text-sky-700 dark:text-sky-400">Super Admin Reply: </span>
                      {t.owner_reply}
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        </div>
      )}
    </div>
  );
}
