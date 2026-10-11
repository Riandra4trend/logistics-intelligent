import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlusIcon, RefreshCwIcon, Trash2Icon } from 'lucide-react';
import { useCalendar, useSaveCalendar } from '@/api/hooks/networkCore';
import {
  useDeleteCalendarDay,
  useEventWindows,
  useLearnWeights,
  useSaveWeightOverrides,
  useSeasonality,
  useSeasonalityScopes,
} from '@/api/hooks/networkProcurement';
import { qk } from '@/api/keys';
import type { LearnResult } from '@/api/payloads';
import type { SeasonalityItem } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { JobProgress } from '@/components/JobProgress';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Segmented, Select } from '@/components/ui/form';
import { Card, PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { SkeletonBlock } from '@/components/ui/states';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { WEEKDAYS } from '@/lib/time';
import { ReadOnlyBadge } from '@/pages/network-ops/components/ui';
import { WeightBar } from './components/display';
import { eventCurve, formatMultiplier, offsetLabel, parseEventKey, weightPartLabel } from './components/procModel';

const TABS = ['weights', 'calendar'] as const;
type Tab = (typeof TABS)[number];
const ANCHORED = ['lebaran', 'nataru', 'idul_adha', 'imlek', 'ramadan'] as const;
type Anchored = (typeof ANCHORED)[number];
const KIND_OPTIONS = ['cuti_bersama', 'public_holiday', 'school_holiday', 'truck_ban', 'dc_closed', 'payday', 'idul_fitri', 'ramadan_start', 'idul_adha', 'imlek', 'custom'] as const;
const CUSTOM_KIND = /^[a-z][a-z0-9_]{1,19}$/;

/** UC-01: demand weights (weekday, month, events around their anchor, payday) and the Indonesian event calendar. */
export default function SeasonalityPage() {
  const { t } = useI18n();
  const qc = useQueryClient();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [tab, setTab] = useSearchParamState<Tab>('tab', 'weights', TABS);
  const learn = useLearnWeights();
  const [jobId, setJobId] = useState<string | null>(null);
  return (
    <PageContainer wide>
      <PageHeader
        title={t('nav.seasonality')}
        subtitle={t('proc.season.subtitle')}
        actions={
          editable ? (
            <Button
              variant="primary"
              icon={<RefreshCwIcon className="size-4" aria-hidden />}
              loading={learn.isPending || !!jobId}
              onClick={() => learn.mutate({ years: 3 }, { onSuccess: (job) => setJobId(job.id) })}
            >
              {t('proc.season.learn')}
            </Button>
          ) : (
            <ReadOnlyBadge />
          )
        }
      />
      {jobId && (
        <JobProgress<LearnResult>
          jobId={jobId}
          compact
          onDone={(res) => {
            void qc.invalidateQueries({ queryKey: qk.network.seasonality.all });
            if (res) toast.success(t('proc.season.learnedToast', { rows: res.rows, days: res.days }));
            setJobId(null);
          }}
          onFailed={(job) => {
            toast.error(t('proc.season.learnFailedToast', { error: job.error ?? EMPTY }));
            setJobId(null);
          }}
        />
      )}
      <Tabs
        idBase="season"
        label={t('proc.season.tabsLabel')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'weights', label: t('proc.season.tabWeights') },
          { value: 'calendar', label: t('proc.season.tabCalendar') },
        ]}
      />
      <TabPanel idBase="season" value={tab}>
        {tab === 'weights' ? <WeightsTab editable={editable} /> : <CalendarTab editable={editable} />}
      </TabPanel>
    </PageContainer>
  );
}

// ---- weights ------------------------------------------------------------------------------------------

