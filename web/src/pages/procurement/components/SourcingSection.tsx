import { useMemo, useState } from 'react';
import { ScaleIcon } from 'lucide-react';
import { useReplenishmentPlans } from '@/api/hooks/networkPlanning';
import { useSourcingOptimize } from '@/api/hooks/networkProcurement';
import type { SourcingAllocation, SourcingModel, SourcingResult } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Segmented, Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { CodeName } from '@/pages/network/components/badges';

const MODELS: SourcingModel[] = ['greedy', 'level1', 'level2'];
type Mode = 'plan' | 'requests';

/**
 * UC-04 dry run: which warehouse ships to which store. Compares nearest-with-stock (greedy), min-cost flow and the
 * fixed-charge MILP (drop cost, DC throughput) on a replenishment plan's lines or on the open emergency requests.
 */
export function SourcingSection({ editable }: { editable: boolean }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const [mode, setMode] = useState<Mode>('plan');
  const [planId, setPlanId] = useState('');
  const [shown, setShown] = useState<SourcingModel>('level2');
  const plans = useReplenishmentPlans({});
  const optimize = useSourcingOptimize();
  const result: SourcingResult | undefined = optimize.data;
  const planOptions = useMemo(
    () =>
      (plans.data ?? [])
        .filter((p) => p.kind !== 'emergency' && (p.status === 'completed' || p.status === 'approved'))
        .map((p) => ({ value: p.id, label: `${f.date(p.delivery_date)} · ${t(`enum.replenishmentKind.${p.kind}`)} · ${t('proc.common.casesN', { n: f.number(p.metrics?.cases ?? 0) })}` })),
    [plans.data, f, t],
  );
  const run = () => {
    optimize.mutate(mode === 'plan' ? { plan_id: planId } : {}, { onSuccess: (r) => setShown(r.recommended ?? 'level2') });
  };
  const columns = useMemo<Column<SourcingAllocation>[]>(
    () => [
      { key: 'site', header: t('proc.common.merchant'), cell: (a) => <span className="font-medium text-slate-900">{a.site_code}</span>, sortValue: (a) => a.site_code },
      { key: 'sku', header: t('net.common.sku'), cell: (a) => a.sku_code, sortValue: (a) => a.sku_code },
      {
        key: 'source',
        header: t('proc.src.colSource'),
        cell: (a) => (a.source_code ? <CodeName code={a.source_code} /> : <Badge tone="danger">{t('proc.src.unmet')}</Badge>),
        sortValue: (a) => a.source_code ?? '~',
      },
      { key: 'cases', header: t('proc.src.colCases'), align: 'right', cell: (a) => <span className="num">{f.number(a.cases)}</span>, sortValue: (a) => a.cases },
      { key: 'cost', header: t('proc.src.colCost'), align: 'right', cell: (a) => <span className="num">{a.cost ? f.money(a.cost) : EMPTY}</span>, sortValue: (a) => a.cost },
      {
        key: 'reason',
        header: t('proc.src.colReason'),
        cell: (a) => (
          <span className="flex flex-col">
            {a.reason_code && <span className="text-xs font-medium text-slate-700">{tOr(`enum.sourcingReason.${a.reason_code}`, a.reason_code)}</span>}
            <span className="max-w-96 text-xs text-slate-500">{a.reason}</span>
          </span>
        ),
      },
    ],
    [t, tOr, f],
  );
  const shownModel = result?.models[shown];

  return (
    <div className="flex flex-col gap-4">
      <Notice tone="neutral" title={t('proc.src.howTitle')}>
        {t('proc.src.how')}
      </Notice>
      {!editable && <Notice tone="info">{t('proc.src.readOnly')}</Notice>}
      <div className="flex flex-wrap items-end gap-3">
        <Segmented
          label={t('proc.src.input')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'plan', label: t('proc.src.fromPlan') },
            { value: 'requests', label: t('proc.src.fromRequests') },
          ]}
        />
        {mode === 'plan' && (
          <Field label={t('proc.src.plan')} className="w-96">
            <Select value={planId} onChange={(e) => setPlanId(e.target.value)} placeholder={t('proc.src.choosePlan')} options={planOptions} disabled={plans.isPending} />
          </Field>
        )}
        {editable && (
          <Button variant="primary" icon={<ScaleIcon className="size-4" aria-hidden />} disabled={mode === 'plan' && !planId} loading={optimize.isPending} onClick={run}>
            {t('proc.src.compare')}
          </Button>
        )}
      </div>
      {result && result.demands === 0 && <Notice tone="info">{t('proc.src.nothing')}</Notice>}
      {result && result.demands > 0 && (
        <>
          <p className="text-xs text-slate-500">
            {t('proc.src.summary', { demands: f.number(result.demands), cases: f.number(result.cases) })}
            {result.truncated && ` ${t('proc.src.truncated')}`}
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {MODELS.map((m) => {
              const r = result.models[m];
              if (!r) return null;
              const tot = r.totals;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setShown(m)}
                  className={cn('rounded-lg border bg-white p-3 text-left transition-colors', shown === m ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200 hover:border-slate-300')}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{tOr(`enum.sourcingModel.${m}`, m)}</span>
                    {result.recommended === m && <Badge tone="success">{t('proc.src.recommended')}</Badge>}
                  </span>
                  <span className="num mt-1 block text-xl font-semibold text-slate-900">{f.money(tot.total_cost + tot.unmet_cost)}</span>
                  <span className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-slate-600">
                    <span>{t('proc.src.transport')}</span>
                    <span className="num text-right">{f.money(tot.transport_cost)}</span>
                    <span>{t('proc.src.drops', { n: tot.drops })}</span>
                    <span className="num text-right">{f.money(tot.drop_cost)}</span>
                    <span>{t('proc.src.unmetCases')}</span>
                    <span className={cn('num text-right', tot.unmet_cases > 0 && 'font-semibold text-red-700')}>{f.number(tot.unmet_cases)}</span>
                    <span>{t('proc.src.saving')}</span>
                    <span className={cn('num text-right', tot.saving_vs_greedy > 0 ? 'font-semibold text-green-700' : '')}>
                      {m === 'greedy' ? EMPTY : `${f.moneyDelta(tot.saving_vs_greedy)} (${f.percent(tot.saving_vs_greedy_pct, 1)})`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {shownModel && (
            <Card title={t('proc.src.allocationsTitle', { model: tOr(`enum.sourcingModel.${shown}`, shown) })} padded={false}>
              <DataTable dense columns={columns} rows={shownModel.allocations} rowKey={(a) => `${a.site_id}:${a.sku_id}:${a.source_id ?? 'unmet'}`} caption={t('proc.src.allocationsCaption')} emptyTitle={EMPTY} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
