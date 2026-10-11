// Saved network-design scenarios (GET /network/scenarios, newest first; polled while any runs).
import type { UseQueryResult } from '@tanstack/react-query';
import { NetworkIcon } from 'lucide-react';
import type { ID, NetworkScenario } from '@/api/types';
import { ScenarioStatusBadge } from '@/components/domain/statusBadges';
import { cn } from '@/components/ui/cn';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';

export function ScenarioList({
  query,
  selectedId,
  onSelect,
}: {
  query: UseQueryResult<NetworkScenario[]>;
  selectedId: ID | null;
  onSelect: (id: ID) => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  if (query.isPending) {
    return (
      <div className="flex flex-col gap-2 p-2" role="status" aria-label={t('common.loading')}>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded-md" />
        ))}
      </div>
    );
  }
  if (query.isError && !query.data) return <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />;
  const list = query.data ?? [];
  if (list.length === 0) {
    return <EmptyState compact icon={<NetworkIcon className="size-6" aria-hidden />} title={t('netops.sc.emptyList')} description={t('netops.sc.emptyListHint')} />;
  }
  return (
    <ul className="flex flex-col gap-1 p-1.5">
      {list.map((s) => {
        const active = s.id === selectedId;
        return (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onSelect(s.id)}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors',
                active ? 'border-blue-600 bg-blue-50/60' : 'border-transparent hover:bg-slate-50',
              )}
            >
              <span className="flex items-start justify-between gap-2">
                <span className="min-w-0 text-sm font-medium text-slate-900">{s.name}</span>
                <ScenarioStatusBadge status={s.status} className="shrink-0" />
              </span>
              <span className="text-xs text-slate-500">
                {t('netops.sc.listMeta', {
                  kind: tOr(`enum.siteKind.${s.site_kind}`, s.site_kind),
                  min: f.number(s.params.reach_minutes),
                  time: f.dateTime(s.created_at),
                })}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
