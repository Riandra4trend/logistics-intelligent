// Customer, drop-off (and pickup for P&D orders) with location quality (LG-FR-05) and a small map.
import { useMemo, type ReactNode } from 'react';
import { MapPinIcon, MapPinnedIcon } from 'lucide-react';
import type { LatLng, OrderDetail, OrderLocation } from '@/api/types';
import { BaseMap, FitBounds, MapLegend, MapOverlay, PointsLayer, type MapPoint } from '@/components/map';
import { Card, DescriptionList } from '@/components/ui/layout';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { EMPTY } from '@/lib/format';
import { boundsOfPoints, isValidLatLng } from '@/lib/geo';
import { categoricalColor } from '@/lib/status';
// Facility marker (not a status), same as the pin picker's depot marker.
import { DEPOT_COLOR } from '../shared/LocationPicker';
import { formatLatLng } from '../shared/orderUtils';

const LOW_CONFIDENCE = 0.6;
const DROPOFF_COLOR = categoricalColor(0);
const PICKUP_COLOR = categoricalColor(4);

function LocationBlock({ title, loc, f, extra }: { title: string; loc: OrderLocation; f: Formatters; extra?: { label: string; value: ReactNode }[] }) {
  const { t, tOr } = useI18n();
  const low = loc.geocode_confidence < LOW_CONFIDENCE;
  const contact = [loc.contact_name, loc.contact_phone].filter(Boolean).join(' · ');
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 text-xs font-semibold text-slate-700">{title}</h3>
      <p className="text-sm break-words text-slate-900">{loc.address}</p>
      {loc.area_name && <p className="text-xs text-slate-500">{loc.area_name}</p>}
      <DescriptionList
        className="mt-2"
        columns={2}
        items={[
          { label: t('orders.detail.addressType'), value: tOr(`enum.addressType.${loc.address_type}`, loc.address_type) },
          {
            label: t('orders.detail.locationSource'),
            value: loc.location ? (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                <span>{loc.location_source ? tOr(`enum.locationSource.${loc.location_source}`, loc.location_source) : t('common.unknown')}</span>
                <Badge tone={low ? 'warning' : 'neutral'}>{t('orders.detail.geocodeConfidence', { pct: f.percent(loc.geocode_confidence) })}</Badge>
              </span>
            ) : (
              <span className="text-amber-800">{t('orders.detail.noPin')}</span>
            ),
          },
          { label: t('orders.detail.contact'), value: contact || EMPTY },
          {
            label: t('common.coordinates'),
            value: loc.location ? <span className="num text-xs">{formatLatLng(loc.location)}</span> : EMPTY,
          },
          ...(extra ?? []),
        ]}
      />
    </section>
  );
}

export function AddressCard({ order, f, depotLocation, onSetPin }: { order: OrderDetail; f: Formatters; depotLocation: LatLng | null; onSetPin?: () => void }) {
  const { t } = useI18n();
  const dropoff = order.dropoff.location;
  const pickup = order.pickup?.location ?? null;

  const points = useMemo<MapPoint[]>(() => {
    const out: MapPoint[] = [];
    if (depotLocation && isValidLatLng(depotLocation)) out.push({ id: 'depot', location: depotLocation, color: DEPOT_COLOR, emphasis: true, label: t('orders.detail.legendDepot') });
    if (pickup && isValidLatLng(pickup)) out.push({ id: 'pickup', location: pickup, color: PICKUP_COLOR, label: t('orders.detail.legendPickup') });
    if (dropoff && isValidLatLng(dropoff)) out.push({ id: 'dropoff', location: dropoff, color: DROPOFF_COLOR, radius: 8, label: t('orders.detail.legendDropoff') });
    return out;
  }, [depotLocation, pickup, dropoff, t]);

  // Frame the order's own locations (the depot only when there is nothing else to show).
  const own = points.filter((p) => p.id !== 'depot');
  const bounds = boundsOfPoints((own.length > 0 ? own : points).map((p) => p.location));
  const fitKey = (own.length > 0 ? own : points).map((p) => `${p.location.lat},${p.location.lng}`).join('|');

  const legend = [
    ...(dropoff ? [{ label: t('orders.detail.legendDropoff'), color: DROPOFF_COLOR }] : []),
    ...(pickup ? [{ label: t('orders.detail.legendPickup'), color: PICKUP_COLOR }] : []),
    ...(depotLocation ? [{ label: t('orders.detail.legendDepot'), color: DEPOT_COLOR }] : []),
  ];

  return (
    <Card title={t('orders.detail.address.title')}>
      <div className="flex flex-col gap-4">
        {order.status === 'needs_geocode' && (
          <Notice
            tone="warning"
            icon={<MapPinIcon className="size-4" aria-hidden />}
            title={t('orders.detail.needsGeocode')}
            action={
              onSetPin ? (
                <Button size="sm" icon={<MapPinnedIcon className="size-3.5" aria-hidden />} onClick={onSetPin}>
                  {t('orders.detail.setPin')}
                </Button>
              ) : undefined
            }
          >
            {t('orders.detail.needsGeocodeHint', { pct: f.percent(order.dropoff.geocode_confidence) })}
          </Notice>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <section className="min-w-0">
              <h3 className="mb-1.5 text-xs font-semibold text-slate-700">{t('orders.detail.customer')}</h3>
              <p className="text-sm font-medium break-words text-slate-900">{order.customer_name}</p>
              <p className="num text-sm text-slate-600">{order.customer_phone}</p>
            </section>
            <LocationBlock title={t('orders.detail.dropoff')} loc={order.dropoff} f={f} />
            {order.pickup && (
              <LocationBlock
                title={t('orders.detail.pickup')}
                loc={order.pickup}
                f={f}
                extra={[
                  {
                    label: t('orders.detail.pickupWindow'),
                    value:
                      order.pickup.window_start || order.pickup.window_end ? (
                        <span className="num">{f.timeRange(order.pickup.window_start, order.pickup.window_end)}</span>
                      ) : (
                        EMPTY
                      ),
                  },
                ]}
              />
            )}
          </div>
          <div className="min-w-0">
            {own.length > 0 ? (
              <div className="h-64 overflow-hidden rounded-md border border-slate-200 lg:h-full lg:min-h-64">
                <BaseMap center={own[0].location} zoom={14} ariaLabel={t('orders.detail.mapLabel', { ref: order.external_ref })}>
                  <PointsLayer idPrefix="order-detail-points" points={points} />
                  <FitBounds bounds={bounds} fitKey={fitKey} />
                  {legend.length > 1 && (
                    <MapOverlay position="top-left">
                      <MapLegend groups={[{ items: legend }]} />
                    </MapOverlay>
                  )}
                </BaseMap>
              </div>
            ) : (
              <div className="flex h-full min-h-40 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-slate-300 bg-slate-50 px-4 text-center">
                <MapPinIcon className="size-6 text-slate-400" aria-hidden />
                <p className="text-sm text-slate-600">{t('orders.detail.noMapLocation')}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
