// Truck trips of a replenishment plan (LG-FR-92) with expandable stops and load sequence (LG-FR-95).
import { Fragment, useState } from 'react';
import { ChevronRightIcon } from 'lucide-react';
import type { ID, Site, TempZone, TruckTrip } from '@/api/types';
import { IconButton } from '@/components/ui/Button';
import { UtilizationBar } from '@/components/ui/metrics';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY, type Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { TempZoneBadge } from '../badges';
import { useTzFormat } from '../hooks';
import { loadOrder, orderedStops, stopCases, tripCases, type TripStop } from './tripModel';

const ZONES: TempZone[] = ['dry', 'chilled', 'frozen'];

export function TripsTable({
  trips,
  colors,
  sitesById,
  selectedId,
  onSelect,
}: {
  /** Already in display order. */
  trips: TruckTrip[];
  colors: ReadonlyMap<ID, string>;
  sitesById: ReadonlyMap<ID, Site>;
  selectedId: ID | null;
  onSelect: (tripId: ID | null) => void;
}) {
  const { t } = useI18n();
  const fmt = useTzFormat();
  const [open, setOpen] = useState<ReadonlySet<ID>>(() => new Set());
  const multiSource = new Set(trips.map((tr) => tr.source_site_id)).size > 1;
  const colCount = multiSource ? 10 : 9;
  const toggle = (id: ID) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const th = 'border-b border-slate-200 px-2.5 py-2 text-xs font-medium whitespace-nowrap text-slate-500';
  const td = 'px-2.5 py-1.5 align-middle';
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">{t('net.repl.tripsCaption')}</caption>
      <thead className="sticky top-0 z-10 bg-slate-50">
        <tr>
          <th scope="col" className={cn(th, 'w-8')}>
            <span className="sr-only">{t('common.details')}</span>
          </th>
          <th scope="col" className={cn(th, 'text-left')}>
            {t('common.vehicle')}
          </th>
          {multiSource && (
            <th scope="col" className={cn(th, 'text-left')}>
              {t('net.repl.colSource')}
            </th>
          )}
          <th scope="col" className={cn(th, 'text-right')}>
            {t('net.repl.colDock')}
          </th>
          <th scope="col" className={cn(th, 'text-left')}>
            {t('net.repl.colDepartReturn')}
          </th>
          <th scope="col" className={cn(th, 'text-right')}>
            {t('common.stops')}
          </th>
          <th scope="col" className={cn(th, 'text-right')}>
            {t('net.repl.colCases')}
          </th>
          <th scope="col" className={cn(th, 'text-right')}>
            {t('net.repl.colDistanceDuration')}
          </th>
          <th scope="col" className={cn(th, 'text-right')}>
            {t('common.cost')}
          </th>
          <th scope="col" className={cn(th, 'text-left')}>
            {t('net.repl.colFill')}
          </th>
        </tr>
      </thead>
      <tbody>
        {trips.map((trip) => {
          const source = sitesById.get(trip.source_site_id);
          const f = fmt(source?.timezone);
          const isOpen = open.has(trip.id);
          const selected = trip.id === selectedId;
          const color = colors.get(trip.id) ?? '#64748b';
          const detailId = `trip-detail-${trip.id}`;
          const zoneFill = ZONES.filter((z) => trip.fill[z] !== null)
            .map((z) => `${t(`enum.tempZone.${z}`)} ${f.percent(trip.fill[z])}`)
            .join(' · ');
          return (
            <Fragment key={trip.id}>
              <tr className={cn('border-b border-slate-100', selected && 'bg-blue-50/70')}>
                <td className={cn(td, 'w-8')}>
                  <IconButton
                    size="xs"
                    label={isOpen ? t('net.repl.hideTrip', { plate: trip.vehicle_plate, no: trip.trip_no }) : t('net.repl.showTrip', { plate: trip.vehicle_plate, no: trip.trip_no })}
                    icon={<ChevronRightIcon className={cn('size-3.5 transition-transform', isOpen && 'rotate-90')} />}
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? detailId : undefined}
                    onClick={() => toggle(trip.id)}
                  />
                </td>
                <td className={td}>
                  <button
                    type="button"
                    aria-pressed={selected}
                    title={t('net.repl.selectTrip')}
                    onClick={() => onSelect(selected ? null : trip.id)}
                    className="inline-flex items-center gap-2 rounded text-left hover:text-blue-800"
                  >
                    <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
                    <span className="leading-tight">
                      <span className="block font-medium whitespace-nowrap text-slate-900">{trip.vehicle_plate}</span>
                      <span className="block text-xs whitespace-nowrap text-slate-500">
                        {t('net.repl.tripMeta', { type: t(`enum.vehicleType.${trip.vehicle_type}`), no: trip.trip_no })}
                      </span>
                    </span>
                  </button>
                </td>
                {multiSource && <td className={cn(td, 'text-xs whitespace-nowrap')}>{source?.code ?? t('net.common.unknownSite')}</td>}
                <td className={cn(td, 'num text-right')}>{trip.dock === null ? EMPTY : f.number(trip.dock)}</td>
                <td className={cn(td, 'num text-xs whitespace-nowrap')}>{f.timeRange(trip.departure_at, trip.return_at)}</td>
                <td className={cn(td, 'num text-right')}>{f.number(trip.stops.length)}</td>
                <td className={cn(td, 'num text-right')}>{f.number(tripCases(trip))}</td>
                <td className={cn(td, 'num text-right text-xs whitespace-nowrap')}>
                  {f.distance(trip.distance_m)}
                  <span className="block text-slate-500">{f.duration(trip.duration_s)}</span>
                </td>
                <td className={cn(td, 'num text-right whitespace-nowrap')}>{f.money(trip.cost)}</td>
                <td className={td} title={zoneFill || undefined}>
                  <span className="flex items-center gap-2">
                    <UtilizationBar value={trip.fill.overall} label={t('net.repl.fillAria', { pct: f.percent(trip.fill.overall) })} className="w-14" />
                    <span className="num text-xs text-slate-700">{f.percent(trip.fill.overall)}</span>
                  </span>
                </td>
              </tr>
              {isOpen && (
                <tr id={detailId} className="border-b border-slate-200 bg-slate-50/60">
                  <td colSpan={colCount} className="px-3 py-3">
                    <TripDetail trip={trip} f={f} />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function CasesByZone({ stop }: { stop: TripStop }) {
  const { t } = useI18n();
  const { byZone } = stopCases(stop);
  if (byZone.length === 0) return <span className="text-slate-500">{EMPTY}</span>;
  return (
    <span className="whitespace-nowrap">
      {byZone.map(([z, n], i) => (
        <span key={z}>
          {i > 0 && ' · '}
          {t(`enum.tempZone.${z}`)} {n}
        </span>
      ))}
    </span>
  );
}

/** Stops in sequence + load sequence (reverse stop order) for one trip. */
export function TripDetail({ trip, f }: { trip: TruckTrip; f: Formatters }) {
  const { t } = useI18n();
  const stops = orderedStops(trip);
  const th = 'px-2 py-1.5 text-xs font-medium whitespace-nowrap text-slate-500';
  const td = 'px-2 py-1.5 align-top';
  return (
    <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
      <div className="min-w-0 overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('net.repl.stopsCaption', { plate: trip.vehicle_plate, no: trip.trip_no })}</caption>
          <thead className="bg-slate-50">
            <tr>
              <th scope="col" className={cn(th, 'text-right')}>
                {t('common.sequence')}
              </th>
              <th scope="col" className={cn(th, 'text-left')}>
                {t('net.repl.colDestination')}
              </th>
              <th scope="col" className={cn(th, 'text-left')}>
                {t('net.repl.colArriveDepart')}
              </th>
              <th scope="col" className={cn(th, 'text-left')}>
                {t('net.repl.colReceivingWindow')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>
                {t('common.late')}
              </th>
              <th scope="col" className={cn(th, 'text-left')}>
                {t('net.repl.colCasesByZone')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>
                {t('common.weight')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>
                {t('common.volume')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>
                {t('net.repl.colCrates')}
              </th>
            </tr>
          </thead>
          <tbody>
            {stops.map((s) => (
              <tr key={`${s.sequence}-${s.site_id}`} className="border-t border-slate-100">
                <td className={cn(td, 'num text-right')}>{s.sequence}</td>
                <td className={td}>
                  <span className="font-medium whitespace-nowrap text-slate-900">{s.site_code}</span>
                  <span className="block max-w-56 truncate text-xs text-slate-500">{s.site_name}</span>
                </td>
                <td className={cn(td, 'num text-xs whitespace-nowrap')}>{f.timeRange(s.arrival_at, s.departure_at)}</td>
                <td className={cn(td, 'num text-xs whitespace-nowrap')}>{f.timeRange(s.window_start, s.window_end)}</td>
                <td className={cn(td, 'num text-right text-xs whitespace-nowrap')}>
                  {s.late_s > 0 ? <span className="font-semibold text-red-700">{f.duration(s.late_s)}</span> : <span className="text-slate-500">{EMPTY}</span>}
                </td>
                <td className={cn(td, 'text-xs')}>
                  <CasesByZone stop={s} />
                </td>
                <td className={cn(td, 'num text-right text-xs whitespace-nowrap')}>{f.weight(s.weight_kg)}</td>
                <td className={cn(td, 'num text-right text-xs whitespace-nowrap')}>{f.volume(s.volume_m3)}</td>
                <td className={cn(td, 'num text-right text-xs')}>{f.number(s.backhaul_crates)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadSequenceList trip={trip} />
    </div>
  );
}

/** LG-FR-95: loading order, position 1 first (deepest in the truck), reverse of the stop order. */
export function LoadSequenceList({ trip }: { trip: TruckTrip }) {
  const { t } = useI18n();
  const f = useFormat();
  const order = loadOrder(trip);
  return (
    <div className="min-w-0 rounded-md border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-3 py-2">
        <h3 className="text-xs font-semibold text-slate-900">{t('net.repl.loadSequence')}</h3>
        <p className="text-xs text-slate-500">{t('net.repl.loadSequenceHint')}</p>
      </div>
      {order.length === 0 ? (
        <p className="px-3 py-3 text-xs text-slate-500">{t('net.repl.loadSequenceEmpty')}</p>
      ) : (
        <ol className="divide-y divide-slate-100" aria-label={t('net.repl.loadSequenceAria', { plate: trip.vehicle_plate, no: trip.trip_no })}>
          {order.map((l) => (
            <li key={`${l.position}-${l.site_code}-${l.zone}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <span className="num w-6 shrink-0 text-right text-xs text-slate-500">{l.position}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-slate-900">{l.site_code}</span>
              <TempZoneBadge zone={l.zone} />
              <span className="num w-20 shrink-0 text-right text-xs text-slate-700">{t('net.repl.casesCount', { count: f.number(l.cases) })}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
