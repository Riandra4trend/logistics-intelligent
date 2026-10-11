// /track/:token: public customer tracking page (LG-FR-43), no login. Mobile-first (max ~480 px wide,
// ≥ 44 px tap targets, no horizontal overflow at 320 px). usePublicTracking polls every
// `refresh_after_s`; 404 = unknown link, 410 = expired link (both terminal), anything else = retry.
import { useEffect, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import { CircleAlertIcon, HourglassIcon, LinkIcon, RefreshCwIcon, TruckIcon } from 'lucide-react';
import { usePublicTracking } from '@/api/hooks/publicTracking';
import { isApiRequestError } from '@/api/client';
import { LanguageToggle } from '@/components/layout/TopBar';
import { Skeleton } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { TrackingView } from './TrackingView';

function StateCard({ icon, title, body, action }: { icon: ReactNode; title: string; body: string; action?: ReactNode }) {
  return (
    <section className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-8 text-center">
      <span aria-hidden>{icon}</span>
      <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
      <p className="max-w-sm text-sm text-slate-600">{body}</p>
      {action && <div className="mt-2">{action}</div>}
    </section>
  );
}

function LoadingState() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3" role="status" aria-label={t('track.loading')}>
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <Skeleton className="h-3 w-32" />
        <Skeleton className="mt-3 h-5 w-40" />
        <Skeleton className="mt-4 h-9 w-48" />
        <Skeleton className="mt-2 h-4 w-36" />
      </div>
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <Skeleton className="h-5 w-56" />
      </div>
      <Skeleton className="h-56 w-full rounded-lg" />
    </div>
  );
}

export default function TrackingPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useI18n();
  const query = usePublicTracking(token);

  useEffect(() => {
    document.title = `${t('track.title')} · ${t('track.brand')}`;
  }, [t]);

  let content: ReactNode;
  if (query.data) {
    content = (
      <TrackingView data={query.data} refreshing={query.isFetching} refreshFailed={query.isError} onRefresh={() => void query.refetch()} />
    );
  } else if (query.isError) {
    const status = isApiRequestError(query.error) ? query.error.status : 0;
    if (status === 404) {
      content = <StateCard icon={<LinkIcon className="size-8 text-slate-400" />} title={t('track.notFoundTitle')} body={t('track.notFoundBody')} />;
    } else if (status === 410) {
      content = <StateCard icon={<HourglassIcon className="size-8 text-slate-400" />} title={t('track.expiredTitle')} body={t('track.expiredBody')} />;
    } else {
      content = (
        <StateCard
          icon={<CircleAlertIcon className="size-8 text-red-500" />}
          title={t('track.errorTitle')}
          body={t('track.errorBody')}
          action={
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-blue-700 px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-blue-700/50"
            >
              <RefreshCwIcon className="size-4" aria-hidden />
              {t('track.retry')}
            </button>
          }
        />
      );
    }
  } else {
    content = <LoadingState />;
  }

  return (
    <div className="min-h-full bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[480px] items-center justify-between gap-3 px-4 py-1.5">
          <div className="flex min-w-0 items-center gap-2">
            <TruckIcon className="size-5 shrink-0 text-blue-700" aria-hidden />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900">{t('track.brand')}</p>
              <p className="truncate text-xs text-slate-500">{t('track.title')}</p>
            </div>
          </div>
          {/* Shared toggle, enlarged to 44 px tap targets for phones. */}
          <div className="shrink-0 [&_button]:h-11 [&_button]:min-w-11 [&_button]:justify-center [&_button]:text-sm">
            <LanguageToggle syncToServer={false} />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[480px] px-4 py-4">{content}</main>
    </div>
  );
}
