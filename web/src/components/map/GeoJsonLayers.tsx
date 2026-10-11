import { useEffect, useRef } from 'react';
import type maplibregl from 'maplibre-gl';
import type { GeoJSONSource, LayerSpecification, MapGeoJSONFeature, MapLayerMouseEvent } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { useMap } from './BaseMap';
import { registerInteractiveLayer } from './registry';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A layer spec without `source` (filled in with the group's source id). */
export type LayerSpecNoSource = DistributiveOmit<LayerSpecification, 'source'>;

export interface GeoJsonLayersProps {
  /** Unique source id on this map; also used as the layer id prefix. */
  id: string;
  data: FeatureCollection;
  layers: LayerSpecNoSource[];
  /** Ids (from `layers`) that react to clicks / hover. Defaults to all layers. */
  interactiveLayerIds?: string[];
  onFeatureClick?: (feature: MapGeoJSONFeature, e: MapLayerMouseEvent) => void;
  onFeatureHover?: (feature: MapGeoJSONFeature | null) => void;
  /** Insert below this existing layer id (e.g. keep polygons under lines). */
  beforeId?: string;
  promoteId?: string;
}

/** Removes every layer that uses the source, then the source (cleanup order independent). */
function safeRemoveSource(map: maplibregl.Map, sourceId: string) {
  let style: ReturnType<maplibregl.Map['getStyle']> | undefined;
  try {
    style = map.getStyle();
  } catch {
    return; // map already destroyed
  }
  if (!style) return;
  for (const layer of style.layers ?? []) {
    if ('source' in layer && layer.source === sourceId && map.getLayer(layer.id)) map.removeLayer(layer.id);
  }
  if (map.getSource(sourceId)) map.removeSource(sourceId);
}

/**
 * One GeoJSON source + its layers, managed together so layers are always removed before the source.
 * - layer specs are re-applied when their JSON changes (e.g. selection-dependent paint)
 * - data updates use setData (no layer churn) — safe for 2-second vehicle updates
 */
export function GeoJsonLayers({
  id,
  data,
  layers,
  interactiveLayerIds,
  onFeatureClick,
  onFeatureHover,
  beforeId,
  promoteId,
}: GeoJsonLayersProps) {
  const map = useMap();
  const layersKey = JSON.stringify(layers);
  const clickRef = useRef(onFeatureClick);
  clickRef.current = onFeatureClick;
  const hoverRef = useRef(onFeatureHover);
  hoverRef.current = onFeatureHover;
  const dataRef = useRef(data);
  dataRef.current = data;

  // source lifecycle
  useEffect(() => {
    if (!map.getSource(id)) {
      map.addSource(id, { type: 'geojson', data: dataRef.current, ...(promoteId ? { promoteId } : {}) });
    }
    return () => safeRemoveSource(map, id);
  }, [map, id, promoteId]);

  // layers lifecycle (re-added when specs change)
  useEffect(() => {
    const specs = JSON.parse(layersKey) as LayerSpecNoSource[];
    const added: string[] = [];
    for (const spec of specs) {
      if (map.getLayer(spec.id)) map.removeLayer(spec.id);
      const before = beforeId && map.getLayer(beforeId) ? beforeId : undefined;
      try {
        map.addLayer({ ...spec, source: id } as LayerSpecification, before);
        added.push(spec.id);
      } catch (err) {
        // e.g. a text layer on a style without glyphs: skip it rather than crash the page
        console.warn(`[map] could not add layer ${spec.id}`, err);
      }
    }
    return () => {
      try {
        if (!map.getStyle()) return;
      } catch {
        return;
      }
      for (const lid of added) if (map.getLayer(lid)) map.removeLayer(lid);
    };
  }, [map, id, layersKey, beforeId]);

  // data updates
  useEffect(() => {
    const src = map.getSource(id) as GeoJSONSource | undefined;
    src?.setData(data);
  }, [map, id, data]);

  // interaction
  const interactiveKey = (interactiveLayerIds ?? (JSON.parse(layersKey) as LayerSpecNoSource[]).map((l) => l.id)).join('|');
  const hasClick = !!onFeatureClick;
  const hasHover = !!onFeatureHover;
  useEffect(() => {
    if (!hasClick && !hasHover) return;
    const ids = interactiveKey.split('|').filter(Boolean);
    const unregister = hasClick ? ids.map((lid) => registerInteractiveLayer(map, lid)) : [];
    const onClick = (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (f) clickRef.current?.(f, e);
    };
    const onEnter = (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer';
      hoverRef.current?.(e.features?.[0] ?? null);
    };
    const onLeave = () => {
      map.getCanvas().style.cursor = '';
      hoverRef.current?.(null);
    };
    for (const lid of ids) {
      if (hasClick) map.on('click', lid, onClick);
      map.on('mouseenter', lid, onEnter);
      map.on('mouseleave', lid, onLeave);
    }
    return () => {
      unregister.forEach((u) => u());
      for (const lid of ids) {
        if (hasClick) map.off('click', lid, onClick);
        map.off('mouseenter', lid, onEnter);
        map.off('mouseleave', lid, onLeave);
      }
    };
  }, [map, interactiveKey, hasClick, hasHover]);

  return null;
}
