import { useEffect, useState, type FormEvent } from 'react';
import { Lock, ArrowRight, ShieldCheck, Building2, Sun, Moon, Languages } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { translate, type LangCode, type ThemeMode } from '../lib/i18n';
import { PWAInstallButton } from './PWAControls';
import type { AuthUser } from '../types';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
  lang: LangCode;
  onToggleLang: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export default function AuthScreen({
  onAuthenticated,
  lang,
  onToggleLang,
  theme,
  onToggleTheme,
}: AuthScreenProps) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [ownerConfigured, setOwnerConfigured] = useState(true);
  const [mode, setMode] = useState<'login' | 'setup'>('login');

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ ownerConfigured: boolean }>('/api/platform/status')
      .then((res) => {
        if (!active) return;
        setOwnerConfigured(res.ownerConfigured);
        if (!res.ownerConfigured) {
          setMode('setup');
        }
      })
      .catch(() => {
        // Fallback to login mode if offline or status check fails
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (mode === 'setup') {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/platform/setup', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else {
        const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ username, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-between transition-colors">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 sm:px-8 py-4 flex items-center justify-between gap-4">
        <div className="text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
          {translate(lang, 'appTitle')}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton label={translate(lang, 'installApp')} />
          <button
            type="button"
            onClick={onToggleLang}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{lang === 'en' ? 'اردو' : 'English'}</span>
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">
              {theme === 'dark' ? translate(lang, 'lightMode') : translate(lang, 'darkMode')}
            </span>
          </button>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12 max-w-6xl w-full mx-auto items-center gap-12 px-6 py-12">
        <section className="lg:col-span-6 space-y-6">
          <p className="text-xs font-medium text-sky-700 dark:text-sky-400 tracking-wide">
            {lang === 'ur'
              ? 'کولڈ اسٹوریج · آئس فیکٹری · اکاؤنٹنگ اور پے رول'
              : 'Cold Storage · Ice Manufacturing · Double-Entry Accounting · HR & Payroll'}
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
            {lang === 'ur'
              ? 'کولڈ اسٹوریج اور آئس فیکٹری کا مکمل کلاؤڈ ای آر پی نظام'
              : 'Unified operations for cold storage chambers and ice production plants.'}
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
            {lang === 'ur'
              ? 'پٹی رجسٹر، یومیہ اور ماہانہ کرایہ، برف کی پیداوار اور فروخت، ڈبل انٹری لیجر، حاضری اور تنخواہوں کا مکمل حساب ایک محفوظ ملٹی ٹیننٹ پلیٹ فارم پر۔'
              : 'Manage patti allocations & movements, daily or prorated monthly rent billing, block and kg ice inventories, double-entry general ledger & financial statements, shift attendance, and payroll controls within isolated tenant workspaces.'}
          </p>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-6">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <ShieldCheck className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                <span>{lang === 'ur' ? 'سپر ایڈمن کنسول' : 'Super Admin Console'}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Provision tenant businesses, set module scopes, manage subscriptions, announcements,
                support tickets, and full JSON backups.
              </p>
            </div>
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Building2 className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                <span>{lang === 'ur' ? 'بزنس ایڈمن پینل' : 'Business ERP Workspace'}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Run Cold Store, Ice Factory, Double-Entry Accounting, Staff RBAC, and Offline Queue
                sync from one tenant-isolated account.
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 max-w-md mx-auto w-full">
            {statusLoading ? (
              <div className="space-y-4 py-8">
                <div className="h-6 w-48 bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="h-10 w-full bg-slate-100 dark:bg-slate-800 rounded" />
                <div className="h-10 w-full bg-slate-100 dark:bg-slate-800 rounded" />
              </div>
            ) : (
              <>
                <div className="pb-6 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
                    {mode === 'setup'
                      ? translate(lang, 'setupOwner')
                      : translate(lang, 'signIn')}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    {mode === 'setup'
                      ? 'Create the first Super Admin account to start registering tenant businesses.'
                      : 'Sign in as Super Admin, Business Admin, or Staff User.'}
                  </p>
                </div>

                {!ownerConfigured && (
                  <div className="mt-4 flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('setup');
                        setError(null);
                      }}
                      className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        mode === 'setup'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      First-Time Setup
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('login');
                        setError(null);
                      }}
                      className={`flex-1 py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        mode === 'login'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {translate(lang, 'signIn')}
                    </button>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {translate(lang, 'username')}
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={mode === 'setup' ? 'super_admin' : 'Enter username'}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {translate(lang, 'password')}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={mode === 'setup' ? 12 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'setup' ? 'Minimum 12 characters' : 'Enter your password'}
                      className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-white border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600/20 focus:border-sky-600"
                    />
                    {mode === 'setup' && (
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        Use at least 12 characters. Setup locks once claimed.
                      </p>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="p-3 text-sm text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-lg"
                    >
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Lock className="w-4 h-4" />
                    <span>
                      {submitting
                        ? 'Please wait...'
                        : mode === 'setup'
                          ? translate(lang, 'setupOwner')
                          : translate(lang, 'signIn')}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-8 py-4 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
        <span>ICE &amp; COLD STORE PRO ERP</span>
        <span>{translate(lang, 'appSubtitle')}</span>
      </footer>
    </div>
  );
}
