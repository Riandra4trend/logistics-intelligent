import { useMemo, useState } from 'react';
import { CalendarClockIcon, CheckIcon } from 'lucide-react';
import { useApplyPrebuild, useCreatePrebuild, useEventWindows, usePrebuildPlan, usePrebuildPlans } from '@/api/hooks/networkProcurement';
import type { ID, PrebuildPlan } from '@/api/types';
import { PrebuildStatusBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Input, Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { useSiteIndex } from '@/pages/network/components/hooks';

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/**
 * UC-06: in the peak week (Lebaran, Nataru) stores need more than a DC can ship, and large trucks are banned on
 * mudik days. A lot-sizing LP pulls shipments forward; an applied plan adds the pull-forward to regular deliveries
 * and the extra DC stock to purchase-order suggestions.
 */
export function PrebuildSection({ editable }: { editable: boolean }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const sites = useSiteIndex();
  const today = new Date().toISOString().slice(0, 10);
  const windows = useEventWindows({ from: today, to: addDays(today, 400) });
  const plans = usePrebuildPlans();
  const create = useCreatePrebuild();
  const [dcId, setDcId] = useState('');
  const [preset, setPreset] = useState('');
  const [start, setStart] = useState(addDays(today, 1));
  const [end, setEnd] = useState(addDays(today, 21));
  const [selected, setSelected] = useState<ID | null>(null);
  const dcs = useMemo(() => sites.sites.filter((s) => s.is_active && (s.kind === 'dc' || s.kind === 'central_warehouse')), [sites.sites]);
  const presets = (windows.data ?? []).filter((w) => ['lebaran', 'nataru', 'idul_adha', 'imlek'].includes(w.event));
  const choosePreset = (key: string) => {
    setPreset(key);
    const w = presets.find((p) => `${p.event}:${p.anchor}` === key);
    if (w) {
      const s = addDays(w.start, -21) > today ? addDays(w.start, -21) : addDays(today, 1);
      setStart(s);
      setEnd(w.end);
    }
  };
  const valid = !!dcId && /^\d{4}-\d{2}-\d{2}$/.test(start) && /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= start;
  const submit = () => {
    const w = presets.find((p) => `${p.event}:${p.anchor}` === preset);
    create.mutate(
      { dc_id: dcId, start, end, ...(w ? { event: w.event, name: `${sites.byId.get(dcId)?.code ?? ''} ${tOr(`enum.event.${w.event}`, w.event)} ${w.anchor.slice(0, 4)}` } : {}) },
      {
        onSuccess: (p) => {
          setSelected(p.id);
          toast.success(t('proc.pre.createdToast'));
        },
      },
    );
  };
  const columns = useMemo<Column<PrebuildPlan>[]>(
    () => [
      { key: 'name', header: t('common.name'), cell: (p) => <span className="font-medium text-slate-900">{p.name}</span> },
      { key: 'dc', header: t('proc.common.dc'), cell: (p) => p.dc_code },
      { key: 'period', header: t('proc.pre.period'), cell: (p) => <span className="num whitespace-nowrap">{t('proc.cal.window', { from: f.date(p.start), to: f.date(p.end) })}</span> },
      { key: 'status', header: t('common.status'), cell: (p) => <PrebuildStatusBadge status={p.status} /> },
      { key: 'created', header: t('common.createdAt'), cell: (p) => <span className="num whitespace-nowrap">{f.dateTime(p.created_at)}</span> },
    ],
    [t, f],
  );

  return (
    <div className="flex flex-col gap-4">
      <Notice tone="neutral" title={t('proc.pre.howTitle')}>
        {t('proc.pre.how')}
      </Notice>
      {editable && (
        <Card title={t('proc.pre.newTitle')}>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t('proc.common.dc')} required className="w-56">
              <Select value={dcId} onChange={(e) => setDcId(e.target.value)} placeholder={t('net.common.selectSite')} options={dcs.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))} />
            </Field>
            <Field label={t('proc.pre.event')} className="w-64">
              <Select
                value={preset}
                onChange={(e) => choosePreset(e.target.value)}
                placeholder={t('proc.pre.customPeriod')}
                options={presets.map((w) => ({ value: `${w.event}:${w.anchor}`, label: `${tOr(`enum.event.${w.event}`, w.event)} · ${f.date(w.anchor)}` }))}
              />
            </Field>
            <Field label={t('proc.pre.start')} className="w-40">
              <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label={t('proc.pre.end')} className="w-40">
              <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
            <Button variant="primary" icon={<CalendarClockIcon className="size-4" aria-hidden />} disabled={!valid} loading={create.isPending} onClick={submit}>
              {t('proc.pre.run')}
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">{t('proc.pre.runHint')}</p>
        </Card>
      )}
      <DataTable
        dense
        columns={columns}
        rows={plans.data}
        rowKey={(p) => p.id}
        isLoading={plans.isPending}
        error={plans.error}
        onRetry={() => void plans.refetch()}
        onRowClick={(p) => setSelected(p.id)}
        selectedKey={selected}
        caption={t('proc.pre.listCaption')}
        emptyTitle={t('proc.pre.empty')}
        emptyDescription={t('proc.pre.emptyHint')}
      />
      {selected && <PrebuildDetail id={selected} editable={editable} />}
    </div>
  );
}

