// "Kendaraan" tab: keyboard-accessible list of live vehicles (selecting = clicking on the map).
import { memo, useMemo, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { MapPinOffIcon, TruckIcon } from 'lucide-react';
import type { VehicleLive } from '@/api/types';
import { StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SearchInput } from '@/components/ui/form';
import { ProgressBar } from '@/components/ui/metrics';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useNow } from '@/lib/hooks';
import { VEHICLE_STATUS_COLORS } from '@/lib/status';
import { secondsSince } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { comparePlate, hasLocation, matchesVehicleQuery, ratio } from './ctUtils';

const VehicleRow = memo(function VehicleRow({
  vehicle: v,
  now,
  selected,
  onSelect,
}: {
  vehicle: VehicleLive;
  now: number;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const statusLabel = tOr(`enum.vehicleStatus.${v.status}`, v.status);
  const progress = ratio(v.stops_done, v.stops_total);
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(v.vehicle_id)}
        aria-current={selected || undefined}
        className={cn(
          'flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-slate-50 focus-visible:bg-blue-50 focus-visible:outline-none',
          selected && 'bg-blue-50/80 hover:bg-blue-50',
        )}
      >
        <StatusDot color={VEHICLE_STATUS_COLORS[v.status] ?? '#94a3b8'} className="mt-1.5" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium text-slate-900">{v.plate_number || EMPTY}</span>
            <span className="num shrink-0 text-2xs text-slate-500" title={v.last_ping_at ? f.timestamp(v.last_ping_at) : undefined}>
              {v.last_ping_at ? t('ct.vehicles.pingAgo', { age: f.age(secondsSince(v.last_ping_at, now)) }) : t('ct.vehicles.noPing')}
            </span>
          </span>
          <span className="mt-0.5 flex items-baseline justify-between gap-2 text-xs text-slate-600">
            <span className="truncate">
              {v.driver_name ?? t('ct.vehicles.noDriver')} · {statusLabel}
            </span>
            <span className="num shrink-0">{t('ct.vehicles.stopsProgress', { done: f.number(v.stops_done), total: f.number(v.stops_total) })}</span>
          </span>
          {v.stops_total > 0 && (
            <ProgressBar
              value={progress}
              color={v.route_color ?? undefined}
              className="mt-1"
              height="h-1"
              label={t('ct.vehicles.progressLabel', { pct: f.percent(progress) })}
            />
          )}
          {!hasLocation(v) && (
            <span className="mt-1 inline-flex items-center gap-1 text-2xs text-amber-800">
              <MapPinOffIcon className="size-3" aria-hidden />
              {t('ct.vehicles.notOnMap')}
            </span>
          )}
        </span>
      </button>
    </li>
  );
});

export function VehicleList({
  query,
  vehicles,
  totalCount,
  onResetFilter,
  selectedId,
  onSelect,
}: {
  query: Pick<UseQueryResult<unknown>, 'isPending' | 'isError' | 'error' | 'refetch' | 'data'>;
  /** Vehicles passing the map's status filter. */
  vehicles: VehicleLive[];
  totalCount: number;
  onResetFilter: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const now = useNow(5000);
  const [q, setQ] = useState('');
  const rows = useMemo(() => vehicles.filter((v) => matchesVehicleQuery(v, q)).sort(comparePlate), [vehicles, q]);

  if (query.isPending) return <SkeletonBlock lines={6} className="p-3" />;
  if (query.isError && !query.data) return <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />;
  if (totalCount === 0) {
    return (
      <EmptyState
        compact
        icon={<TruckIcon className="size-6" aria-hidden />}
        title={t('ct.vehicles.emptyTitle')}
        description={t('ct.vehicles.emptyBody')}
      />
    );
  }

  const filteredOut = totalCount - vehicles.length;
  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-[1] border-b border-slate-100 bg-white px-3 py-2">
        <SearchInput
          size="sm"
          value={q}
          onChange={setQ}
          placeholder={t('ct.vehicles.search')}
          aria-label={t('ct.vehicles.search')}
          clearLabel={t('common.clear')}
        />
        {filteredOut > 0 && (
          <p className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 text-2xs text-slate-600">
            <span>{t('ct.vehicles.filtered', { shown: f.number(vehicles.length), total: f.number(totalCount) })}</span>
            <Button variant="link" size="xs" className="text-2xs" onClick={onResetFilter}>
              {t('ct.filters.showAllStatuses')}
            </Button>
          </p>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState compact title={t('common.emptyFiltered')} />
      ) : (
        <ul aria-label={t('ct.vehicles.listLabel')} className="divide-y divide-slate-100">
          {rows.map((v) => (
            <VehicleRow key={v.vehicle_id} vehicle={v} now={now} selected={v.vehicle_id === selectedId} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </div>
  );
}
