// Dark stores with their approximate serviceable area (LG-FR-103). The API gives a radius, not a
// shape, so the area is drawn as a circle: solid = current serviceable radius (already shrunk by
// peaks / rain, as served by GET /network/qc/dark-stores), dashed = full radius before shrinking
// (radius / shrink_factor), only when the area is shrunk. A click (or a drag of the pin) picks the
// delivery point for the promise check; the store cards and the coordinate inputs are the keyboard
// alternative.
import { useMemo } from 'react';
import type { DarkStoreStatus, ID, LatLng, QcOrder } from '@/api/types';
import {
  BaseMap,
  DraggableMarker,
  FitBounds,
  MapLegend,
  MapOverlay,
  PointsLayer,
  PolygonsLayer,
  type LegendItem,
  type MapPoint,
  type PolygonShape,
} from '@/components/map';
import { useI18n } from '@/i18n/I18nProvider';
import { boundsOfCoords, isValidLatLng, type LngLat } from '@/lib/geo';
import { QC_ORDER_STATUS_COLORS, categoricalColor } from '@/lib/status';
import { PIN_COLOR } from '../colors';
import { circlePolygon } from '../geo';

export function QcMap({
  stores,
  colors,
  selectedId,
  onSelectStore,
  pin,
  onPick,
  created,
}: {
  stores: DarkStoreStatus[];
  colors: Map<ID, string>;
  selectedId: ID | undefined;
  onSelectStore: (id: ID) => void;
  pin: LatLng | null;
  onPick: (p: LatLng) => void;
  /** Last test order (marked with its status colour). */
  created: QcOrder | null;
}) {
  const { t, tOr } = useI18n();

  const areas = useMemo(() => {
    const out: PolygonShape[] = [];
    for (const s of stores) {
      const r = s.serviceable_radius_km;
      if (!isValidLatLng(s.site.location) || !(r > 0)) continue;
      const color = colors.get(s.site.id) ?? categoricalColor(0);
      const dim = !!selectedId && selectedId !== s.site.id;
      if (s.shrink_factor > 0 && s.shrink_factor < 1) {
        out.push({ id: `${s.site.id}:full`, geometry: circlePolygon(s.site.location, r / s.shrink_factor), color, fillOpacity: 0, dashed: true });
      }
      out.push({ id: s.site.id, geometry: circlePolygon(s.site.location, r), color, fillOpacity: dim ? 0.04 : 0.14 });
    }
    return out;
  }, [stores, colors, selectedId]);

  const storePoints = useMemo<MapPoint[]>(
    () =>
      stores.map((s) => ({
        id: s.site.id,
        location: s.site.location,
        color: colors.get(s.site.id) ?? categoricalColor(0),
        label: s.site.code,
        emphasis: true,
      })),
    [stores, colors],
  );

  const createdPoints = useMemo<MapPoint[]>(
    () =>
      created && isValidLatLng(created.location)
        ? [{ id: created.id, location: created.location, color: QC_ORDER_STATUS_COLORS[created.status] ?? '#64748b', label: created.external_ref, radius: 6 }]
        : [],
    [created],
  );

  // Fit the whole serviceable footprint once the stores are known.
  const bounds = useMemo(() => {
    const coords: LngLat[] = [];
    for (const a of areas) if (a.geometry.type === 'Polygon') for (const c of a.geometry.coordinates[0]) coords.push([c[0], c[1]]);
    return boundsOfCoords(coords);
  }, [areas]);

  const legendStores: LegendItem[] = [...stores]
    .sort((a, b) => a.site.code.localeCompare(b.site.code))
    .map((s) => ({ label: s.site.code, color: colors.get(s.site.id) ?? categoricalColor(0) }));
  const anyShrunk = stores.some((s) => s.shrink_factor > 0 && s.shrink_factor < 1);
  const legendArea: LegendItem[] = [
    { label: t('netops.qc.legendServiceArea'), color: '#475569', shape: 'square' },
    ...(anyShrunk ? [{ label: t('netops.qc.legendFullArea'), color: '#94a3b8', shape: 'line' as const }] : []),
    ...(pin ? [{ label: t('netops.qc.legendPin'), color: PIN_COLOR }] : []),
    ...(created ? [{ label: t('netops.qc.legendTestOrder', { status: tOr(`enum.qcOrderStatus.${created.status}`, created.status) }), color: QC_ORDER_STATUS_COLORS[created.status] ?? '#64748b' }] : []),
  ];

  return (
    <div className="relative h-[520px] overflow-hidden rounded-lg border border-slate-200">
      <BaseMap onClick={(p) => onPick(p)} cursor="crosshair" ariaLabel={t('netops.qc.mapAria')}>
        <PolygonsLayer idPrefix="qc-areas" polygons={areas} />
        <PointsLayer idPrefix="qc-created" points={createdPoints} />
        <PointsLayer idPrefix="qc-stores" points={storePoints} selectedId={selectedId ?? null} onPointClick={onSelectStore} />
        <DraggableMarker position={pin} onChange={onPick} color={PIN_COLOR} />
        <FitBounds bounds={bounds} fitKey={`qc-${stores.length}`} />
      </BaseMap>
      <MapOverlay position="top-left">
        <p className="rounded-md border border-slate-200 bg-white/95 px-2.5 py-1.5 text-xs text-slate-700 shadow-sm">{t('netops.qc.mapHint')}</p>
      </MapOverlay>
      {(legendStores.length > 0 || legendArea.length > 0) && (
        <MapOverlay position="bottom-right">
          <MapLegend groups={[{ title: t('netops.qc.darkStores'), items: legendStores }, { items: legendArea }]} />
        </MapOverlay>
      )}
    </div>
  );
}
