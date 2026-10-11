// Tracks which layers have click handlers, so a click on a feature is not also treated as a
// click on the empty map (BaseMap onClick, used by pin pickers / vertex drawing).
import type maplibregl from 'maplibre-gl';
import type { PointLike } from 'maplibre-gl';

const interactive = new WeakMap<maplibregl.Map, Set<string>>();

export function registerInteractiveLayer(map: maplibregl.Map, layerId: string): () => void {
  let set = interactive.get(map);
  if (!set) {
    set = new Set();
    interactive.set(map, set);
  }
  set.add(layerId);
  return () => set?.delete(layerId);
}

export function hitsInteractiveLayer(map: maplibregl.Map, point: PointLike): boolean {
  const set = interactive.get(map);
  if (!set || set.size === 0) return false;
  const layers = [...set].filter((id) => !!map.getLayer(id));
  if (layers.length === 0) return false;
  try {
    return map.queryRenderedFeatures(point, { layers }).length > 0;
  } catch {
    return false;
  }
}
