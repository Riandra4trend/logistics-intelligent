// Rider rebalancing (LG-FR-105): POST /network/rebalancing/riders → per-store forecast and
// suggested moves of idle riders; the operator picks moves and applies them (…/riders/apply).
import { useState } from 'react';
import { ArrowRightIcon, CalculatorIcon, CheckIcon } from 'lucide-react';
import { useApplyRiderRebalancing, useRiderRebalancing } from '@/api/hooks/networkQc';
import type { RiderRebalanceResult } from '@/api/payloads';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Checkbox, Field, Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { toast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, siteCode, type SiteIndex } from '../sites';

type Move = RiderRebalanceResult['moves'][number];
type ForecastRow = RiderRebalanceResult['forecast'][number];

/** Look-ahead options (server accepts 15..240 minutes). */
const HORIZONS = [30, 60, 90, 120, 180, 240];

const moveKey = (m: Move) => `${m.driver_id}:${m.to_site_id}`;

export function RebalancingPanel({ editable, index }: { editable: boolean; index: SiteIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const compute = useRiderRebalancing();
  const apply = useApplyRiderRebalancing();
  const [horizon, setHorizon] = useState(60);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const result = compute.data;
  // The horizon the shown result was computed for (the selector may have changed since).
  const resultHorizon = compute.variables?.horizon_min ?? horizon;

  const run = () =>
    compute.mutate(
      { horizon_min: horizon },
      { onSuccess: (r) => setPicked(new Set(r.moves.map(moveKey))) },
    );

  const onApply = async () => {
    if (!result) return;
    const moves = result.moves.filter((m) => picked.has(moveKey(m)));
    if (moves.length === 0) return;
    const ok = await confirm({
      title: t('netops.qc.applyMovesTitle', { count: moves.length }),
      message: t('netops.qc.applyMovesMessage'),
      confirmLabel: t('netops.qc.applyMoves', { count: moves.length }),
    });
    if (!ok) return;
    apply.mutate(
      moves.map((m) => ({ driver_id: m.driver_id, to_site_id: m.to_site_id })),
      {
        onSuccess: (r) => {
          toast.success(t('netops.qc.movesApplied', { count: f.number(r.applied) }));
          compute.reset();
          setPicked(new Set());
        },
      },
    );
  };

  const forecastCols: Column<ForecastRow>[] = [
    { key: 'site', header: t('netops.qc.darkStore'), cell: (r) => <SiteLabel id={r.site_id} code={r.site_code} index={index} showName={false} /> },
    { key: 'expected', header: t('netops.qc.expectedOrders'), align: 'right', cell: (r) => f.number(r.expected_orders, 1) },
    { key: 'now', header: t('netops.qc.ridersNow'), align: 'right', cell: (r) => f.number(r.riders_now) },
    { key: 'needed', header: t('netops.qc.ridersNeeded'), align: 'right', cell: (r) => f.number(r.riders_needed) },
    {
      key: 'gap',
      header: t('netops.qc.ridersGap'),
      align: 'right',
      cell: (r) => {
        const gap = r.riders_now - r.riders_needed;
        return (
          <span className={cn('font-medium', gap < 0 ? 'text-red-700' : gap > 0 ? 'text-slate-700' : 'text-slate-500')}>
            {gap > 0 ? `+${f.number(gap)}` : f.number(gap)}
          </span>
        );
      },
    },
  ];

  const selectedCount = result ? result.moves.filter((m) => picked.has(moveKey(m))).length : 0;

  return (
    <Card title={t('netops.qc.rebalanceTitle')} subtitle={t('netops.qc.rebalanceSubtitle')}>
      {!editable ? (
        <p className="text-xs text-slate-500">{t('netops.qc.rebalanceReadOnly')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field label={t('netops.qc.horizon')}>
              <Select
                className="w-36"
                value={String(horizon)}
                onChange={(e) => setHorizon(Number(e.target.value))}
                options={HORIZONS.map((h) => ({ value: String(h), label: t('netops.qc.horizonMinutes', { min: h }) }))}
              />
            </Field>
            <Button icon={<CalculatorIcon className="size-4" aria-hidden />} loading={compute.isPending} onClick={run}>
              {t('netops.qc.computeRebalance')}
            </Button>
          </div>

          {result && (
            <div className="flex flex-col gap-4" aria-live="polite">
              <section className="flex flex-col gap-1.5" aria-labelledby="qc-rebalance-forecast">
                <h3 id="qc-rebalance-forecast" className="text-xs font-semibold text-slate-700">
                  {t('netops.qc.forecastTitle', { min: resultHorizon })}
                </h3>
                <DataTable
                  columns={forecastCols}
                  rows={result.forecast}
                  rowKey={(r) => r.site_id}
                  dense
                  stickyHeader={false}
                  caption={t('netops.qc.forecastTitle', { min: resultHorizon })}
                  emptyTitle={t('netops.qc.noForecast')}
                />
              </section>

              <section className="flex flex-col gap-1.5" aria-labelledby="qc-rebalance-moves">
                <h3 id="qc-rebalance-moves" className="text-xs font-semibold text-slate-700">
                  {t('netops.qc.movesTitle')}
                </h3>
                {result.moves.length === 0 ? (
                  <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">{t('netops.qc.noMoves')}</p>
                ) : (
                  <ul className="flex flex-col divide-y divide-slate-100 rounded-md border border-slate-200">
                    {result.moves.map((m) => {
                      const k = moveKey(m);
                      return (
                        <li key={k} className="px-3 py-2">
                          <Checkbox
                            checked={picked.has(k)}
                            disabled={apply.isPending}
                            onChange={(e) =>
                              setPicked((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(k);
                                else next.delete(k);
                                return next;
                              })
                            }
                            label={
                              <span className="inline-flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-slate-900">{m.name}</span>
                                <span className="text-slate-600">{siteCode(index, m.from_site_id)}</span>
                                <ArrowRightIcon className="size-3.5 text-slate-400" aria-hidden />
                                <span className="sr-only">{t('netops.common.to')}</span>
                                <span className="font-medium text-slate-900">{siteCode(index, m.to_site_id)}</span>
                                <span className="num text-xs text-slate-500">({f.km(m.distance_km)})</span>
                              </span>
                            }
                            description={m.reason}
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {result.moves.length > 0 && (
                <div className="flex justify-end">
                  <Button
                    variant="primary"
                    icon={<CheckIcon className="size-4" aria-hidden />}
                    loading={apply.isPending}
                    disabled={selectedCount === 0}
                    onClick={() => void onApply()}
                  >
                    {t('netops.qc.applyMoves', { count: selectedCount })}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
