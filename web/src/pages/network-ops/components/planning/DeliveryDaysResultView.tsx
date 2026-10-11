import { useMemo, useState } from 'react';
import { CheckIcon, LockIcon } from 'lucide-react';
import { useApplyDeliveryDays, useDeliverySchedules } from '@/api/hooks/networkPlanning';
import type { DeliveryDaysOptimizeResult } from '@/api/payloads';
import type { DeliverySchedule, ID, Weekday } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Checkbox } from '@/components/ui/form';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { WEEKDAYS } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, type SiteIndex } from '../sites';
import { SectionHeader, WeekdayChips, useClientPagination } from '../ui';
import { DailyLoadChart, type DailyLoadRow } from './DailyLoadChart';

interface ScheduleDiff {
  next: DeliverySchedule;
  current: DeliverySchedule | undefined;
  changed: boolean;
}

const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) => a.length === b.length && a.every((d) => b.includes(d));

function loadStats(values: (number | null)[]) {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  if (v.length === 0) return null;
  const max = Math.max(...v);
  const min = Math.min(...v);
  return { max, min, spread: max - min, total: v.reduce((s, x) => s + x, 0) };
}

export function DeliveryDaysResultView({
  jobId,
  result,
  editable,
  index,
}: {
  jobId: ID;
  result: DeliveryDaysOptimizeResult;
  editable: boolean;
  index: SiteIndex;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const apply = useApplyDeliveryDays();
  const [applied, setApplied] = useState<number | null>(null);
  const [onlyChanged, setOnlyChanged] = useState(true);
  // All current schedules, to compare each proposal with what the store has today.
  const current = useDeliverySchedules(undefined);

  const loadRows = useMemo<DailyLoadRow[]>(() => {
    const pick = (list: { weekday: Weekday; cases: number }[], d: Weekday) => {
      const hit = list.find((x) => x.weekday === d);
      return hit && Number.isFinite(hit.cases) ? hit.cases : null;
    };
    return WEEKDAYS.map((d) => ({ weekday: d, before: pick(result.daily_load_before, d), after: pick(result.daily_load_after, d) }));
  }, [result]);
  const before = loadStats(loadRows.map((r) => r.before));
  const after = loadStats(loadRows.map((r) => r.after));

  const diffs = useMemo<ScheduleDiff[] | undefined>(() => {
    if (!current.data) return undefined;
    const byStore = new Map(current.data.map((s) => [s.store_id, s]));
    return [...result.schedules]
      .sort((a, b) => a.store_code.localeCompare(b.store_code))
      .map((next) => {
        const cur = byStore.get(next.store_id);
        const changed = !cur || !sameDays(cur.weekdays, next.weekdays) || cur.frequency !== next.frequency;
        return { next, current: cur, changed };
      });
  }, [result, current.data]);
  const changedCount = diffs?.filter((d) => d.changed).length ?? 0;
  const visible = useMemo(() => (diffs ? diffs.filter((d) => !onlyChanged || d.changed) : undefined), [diffs, onlyChanged]);
  const { pageRows, pagination } = useClientPagination(visible, `${jobId}|${onlyChanged}`);

  const onApply = async () => {
    const ok = await confirm({
      title: t('netops.days.applyTitle'),
      message: t('netops.days.applyMessage', { count: f.number(result.schedules.length) }),
      confirmLabel: t('netops.days.apply'),
    });
    if (!ok) return;
    apply.mutate(jobId, {
      onSuccess: (r) => {
        setApplied(r.applied);
        toast.success(t('netops.days.appliedToast', { count: f.number(r.applied) }));
      },
    });
  };

  const columns: Column<ScheduleDiff>[] = [
    { key: 'store', header: t('netops.common.store'), cell: (d) => <SiteLabel id={d.next.store_id} code={d.next.store_code} index={index} /> },
    {
      key: 'current',
      header: t('netops.days.currentDays'),
      cell: (d) => (d.current ? <WeekdayChips days={d.current.weekdays} /> : <span className="text-slate-500">{EMPTY}</span>),
    },
    { key: 'next', header: t('netops.days.proposedDays'), cell: (d) => <WeekdayChips days={d.next.weekdays} /> },
    {
      key: 'freq',
      header: t('netops.days.frequency'),
      align: 'right',
      cell: (d) => (
        <span className="whitespace-nowrap">
          {d.current && d.current.frequency !== d.next.frequency && (
            <span className="text-slate-500">
              {f.number(d.current.frequency)} <span aria-hidden>→</span>{' '}
            </span>
          )}
          {t('netops.days.perWeek', { count: f.number(d.next.frequency) })}
        </span>
      ),
    },
    {
      key: 'state',
      header: t('common.status'),
      cell: (d) => (
        <span className="inline-flex items-center gap-1.5">
          {d.changed ? <Badge tone="accent">{t('netops.days.changed')}</Badge> : <span className="text-xs text-slate-500">{t('netops.days.unchanged')}</span>}
          {d.next.locked && <LockIcon className="size-3.5 text-slate-500" aria-label={t('common.locked')} />}
        </span>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <KpiGrid cols={4}>
        <KpiCard
          label={t('netops.days.peakLoad')}
          value={after ? t('netops.days.cases', { count: f.number(after.max) }) : EMPTY}
          sub={before ? t('netops.common.beforeValue', { value: f.number(before.max) }) : undefined}
          tone={before && after ? (after.max < before.max ? 'good' : after.max > before.max ? 'bad' : 'default') : 'default'}
        />
        <KpiCard
          label={t('netops.days.spread')}
          value={after ? t('netops.days.cases', { count: f.number(after.spread) }) : EMPTY}
          sub={before ? t('netops.common.beforeValue', { value: f.number(before.spread) }) : undefined}
          tone={before && after ? (after.spread < before.spread ? 'good' : after.spread > before.spread ? 'bad' : 'default') : 'default'}
        />
        <KpiCard
          label={t('netops.days.weeklyCases')}
          value={after ? f.number(after.total) : EMPTY}
          sub={before ? t('netops.common.beforeValue', { value: f.number(before.total) }) : undefined}
        />
        <KpiCard
          label={t('netops.days.storesChanged')}
          value={diffs ? f.number(changedCount) : EMPTY}
          sub={t('netops.days.ofStores', { count: f.number(result.schedules.length) })}
          loading={current.isPending}
        />
      </KpiGrid>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 rounded-lg border border-slate-200 bg-white p-3" aria-labelledby={`days-chart-${jobId}`}>
          <SectionHeader id={`days-chart-${jobId}`} title={t('netops.days.chartTitle')} subtitle={t('netops.days.chartHint')} className="mb-2" />
          <DailyLoadChart rows={loadRows} />
        </section>
        <section className="min-w-0" aria-labelledby={`days-table-${jobId}`}>
          <SectionHeader id={`days-table-${jobId}`} title={t('netops.days.tableTitle')} className="mb-2" />
          <table className="w-full overflow-hidden rounded-lg border border-slate-200 bg-white text-sm">
            <caption className="sr-only">{t('netops.days.tableTitle')}</caption>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-2.5 py-1.5 text-left font-medium">
                  {t('netops.days.weekday')}
                </th>
                <th scope="col" className="px-2.5 py-1.5 text-right font-medium">
                  {t('common.before')}
                </th>
                <th scope="col" className="px-2.5 py-1.5 text-right font-medium">
                  {t('common.after')}
                </th>
                <th scope="col" className="px-2.5 py-1.5 text-right font-medium">
                  {t('common.delta')}
                </th>
              </tr>
            </thead>
            <tbody>
              {loadRows.map((r) => {
                const d = r.before !== null && r.after !== null ? r.after - r.before : null;
                return (
                  <tr key={r.weekday} className="border-t border-slate-100">
                    <th scope="row" className="px-2.5 py-1.5 text-left font-normal text-slate-700">
                      {t(`enum.weekday.${r.weekday}`)}
                    </th>
                    <td className="num px-2.5 py-1.5 text-right text-slate-600">{f.number(r.before)}</td>
                    <td className="num px-2.5 py-1.5 text-right font-medium text-slate-900">{f.number(r.after)}</td>
                    <td className={cn('num px-2.5 py-1.5 text-right', d !== null && d !== 0 ? 'text-slate-800' : 'text-slate-500')}>
                      {d === null ? EMPTY : `${d > 0 ? '+' : ''}${f.number(d)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-1 text-2xs text-slate-500">{t('netops.days.casesUnit')}</p>
        </section>
      </div>

      <section className="flex flex-col gap-2" aria-labelledby={`days-proposal-${jobId}`}>
        <SectionHeader
          id={`days-proposal-${jobId}`}
          title={t('netops.days.proposalTitle')}
          subtitle={t('netops.days.proposalHint')}
          actions={<Checkbox label={t('netops.days.onlyChanged')} checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />}
        />
        <DataTable
          columns={columns}
          rows={pageRows}
          rowKey={(d) => d.next.store_id}
          isLoading={current.isPending}
          error={current.error}
          onRetry={() => void current.refetch()}
          rowClassName={(d) => (d.changed ? 'bg-blue-50/50' : undefined)}
          pagination={pagination}
          dense
          caption={t('netops.days.proposalTitle')}
          emptyTitle={onlyChanged ? t('netops.days.noChanges') : t('common.emptyTitle')}
        />
      </section>

      {applied !== null ? (
        <Notice tone="success" title={t('netops.days.appliedNotice', { count: f.number(applied) })} />
      ) : (
        editable && (
          <div className="flex justify-end">
            <Button
              variant="primary"
              icon={<CheckIcon className="size-4" aria-hidden />}
              loading={apply.isPending}
              disabled={result.schedules.length === 0}
              onClick={() => void onApply()}
            >
              {t('netops.days.apply')}
            </Button>
          </div>
        )
      )}
    </div>
  );
}
