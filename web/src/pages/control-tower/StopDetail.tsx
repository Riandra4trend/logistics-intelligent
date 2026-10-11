// Stop side panel: sequence, order, customer, address, window, ETA (p10–p90), deadline, status,
// SLA risk + reason, lock/freeze, actual times, failure reason and the route's driver.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LockIcon, SnowflakeIcon, TruckIcon } from 'lucide-react';
import { usePermissions } from '@/auth/usePermissions';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { StopStatusBadge } from '@/components/domain/statusBadges';
import { Badge, RiskBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DescriptionList } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import type { ControlTowerData, Selection, StopRef } from './useControlTowerData';

export function StopDetail({
  stopRef,
  data,
  onSelect,
}: {
  stopRef: StopRef;
  data: ControlTowerData;
  onSelect: (sel: Selection) => void;
}) {
  const { t, tOr, locale } = useI18n();
  const f = useFormat();
  const { can } = usePermissions();
  const { stop: s, route } = stopRef;
  const vehicle = data.vehicleByRoute.get(route.id);

  const order: ReactNode = s.order_id ? (
    can('orders') ? (
      <Link to={`/orders/${encodeURIComponent(s.order_id)}`} className="font-medium text-blue-700 hover:underline">
        {s.order_ref ?? s.order_id}
      </Link>
    ) : (
      (s.order_ref ?? s.order_id)
    )
  ) : (
    (s.order_ref ?? EMPTY)
  );

  const eta: ReactNode = s.eta ? (
    <span className="num">
      {f.time(s.eta)}
      {(s.eta_p10 || s.eta_p90) && (
        <span className="ml-1 text-xs text-slate-500">({t('ct.stop.etaRange', { range: f.timeRange(s.eta_p10, s.eta_p90) })})</span>
      )}
    </span>
  ) : (
    EMPTY
  );

  const items: { label: string; value: ReactNode; full?: boolean }[] = [
    { label: t('ct.stop.order'), value: order },
    { label: t('ct.stop.customer'), value: s.customer_name ?? EMPTY },
    { label: t('common.address'), value: s.address || EMPTY, full: true },
    { label: t('ct.stop.area'), value: s.area_name ?? EMPTY },
    { label: t('ct.stop.serviceType'), value: <ServiceTypeLabel code={s.service_type} /> },
    { label: t('common.window'), value: <span className="num">{f.timeRange(s.window_start, s.window_end)}</span> },
    { label: t('common.deadline'), value: <span className="num">{f.dateTime(s.deadline)}</span> },
    { label: t('common.eta'), value: eta },
    { label: t('ct.stop.planned'), value: <span className="num">{f.time(s.planned_arrival)}</span> },
    { label: t('ct.stop.actualArrival'), value: <span className="num">{f.time(s.actual_arrival)}</span> },
    { label: t('ct.stop.actualDeparture'), value: <span className="num">{f.time(s.actual_departure)}</span> },
  ];
  const loadParts = [
    t('ct.vehicle.parcels', { count: f.number(s.parcel_count) }),
    f.weight(s.weight_kg),
    s.cod_amount > 0 ? t('ct.stop.cod', { amount: f.money(s.cod_amount) }) : null,
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-4 p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <StopStatusBadge status={s.status} />
        {s.kind !== 'delivery' && <Badge tone="neutral">{tOr(`enum.stopKind.${s.kind}`, s.kind)}</Badge>}
        {s.locked && (
          <Badge tone="neutral" icon={<LockIcon className="size-3" aria-hidden />} title={t('ct.stop.lockedHint')}>
            {t('common.locked')}
          </Badge>
        )}
        {s.frozen && (
          <Badge tone="info" icon={<SnowflakeIcon className="size-3" aria-hidden />} title={t('ct.stop.frozenHint')}>
            {t('ct.stop.frozen')}
          </Badge>
        )}
      </div>

      <section aria-labelledby="ct-stop-risk" className="rounded-md border border-slate-200 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id="ct-stop-risk" className="text-xs font-medium text-slate-500">
            {t('ct.stop.slaRisk')}
          </h3>
          <RiskBadge
            risk={s.sla_risk}
            locale={locale}
            labels={{ low: t('common.lowRisk'), medium: t('common.mediumRisk'), high: t('common.highRisk'), none: t('common.noRisk') }}
          />
        </div>
        <p className="mt-1 text-sm text-slate-800">{s.risk_reason || t('ct.stop.noRiskReason')}</p>
      </section>

      {s.failure_reason && (
        <Notice tone="danger" title={t('ct.stop.failureReason')}>
          {tOr(`enum.failureReason.${s.failure_reason}`, s.failure_reason)}
        </Notice>
      )}

      <DescriptionList columns={2} items={items} />

      <p className="num text-xs text-slate-600">{loadParts.join(' · ')}</p>

      <section aria-labelledby="ct-stop-route" className="border-t border-slate-100 pt-3">
        <h3 id="ct-stop-route" className="mb-1 text-xs font-medium text-slate-500">
          {t('common.route')}
        </h3>
        <div className="flex items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-2 text-sm text-slate-800">
            <span aria-hidden className="inline-block h-1 w-4 shrink-0 rounded" style={{ backgroundColor: route.color }} />
            <span className="truncate">
              {route.driver_name} · {route.vehicle_plate}
            </span>
          </p>
          {vehicle && (
            <Button
              size="xs"
              variant="ghost"
              icon={<TruckIcon className="size-3.5" aria-hidden />}
              onClick={() => onSelect({ kind: 'vehicle', id: vehicle.vehicle_id })}
            >
              {t('ct.stop.showVehicle')}
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
