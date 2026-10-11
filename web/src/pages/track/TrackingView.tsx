// Content of the public tracking page for a loaded PublicTracking (LG-FR-43). Mobile-first: one column,
// big ETA window, ≥ 44 px tap targets, every time rendered in the depot zone (`tracking.timezone`).
// Uses no authenticated endpoint (no service-type lookup, no depot context).
import type { ReactNode } from 'react';
import { BanIcon, CircleCheckIcon, CircleXIcon, ClockIcon, MapPinIcon, RefreshCwIcon, TruckIcon, Undo2Icon } from 'lucide-react';
import type { PublicTracking } from '@/api/types';
import { BaseMap, DraggableMarker, FitBounds, PointsLayer, type MapPoint } from '@/components/map';
import { Timeline, type TimelineEntry } from '@/components/ui/misc';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { formatRelative, type Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { useNow } from '@/lib/hooks';
import { boundsOfPoints, isValidLatLng } from '@/lib/geo';
import { ORDER_STATUS_COLORS, STOP_STATUS_COLORS, VEHICLE_STATUS_COLORS } from '@/lib/status';

/** Classic red destination pin (same as the DraggableMarker default pin); the courier is a vehicle-status dot. */
const DESTINATION_COLOR = '#dc2626';
const DRIVER_COLOR = VEHICLE_STATUS_COLORS.en_route;

const TIMELINE_COLORS: Record<string, string> = {
  pending: ORDER_STATUS_COLORS.pending,
  assigned: ORDER_STATUS_COLORS.assigned,
  out_for_delivery: ORDER_STATUS_COLORS.out_for_delivery,
  arrived: STOP_STATUS_COLORS.arrived,
  delivered: ORDER_STATUS_COLORS.delivered,
  failed: ORDER_STATUS_COLORS.failed,
  cancelled: ORDER_STATUS_COLORS.cancelled,
  returned: ORDER_STATUS_COLORS.returned,
};

function Panel({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} className={cn('rounded-lg border border-slate-200 bg-white p-4', className)}>
      {children}
    </section>
  );
}

/** Icon for finished deliveries; live ones get a status dot (the ETA is the headline there). */
function statusIcon(status: PublicTracking['status']): ReactNode {
  switch (status) {
    case 'delivered':
      return <CircleCheckIcon className="size-7" />;
    case 'failed':
      return <CircleXIcon className="size-7" />;
    case 'returned':
      return <Undo2Icon className="size-7" />;
    case 'cancelled':
      return <BanIcon className="size-7" />;
    default:
      return null;
  }
}

