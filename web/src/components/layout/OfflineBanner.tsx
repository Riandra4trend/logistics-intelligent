import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CloudOffIcon, ServerCrashIcon } from 'lucide-react';
import { connectivity } from '@/api/connectivity';
import { apiRequest } from '@/api/client';
import { useI18n } from '@/i18n/I18nProvider';
import { toast } from '@/components/ui/toast';

const PROBE_MS = 15_000;

/** Shown while the API is unreachable; probes /health and refetches failed queries when back. */
export function OfflineBanner() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const state = useSyncExternalStore(connectivity.subscribe, connectivity.get, connectivity.get);
  const prev = useRef(state);

  useEffect(() => {
    if (prev.current !== 'online' && state === 'online') {
      toast.success(t('shell.backOnline'));
      void qc.refetchQueries({ type: 'active', predicate: (q) => q.state.status === 'error' });
    }
    prev.current = state;
  }, [state, qc, t]);

  useEffect(() => {
    if (state === 'online') return;
    const id = window.setInterval(() => {
      apiRequest('/health', { auth: false }).catch(() => undefined);
    }, PROBE_MS);
    return () => window.clearInterval(id);
  }, [state]);

  if (state === 'online') return null;
  const offline = state === 'offline';
  return (
    <div
      role="alert"
      className={
        offline
          ? 'flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-900'
          : 'flex items-center gap-2 border-b border-red-200 bg-red-50 px-4 py-1.5 text-sm text-red-900'
      }
    >
      {offline ? <CloudOffIcon className="size-4 shrink-0" aria-hidden /> : <ServerCrashIcon className="size-4 shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1">{offline ? t('shell.offline') : t('shell.serverUnreachable')}</span>
      <button
        type="button"
        className="rounded px-2 py-0.5 text-xs font-semibold underline-offset-2 hover:underline"
        onClick={() => {
          apiRequest('/health', { auth: false }).catch(() => undefined);
          void qc.refetchQueries({ type: 'active' });
        }}
      >
        {t('shell.retryNow')}
      </button>
    </div>
  );
}
