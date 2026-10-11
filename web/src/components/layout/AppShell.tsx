import { Suspense, useEffect } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import type { TKey } from '@/i18n/core';
import { NAV } from './nav';
import { Building2Icon, LoaderCircleIcon } from 'lucide-react';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { OfflineBanner } from './OfflineBanner';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { usePermissions } from '@/auth/usePermissions';
import { ErrorState } from '@/components/ui/states';

export function PageLoader() {
  return (
    <div className="flex h-full min-h-48 items-center justify-center" role="status">
      <LoaderCircleIcon className="size-5 animate-spin text-slate-400" aria-hidden />
    </div>
  );
}

/** Pages that work without a selected depot (master data incl. creating the first depot, network module). */
function worksWithoutDepot(pathname: string) {
  return pathname.startsWith('/master') || pathname.startsWith('/network');
}

function DepotGate() {
  const { t } = useI18n();
  const { status, error, refetch } = useDepot();
  const { canEdit } = usePermissions();
  const { pathname } = useLocation();
  if (worksWithoutDepot(pathname) || status === 'ready') {
    return (
      <Suspense fallback={<PageLoader />}>
        <Outlet />
      </Suspense>
    );
  }
  if (status === 'loading') return <PageLoader />;
  if (status === 'error') return <ErrorState error={error} onRetry={refetch} />;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
      <Building2Icon className="size-8 text-slate-300" aria-hidden />
      <h1 className="text-base font-semibold text-slate-900">{t('system.noDepotTitle')}</h1>
      <p className="max-w-md text-sm text-slate-600">{t('system.noDepotBody')}</p>
      {canEdit('masterData') && (
        <Link to="/master/depots" className="text-sm font-medium text-blue-700 hover:underline">
          {t('nav.depots')}
        </Link>
      )}
    </div>
  );
}

/** Browser tab title from the navigation entry that best matches the current path. */
function useDocumentTitle() {
  const { t } = useI18n();
  const { pathname } = useLocation();
  const { depot } = useDepot();
  useEffect(() => {
    let best: { len: number; key: TKey } | null = null;
    for (const group of NAV) {
      for (const item of group.items) {
        const match = pathname === item.to || (!item.end && pathname.startsWith(`${item.to}/`));
        if (match && (!best || item.to.length > best.len)) best = { len: item.to.length, key: item.labelKey };
      }
    }
    const parts = [best ? t(best.key) : null, depot?.code ?? null, t('common.appName')].filter(Boolean);
    document.title = parts.join(' · ');
  }, [pathname, depot?.code, t]);
}

export function AppShell() {
  const { t } = useI18n();
  useDocumentTitle();
  return (
    <div className="flex h-full overflow-hidden">
      <a
        href="#main"
        className="sr-only z-50 rounded bg-white px-3 py-2 text-sm font-medium text-blue-800 focus:not-sr-only focus:absolute focus:top-2 focus:left-2"
      >
        {t('nav.skipToContent')}
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <OfflineBanner />
        <main id="main" tabIndex={-1} className="scrollbar-thin relative min-h-0 flex-1 overflow-auto focus:outline-none">
          <DepotGate />
        </main>
      </div>
    </div>
  );
}