function StatusPanel({ data, f }: { data: PublicTracking; f: Formatters }) {
  const { t, tOr } = useI18n();
  const reason = data.failure_reason ? tOr(`enum.failureReason.${data.failure_reason}`, data.failure_reason) : null;
  const color = ORDER_STATUS_COLORS[data.status] ?? ORDER_STATUS_COLORS.pending;
  const icon = statusIcon(data.status);
  const closed = data.status === 'delivered' || data.status === 'cancelled' || data.status === 'returned';

  let details: ReactNode = null;
  switch (data.status) {
    case 'delivered':
      details = data.delivered_at ? <p className="num">{t('track.deliveredAt', { time: f.dateTime(data.delivered_at) })}</p> : null;
      break;
    case 'failed':
      details = (
        <>
          {reason && <p>{t('track.failureReason', { reason })}</p>}
          <p>{t('track.failedHint')}</p>
        </>
      );
      break;
    case 'returned':
      details = (
        <>
          {reason && <p>{t('track.failureReason', { reason })}</p>}
          <p>{t('track.returnedHint')}</p>
        </>
      );
      break;
    case 'cancelled':
      details = <p>{t('track.cancelledHint')}</p>;
      break;
    default:
      details = data.eta_window ? (
        <div className="text-slate-900">
          <p className="text-sm text-slate-600">{t('track.etaLabel')}</p>
          <p className="num text-3xl leading-tight font-bold tracking-tight break-words sm:text-4xl">{f.timeRange(data.eta_window.start, data.eta_window.end)}</p>
          <p className="mt-0.5 text-sm text-slate-700">{f.dateOfInstant(data.eta_window.start)}</p>
        </div>
      ) : (
        <div className="flex items-start gap-2.5">
          <ClockIcon className="mt-0.5 size-5 shrink-0" style={{ color: ORDER_STATUS_COLORS.pending }} aria-hidden />
          <div>
            <p className="font-medium text-slate-900">{t('track.noEta')}</p>
            <p>{t('track.noEtaHint')}</p>
          </div>
        </div>
      );
  }

  return (
    <Panel label={t('track.statusLabel')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs text-slate-500">
        <span className="break-all">{t('track.orderRef', { ref: data.order_ref })}</span>
        <span>{tOr(`enum.serviceType.${data.service_type}`, data.service_type)}</span>
      </div>
      {/* The server-localized status is the page heading. */}
      <h1 className={cn('mt-2 flex items-center gap-2.5 font-semibold text-slate-900', icon ? 'text-xl leading-7' : 'text-base')}>
        {icon ? (
          <span className="shrink-0" style={{ color }} aria-hidden>
            {icon}
          </span>
        ) : (
          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
        )}
        <span className="min-w-0 break-words">{data.status_label}</span>
      </h1>
      {details && <div className="mt-3 flex flex-col gap-1 text-sm text-slate-700">{details}</div>}
      {!closed && <p className="num mt-3 border-t border-slate-100 pt-3 text-sm text-slate-700">{t('track.deadline', { time: f.dateTime(data.deadline) })}</p>}
    </Panel>
  );
}

function ProgressPanel({ data }: { data: PublicTracking }) {
  const { t, tOr } = useI18n();
  const n = data.stops_before;
  if (n === null && !data.driver) return null;
  return (
    <Panel label={t('track.progressLabel')}>
      {n !== null &&
        (n === 0 ? (
          <div>
            <p className="text-lg font-semibold text-slate-900">{t('track.nextStop')}</p>
            <p className="text-sm text-slate-600">{t('track.nextStopHint')}</p>
          </div>
        ) : (
          <p className="flex items-center gap-3 text-base text-slate-800">
            <span className="num grid size-14 shrink-0 place-items-center rounded-full bg-blue-50 text-2xl font-bold text-blue-800">{n}</span>
            <span>{n === 1 ? t('track.stopsBeforeSuffixOne') : t('track.stopsBeforeSuffix')}</span>
          </p>
        ))}
      {data.driver && (
        <p className={cn('flex items-center gap-2 text-sm text-slate-700', n !== null && 'mt-3 border-t border-slate-100 pt-3')}>
          <TruckIcon className="size-4 shrink-0 text-slate-500" aria-hidden />
          <span>
            {t('track.driver', {
              name: data.driver.first_name || t('track.driverUnnamed'),
              vehicle: tOr(`enum.vehicleType.${data.driver.vehicle_type}`, data.driver.vehicle_type),
            })}
          </span>
        </p>
      )}
    </Panel>
  );
}

function MapPanel({ data }: { data: PublicTracking }) {
  const { t } = useI18n();
  const dest = data.destination && isValidLatLng(data.destination) ? data.destination : null;
  if (!dest) return null;
  const driver = data.driver?.location && isValidLatLng(data.driver.location) ? data.driver.location : null;
  const points: MapPoint[] = driver ? [{ id: 'driver', location: driver, color: DRIVER_COLOR, radius: 8, label: t('track.legendDriver') }] : [];
  const bounds = boundsOfPoints([dest, driver]);
  const fitKey = `${dest.lat},${dest.lng}|${driver ? `${driver.lat},${driver.lng}` : ''}`;
  return (
    <Panel label={t('track.mapLabel')} className="overflow-hidden p-0">
      <div className="h-56">
        <BaseMap center={dest} zoom={14} interactive={false} showControls={false} ariaLabel={t('track.mapLabel')}>
          <DraggableMarker position={dest} draggable={false} color={DESTINATION_COLOR} />
          {points.length > 0 && <PointsLayer idPrefix="track-driver" points={points} showLabels={false} />}
          <FitBounds bounds={bounds} fitKey={fitKey} padding={48} maxZoom={15} />
        </BaseMap>
      </div>
      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm text-slate-700">
        <li className="flex min-w-0 items-center gap-1.5">
          <MapPinIcon className="size-4 shrink-0" style={{ color: DESTINATION_COLOR }} aria-hidden />
          <span className="break-words">{data.destination_area ? t('track.destinationArea', { area: data.destination_area }) : t('track.legendDestination')}</span>
        </li>
        {driver && (
          <li className="flex items-center gap-1.5">
            <span className="size-3 shrink-0 rounded-full ring-2 ring-white" style={{ backgroundColor: DRIVER_COLOR }} aria-hidden />
            <span>{t('track.legendDriver')}</span>
          </li>
        )}
      </ul>
    </Panel>
  );
}

function PodPanel({ data }: { data: PublicTracking }) {
  const { t } = useI18n();
  if (data.status !== 'delivered' || !data.pod_photo_url) return null;
  return (
    <Panel label={t('track.podTitle')}>
      <h2 className="mb-2 text-sm font-semibold text-slate-900">{t('track.podTitle')}</h2>
      <img src={data.pod_photo_url} alt={t('track.podAlt', { ref: data.order_ref })} loading="lazy" className="max-h-96 w-full rounded-md bg-slate-100 object-contain" />
    </Panel>
  );
}

function HistoryPanel({ data, f }: { data: PublicTracking; f: Formatters }) {
  const { t } = useI18n();
  if (data.timeline.length === 0) return null;
  const sorted = [...data.timeline].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const items: TimelineEntry[] = sorted.map((e, i) => ({
    key: `${e.at}-${e.status}-${i}`,
    title: e.label,
    time: f.dateTime(e.at),
    color: TIMELINE_COLORS[e.status],
    current: i === sorted.length - 1,
  }));
  return (
    <Panel label={t('track.timeline')}>
      <h2 className="mb-3 text-sm font-semibold text-slate-900">{t('track.timeline')}</h2>
      <Timeline items={items} />
    </Panel>
  );
}

export function TrackingView({
  data,
  refreshing,
  refreshFailed,
  onRefresh,
}: {
  data: PublicTracking;
  refreshing: boolean;
  refreshFailed: boolean;
  onRefresh: () => void;
}) {
  const { t, locale } = useI18n();
  const f = useFormat(data.timezone);
  const now = useNow(15_000);
  const polling = data.status !== 'delivered' && data.status !== 'cancelled';
  // Same floor as usePublicTracking's refetchInterval.
  const every = Math.max(10, data.refresh_after_s);
  const refreshNote =
    every >= 120 && every % 60 === 0 ? t('track.autoRefreshMinutes', { minutes: every / 60 }) : t('track.autoRefresh', { seconds: every });

  return (
    <div className="flex flex-col gap-3">
      {refreshFailed && (
        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t('track.refreshFailed')}
        </p>
      )}
      <StatusPanel data={data} f={f} />
      <ProgressPanel data={data} />
      <MapPanel data={data} />
      <PodPanel data={data} />
      <HistoryPanel data={data} f={f} />
      <div className="flex flex-col gap-2 px-1 pt-1 text-xs text-slate-600">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="num" aria-live="polite">
            {t('track.updated', { time: formatRelative(data.updated_at, locale, now) })}
          </p>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex h-11 min-w-11 items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-medium text-slate-800 shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-500"
          >
            <RefreshCwIcon className="size-4" aria-hidden />
            {t('track.refresh')}
          </button>
        </div>
        {polling && <p>{refreshNote}</p>}
        <p>{t('track.timesIn', { tz: data.timezone })}</p>
      </div>
    </div>
  );
}
