// LG-FR-95 dock and loading schedule: one row per dock of each source site, one bar per truck trip
// from loading start to departure. Times and the axis use the source site's time zone.
import { useMemo } from 'react';
import type { ID, Site, TruckTrip } from '@/api/types';
import { cn } from '@/components/ui/cn';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { withAlpha } from '@/lib/status';
import { DEFAULT_TZ, isoToLocalDate } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { LoadSequenceList } from './TripsTable';
import { axisPct, ganttGroups, timeAxis, type GanttBar, type GanttGroup } from './tripModel';

const LANE_H = 30;
const ROW_PAD = 6;
const MARKER_W = 10;

export function DockGantt({
  trips,
  colors,
  sitesById,
  selectedId,
  onSelect,
}: {
  trips: TruckTrip[];
  colors: ReadonlyMap<ID, string>;
  sitesById: ReadonlyMap<ID, Site>;
  selectedId: ID | null;
  onSelect: (tripId: ID | null) => void;
}) {
  const { t } = useI18n();
  const groups = useMemo(
    () =>
      ganttGroups(trips).sort((a, b) =>
        (sitesById.get(a.sourceSiteId)?.code ?? a.sourceSiteId).localeCompare(sitesById.get(b.sourceSiteId)?.code ?? b.sourceSiteId),
      ),
    [trips, sitesById],
  );
  const selected = trips.find((tr) => tr.id === selectedId) ?? null;

  if (groups.length === 0) {
    return <EmptyState compact title={t('net.repl.ganttEmpty')} description={t('net.repl.ganttEmptyHint')} />;
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        <span>{t('net.repl.ganttLegendBar')}</span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-6 rounded-sm border-[1.5px] border-dashed border-slate-500" />
          {t('net.repl.ganttLegendNoLoad')}
        </span>
      </p>
      {groups.map((g) => (
        <GanttGroupView
          key={g.sourceSiteId}
          group={g}
          site={sitesById.get(g.sourceSiteId)}
          colors={colors}
          selectedId={selectedId}
          onSelect={onSelect}
        />
      ))}
      {selected && <SelectedTripPanel trip={selected} site={sitesById.get(selected.source_site_id)} />}
    </div>
  );
}

