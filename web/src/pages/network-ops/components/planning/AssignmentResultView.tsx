import { useMemo, useState } from 'react';
import { ArrowRightIcon, CheckIcon, TriangleAlertIcon } from 'lucide-react';
import { useApplyAssignments } from '@/api/hooks/networkPlanning';
import type { AssignmentOptimizeResult } from '@/api/payloads';
import type { ID, StoreAssignment } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { KpiCard, KpiGrid, UtilizationBar } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, siteCode, type SiteIndex } from '../sites';
import { SectionHeader, useClientPagination } from '../ui';

type Change = AssignmentOptimizeResult['changes'][number];
type DcLoad = AssignmentOptimizeResult['dc_load'][number];

export function AssignmentResultView({
  jobId,
  result,
  editable,
  index,
  assignments,
}: {
  jobId: ID;
  result: AssignmentOptimizeResult;
  editable: boolean;
  index: SiteIndex;
  assignments: StoreAssignment[] | undefined;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const apply = useApplyAssignments();
  const [applied, setApplied] = useState<number | null>(null);

  // DC id → code from the result, the current assignments, then the site list.
  const dcCodes = useMemo(() => {
    const m = new Map<ID, string>();
    for (const a of assignments ?? []) m.set(a.dc_id, a.dc_code);
    for (const d of result.dc_load) m.set(d.dc_id, d.dc_code);
    return m;
  }, [assignments, result]);
  const dcCode = (id: ID) => dcCodes.get(id) ?? siteCode(index, id, id.slice(0, 8));

  const changes = useMemo(
    () => [...result.changes].sort((a, b) => a.store_code.localeCompare(b.store_code) || a.temp_zone.localeCompare(b.temp_zone)),
    [result],
  );
  const { pageRows, pagination } = useClientPagination(changes, jobId);
  const delta = result.cost_after - result.cost_before;
  const deltaRatio = result.cost_before > 0 ? delta / result.cost_before : null;
  const overCapacity = result.dc_load.filter((d) => d.capacity !== null && d.capacity > 0 && d.load > d.capacity).length;

  const onApply = async () => {
    const ok = await confirm({
      title: t('netops.assign.applyTitle'),
      message: t('netops.assign.applyMessage', { count: f.number(changes.length) }),
      confirmLabel: t('netops.assign.apply'),
    });
    if (!ok) return;
    apply.mutate(jobId, {
      onSuccess: (r) => {
        setApplied(r.applied);
        toast.success(t('netops.assign.appliedToast', { count: f.number(r.applied) }));
      },
    });
  };

  const columns: Column<Change>[] = [
    { key: 'store', header: t('netops.common.store'), cell: (c) => <SiteLabel id={c.store_id} code={c.store_code} index={index} /> },
    { key: 'zone', header: t('netops.common.tempZone'), cell: (c) => tOr(`enum.tempZone.${c.temp_zone}`, c.temp_zone) },
    {
      key: 'move',
      header: t('netops.assign.move'),
      cell: (c) => (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          {c.from_dc_id ? (
            <span className="text-slate-600">{dcCode(c.from_dc_id)}</span>
          ) : (
            <Badge tone="info">{t('netops.assign.newStore')}</Badge>
          )}
          <ArrowRightIcon className="size-3.5 text-slate-400" aria-hidden />
          <span className="sr-only">{t('netops.common.to')}</span>
          <span className="font-medium text-slate-900">{dcCode(c.to_dc_id)}</span>
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <KpiGrid cols={4}>
        <KpiCard
          label={t('netops.assign.costAfter')}
          value={f.money(result.cost_after)}
          sub={t('netops.common.beforeValue', { value: f.money(result.cost_before) })}
        />
        <KpiCard
          label={t('netops.assign.costDelta')}
          value={f.moneyDelta(delta)}
          tone={delta < 0 ? 'good' : delta > 0 ? 'bad' : 'default'}
          sub={deltaRatio !== null ? `${deltaRatio > 0 ? '+' : ''}${f.percent(deltaRatio, 1)}` : undefined}
        />
        <KpiCard label={t('netops.assign.changesCount')} value={f.number(changes.length)} />
        <KpiCard
          label={t('netops.assign.overCapacity')}
          value={f.number(overCapacity)}
          tone={overCapacity > 0 ? 'bad' : 'default'}
          sub={t('netops.assign.ofDcs', { count: f.number(result.dc_load.length) })}
        />
      </KpiGrid>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby={`assign-changes-${jobId}`}>
          <SectionHeader id={`assign-changes-${jobId}`} title={t('netops.assign.changesTitle')} subtitle={t('netops.assign.changesHint')} />
          <DataTable
            columns={columns}
            rows={pageRows}
            rowKey={(c) => `${c.store_id}:${c.temp_zone}`}
            pagination={pagination}
            dense
            caption={t('netops.assign.changesTitle')}
            emptyTitle={t('netops.assign.noChanges')}
            emptyDescription={t('netops.assign.noChangesHint')}
          />
        </section>
        <DcLoadList loads={result.dc_load} index={index} />
      </div>

      {applied !== null ? (
        <Notice tone="success" title={t('netops.assign.appliedNotice', { count: f.number(applied) })} />
      ) : (
        editable && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {changes.length === 0 && <span className="text-xs text-slate-500">{t('netops.assign.nothingToApply')}</span>}
            <Button
              variant="primary"
              icon={<CheckIcon className="size-4" aria-hidden />}
              loading={apply.isPending}
              disabled={changes.length === 0}
              onClick={() => void onApply()}
            >
              {t('netops.assign.apply')}
            </Button>
          </div>
        )
      )}
    </div>
  );
}

function DcLoadList({ loads, index }: { loads: DcLoad[]; index: SiteIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  const sorted = useMemo(() => {
    const u = (d: DcLoad) => (d.capacity && d.capacity > 0 ? d.load / d.capacity : -1);
    return [...loads].sort((a, b) => u(b) - u(a) || a.dc_code.localeCompare(b.dc_code));
  }, [loads]);
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby="assign-dc-load">
      <SectionHeader id="assign-dc-load" title={t('netops.assign.dcLoadTitle')} subtitle={t('netops.assign.dcLoadHint')} />
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        {sorted.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">{t('netops.assign.noDcLoad')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {sorted.map((d) => {
              const hasCap = d.capacity !== null && d.capacity > 0;
              const u = hasCap ? d.load / (d.capacity as number) : null;
              const over = u !== null && u > 1;
              return (
                <li key={d.dc_id}>
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <SiteLabel id={d.dc_id} code={d.dc_code} index={index} />
                    <span className="num whitespace-nowrap text-slate-700">
                      {f.number(d.load)} / {hasCap ? f.number(d.capacity) : EMPTY}
                      {u !== null && <span className="ml-1 font-medium text-slate-900">{f.percent(u)}</span>}
                    </span>
                  </div>
                  <UtilizationBar
                    value={u}
                    className="mt-1"
                    label={t('netops.assign.dcLoadAria', { dc: d.dc_code, pct: u !== null ? f.percent(u) : EMPTY })}
                  />
                  {over && (
                    <p className="mt-1 flex items-center gap-1 text-2xs font-medium text-red-700">
                      <TriangleAlertIcon className="size-3" aria-hidden />
                      {t('netops.assign.overBy', { value: f.number(d.load - (d.capacity as number)) })}
                    </p>
                  )}
                  {!hasCap && <p className="mt-1 text-2xs text-slate-500">{t('netops.assign.noCapacity')}</p>}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 border-t border-slate-100 pt-2 text-2xs text-slate-500">{t('netops.assign.loadUnit')}</p>
      </div>
    </section>
  );
}
