// Vehicle side panel: driver, plate, status, last ping (ticking), speed/battery, next stop + ETA,
// stop progress, load utilisation and links to the planning board / replay.
import type { ReactNode } from 'react';
import { HistoryIcon, MapPinOffIcon, RouteIcon } from 'lucide-react';
import type { VehicleLive } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { RouteStatusBadge, VehicleStatusBadge } from '@/components/domain/statusBadges';
import { Button } from '@/components/ui/Button';
import { RiskBadge } from '@/components/ui/Badge';
import { DescriptionList } from '@/components/ui/layout';
import { ProgressBar, UtilizationBar } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useNow } from '@/lib/hooks';
import { secondsSince } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { hasLocation, ratio } from './ctUtils';
import { LinkButton } from './LinkButton';
import type { ControlTowerData, Selection } from './useControlTowerData';

function SectionTitle({ children }: { children: string }) {
  return <h3 className="mb-1 text-xs font-medium text-slate-500">{children}</h3>;
}

export function VehicleDetail({
  vehicle: v,
  data,
  onSelect,
}: {
  vehicle: VehicleLive;
  data: ControlTowerData;
  onSelect: (sel: Selection) => void;
}) {
  const { t, tOr, locale } = useI18n();
  const f = useFormat();
  const { can } = usePermissions();
  const now = useNow(1000);
  const route = v.route_id ? data.routeById.get(v.route_id) : undefined;
  const next = v.next_stop_id ? data.stopById.get(v.next_stop_id)?.stop : undefined;
  const progress = ratio(v.stops_done, v.stops_total);
  const pingAge = secondsSince(v.last_ping_at, now);

  const items: { label: string; value: ReactNode }[] = [
    { label: t('common.driver'), value: v.driver_name ?? t('ct.vehicles.noDriver') },
    { label: t('ct.vehicle.type'), value: v.vehicle_type ? tOr(`enum.vehicleType.${v.vehicle_type}`, v.vehicle_type) : EMPTY },
    {
      label: t('ct.vehicle.lastPing'),
      value: v.last_ping_at ? (
        <span className="num" title={f.timestamp(v.last_ping_at)}>
          {t('ct.vehicles.pingAgo', { age: f.age(pingAge) })}
        </span>
      ) : (
        t('ct.vehicles.noPing')
      ),
    },
  ];
  if (v.speed_kmh !== null && v.speed_kmh !== undefined) {
    items.push({ label: t('ct.vehicle.speed'), value: <span className="num">{t('ct.vehicle.speedValue', { speed: f.number(v.speed_kmh) })}</span> });
  }
  if (v.battery_pct !== null && v.battery_pct !== undefined) {
    items.push({ label: t('ct.vehicle.battery'), value: <span className="num">{f.percent(v.battery_pct / 100)}</span> });
  }

  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <VehicleStatusBadge status={v.status} />
        {route && <RouteStatusBadge status={route.status} />}
        {route && (
          <span className="inline-flex items-center gap-1 text-2xs text-slate-600">
            <span aria-hidden className="inline-block h-1 w-4 rounded" style={{ backgroundColor: route.color }} />
            {t('ct.vehicle.routeVersion', { version: route.version })}
          </span>
        )}
      </div>

      {!hasLocation(v) && (
        <Notice tone="warning" icon={<MapPinOffIcon className="size-4" aria-hidden />}>
          {t('ct.vehicle.noLocation')}
        </Notice>
      )}

      <DescriptionList columns={2} items={items} />

      <section aria-labelledby="ct-next-stop">
        <h3 id="ct-next-stop" className="mb-1 text-xs font-medium text-slate-500">
          {t('ct.vehicle.nextStop')}
        </h3>
        {next ? (
          <div className="rounded-md border border-slate-200 px-3 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <p className="min-w-0 truncate text-sm font-medium text-slate-900">
                {t('ct.stop.title', { sequence: next.sequence })}
                {next.customer_name ? ` · ${next.customer_name}` : ''}
              </p>
              <span className="num shrink-0 text-sm font-semibold text-slate-900">{f.time(v.next_stop_eta ?? next.eta)}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600">
              {next.address}
              {next.area_name ? ` · ${next.area_name}` : ''}
            </p>
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <RiskBadge
                risk={next.sla_risk}
                locale={locale}
                labels={{ low: t('common.lowRisk'), medium: t('common.mediumRisk'), high: t('common.highRisk'), none: t('common.noRisk') }}
              />
              <Button size="xs" variant="ghost" onClick={() => onSelect({ kind: 'stop', id: next.id })}>
                {t('ct.vehicle.openNextStop')}
              </Button>
            </div>
          </div>
        ) : v.next_stop_eta ? (
          <p className="text-sm text-slate-800">{t('ct.vehicle.nextStopEta', { time: f.time(v.next_stop_eta) })}</p>
        ) : (
          <p className="text-sm text-slate-500">{t('ct.vehicle.noNextStop')}</p>
        )}
      </section>

      <section>
        <SectionTitle>{t('ct.vehicle.progress')}</SectionTitle>
        <div className="flex items-center justify-between text-sm text-slate-800">
          <span className="num">{t('ct.vehicle.stopsDone', { done: f.number(v.stops_done), total: f.number(v.stops_total) })}</span>
          <span className="num text-xs text-slate-500">{f.percent(progress)}</span>
        </div>
        <ProgressBar
          value={progress}
          color={v.route_color ?? route?.color}
          className="mt-1"
          label={t('ct.vehicles.progressLabel', { pct: f.percent(progress) })}
        />
        {route && (
          <p className="num mt-1 text-2xs text-slate-600">
            {t('ct.vehicle.routeStats', {
              late: f.number(route.stats.late),
              atRisk: f.number(route.stats.at_risk),
              failed: f.number(route.stats.failed),
            })}
          </p>
        )}
      </section>

      <section>
        <SectionTitle>{t('ct.vehicle.load')}</SectionTitle>
        <div className="flex items-center justify-between text-sm text-slate-800">
          <span className="num">{f.percent(v.load_utilization)}</span>
          {route && (
            <span className="num text-xs text-slate-500">
              {f.weight(route.load.weight_kg)} · {t('ct.vehicle.parcels', { count: f.number(route.load.parcels) })}
            </span>
          )}
        </div>
        <UtilizationBar value={v.load_utilization} className="mt-1" label={t('ct.vehicle.loadLabel', { pct: f.percent(v.load_utilization) })} />
      </section>

      {v.route_id && (can('planning') || can('analytics')) && (
        <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
          {can('planning') && (
            <LinkButton to={`/planning?route=${encodeURIComponent(v.route_id)}`} icon={<RouteIcon className="size-3.5" aria-hidden />}>
              {t('ct.vehicle.openPlanning')}
            </LinkButton>
          )}
          {can('analytics') && (
            <LinkButton to={`/analytics/replay/${encodeURIComponent(v.route_id)}`} icon={<HistoryIcon className="size-3.5" aria-hidden />}>
              {t('ct.vehicle.openReplay')}
            </LinkButton>
          )}
        </div>
      )}
    </div>
  );
}
