// Store-to-DC assignment (LG-FR-93): current assignments + optimise job → changes, DC load → apply.
import { useMemo, useState, type ReactNode } from 'react';
import { LockIcon, PlayIcon, XIcon } from 'lucide-react';
import type { UseQueryResult } from '@tanstack/react-query';
import { isJobActive, useJob } from '@/api/hooks/jobs';
import { useOptimizeAssignments, useStoreAssignments } from '@/api/hooks/networkPlanning';
import type { StoreAssignment, TempZone } from '@/api/types';
import { SiteSelect } from '@/components/domain/pickers';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, SearchInput, Select } from '@/components/ui/form';
import { Card, Toolbar } from '@/components/ui/layout';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { JobResultPanel } from '../JobResultPanel';
import { asAssignmentResult } from '../jobResults';
import { SiteLabel, useSiteIndex, type SiteIndex } from '../sites';
import { SectionHeader, useClientPagination } from '../ui';
import { useUrlParams } from '../urlParams';
import { AssignmentResultView } from './AssignmentResultView';

export const TEMP_ZONES: TempZone[] = ['dry', 'chilled', 'frozen'];

export function AssignmentSection({ editable }: { editable: boolean }) {
  const { get, patch } = useUrlParams();
  const jobId = get('ajob');
  const index = useSiteIndex();
  const assignments = useStoreAssignments();
  return (
    <div className="flex flex-col gap-5">
      <OptimizeCard editable={editable} jobId={jobId} onJob={(id) => patch({ ajob: id })} onClear={() => patch({ ajob: null })}>
        {jobId && (
          <JobResultPanel jobId={jobId} parse={asAssignmentResult}>
            {(result) => (
              <AssignmentResultView
                key={jobId}
                jobId={jobId}
                result={result}
                editable={editable}
                index={index}
                assignments={assignments.data}
              />
            )}
          </JobResultPanel>
        )}
      </OptimizeCard>
      <CurrentAssignments query={assignments} index={index} />
    </div>
  );
}

function OptimizeCard({
  editable,
  jobId,
  onJob,
  onClear,
  children,
}: {
  editable: boolean;
  jobId: string | null;
  onJob: (id: string) => void;
  onClear: () => void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [zone, setZone] = useState<TempZone | ''>('');
  const optimize = useOptimizeAssignments();
  const job = useJob(jobId);
  const busy = !!jobId && (job.data ? isJobActive(job.data) : job.isPending);

  const run = () =>
    optimize.mutate(zone ? { temp_zone: zone } : {}, {
      onSuccess: (j) => {
        onJob(j.id);
        toast.success(t('netops.common.jobStarted'));
      },
    });

  return (
    <Card
      title={t('netops.assign.optimizeTitle')}
      subtitle={t('netops.assign.optimizeSubtitle')}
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
          <Toolbar>
            <Field label={t('netops.common.tempZone')} optionalLabel={t('common.optional')}>
              <Select
                className="w-48"
                value={zone}
                onChange={(e) => setZone(e.target.value as TempZone | '')}
                placeholder={t('netops.common.allZones')}
                options={TEMP_ZONES.map((z) => ({ value: z, label: t(`enum.tempZone.${z}`) }))}
              />
            </Field>
            <Button variant="primary" icon={<PlayIcon className="size-4" aria-hidden />} loading={optimize.isPending} disabled={busy} onClick={run}>
              {t('netops.assign.optimize')}
            </Button>
          </Toolbar>
        ) : (
          <p className="text-xs text-slate-500">{t('netops.common.readOnlyOptimize')}</p>
        )}
        {children}
      </div>
    </Card>
  );
}

function CurrentAssignments({ query, index }: { query: UseQueryResult<StoreAssignment[]>; index: SiteIndex }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const { get, patch } = useUrlParams();
  const zoneParam = get('azone') ?? '';
  const zone = (TEMP_ZONES as string[]).includes(zoneParam) ? (zoneParam as TempZone) : '';
  const dc = get('adc') ?? '';
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();

  const rows = useMemo(() => {
    if (!query.data) return undefined;
    return query.data
      .filter((a) => {
        if (zone && a.temp_zone !== zone) return false;
        if (dc && a.dc_id !== dc) return false;
        if (!term) return true;
        const name = index.byId.get(a.store_id)?.name.toLowerCase() ?? '';
        return a.store_code.toLowerCase().includes(term) || name.includes(term);
      })
      .sort((a, b) => a.store_code.localeCompare(b.store_code) || a.temp_zone.localeCompare(b.temp_zone));
  }, [query.data, zone, dc, term, index]);
  const { pageRows, pagination } = useClientPagination(rows, `${zone}|${dc}|${term}`);

  const columns: Column<StoreAssignment>[] = [
    { key: 'store', header: t('netops.common.store'), cell: (a) => <SiteLabel id={a.store_id} code={a.store_code} index={index} /> },
    { key: 'zone', header: t('netops.common.tempZone'), cell: (a) => tOr(`enum.tempZone.${a.temp_zone}`, a.temp_zone) },
    { key: 'dc', header: t('netops.common.dc'), cell: (a) => <SiteLabel id={a.dc_id} code={a.dc_code} index={index} /> },
    {
      key: 'locked',
      header: t('common.locked'),
      cell: (a) =>
        a.locked ? (
          <span className="inline-flex items-center gap-1 text-slate-700">
            <LockIcon className="size-3.5 text-slate-500" aria-hidden />
            {t('common.locked')}
          </span>
        ) : (
          <span className="text-slate-500">{EMPTY}</span>
        ),
    },
    { key: 'from', header: t('netops.assign.effectiveFrom'), cell: (a) => <span className="num">{f.date(a.effective_from)}</span> },
  ];

  return (
    <section className="flex flex-col gap-2" aria-labelledby="netops-assign-current">
      <SectionHeader
        id="netops-assign-current"
        title={t('netops.assign.currentTitle')}
        subtitle={rows ? t('netops.assign.currentCount', { count: f.number(rows.length) }) : undefined}
      />
      <Toolbar>
        <Field label={t('common.search')}>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder={t('netops.common.searchStore')}
            clearLabel={t('common.clear')}
            className="w-64"
          />
        </Field>
        <Field label={t('netops.common.tempZone')}>
          <Select
            className="w-40"
            value={zone}
            onChange={(e) => patch({ azone: e.target.value || null })}
            placeholder={t('netops.common.allZones')}
            options={TEMP_ZONES.map((z) => ({ value: z, label: t(`enum.tempZone.${z}`) }))}
          />
        </Field>
        <Field label={t('netops.common.dc')}>
          <SiteSelect kinds={['dc']} className="w-60" value={dc} onChange={(v) => patch({ adc: v || null })} placeholder={t('netops.common.allDcs')} />
        </Field>
      </Toolbar>
      <DataTable
        columns={columns}
        rows={pageRows}
        rowKey={(a) => `${a.store_id}:${a.temp_zone}`}
        isLoading={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
        isFetching={query.isFetching}
        pagination={pagination}
        dense
        caption={t('netops.assign.currentTitle')}
        emptyTitle={query.data?.length ? t('common.emptyFiltered') : t('netops.assign.emptyTitle')}
        emptyDescription={query.data?.length ? undefined : t('netops.assign.emptyHint')}
      />
    </section>
  );
}
