// Map of the service-area editor (LG-FR-82): H3 hexagons coloured by primary site, sites as points.
// Every map action has a keyboard alternative in the cell list next to the map.
import { useEffect, useRef, type MutableRefObject, type ReactNode } from 'react';
import type { MapMouseEvent } from 'maplibre-gl';
import type { LatLng } from '@/api/types';
import {
  BaseMap,
  FitBounds,
  FlyTo,
  MapOverlay,
  PointsLayer,
  PolygonsLayer,
  useMap,
  type MapPoint,
  type PolygonShape,
} from '@/components/map';
import { H3Layer, type H3CellStyle } from '@/components/map/H3Layer';
import type { Bounds } from '@/lib/geo';

/** Remembers whether Shift / Ctrl / Cmd was held when the last click started (multi-select). */
function ModifierTracker({ target }: { target: MutableRefObject<boolean> }) {
  const map = useMap();
  useEffect(() => {
    const onDown = (e: MapMouseEvent) => {
      const o = e.originalEvent;
      target.current = !!o && (o.shiftKey || o.ctrlKey || o.metaKey);
    };
    map.on('mousedown', onDown);
    return () => {
      map.off('mousedown', onDown);
    };
  }, [map, target]);
  return null;
}

export function ServiceAreaMap({
  cells,
  selectedH3,
  dirtyShapes,
  sitePoints,
  addMode,
  bounds,
  fitKey,
  selectionFit,
  flyTarget,
  legend,
  ariaLabel,
  onCellClick,
  onSiteClick,
  onBackgroundClick,
}: {
  cells: H3CellStyle[];
  selectedH3: string[];
  dirtyShapes: PolygonShape[];
  sitePoints: MapPoint[];
  addMode: boolean;
  /** Layer extent, fitted when `fitKey` changes (layer switch, first data). */
  bounds: Bounds | null;
  fitKey: string;
  /** "Zoom to selection" requests: fitted when `key` changes. */
  selectionFit: { bounds: Bounds | null; key: string } | null;
  flyTarget: LatLng | null;
  legend: ReactNode;
  ariaLabel: string;
  onCellClick: (h3: string, multi: boolean) => void;
  onSiteClick: (siteId: string, multi: boolean) => void;
  onBackgroundClick: (p: LatLng, multi: boolean) => void;
}) {
  const multiRef = useRef(false);
  return (
    <div className="relative h-full min-h-[420px]">
      <BaseMap
        ariaLabel={ariaLabel}
        cursor={addMode ? 'crosshair' : undefined}
        onClick={(p, e) => {
          const o = e.originalEvent;
          onBackgroundClick(p, !!o && (o.shiftKey || o.ctrlKey || o.metaKey));
        }}
      >
        <ModifierTracker target={multiRef} />
        <H3Layer idPrefix="sa-cells" cells={cells} selected={selectedH3} onCellClick={(h3) => onCellClick(h3, multiRef.current)} />
        <PolygonsLayer idPrefix="sa-dirty" polygons={dirtyShapes} />
        <PointsLayer idPrefix="sa-sites" points={sitePoints} onPointClick={(id) => onSiteClick(id, multiRef.current)} />
        <FitBounds bounds={bounds} fitKey={fitKey} maxZoom={14} />
        {selectionFit && <FitBounds bounds={selectionFit.bounds} fitKey={selectionFit.key} maxZoom={15} />}
        <FlyTo target={flyTarget} zoom={13} />
      </BaseMap>
      <MapOverlay position="bottom-right" className="max-h-[calc(100%-4rem)] overflow-y-auto">
        {legend}
      </MapOverlay>
    </div>
  );
}
