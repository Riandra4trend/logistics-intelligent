// Overlays on the live map: filter card, legend, and loading / error / empty banners.
import { useId, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDownIcon, InfoIcon, ListIcon, LoaderCircleIcon, RouteIcon, SlidersHorizontalIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import type { VehicleLiveStatus } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { Button, IconButton } from '@/components/ui/Button';
import { StatusDot } from '@/components/ui/Badge';
import { Switch } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { MapLegend, type LegendItem } from '@/components/map';
import { useI18n } from '@/i18n/I18nProvider';
import { RISK_COLORS, STOP_STATUS_COLORS, VEHICLE_STATUS_COLORS } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { STOP_STATUSES, VEHICLE_STATUSES } from './ctUtils';
import { toggleStatus, type MapFilters } from './filters';

function OverlayCard({
  title,
  icon,
  collapsed,
  onToggle,
  children,
}: {
  title: string;
  icon: ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = useId();
  return (
    <section className="pointer-events-auto rounded-md border border-slate-200 bg-white/95 shadow-sm backdrop-blur">
      <h2>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          {icon}
          <span className="flex-1 truncate">{title}</span>
          <ChevronDownIcon className={cn('size-3.5 text-slate-500 transition-transform', collapsed && '-rotate-90')} aria-hidden />
        </button>
      </h2>
      {!collapsed && (
        <div id={bodyId} className="border-t border-slate-100 px-2.5 py-2">
          {children}
        </div>
      )}
    </section>
  );
}

export interface FilterCounts {
  byStatus: Record<VehicleLiveStatus, number>;
  routes: number;
  stops: number;
  atRiskStops: number;
  withoutLocation: number;
}

export function MapFilterCard({
  filters,
  onChange,
  counts,
  minRiskLabel,
  onFit,
  collapsed,
  onToggleCollapsed,
}: {
  filters: MapFilters;
  onChange: (next: MapFilters) => void;
  counts: FilterCounts;
  minRiskLabel: string;
  onFit: () => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <OverlayCard
      title={t('ct.filters.title')}
      icon={<SlidersHorizontalIcon className="size-3.5 text-slate-500" aria-hidden />}
      collapsed={collapsed}
      onToggle={onToggleCollapsed}
    >
      <fieldset>
        <legend className="mb-1 text-2xs font-medium text-slate-500">{t('ct.filters.vehicleStatus')}</legend>
        <ul className="flex flex-col">
          {VEHICLE_STATUSES.map((s) => (
            <li key={s}>
              <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-slate-50">
                <input
                  type="checkbox"
                  className="size-3.5 shrink-0 accent-blue-700"
                  checked={!filters.hiddenStatuses.includes(s)}
                  onChange={() => onChange(toggleStatus(filters, s))}
                />
                <StatusDot color={VEHICLE_STATUS_COLORS[s]} className="size-2" />
                <span className="min-w-0 flex-1 truncate text-xs text-slate-700">{t(`enum.vehicleStatus.${s}`)}</span>
                <span className="num text-xs text-slate-500">{f.number(counts.byStatus[s])}</span>
              </label>
            </li>
          ))}
        </ul>
        {filters.hiddenStatuses.length > 0 && (
          <Button variant="link" size="xs" className="mt-0.5 text-xs" onClick={() => onChange({ ...filters, hiddenStatuses: [] })}>
            {t('ct.filters.showAllStatuses')}
          </Button>
        )}
      </fieldset>

      <fieldset className="mt-2 border-t border-slate-100 pt-2">
        <legend className="sr-only">{t('ct.filters.layers')}</legend>
        <div className="flex flex-col gap-1.5">
          <Switch
            size="sm"
            checked={filters.showRoutes}
            onChange={(v) => onChange({ ...filters, showRoutes: v })}
            label={<span className="text-xs">{t('ct.filters.routes', { count: f.number(counts.routes) })}</span>}
          />
          <Switch
            size="sm"
            checked={filters.showStops}
            onChange={(v) => onChange({ ...filters, showStops: v })}
            label={<span className="text-xs">{t('ct.filters.stops', { count: f.number(counts.stops) })}</span>}
          />
          <Switch
            size="sm"
            checked={filters.onlyAtRisk}
            disabled={!filters.showStops}
            onChange={(v) => onChange({ ...filters, onlyAtRisk: v })}
            label={<span className="text-xs">{t('ct.filters.onlyAtRisk', { pct: minRiskLabel, count: f.number(counts.atRiskStops) })}</span>}
          />
        </div>
      </fieldset>

      {counts.withoutLocation > 0 && (
        <p className="mt-2 flex items-start gap-1 text-2xs text-slate-600">
          <InfoIcon className="mt-0.5 size-3 shrink-0 text-slate-400" aria-hidden />
          {t('ct.filters.withoutLocation', { count: f.number(counts.withoutLocation) })}
        </p>
      )}

      <Button size="xs" variant="secondary" className="mt-2 w-full" onClick={onFit}>
        {t('common.zoomToFit')}
      </Button>
    </OverlayCard>
  );
}

export function LegendToggle({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useI18n();
  if (!open) {
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        aria-expanded={false}
        className="pointer-events-auto inline-flex h-7 w-fit items-center gap-1.5 rounded-md border border-slate-200 bg-white/95 px-2.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
      >
        <ListIcon className="size-3.5 text-slate-500" aria-hidden />
        {t('common.legend')}
      </button>
    );
  }
  const vehicleItems: LegendItem[] = VEHICLE_STATUSES.map((s) => ({ label: t(`enum.vehicleStatus.${s}`), color: VEHICLE_STATUS_COLORS[s] }));
  const stopItems: LegendItem[] = STOP_STATUSES.map((s) => ({ label: t(`enum.stopStatus.${s}`), color: STOP_STATUS_COLORS[s] }));
  const riskItems: LegendItem[] = [
    { label: t('common.lowRisk'), color: RISK_COLORS.low, shape: 'ring', fill: STOP_STATUS_COLORS.pending },
    { label: t('common.mediumRisk'), color: RISK_COLORS.medium, shape: 'ring', fill: STOP_STATUS_COLORS.pending },
    { label: t('common.highRisk'), color: RISK_COLORS.high, shape: 'ring', fill: STOP_STATUS_COLORS.pending },
  ];
  return (
    <div className="pointer-events-auto relative w-fit">
      <MapLegend
        title={t('common.legend')}
        groups={[
          { title: t('ct.legend.vehicles'), items: vehicleItems },
          { title: t('ct.legend.stops'), items: stopItems },
          { title: t('ct.legend.risk'), items: riskItems },
          { title: t('ct.legend.routes'), items: [{ label: t('ct.legend.routeLine'), color: '#64748b', shape: 'line' }] },
        ]}
        className="pr-8"
      />
      <IconButton
        size="xs"
        className="absolute top-1 right-1"
        label={t('ct.legend.hide')}
        icon={<XIcon className="size-3.5" aria-hidden />}
        onClick={() => onOpenChange(false)}
      />
    </div>
  );
}

function Banner({ tone, children }: { tone: 'neutral' | 'danger'; children: ReactNode }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'pointer-events-auto flex items-center gap-2 rounded-md border bg-white/95 px-3 py-1.5 text-xs shadow-sm backdrop-blur',
        tone === 'danger' ? 'border-red-200 text-red-800' : 'border-slate-200 text-slate-700',
      )}
    >
      {children}
    </div>
  );
}

