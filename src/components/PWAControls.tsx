import { useState } from 'react';
import { Download, Share2, WifiOff, RefreshCw, X } from 'lucide-react';
import { usePWAInstall, useOnlineStatus } from '../lib/pwa';

export function PWAInstallButton({ label = 'Install App' }: { label?: string }) {
  const { canInstall, isIOS, isInstalled, promptInstall } = usePWAInstall();
  const [showIosTip, setShowIosTip] = useState(false);

  if (isInstalled || (!canInstall && !isIOS)) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          if (canInstall) {
            void promptInstall();
          } else if (isIOS) {
            setShowIosTip((v) => !v);
          }
        }}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/60 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>{label}</span>
      </button>

      {showIosTip && isIOS && (
        <div className="absolute right-0 mt-2 w-64 p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg z-50 text-xs text-slate-700 dark:text-slate-300">
          <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white mb-1">
            <span className="inline-flex items-center gap-1.5">
              <Share2 className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
              Install on iOS
            </span>
            <button type="button" onClick={() => setShowIosTip(false)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p>Tap Safari&apos;s Share icon, then choose &ldquo;Add to Home Screen&rdquo;.</p>
        </div>
      )}
    </div>
  );
}

export function OfflineStatusBanner({
  queuedCount,
  syncing,
  onOpenQueue,
  onSyncNow,
}: {
  queuedCount: number;
  syncing?: boolean;
  onOpenQueue?: () => void;
  onSyncNow?: () => void;
}) {
  const isOnline = useOnlineStatus();

  if (isOnline && queuedCount === 0) return null;

  return (
    <div
      className={`no-print px-6 py-2 text-xs border-b flex flex-wrap items-center justify-between gap-3 ${
        !isOnline
          ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
          : 'bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
      }`}
    >
      <div className="flex items-center gap-2">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>
          {!isOnline
            ? 'Offline mode active — viewing cached data. New attendance and expenses can be queued locally.'
            : `Connection restored — ${queuedCount} offline record(s) waiting to sync.`}
        </span>
      </div>
      <div className="flex items-center gap-2">
        {onOpenQueue && (
          <button
            type="button"
            onClick={onOpenQueue}
            className="px-2.5 py-1 font-medium border border-current/25 rounded-md hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
          >
            Queue ({queuedCount})
          </button>
        )}
        {isOnline && queuedCount > 0 && onSyncNow && (
          <button
            type="button"
            disabled={syncing}
            onClick={onSyncNow}
            className="inline-flex items-center gap-1 px-2.5 py-1 font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-md cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
