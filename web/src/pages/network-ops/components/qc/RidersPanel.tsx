// Riders of the selected dark store (GET /network/qc/riders, live) with an online toggle:
// idle ↔ offline (POST /network/qc/riders/{driver_id}/status). Riders on a batch keep their status.
import type { UseQueryResult } from '@tanstack/react-query';
import { useSetRiderStatus } from '@/api/hooks/networkQc';
import type { ID, RiderStatus } from '@/api/types';
import { RiderStatusBadge } from '@/components/domain/statusBadges';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Switch } from '@/components/ui/form';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY, type Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, type SiteIndex } from '../sites';
import { SectionHeader, ShortId } from '../ui';

const STATUS_ORDER: RiderStatus['status'][] = ['idle', 'assigned', 'delivering', 'returning', 'offline'];

export function RidersPanel({
  query,
  editable,
  showStore,
  index,
  formatFor,
}: {
  query: UseQueryResult<RiderStatus[]>;
  editable: boolean;
  showStore: boolean;
  index: SiteIndex;
  formatFor: (siteId: ID | null | undefined) => Formatters;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const setStatus = useSetRiderStatus();
  const rows = query.data;
  const online = rows?.filter((r) => r.status !== 'offline').length ?? 0;

  const toggle = (r: RiderStatus, on: boolean) => {
    const status = on ? 'idle' : 'offline';
    setStatus.mutate(
      { driverId: r.driver_id, body: { status, ...(r.site_id ? { site_id: r.site_id } : {}) } },
      { onSuccess: (next) => toast.success(t('netops.qc.riderStatusSaved', { name: next.name || r.name, status: tOr(`enum.riderStatus.${next.status}`, next.status) })) },
    );
  };

  const columns: Column<RiderStatus>[] = [
    { key: 'name', header: t('netops.qc.rider'), cell: (r) => <span className="font-medium text-slate-900">{r.name}</span>, sortValue: (r) => r.name },
    ...(showStore
      ? [
          {
            key: 'site',
            header: t('netops.qc.darkStore'),
            cell: (r: RiderStatus) => <SiteLabel id={r.site_id} index={index} showName={false} />,
            sortValue: (r: RiderStatus) => (r.site_id ? (index.byId.get(r.site_id)?.code ?? r.site_id) : null),
          },
        ]
      : []),
    {
      key: 'status',
      header: t('common.status'),
      cell: (r) => <RiderStatusBadge status={r.status} />,
      sortValue: (r) => STATUS_ORDER.indexOf(r.status),
    },
    { key: 'today', header: t('netops.qc.ordersToday'), align: 'right', cell: (r) => f.number(r.orders_today), sortValue: (r) => r.orders_today },
    {
      key: 'batch',
      header: t('netops.qc.activeBatch'),
      cell: (r) =>
        r.batch_id ? (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <ShortId id={r.batch_id} />
            <span className="text-xs text-slate-500">{t('netops.qc.ordersInBatch', { count: f.number(r.order_ids.length) })}</span>
          </span>
        ) : (
          <span className="text-slate-500">{EMPTY}</span>
        ),
    },
    {
      key: 'since',
      header: t('netops.qc.onlineSince'),
      cell: (r) => <span className="num">{formatFor(r.site_id).time(r.online_since)}</span>,
      sortValue: (r) => r.online_since,
    },
    ...(editable
      ? [
          {
            key: 'online',
            header: t('netops.qc.online'),
            cell: (r: RiderStatus) => {
              const switchable = r.status === 'idle' || r.status === 'offline';
              const busy = setStatus.isPending && setStatus.variables?.driverId === r.driver_id;
              return (
                <span className="inline-flex items-center gap-2" title={switchable ? undefined : t('netops.qc.riderBusyHint')}>
                  <Switch
                    size="sm"
                    checked={r.status !== 'offline'}
                    disabled={!switchable || busy}
                    onChange={(on) => toggle(r, on)}
                    aria-label={t('netops.qc.onlineToggle', { name: r.name })}
                  />
                  {!switchable && <span className="text-2xs text-slate-500">{t('netops.qc.onDuty')}</span>}
                </span>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <section className="flex flex-col gap-2" aria-labelledby="qc-riders">
      <SectionHeader
        id="qc-riders"
        title={t('netops.qc.ridersTitle')}
        subtitle={rows ? t('netops.qc.ridersOnline', { online: f.number(online), total: f.number(rows.length) }) : undefined}
      />
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(r) => r.driver_id}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        dense
        caption={t('netops.qc.ridersTitle')}
        initialSort={{ key: 'status', dir: 'asc' }}
        emptyTitle={t('netops.qc.noRiders')}
        emptyDescription={t('netops.qc.noRidersHint')}
      />
    </section>
  );
}