function WeightsTab({ editable }: { editable: boolean }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const [category, setCategory] = useSearchParamState<string>('category', '*');
  const [region, setRegion] = useSearchParamState<string>('region', '*');
  const [event, setEvent] = useSearchParamState<Anchored>('event', 'lebaran', ANCHORED);
  const [editing, setEditing] = useState<SeasonalityItem | null>(null);
  const scopes = useSeasonalityScopes();
  const view = useSeasonality({ category, region });
  const items = view.data?.items ?? [];
  const byFactor = (fac: string) => items.filter((i) => i.factor === fac);
  const dow = WEEKDAYS.map((d) => byFactor('dow').find((i) => i.key === d)).filter((x): x is SeasonalityItem => !!x);
  const months = byFactor('month').sort((a, b) => Number(a.key) - Number(b.key));
  const payday = byFactor('payday');
  const curve = eventCurve(items, event);
  const periods = items.filter((i) => i.factor === 'event' && !(ANCHORED as readonly string[]).includes(parseEventKey(i.key).event));
  const sub = (i: SeasonalityItem) => (i.row?.n_obs ? t('proc.season.nObs', { n: i.row.n_obs }) : tOr(`enum.weightSource.${i.source}`, i.source));
  const learnedNothing = scopes.data && scopes.data.learned_rows === 0;

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <Field label={t('proc.season.category')} className="w-52">
          <Select
            value={category}
            onChange={(e) => setCategory(e.target.value || '*')}
            options={[{ value: '*', label: t('proc.season.allCategories') }, ...(scopes.data?.categories ?? []).map((c) => ({ value: c, label: c }))]}
          />
        </Field>
        <Field label={t('common.region')} className="w-52">
          <Select
            value={region}
            onChange={(e) => setRegion(e.target.value || '*')}
            options={[{ value: '*', label: t('proc.season.allRegions') }, ...(scopes.data?.regions ?? []).map((r) => ({ value: r, label: r }))]}
          />
        </Field>
        <p className="pb-2 text-xs text-slate-500">
          {scopes.data?.last_learned_at ? t('proc.season.lastLearned', { when: f.relative(scopes.data.last_learned_at), rows: scopes.data.learned_rows }) : t('proc.season.neverLearned')}
        </p>
      </Toolbar>
      {learnedNothing && <Notice tone="info">{t('proc.season.defaultsNotice')}</Notice>}
      <p className="-mt-2 text-xs text-slate-500">{t('proc.season.fallbackHint')}</p>
      {view.isPending ? (
        <SkeletonBlock lines={8} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title={t('proc.season.dowTitle')} subtitle={t('proc.season.dowSub')}>
            <div className="flex flex-col">
              {dow.map((i) => (
                <WeightBar key={i.key} weight={i.weight} label={tOr(`enum.weekday.${i.key}`, i.key)} sub={sub(i)} onClick={editable ? () => setEditing(i) : undefined} />
              ))}
            </div>
          </Card>
          <Card title={t('proc.season.monthTitle')} subtitle={t('proc.season.monthSub')}>
            <div className="flex flex-col">
              {months.map((i) => (
                <WeightBar key={i.key} weight={i.weight} label={tOr(`enum.month.${i.key}`, i.key)} sub={sub(i)} onClick={editable ? () => setEditing(i) : undefined} />
              ))}
            </div>
          </Card>
          <Card
            title={t('proc.season.eventTitle')}
            subtitle={t('proc.season.eventSub')}
            className="xl:col-span-2"
            actions={
              <Segmented
                size="sm"
                label={t('proc.season.eventTitle')}
                value={event}
                onChange={setEvent}
                options={ANCHORED.map((e) => ({ value: e, label: tOr(`enum.event.${e}`, e) }))}
              />
            }
          >
            <EventCurve items={curve} editable={editable} onEdit={setEditing} />
          </Card>
          <Card title={t('proc.season.paydayTitle')} subtitle={t('proc.season.paydaySub')}>
            {payday.map((i) => (
              <WeightBar key={i.key} weight={i.weight} label={t('proc.common.payday')} sub={sub(i)} onClick={editable ? () => setEditing(i) : undefined} />
            ))}
          </Card>
          <Card title={t('proc.season.periodTitle')} subtitle={t('proc.season.periodSub')}>
            {periods.length === 0 ? (
              <p className="text-xs text-slate-500">{EMPTY}</p>
            ) : (
              periods.map((i) => (
                <WeightBar key={i.key} weight={i.weight} label={weightPartLabel(i, t, tOr)} sub={sub(i)} onClick={editable ? () => setEditing(i) : undefined} />
              ))
            )}
          </Card>
        </div>
      )}
      {editing && <OverrideDialog item={editing} category={category} region={region} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EventCurve({ items, editable, onEdit }: { items: SeasonalityItem[]; editable: boolean; onEdit: (i: SeasonalityItem) => void }) {
  const { t, tOr, locale } = useI18n();
  const max = Math.max(1.5, ...items.map((i) => i.weight));
  if (items.length === 0) return <p className="text-xs text-slate-500">{EMPTY}</p>;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-40 items-end gap-1 overflow-x-auto rounded-md border border-slate-200 p-2" role="img" aria-label={t('proc.season.curveAria')}>
        {items.map((i) => {
          const { offset } = parseEventKey(i.key);
          const h = Math.max(4, (i.weight / max) * 100);
          return (
            <button
              key={i.key}
              type="button"
              disabled={!editable}
              onClick={() => onEdit(i)}
              title={`${offsetLabel(offset)}: ${formatMultiplier(i.weight, locale)} (${tOr(`enum.weightSource.${i.source}`, i.source)})`}
              className="group flex h-full min-w-6 flex-1 flex-col items-center justify-end gap-1 disabled:cursor-default"
            >
              <span className="num text-[10px] text-slate-500 group-hover:text-slate-900">{i.weight.toFixed(2)}</span>
              <span
                className={`w-full rounded-t ${i.weight >= 1 ? 'bg-green-500/80' : 'bg-red-500/80'} ${i.source === 'override' ? 'ring-2 ring-violet-500' : ''}`}
                style={{ height: `${h}%` }}
              />
              <span className={`num text-[10px] ${offset === 0 ? 'font-bold text-slate-900' : 'text-slate-500'}`}>{offsetLabel(offset)}</span>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">{t('proc.season.curveHint')}</p>
    </div>
  );
}

function OverrideDialog({ item, category, region, onClose }: { item: SeasonalityItem; category: string; region: string; onClose: () => void }) {
  const { t, tOr, locale } = useI18n();
  const save = useSaveWeightOverrides();
  const row = item.row;
  const [value, setValue] = useState(row?.override !== null && row?.override !== undefined ? String(row.override) : item.weight.toFixed(2));
  const n = Number(value.replace(',', '.'));
  const invalid = !(n > 0 && n <= 10);
  const label = weightPartLabel(item, t, tOr);
  const submit = (override: number | null) =>
    save.mutate([{ category, region, factor: item.factor, key: item.key, override }], {
      onSuccess: () => {
        toast.success(override === null ? t('proc.season.overrideRemovedToast', { label }) : t('proc.season.overrideSavedToast', { label }));
        onClose();
      },
    });
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!save.isPending}
      title={t('proc.season.overrideTitle', { label })}
      description={t('proc.season.overrideScope', { category: category === '*' ? t('proc.season.allCategories') : category, region: region === '*' ? t('proc.season.allRegions') : region })}
      footer={
        <>
          {row?.override !== null && row?.override !== undefined && (
            <Button variant="ghost" onClick={() => submit(null)} disabled={save.isPending}>
              {t('proc.season.removeOverride')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" disabled={invalid} loading={save.isPending} onClick={() => submit(n)}>
            {t('common.saveChanges')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-slate-500">{t('proc.season.effective')}</dt>
            <dd className="num font-medium">{formatMultiplier(item.weight, locale)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('proc.season.learnedRaw')}</dt>
            <dd className="num">{row?.raw !== null && row?.raw !== undefined ? formatMultiplier(row.raw, locale) : EMPTY}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('proc.season.afterShrinkage')}</dt>
            <dd className="num">{row?.learned !== null && row?.learned !== undefined ? formatMultiplier(row.learned, locale) : EMPTY}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('proc.season.prior')}</dt>
            <dd className="num">{row ? formatMultiplier(row.prior, locale) : EMPTY}</dd>
          </div>
        </dl>
        <p className="text-xs text-slate-500">{t('proc.season.shrinkageHint', { n: row?.n_obs ?? 0 })}</p>
        <Field label={t('proc.season.overrideValue')} hint={t('proc.season.overrideHint')} error={invalid ? t('proc.form.errRange') : null}>
          <Input type="number" step={0.05} min={0.05} max={10} value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

// ---- calendar -----------------------------------------------------------------------------------------

function CalendarTab({ editable }: { editable: boolean }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const thisYear = new Date().getFullYear();
  const [yearRaw, setYear] = useSearchParamState<string>('year', String(thisYear));
  const year = Number(yearRaw) || thisYear;
  const days = useCalendar(year);
  const windows = useEventWindows({ from: `${year}-01-01`, to: `${year}-12-31` });
  const del = useDeleteCalendarDay();
  const [addOpen, setAddOpen] = useState(false);
  type Day = NonNullable<typeof days.data>[number];
  const columns = useMemo<Column<Day>[]>(() => {
    const cols: Column<Day>[] = [
      { key: 'date', header: t('proc.cal.date'), cell: (d) => <span className="num whitespace-nowrap">{f.date(d.date, 'weekday')}</span>, sortValue: (d) => d.date },
      { key: 'kind', header: t('proc.cal.kind'), cell: (d) => tOr(`enum.calendarKind.${d.kind}`, d.kind), sortValue: (d) => d.kind },
      { key: 'name', header: t('common.name'), cell: (d) => d.name },
      { key: 'source', header: t('proc.cal.source'), cell: (d) => <Badge tone={d.source === 'custom' ? 'violet' : 'neutral'}>{d.source === 'custom' ? t('proc.cal.custom') : t('proc.cal.builtin')}</Badge> },
    ];
    if (editable) {
      cols.push({
        key: 'actions',
        header: <span className="sr-only">{t('common.actions')}</span>,
        align: 'right',
        cell: (d) =>
          d.source === 'custom' ? (
            <IconButton
              size="xs"
              label={t('proc.cal.deleteAria', { name: d.name, date: d.date })}
              icon={<Trash2Icon className="size-3.5" />}
              onClick={async () => {
                const ok = await confirm({ title: t('proc.cal.deleteTitle'), message: t('proc.cal.deleteMessage', { name: d.name, date: d.date }), tone: 'danger', confirmLabel: t('common.delete') });
                if (ok) del.mutate({ date: d.date, kind: d.kind }, { onSuccess: () => toast.success(t('proc.cal.deletedToast')) });
              }}
            />
          ) : null,
      });
    }
    return cols;
  }, [t, tOr, f, editable, confirm, del]);
  const rows = useMemo(() => (days.data ?? []).filter((d) => d.kind !== 'school_holiday' || d.source === 'custom'), [days.data]);

  return (
    <div className="flex flex-col gap-4">
      <Toolbar>
        <Field label={t('proc.cal.year')} className="w-32">
          <Select value={String(year)} onChange={(e) => setYear(e.target.value)} options={[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => ({ value: String(y), label: String(y) }))} />
        </Field>
        {editable && (
          <Button className="mb-0.5" icon={<CalendarPlusIcon className="size-4" aria-hidden />} onClick={() => setAddOpen(true)}>
            {t('proc.cal.add')}
          </Button>
        )}
      </Toolbar>
      <Card title={t('proc.cal.windowsTitle')} subtitle={t('proc.cal.windowsSub')}>
        {windows.isPending ? (
          <SkeletonBlock lines={3} />
        ) : (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {(windows.data ?? []).map((w) => (
              <li key={`${w.event}-${w.anchor}`} className="rounded-md border border-slate-200 px-3 py-2">
                <p className="text-sm font-medium text-slate-900">{tOr(`enum.event.${w.event}`, w.event)}</p>
                <p className="num text-xs text-slate-600">{t('proc.cal.anchor', { date: f.date(w.anchor, 'long') })}</p>
                <p className="num text-xs text-slate-500">{t('proc.cal.window', { from: f.date(w.start), to: f.date(w.end) })}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <DataTable
        dense
        columns={columns}
        rows={rows}
        rowKey={(d) => `${d.date}:${d.kind}`}
        isLoading={days.isPending}
        error={days.error}
        onRetry={() => void days.refetch()}
        caption={t('proc.cal.daysCaption')}
        emptyTitle={t('proc.cal.empty')}
        initialSort={{ key: 'date', dir: 'asc' }}
      />
      <p className="text-xs text-slate-500">{t('proc.cal.hint')}</p>
      {addOpen && <AddDayDialog year={year} onClose={() => setAddOpen(false)} />}
    </div>
  );
}

function AddDayDialog({ year, onClose }: { year: number; onClose: () => void }) {
  const { t, tOr } = useI18n();
  const save = useSaveCalendar();
  const qc = useQueryClient();
  const [date, setDate] = useState(`${year}-12-26`);
  const [kind, setKind] = useState<(typeof KIND_OPTIONS)[number]>('cuti_bersama');
  const [custom, setCustom] = useState('');
  const [name, setName] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const realKind = kind === 'custom' ? custom.trim() : kind;
  const errors = {
    date: !/^\d{4}-\d{2}-\d{2}$/.test(date) ? t('proc.form.errRange') : null,
    kind: kind === 'custom' && !CUSTOM_KIND.test(realKind) ? t('proc.cal.errKind') : null,
    name: !name.trim() ? t('common.required') : null,
  };
  const valid = !errors.date && !errors.kind && !errors.name;
  const submit = () => {
    setSubmitted(true);
    if (!valid) return;
    save.mutate(
      { year: Number(date.slice(0, 4)), days: [{ date, kind: realKind, name: name.trim() }] },
      {
        onSuccess: () => {
          void qc.invalidateQueries({ queryKey: ['network', 'calendar-events'] });
          toast.success(t('proc.cal.addedToast', { name: name.trim() }));
          onClose();
        },
      },
    );
  };
  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!save.isPending}
      title={t('proc.cal.addTitle')}
      description={t('proc.cal.addDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {t('proc.cal.add')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('proc.cal.date')} required error={submitted ? errors.date : null}>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label={t('proc.cal.kind')} required>
          <Select
            value={kind}
            onChange={(e) => setKind(e.target.value as (typeof KIND_OPTIONS)[number])}
            options={KIND_OPTIONS.map((k) => ({ value: k, label: k === 'custom' ? t('proc.cal.customKind') : tOr(`enum.calendarKind.${k}`, k) }))}
          />
        </Field>
        {kind === 'custom' && (
          <Field label={t('proc.cal.customKey')} hint={t('proc.cal.customKeyHint')} required error={submitted ? errors.kind : null} className="sm:col-span-2">
            <Input value={custom} onChange={(e) => setCustom(e.target.value.toLowerCase())} placeholder="promo_1212" maxLength={20} />
          </Field>
        )}
        <Field label={t('common.name')} required error={submitted ? errors.name : null} className="sm:col-span-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </Field>
        <Notice tone="neutral" className="sm:col-span-2">
          {t(`proc.cal.kindHint.${kind === 'custom' ? 'custom' : ['idul_fitri', 'ramadan_start', 'idul_adha', 'imlek'].includes(kind) ? 'anchor' : ['truck_ban', 'dc_closed'].includes(kind) ? 'operational' : 'period'}`)}
        </Notice>
      </div>
    </Dialog>
  );
}
