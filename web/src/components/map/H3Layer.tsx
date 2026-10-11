// H3 hexagon layer. Imported directly (not via the map barrel) so h3-js is only bundled where needed:
//   import { H3Layer } from '@/components/map/H3Layer';
import { useMemo } from 'react';
import type { Feature, Polygon } from 'geojson';
import { featureCollection } from '@/lib/geo';
import { h3CellPolygon } from '@/lib/h3';
import { GeoJsonLayers, type LayerSpecNoSource } from './GeoJsonLayers';

export interface H3CellStyle {
  h3: string;
  color: string;
  opacity?: number;
}

export function H3Layer({
  cells,
  selected,
  onCellClick,
  idPrefix = 'h3',
  outlineColor = '#ffffff',
  beforeId,
}: {
  cells: H3CellStyle[];
  selected?: string[] | null;
  onCellClick?: (h3: string) => void;
  idPrefix?: string;
  outlineColor?: string;
  beforeId?: string;
}) {
  const sel = useMemo(() => new Set(selected ?? []), [selected]);
  const data = useMemo(() => {
    const features: Feature<Polygon>[] = [];
    for (const c of cells) {
      const geom = h3CellPolygon(c.h3);
      if (!geom) continue;
      features.push({
        type: 'Feature',
        geometry: geom,
        properties: { h3: c.h3, color: c.color, opacity: c.opacity ?? 0.45, selected: sel.has(c.h3) },
      });
    }
    return featureCollection(features);
  }, [cells, sel]);
  const layers = useMemo<LayerSpecNoSource[]>(
    () => [
      {
        id: `${idPrefix}-fill`,
        type: 'fill',
        paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['get', 'opacity'] },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-outline`,
        type: 'line',
        paint: { 'line-color': outlineColor, 'line-width': 0.6, 'line-opacity': 0.8 },
      } as LayerSpecNoSource,
      {
        id: `${idPrefix}-selected`,
        type: 'line',
        filter: ['get', 'selected'],
        paint: { 'line-color': '#0f172a', 'line-width': 2.5 },
      } as LayerSpecNoSource,
    ],
    [idPrefix, outlineColor],
  );
  return (
    <GeoJsonLayers
      id={idPrefix}
      data={data}
      layers={layers}
      beforeId={beforeId}
      interactiveLayerIds={[`${idPrefix}-fill`]}
      onFeatureClick={onCellClick ? (f) => onCellClick(String(f.properties?.h3)) : undefined}
    />
  );
}