export function MapStatusBanners({
  loading,
  routesError,
  vehiclesError,
  onRetryRoutes,
  onRetryVehicles,
  noRoutes,
  draftRoutes,
  dateLabel,
}: {
  loading: boolean;
  routesError: boolean;
  vehiclesError: boolean;
  onRetryRoutes: () => void;
  onRetryVehicles: () => void;
  noRoutes: boolean;
  draftRoutes: number;
  dateLabel: string;
}) {
  const { t } = useI18n();
  const { can } = usePermissions();
  if (!loading && !routesError && !vehiclesError && !noRoutes) return null;
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-8 z-10 flex flex-col items-center gap-1.5">
      {loading && (
        <Banner tone="neutral">
          <LoaderCircleIcon className="size-3.5 animate-spin text-slate-500" aria-hidden />
          {t('ct.map.loading')}
        </Banner>
      )}
      {routesError && (
        <Banner tone="danger">
          <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
          {t('ct.map.routesError')}
          <Button size="xs" variant="secondary" onClick={onRetryRoutes}>
            {t('common.retry')}
          </Button>
        </Banner>
      )}
      {vehiclesError && (
        <Banner tone="danger">
          <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden />
          {t('ct.map.vehiclesError')}
          <Button size="xs" variant="secondary" onClick={onRetryVehicles}>
            {t('common.retry')}
          </Button>
        </Banner>
      )}
      {noRoutes && (
        <div className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-lg border border-slate-200 bg-white/95 px-3 py-2.5 shadow-sm backdrop-blur">
          <RouteIcon className="mt-0.5 size-5 shrink-0 text-slate-400" aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-800">{t('ct.map.noRoutesTitle', { date: dateLabel })}</p>
            <p className="mt-0.5 text-xs text-slate-600">
              {draftRoutes > 0 ? t('ct.map.noRoutesDrafts', { count: draftRoutes }) : t('ct.map.noRoutesBody')}
            </p>
            {can('planning') && (
              <Link to="/planning" className="mt-1 inline-block text-xs font-medium text-blue-700 hover:underline">
                {t('ct.map.openPlanning')}
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
