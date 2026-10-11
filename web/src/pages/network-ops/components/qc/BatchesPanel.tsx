// Rider batches of the last hours (GET /network/qc/batches) + a manual dispatch run
// (POST /network/qc/dispatch/run; the server also dispatches automatically every 10 s).
import type { UseQueryResult } from '@tanstack/react-query';
import { PlayIcon } from 'lucide-react';
import { useRunDispatch } from '@/api/hooks/networkQc';
import type { ID, QcBatch } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY, type Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, type SiteIndex } from '../sites';
import { SectionHeader, ShortId } from '../ui';

export function BatchesPanel({
  query,
  editable,
  siteId,
  showStore,
  index,
  formatFor,
  refOf,
}: {
  query: UseQueryResult<QcBatch[]>;
  editable: boolean;
  /** Dispatch only this dark store (undefined = every dark store). */
  siteId: ID | undefined;
  showStore: boolean;
  index: SiteIndex;
  formatFor: (siteId: ID | null | undefined) => Formatters;
  /** external_ref of an order when it is on the board. */
  refOf: (id: ID) => string | undefined;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const run = useRunDispatch();

  const onRun = () =>
    run.mutate(siteId, {
      onSuccess: (r) =>
        r.batches.length > 0
          ? toast.success(t('netops.qc.dispatchDone', { count: f.number(r.batches.length) }))
          : toast.info(t('netops.qc.dispatchNothing')),
    });

  const columns: Column<QcBatch>[] = [
    {
      key: 'created',
      header: t('common.createdAt'),
      cell: (b) => <span className="num">{formatFor(b.site_id).time(b.created_at)}</span>,
      sortValue: (b) => b.created_at,
    },
    ...(showStore
      ? [
          {
            key: 'site',
            header: t('netops.qc.darkStore'),
            cell: (b: QcBatch) => <SiteLabel id={b.site_id} index={index} showName={false} />,
            sortValue: (b: QcBatch) => index.byId.get(b.site_id)?.code ?? b.site_id,
          },
        ]
      : []),
    { key: 'rider', header: t('netops.qc.rider'), cell: (b) => b.rider_name || EMPTY, sortValue: (b) => b.rider_name },
    {
      key: 'orders',
      header: t('netops.qc.batchOrders'),
      cell: (b) => {
        const refs = b.sequence.map((id) => refOf(id)).filter((r): r is string => !!r);
        return (
          <span className="flex min-w-0 flex-col">
            <span className="num">{t('netops.qc.ordersInBatch', { count: f.number(b.order_ids.length) })}</span>
            {refs.length > 0 && <span className="truncate text-xs text-slate-500" title={refs.join(', ')}>{refs.join(' → ')}</span>}
          </span>
        );
      },
      sortValue: (b) => b.order_ids.length,
    },
    {
      key: 'departed',
      header: t('netops.qc.departedAt'),
      cell: (b) =>
        b.departed_at ? (
          <span className="num">{formatFor(b.site_id).time(b.departed_at)}</span>
        ) : (
          <span className="text-xs text-slate-500">{t('netops.qc.notDeparted')}</span>
        ),
      sortValue: (b) => b.departed_at,
    },
    {
      key: 'return',
      header: t('netops.qc.estReturn'),
      cell: (b) => <span className="num">{formatFor(b.site_id).time(b.est_return_at)}</span>,
      sortValue: (b) => b.est_return_at,
    },
    { key: 'distance', header: t('common.distance'), align: 'right', cell: (b) => f.distance(b.total_distance_m), sortValue: (b) => b.total_distance_m },
    { key: 'id', header: t('netops.qc.batch'), cell: (b) => <ShortId id={b.id} /> },
  ];

  return (
    <section className="flex flex-col gap-2" aria-labelledby="qc-batches">
      <SectionHeader
        id="qc-batches"
        title={t('netops.qc.batchesTitle')}
        subtitle={t('netops.qc.batchesHint')}
        actions={
          editable ? (
            <Button size="sm" icon={<PlayIcon className="size-3.5" aria-hidden />} loading={run.isPending} onClick={onRun}>
              {t('netops.qc.runDispatch')}
            </Button>
          ) : undefined
        }
      />
      <DataTable
        columns={columns}
        rows={query.data}
        rowKey={(b) => b.id}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        dense
        caption={t('netops.qc.batchesTitle')}
        initialSort={{ key: 'created', dir: 'desc' }}
        emptyTitle={t('netops.qc.noBatches')}
        emptyDescription={t('netops.qc.noBatchesHint')}
      />
    </section>
  );
}