function PrebuildDetail({ id, editable }: { id: ID; editable: boolean }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const query = usePrebuildPlan(id);
  const apply = useApplyPrebuild();
  const p = query.data;
  if (!p) return <SkeletonBlock lines={6} />;
  const r = p.result;
  const maxCases = r ? Math.max(1, ...r.days.map((d) => Math.max(d.demand_cases, d.capacity_cases, d.ship_cases))) : 1;
  return (
    <Card
      title={p.name}
      subtitle={t('proc.cal.window', { from: f.date(p.start), to: f.date(p.end) })}
      actions={
        <>
          <PrebuildStatusBadge status={p.status} />
          {editable && (p.status === 'completed' || p.status === 'archived') && (
            <Button size="sm" variant="primary" icon={<CheckIcon className="size-3.5" aria-hidden />} loading={apply.isPending} onClick={() => apply.mutate(p.id, { onSuccess: () => toast.success(t('proc.pre.appliedToast')) })}>
              {t('proc.pre.apply')}
            </Button>
          )}
        </>
      }
    >
      {p.status === 'failed' && <Notice tone="danger">{p.error ?? EMPTY}</Notice>}
      {(p.status === 'queued' || p.status === 'running') && <SkeletonBlock lines={4} />}
      {r && (
        <div className="flex flex-col gap-4">
          {p.status === 'active' && <Notice tone="success">{t('proc.pre.activeNotice')}</Notice>}
          <KpiGrid cols={4}>
            <KpiCard label={t('proc.pre.kpiPull')} value={t('proc.common.casesN', { n: f.number(r.total_pull_forward_cases) })} />
            <KpiCard label={t('proc.pre.kpiPeak')} value={t('proc.common.casesN', { n: f.number(r.peak_extra_cases) })} sub={t('proc.pre.kpiPeakSub')} />
            <KpiCard label={t('proc.pre.kpiShort')} value={t('proc.common.casesN', { n: f.number(r.short_cases) })} tone={r.short_cases > 0 ? 'bad' : 'good'} />
            <KpiCard label={t('proc.pre.kpiRoom')} value={t('proc.common.casesN', { n: f.number(r.room_cases) })} sub={t('proc.pre.kpiRoomSub', { stores: r.stores })} />
          </KpiGrid>
          {r.short_cases > 0 && <Notice tone="warning">{t('proc.pre.shortNotice')}</Notice>}
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('proc.pre.daysCaption')}</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">{t('proc.cal.date')}</th>
                  <th scope="col" className="px-2 py-1.5 font-medium">{t('proc.pre.colLoad')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.pre.colDemand')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.pre.colCapacity')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.pre.colShip')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.pre.colPull')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.pre.colExtra')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {r.days.map((d) => (
                  <tr key={d.date} className={cn(d.flag && 'bg-amber-50/60')}>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {f.date(d.date, 'weekday')}
                      {d.flag && <Badge tone="warning" className="ml-1">{tOr(`enum.calendarKind.${d.flag}`, d.flag)}</Badge>}
                    </td>
                    <td className="w-48 px-2 py-1.5">
                      <span className="relative block h-3 rounded bg-slate-100" aria-hidden>
                        <span className="absolute inset-y-0 left-0 rounded bg-slate-300" style={{ width: `${(d.capacity_cases / maxCases) * 100}%` }} />
                        <span className="absolute inset-y-0 left-0 rounded bg-blue-600/80" style={{ width: `${(d.ship_cases / maxCases) * 100}%` }} />
                        <span className="absolute inset-y-0 w-0.5 bg-red-600" style={{ left: `${(d.demand_cases / maxCases) * 100}%` }} />
                      </span>
                    </td>
                    <td className="num px-2 py-1.5 text-right">{f.number(d.demand_cases, 1)}</td>
                    <td className="num px-2 py-1.5 text-right">{f.number(d.capacity_cases, 1)}</td>
                    <td className="num px-2 py-1.5 text-right">{f.number(d.ship_cases, 1)}</td>
                    <td className={cn('num px-2 py-1.5 text-right', d.pull_forward_cases > 0.05 ? 'font-semibold text-blue-700' : d.pull_forward_cases < -0.05 ? 'text-slate-500' : '')}>
                      {f.number(d.pull_forward_cases, 1)}
                    </td>
                    <td className="num px-2 py-1.5 text-right">{f.number(d.extra_stock_cases, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">{t('proc.pre.legend')}</p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <h3 className="mb-1 text-sm font-semibold text-slate-900">{t('proc.pre.storesTitle')}</h3>
              <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
                {r.store_allocations.slice(0, 10).map((a) => (
                  <li key={a.store_id} className="flex justify-between gap-2 px-2 py-1">
                    <span className="font-medium text-slate-800">{a.store_code}</span>
                    <span className="num text-slate-700">{t('proc.common.casesN', { n: f.number(a.total_cases, 1) })}</span>
                  </li>
                ))}
                {r.store_allocations.length === 0 && <li className="px-2 py-1 text-slate-500">{EMPTY}</li>}
              </ul>
            </div>
            <div>
              <h3 className="mb-1 text-sm font-semibold text-slate-900">{t('proc.pre.skusTitle')}</h3>
              <ul className="divide-y divide-slate-100 rounded-md border border-slate-200 text-sm">
                {r.skus.slice(0, 10).map((s) => (
                  <li key={s.sku_id} className="flex justify-between gap-2 px-2 py-1">
                    <span className="font-medium text-slate-800">{s.sku_code}</span>
                    <span className="num text-slate-700">
                      {t('proc.common.unitsN', { n: f.number(s.extra_units) })} · {t('proc.pre.neededBy', { date: f.date(s.needed_by) })}
                    </span>
                  </li>
                ))}
                {r.skus.length === 0 && <li className="px-2 py-1 text-slate-500">{EMPTY}</li>}
              </ul>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
