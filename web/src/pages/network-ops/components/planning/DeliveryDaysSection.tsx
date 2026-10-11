// Delivery-day planning (LG-FR-94): current schedules per DC + optimise job → weekday load
// before/after, proposed schedules (changed rows highlighted) → apply.
import { useMemo, useState, type ReactNode } from 'react';
import { LockIcon, PlayIcon, XIcon } from 'lucide-react';
import { isJobActive, useJob } from '@/api/hooks/jobs';
import { useDeliverySchedules, useOptimizeDeliveryDays } from '@/api/hooks/networkPlanning';
import type { DeliverySchedule } from '@/api/types';
import { SiteSelect } from '@/components/domain/pickers';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, SearchInput } from '@/components/ui/form';
import { Card, Toolbar } from '@/components/ui/layout';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { JobResultPanel } from '../JobResultPanel';
import { asDeliveryDaysResult } from '../jobResults';
import { SiteLabel, useSiteIndex, type SiteIndex } from '../sites';
import { SectionHeader, WeekdayChips, useClientPagination } from '../ui';
import { useUrlParams } from '../urlParams';
import { DeliveryDaysResultView } from './DeliveryDaysResultView';

export function DeliveryDaysSection({ editable }: { editable: boolean }) {
  const { t } = useI18n();
  const { get, patch } = useUrlParams();
  const dcId = get('ddc') ?? '';
  const jobId = get('djob');
  const index = useSiteIndex();
  const dcName = dcId ? index.byId.get(dcId)?.code : undefined;

  return (
    <div className="flex flex-col gap-5">
      <Toolbar>
        <Field label={t('netops.common.dc')} hint={t('netops.days.dcHint')}>
          <SiteSelect kinds={['dc']} className="w-64" value={dcId} onChange={(v) => patch({ ddc: v || null })} placeholder={t('netops.common.allDcs')} />
        </Field>
      </Toolbar>
      <OptimizeCard
        editable={editable}
        dcId={dcId}
        dcLabel={dcName ?? (dcId ? undefined : t('netops.common.allDcs'))}
        jobId={jobId}
        onJob={(id) => patch({ djob: id })}
        onClear={() => patch({ djob: null })}
      >
        {jobId && (
          <JobResultPanel jobId={jobId} parse={asDeliveryDaysResult}>
            {(result) => <DeliveryDaysResultView key={jobId} jobId={jobId} result={result} editable={editable} index={index} />}
          </JobResultPanel>
        )}
      </OptimizeCard>
      <CurrentSchedules dcId={dcId} index={index} />
    </div>
  );
}

function OptimizeCard({
  editable,
  dcId,
  dcLabel,
  jobId,
  onJob,
  onClear,
  children,
}: {
  editable: boolean;
  dcId: string;
  dcLabel: string | undefined;
  jobId: string | null;
  onJob: (id: string) => void;
  onClear: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const optimize = useOptimizeDeliveryDays();
  const job = useJob(jobId);
  const busy = !!jobId && (job.data ? isJobActive(job.data) : job.isPending);
  const run = () =>
    optimize.mutate(dcId ? { dc_id: dcId } : {}, {
      onSuccess: (j) => {
        onJob(j.id);
        toast.success(t('netops.common.jobStarted'));
      },
    });
  return (
    <Card
      title={t('netops.days.optimizeTitle')}
      subtitle={t('netops.days.optimizeSubtitle')}
      actions={
        jobId ? (
          <Button size="sm" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} onClick={onClear}>
            {t('netops.common.closeResult')}
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {editable ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" icon={<PlayIcon className="size-4" aria-hidden />} loading={optimize.isPending} disabled={busy} onClick={run}>
              {t('netops.days.optimize')}
            </Button>
            {dcLabel && <span className="text-xs text-slate-500">{t('netops.days.scope', { dc: dcLabel })}</span>}
          </div>
        ) : (
          <p className="text-xs text-slate-500">{t('netops.common.readOnlyOptimize')}</p>
        )}
        {children}
      </div>
    </Card>
  );
}

function CurrentSchedules({ dcId, index }: { dcId: string; index: SiteIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  const q = useDeliverySchedules(dcId || undefined);
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!q.data) return undefined;
    return q.data
      .filter((s) => !term || s.store_code.toLowerCase().includes(term) || (index.byId.get(s.store_id)?.name.toLowerCase().includes(term) ?? false))
      .sort((a, b) => a.store_code.localeCompare(b.store_code));
  }, [q.data, term, index]);
  const { pageRows, pagination } = useClientPagination(rows, `${dcId}|${term}`);

  const columns: Column<DeliverySchedule>[] = [
    { key: 'store', header: t('netops.common.store'), cell: (s) => <SiteLabel id={s.store_id} code={s.store_code} index={index} /> },
    { key: 'days', header: t('netops.days.weekdays'), cell: (s) => <WeekdayChips days={s.weekdays} /> },
    { key: 'freq', header: t('netops.days.frequency'), align: 'right', cell: (s) => t('netops.days.perWeek', { count: f.number(s.frequency) }) },
    {
      key: 'locked',
      header: t('common.locked'),
      cell: (s) =>
        s.locked ? (
          <span className="inline-flex items-center gap-1 text-slate-700">
            <LockIcon className="size-3.5 text-slate-500" aria-hidden />
            {t('common.locked')}
          </span>
        ) : (
          <span className="text-slate-500">{EMPTY}</span>
        ),
    },
  ];

  return (
    <section className="flex flex-col gap-2" aria-labelledby="netops-days-current">
      <SectionHeader
        id="netops-days-current"
        title={t('netops.days.currentTitle')}
        subtitle={rows ? t('netops.days.currentCount', { count: f.number(rows.length) }) : undefined}
        actions={
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t('netops.common.searchStore')}
            aria-label={t('netops.common.searchStore')}
            clearLabel={t('common.clear')}
            className="w-64"
          />
        }
      />
      <DataTable
        columns={columns}
        rows={pageRows}
        rowKey={(s) => s.store_id}
        isLoading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        isFetching={q.isFetching}
        pagination={pagination}
        dense
        caption={t('netops.days.currentTitle')}
        emptyTitle={q.data?.length ? t('common.emptyFiltered') : t('netops.days.emptyTitle')}
        emptyDescription={q.data?.length ? undefined : t('netops.days.emptyHint')}
      />
    </section>
  );
}