function GanttGroupView({
  group,
  site,
  colors,
  selectedId,
  onSelect,
}: {
  group: GanttGroup;
  site: Site | undefined;
  colors: ReadonlyMap<ID, string>;
  selectedId: ID | null;
  onSelect: (tripId: ID | null) => void;
}) {
  const { t } = useI18n();
  const tz = site?.timezone || DEFAULT_TZ;
  const f = useFormat(tz);
  const axis = useMemo(() => timeAxis(group.min, group.max, tz), [group.min, group.max, tz]);
  const ticks = useMemo(
    () =>
      axis.ticks.map((tk, i) => {
        const iso = new Date(tk).toISOString();
        const day = isoToLocalDate(iso, tz);
        const prev = i > 0 ? isoToLocalDate(new Date(axis.ticks[i - 1]).toISOString(), tz) : null;
        return { t: tk, pct: axisPct(axis, tk), time: f.time(iso), date: day !== prev ? f.date(day, 'weekday') : null };
      }),
    [axis, tz, f],
  );
  const title = site ? `${site.code} · ${site.name}` : t('net.common.unknownSite');

  return (
    <section aria-label={t('net.repl.ganttGroupAria', { site: title })} className="rounded-lg border border-slate-200 bg-white">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="num text-xs text-slate-500">
          {t('net.repl.ganttGroupMeta', { trips: group.trips, docks: group.rows.filter((r) => r.dock !== null).length })} · {t('net.common.timezoneNote', { tz })}
        </p>
      </header>
      <div className="scrollbar-thin overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="flex border-b border-slate-200 bg-slate-50/60">
            <div className="w-24 shrink-0 px-3 py-1.5 text-xs font-medium text-slate-500">{t('net.repl.colDock')}</div>
            <div className="relative mr-8 h-10 flex-1" aria-hidden>
              {ticks.map((tk, i) => (
                <div
                  key={tk.t}
                  className={cn(
                    'num absolute top-1 text-2xs leading-tight whitespace-nowrap text-slate-600',
                    i === 0 ? 'translate-x-0' : '-translate-x-1/2',
                  )}
                  style={{ left: `${tk.pct}%` }}
                >
                  <span className="block font-medium text-slate-700">{tk.date ?? ' '}</span>
                  {tk.time}
                </div>
              ))}
            </div>
          </div>
          {group.rows.map((row) => (
            <div key={row.dock ?? 'none'} className="flex border-b border-slate-100 last:border-0">
              <div className="w-24 shrink-0 px-3 py-2 text-sm text-slate-800">
                {row.dock === null ? t('net.repl.noDock') : t('net.repl.dockN', { n: row.dock })}
              </div>
              <div className="relative mr-8 flex-1" style={{ height: row.lanes * LANE_H + ROW_PAD }}>
                {ticks.map((tk) => (
                  <div key={tk.t} aria-hidden className="absolute inset-y-0 w-px bg-slate-100" style={{ left: `${tk.pct}%` }} />
                ))}
                {row.bars.map((bar) => (
                  <BarButton
                    key={bar.trip.id}
                    bar={bar}
                    left={axisPct(axis, bar.start)}
                    width={axisPct(axis, bar.end) - axisPct(axis, bar.start)}
                    color={colors.get(bar.trip.id) ?? '#64748b'}
                    selected={bar.trip.id === selectedId}
                    dockLabel={row.dock === null ? t('net.repl.noDock') : t('net.repl.dockN', { n: row.dock })}
                    tz={tz}
                    onSelect={onSelect}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function BarButton({
  bar,
  left,
  width,
  color,
  selected,
  dockLabel,
  tz,
  onSelect,
}: {
  bar: GanttBar;
  left: number;
  width: number;
  color: string;
  selected: boolean;
  dockLabel: string;
  tz: string;
  onSelect: (tripId: ID | null) => void;
}) {
  const { t } = useI18n();
  const f = useFormat(tz);
  const trip = bar.trip;
  const label = bar.noLoadStart
    ? t('net.repl.ganttBarAriaNoLoad', {
        plate: trip.vehicle_plate,
        no: trip.trip_no,
        dock: dockLabel,
        departure: f.time(trip.departure_at),
        ret: f.time(trip.return_at),
        stops: trip.stops.length,
      })
    : t('net.repl.ganttBarAria', {
        plate: trip.vehicle_plate,
        no: trip.trip_no,
        dock: dockLabel,
        load: f.time(trip.load_start_at),
        departure: f.time(trip.departure_at),
        ret: f.time(trip.return_at),
        stops: trip.stops.length,
      });
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={label}
      title={label}
      onClick={() => onSelect(selected ? null : trip.id)}
      className={cn(
        'absolute flex items-center overflow-hidden rounded px-1.5 text-left text-2xs font-medium text-slate-900 transition-shadow',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700',
        selected && 'ring-2 ring-slate-900',
      )}
      style={{
        // A departure-only marker (no loading start) is centred on the departure time.
        left: bar.noLoadStart ? `calc(${left}% - ${MARKER_W / 2}px)` : `${left}%`,
        width: bar.noLoadStart ? `${MARKER_W}px` : `max(${width}%, ${MARKER_W}px)`,
        top: ROW_PAD / 2 + bar.lane * LANE_H,
        height: LANE_H - 6,
        backgroundColor: withAlpha(color, selected ? 0.38 : 0.2),
        border: `1.5px ${bar.noLoadStart ? 'dashed' : 'solid'} ${color}`,
      }}
    >
      <span className="truncate">{trip.vehicle_plate}</span>
    </button>
  );
}

function SelectedTripPanel({ trip, site }: { trip: TruckTrip; site: Site | undefined }) {
  const { t } = useI18n();
  const f = useFormat(site?.timezone || DEFAULT_TZ);
  return (
    <section aria-label={t('net.repl.selectedTrip')} className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <h3 className="text-sm font-semibold text-slate-900">
          {t('net.repl.selectedTripTitle', { plate: trip.vehicle_plate, no: trip.trip_no })}
        </h3>
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <div>
            <dt className="text-xs text-slate-500">{t('net.repl.colDock')}</dt>
            <dd className="num">{trip.dock === null ? t('net.repl.noDock') : t('net.repl.dockN', { n: trip.dock })}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('net.repl.loadStart')}</dt>
            <dd className="num">{f.dateTime(trip.load_start_at)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('net.repl.departure')}</dt>
            <dd className="num">{f.dateTime(trip.departure_at)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('net.repl.return')}</dt>
            <dd className="num">{f.dateTime(trip.return_at)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('common.stops')}</dt>
            <dd className="num">{f.number(trip.stops.length)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">{t('net.repl.colFill')}</dt>
            <dd className="num">{f.percent(trip.fill.overall)}</dd>
          </div>
        </dl>
      </div>
      <LoadSequenceList trip={trip} />
    </section>
  );
}
