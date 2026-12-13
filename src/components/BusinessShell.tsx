import { useCallback, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Warehouse,
  Snowflake,
  Truck,
  BookOpen,
  UserCheck,
  Wallet,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  Sun,
  Moon,
  Languages,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { translate, type LangCode, type ThemeMode } from '../lib/i18n';
import {
  getOfflineQueue,
  removeOfflineTxIds,
  type QueuedOfflineTx,
} from '../lib/pwa';
import { OfflineStatusBanner, PWAInstallButton } from './PWAControls';
import type { AuthUser } from '../types';
import DashboardView from './DashboardView';
import CustomersView from './CustomersView';
import ColdStoreView from './ColdStoreView';
import IceFactoryView from './IceFactoryView';
import SuppliersView from './SuppliersView';
import AccountingView from './AccountingView';
import HrPayrollView from './HrPayrollView';
import FinanceView from './FinanceView';
import StaffRolesView from './StaffRolesView';

interface BusinessShellProps {
  user: AuthUser;
  onLogout: () => void;
  lang: LangCode;
  onToggleLang: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export default function BusinessShell({
  user,
  onLogout,
  lang,
  onToggleLang,
  theme,
  onToggleTheme,
}: BusinessShellProps) {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [queueItems, setQueueItems] = useState<QueuedOfflineTx[]>(() =>
    getOfflineQueue(user.businessId)
  );
  const [queueModalOpen, setQueueModalOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const refreshQueue = useCallback(() => {
    setQueueItems(getOfflineQueue(user.businessId));
  }, [user.businessId]);

  const moduleScope = user.moduleScope || 'Cold Store + Ice Factory';
  const showColdStore = moduleScope !== 'Ice Factory Only';
  const showIceFactory = moduleScope !== 'Cold Store Only';
  const allowedModules = user.role === 'staff' ? user.permissions?.modules || ['dashboard'] : null;

  const isModuleAllowed = (id: string, permissionKey?: string) => {
    if (!allowedModules) return true;
    return allowedModules.includes(id) || (permissionKey ? allowedModules.includes(permissionKey) : false);
  };

  const navItems = [
    {
      id: 'dashboard',
      label: translate(lang, 'navDashboard', 'Dashboard'),
      icon: LayoutDashboard,
      visible: isModuleAllowed('dashboard'),
    },
    {
      id: 'customers',
      label: translate(lang, 'navCustomers', 'Customers & Receipts'),
      icon: Users,
      visible: isModuleAllowed('customers'),
    },
    {
      id: 'cold_store',
      label: translate(lang, 'navColdStore', 'Cold Store & Rent'),
      icon: Warehouse,
      visible: showColdStore && isModuleAllowed('cold_store'),
    },
    {
      id: 'ice_factory',
      label: translate(lang, 'navIceFactory', 'Ice Factory & Stock'),
      icon: Snowflake,
      visible: showIceFactory && isModuleAllowed('ice_factory'),
    },
    {
      id: 'suppliers',
      label: translate(lang, 'navSuppliers', 'Suppliers & Purchases'),
      icon: Truck,
      visible: isModuleAllowed('suppliers'),
    },
    {
      id: 'accounting',
      label: translate(lang, 'navAccounting', 'Accounting & Ledgers'),
      icon: BookOpen,
      visible: isModuleAllowed('accounting'),
    },
    {
      id: 'hr',
      label: translate(lang, 'navHr', 'HR & Payroll'),
      icon: UserCheck,
      visible: isModuleAllowed('hr'),
    },
    {
      id: 'finance',
      label: translate(lang, 'navFinance', 'Finance & Exports'),
      icon: Wallet,
      visible: isModuleAllowed('finance'),
    },
    {
      id: 'staff',
      label: translate(lang, 'navStaff', 'Staff & Support'),
      icon: ShieldCheck,
      visible:
        user.role === 'business_admin' ||
        isModuleAllowed('support', 'staff'),
    },
  ].filter((item) => item.visible);

  const activeNav = navItems.find((n) => n.id === activeTab) || navItems[0] || {
    id: 'dashboard',
    label: 'Dashboard',
  };

  async function handleSyncQueue() {
    if (!user.businessId || queueItems.length === 0) return;
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await apiFetch<{
        results: Array<{
          client_tx_id: string;
          status: 'synced' | 'duplicate' | 'conflict';
          message: string;
        }>;
      }>('/api/offline/sync', {
        method: 'POST',
        body: JSON.stringify({
          items: queueItems.map((q) => ({
            client_tx_id: q.client_tx_id,
            action_type: q.action_type,
            device_timestamp: q.device_timestamp,
            payload: q.payload,
          })),
        }),
      });

      const doneIds = res.results
        .filter((r) => r.status === 'synced' || r.status === 'duplicate')
        .map((r) => r.client_tx_id);
      const next = removeOfflineTxIds(user.businessId, doneIds);
      setQueueItems(next);
      const syncedCount = res.results.filter((r) => r.status === 'synced').length;
      const dupCount = res.results.filter((r) => r.status === 'duplicate').length;
      const conflictCount = res.results.filter((r) => r.status === 'conflict').length;
      setSyncMsg(
        `Sync complete: ${syncedCount} synced, ${dupCount} already recorded, ${conflictCount} conflicts.`
      );
    } catch (err) {
      setSyncMsg(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:flex-col w-64 bg-slate-900 dark:bg-slate-900 border-e border-slate-800 text-slate-100 shrink-0">
        <div className="px-6 py-5 border-b border-slate-800">
          <div className="text-sm font-bold tracking-tight text-white truncate">
            {user.businessName || 'Business Workspace'}
          </div>
          <div className="mt-1 text-xs text-slate-400 truncate">
            {moduleScope} · {user.plan || 'Pro'}
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.id === activeNav.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-sky-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800 text-xs text-slate-400 space-y-1">
          <div className="text-slate-200 font-medium">{user.username}</div>
          <div>{user.staffRole || 'Business Admin'}</div>
          {user.subscriptionExpiry && (
            <div className="font-mono tabular-nums">
              Plan thru {user.subscriptionExpiry}
            </div>
          )}
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/60"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 bg-slate-900 text-slate-100 flex flex-col z-10">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <span className="text-sm font-bold truncate">
                {user.businessName || 'Workspace'}
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = item.id === activeNav.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                      isActive
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-700 rounded-md cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span className="font-medium text-slate-800 dark:text-slate-100">
                {user.businessName}
              </span>
              <span className="mx-2 text-slate-300 dark:text-slate-600">/</span>
              <span>{activeNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton label={translate(lang, 'installApp', 'Install App')} />

            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
              title="Switch English / Urdu"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{lang === 'en' ? 'اردو' : 'EN'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              className="p-1.5 text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
              title="Toggle Light / Dark Mode"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{translate(lang, 'signOut', 'Sign Out')}</span>
            </button>
          </div>
        </header>

        <OfflineStatusBanner
          queuedCount={queueItems.length}
          syncing={syncing}
          onOpenQueue={() => setQueueModalOpen(true)}
          onSyncNow={() => void handleSyncQueue()}
        />

        {syncMsg && (
          <div className="no-print px-6 py-2 bg-emerald-50 dark:bg-emerald-950/50 border-b border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between">
            <span>{syncMsg}</span>
            <button type="button" onClick={() => setSyncMsg(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
          {activeNav.id === 'dashboard' && (
            <DashboardView
              businessId={user.businessId}
              moduleScope={moduleScope}
              lang={lang}
              onNavigate={setActiveTab}
            />
          )}
          {activeNav.id === 'customers' && (
            <CustomersView businessName={user.businessName} />
          )}
          {activeNav.id === 'cold_store' && showColdStore && (
            <ColdStoreView businessName={user.businessName} />
          )}
          {activeNav.id === 'ice_factory' && showIceFactory && (
            <IceFactoryView businessName={user.businessName} />
          )}
          {activeNav.id === 'suppliers' && (
            <SuppliersView businessName={user.businessName} />
          )}
          {activeNav.id === 'accounting' && (
            <AccountingView businessName={user.businessName} />
          )}
          {activeNav.id === 'hr' && (
            <HrPayrollView
              businessId={user.businessId}
              businessName={user.businessName}
              onQueueChange={refreshQueue}
            />
          )}
          {activeNav.id === 'finance' && (
            <FinanceView
              businessId={user.businessId}
              businessName={user.businessName}
              onQueueChange={refreshQueue}
            />
          )}
          {activeNav.id === 'staff' && <StaffRolesView user={user} />}
        </main>
      </div>

      {/* OFFLINE QUEUE DRAWER / MODAL */}
      {queueModalOpen && (
        <div className="no-print fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Offline Sync Queue ({queueItems.length})
              </h3>
              <button
                type="button"
                onClick={() => setQueueModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {queueItems.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400 py-4 text-center">
                No offline items queued.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {queueItems.map((item) => (
                  <div
                    key={item.client_tx_id}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-medium text-slate-900 dark:text-white">{item.label}</div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {item.action_type} · {item.device_timestamp.slice(0, 19).replace('T', ' ')}
                      </div>
                    </div>
                    {user.businessId && (
                      <button
                        type="button"
                        onClick={() => {
                          setQueueItems(removeOfflineTxIds(user.businessId!, [item.client_tx_id]));
                        }}
                        className="text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        Discard
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setQueueModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                disabled={queueItems.length === 0 || syncing}
                onClick={() => void handleSyncQueue()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Sync Now</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
