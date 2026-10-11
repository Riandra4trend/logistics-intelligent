// Process KPIs of docs/PROCUREMENT_USE_CASES.md §6: stock-out days, alert recall and precision, emergency
// requests, forecast error on event days vs normal days, warehouse days of cover.
import { useProcurementKpis } from '@/api/hooks/networkProcurement';
import type { ProcurementKpis } from '@/api/types';
import { Segmented } from '@/components/ui/form';
import { Card, Toolbar } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { QueryState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { addDays, todayInTz } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';

const PERIODS = ['4', '8', '13'] as const; // weeks
type Period = (typeof PERIODS)[number];
const RECALL_TARGET = 0.8;

export function ProcurementKpiPanel() {
  const { t } = useI18n();
  const [weeks, setWeeks] = useSearchParamState<Period>('weeks', '4', PERIODS);
  const to = todayInTz();
  const query = useProcurementKpis({ from: addDays(to, -(Number(weeks) * 7 - 1)), to });
  return (
    <div className="flex flex-col gap-3">
      <Toolbar>
        <Segmented
          label={t('proc.kpi.period')}
          value={weeks}
          onChange={setWeeks}
          options={PERIODS.map((w) => ({ value: w, label: t('proc.kpi.weeksN', { n: w }) }))}
        />
      </Toolbar>
      <QueryState query={query}>{(k) => <KpiBody k={k} />}</QueryState>
    </div>
  );
}

function KpiBody({ k }: { k: ProcurementKpis }) {
  const { t } = useI18n();
  const f = useFormat();
  const e = k.emergency;
  const signed = (v: number | null) => (v === null ? EMPTY : `${v > 0 ? '+' : ''}${f.percent(v)}`);
  const cell = 'px-2 py-1.5';
  return (
    <>
      <KpiGrid cols={6}>
        <KpiCard label={t('proc.kpi.stockoutDays')} value={f.number(k.stockout_days)} sub={t('proc.kpi.stockoutDaysSub')} />
        <KpiCard
          label={t('proc.kpi.recall')}
          value={f.percent(k.alert_recall)}
          sub={t('proc.kpi.recallSub', { target: f.percent(RECALL_TARGET) })}
          title={t('proc.kpi.recallTitle')}
          tone={k.alert_recall === null ? 'default' : k.alert_recall >= RECALL_TARGET ? 'good' : 'warn'}
        />
        <KpiCard label={t('proc.kpi.precision')} value={f.percent(k.alert_precision)} sub={t('proc.kpi.precisionSub')} title={t('proc.kpi.precisionTitle')} />
        <KpiCard
          label={t('proc.kpi.requests')}
          value={f.number(e.requests)}
          sub={t('proc.kpi.requestsSub', { auto: f.number(e.auto_approved), dispatched: f.number(e.dispatched) })}
        />
        <KpiCard
          label={t('proc.kpi.value')}
          value={f.moneyCompact(e.value)}
          sub={t('proc.kpi.valueSub', { rejected: f.number(e.rejected), unfulfillable: f.number(e.unfulfillable) })}
          tone={e.unfulfillable > 0 ? 'warn' : 'default'}
        />
        <KpiCard
          label={t('proc.kpi.wapeEvent')}
          value={f.percent(k.forecast_error.event.wape)}
          sub={t('proc.kpi.wapeSub', { normal: f.percent(k.forecast_error.normal.wape), bias: signed(k.forecast_error.event.bias) })}
          title={t('proc.kpi.wapeTitle')}
        />
      </KpiGrid>
      <div className="grid gap-3 lg:grid-cols-2">
        <Card title={t('proc.kpi.weeklyTitle')} padded={false}>
          {e.weekly.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500">{t('proc.kpi.weeklyEmpty')}</p>
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">{t('proc.kpi.weeklyTitle')}</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className={`${cell} font-medium`}>{t('proc.kpi.colWeek')}</th>
                  <th scope="col" className={`${cell} text-right font-medium`}>{t('proc.kpi.colRequests')}</th>
                  <th scope="col" className={`${cell} text-right font-medium`}>{t('proc.kpi.colDispatched')}</th>
                  <th scope="col" className={`${cell} text-right font-medium`}>{t('proc.kpi.colValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {e.weekly.map((w) => (
                  <tr key={w.week}>
                    <td className={`${cell} whitespace-nowrap`}>{f.date(w.week)}</td>
                    <td className={`num ${cell} text-right`}>{f.number(w.requests)}</td>
                    <td className={`num ${cell} text-right`}>{f.number(w.dispatched)}</td>
                    <td className={`num ${cell} text-right`}>{f.money(w.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title={t('proc.kpi.coverTitle')} subtitle={t('proc.kpi.coverSub')} padded={false}>
          {k.dc_days_of_cover.length === 0 ? (
            <p className="px-4 py-3 text-sm text-slate-500">{t('proc.kpi.coverEmpty')}</p>
          ) : (
            <table className="w-full text-sm">
              <caption className="sr-only">{t('proc.kpi.coverTitle')}</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className={`${cell} font-medium`}>{t('proc.common.dc')}</th>
                  <th scope="col" className={`${cell} text-right font-medium`}>{t('proc.kpi.colStock')}</th>
                  <th scope="col" className={`${cell} text-right font-medium`}>{t('proc.kpi.colDaily')}</th>
                  <th scope="col" className={`${cell} text-right font-medium`}>{t('proc.kpi.colCover')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {k.dc_days_of_cover.map((d) => (
                  <tr key={d.site_id}>
                    <td className={`${cell} font-medium`}>{d.site_code}</td>
                    <td className={`num ${cell} text-right`}>{f.number(d.stock_units)}</td>
                    <td className={`num ${cell} text-right`}>{f.number(d.daily_outbound_units, 1)}</td>
                    <td className={`num ${cell} text-right font-medium`}>{d.days_of_cover === null ? EMPTY : f.number(d.days_of_cover, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      {e.rejection_reasons.length > 0 && (
        <Card title={t('proc.kpi.rejectTitle')}>
          <ul className="flex flex-col gap-1 text-sm">
            {e.rejection_reasons.map((r) => (
              <li key={r.reason} className="flex justify-between gap-2">
                <span className="min-w-0 break-words text-slate-700">{r.reason}</span>
                <span className="num shrink-0 text-slate-500">{f.number(r.count)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <p className="text-xs text-slate-500">{t('proc.kpi.footnote', { from: f.date(k.from), to: f.date(k.to) })}</p>
    </>
  );
}
