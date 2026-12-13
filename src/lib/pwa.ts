import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);

  const isIOS =
    typeof navigator !== 'undefined' &&
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !(window as unknown as { MSStream?: unknown }).MSStream;

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as unknown as { standalone?: boolean }).standalone === true;
    if (standalone) setIsInstalled(true);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  async function promptInstall(): Promise<boolean> {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      return true;
    }
    return false;
  }

  return {
    canInstall: Boolean(deferredPrompt) && !isInstalled,
    isInstalled,
    isIOS: isIOS && !isInstalled,
    promptInstall,
  };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return online;
}

export function saveOfflineSnapshot(businessId: number | null | undefined, key: string, data: unknown): void {
  if (!businessId) return;
  try {
    localStorage.setItem(
      `erp_cache_${businessId}_${key}`,
      JSON.stringify({ savedAt: new Date().toISOString(), data })
    );
  } catch {
    // ignore storage limits
  }
}

export function loadOfflineSnapshot<T>(
  businessId: number | null | undefined,
  key: string
): { savedAt: string; data: T } | null {
  if (!businessId) return null;
  try {
    const raw = localStorage.getItem(`erp_cache_${businessId}_${key}`);
    if (!raw) return null;
    return JSON.parse(raw) as { savedAt: string; data: T };
  } catch {
    return null;
  }
}

export interface QueuedOfflineTx {
  client_tx_id: string;
  action_type: 'attendance' | 'expense';
  device_timestamp: string;
  label: string;
  payload: Record<string, unknown>;
}

export function getOfflineQueue(businessId: number | null | undefined): QueuedOfflineTx[] {
  if (!businessId) return [];
  try {
    const raw = localStorage.getItem(`erp_offline_queue_${businessId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedOfflineTx[]) : [];
  } catch {
    return [];
  }
}

export function enqueueOfflineTx(
  businessId: number,
  actionType: 'attendance' | 'expense',
  label: string,
  payload: Record<string, unknown>
): QueuedOfflineTx {
  const item: QueuedOfflineTx = {
    client_tx_id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    action_type: actionType,
    device_timestamp: new Date().toISOString(),
    label,
    payload,
  };
  const next = [...getOfflineQueue(businessId), item];
  try {
    localStorage.setItem(`erp_offline_queue_${businessId}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return item;
}

export function removeOfflineTxIds(businessId: number, txIds: string[]): QueuedOfflineTx[] {
  const drop = new Set(txIds);
  const next = getOfflineQueue(businessId).filter((i) => !drop.has(i.client_tx_id));
  try {
    localStorage.setItem(`erp_offline_queue_${businessId}`, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
