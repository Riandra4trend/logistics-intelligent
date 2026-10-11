import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import maplibregl from 'maplibre-gl';
import type { MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '@/api/types';
import { DEFAULT_CENTER, DEFAULT_ZOOM, type Bounds } from '@/lib/geo';
import { cn } from '@/components/ui/cn';
import { translate } from '@/i18n/core';
import { FALLBACK_STYLE, resolveStyle } from './style';
import { hitsInteractiveLayer } from './registry';

const MapContext = createContext<maplibregl.Map | null>(null);

/** The MapLibre instance (only available to children of <BaseMap>, after the style has loaded). */
export function useMap(): maplibregl.Map {
  const map = useContext(MapContext);
  if (!map) throw new Error('useMap must be used inside <BaseMap>');
  return map;
}

export interface BaseMapProps {
  center?: LatLng | null;
  zoom?: number;
  /** Fit these bounds once on load (later fits: use <FitBounds>). */
  initialBounds?: Bounds | null;
  className?: string;
  /** Layer components; rendered once the map is ready. */
  children?: ReactNode;
  /** Click on the map background (not on an interactive layer feature). */
  onClick?: (p: LatLng, e: MapMouseEvent) => void;
  onReady?: (map: maplibregl.Map) => void;
  /** Accessible description of what the map shows. */
  ariaLabel?: string;
  /** CSS cursor while hovering the map (e.g. "crosshair" for pin pickers). */
  cursor?: string;
  showControls?: boolean;
  interactive?: boolean;
}

/**
 * MapLibre GL map. Style from VITE_MAP_STYLE_URL; default centre Bandung. Resizes with its container
 * (split views, drawers). Children add sources/layers through the map primitives in this folder.
 */
export function BaseMap({
  center,
  zoom = DEFAULT_ZOOM,
  initialBounds,
  className,
  children,
  onClick,
  onReady,
  ariaLabel,
  cursor,
  showControls = true,
  interactive = true,
}: BaseMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<maplibregl.Map | null>(null);
  const [styleFailed, setStyleFailed] = useState(false);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const c = center ?? DEFAULT_CENTER;
    const style = resolveStyle();
    const styleUrl = typeof style === 'string' ? style : null;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container,
        style,
        center: [c.lng, c.lat],
        zoom,
        attributionControl: { compact: true },
        interactive,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        fadeDuration: 0,
      });
    } catch {
      // WebGL unavailable
      setStyleFailed(true);
      return;
    }
    let loaded = false;
    let fellBack = false;
    if (showControls && interactive) {
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    }
    m.touchZoomRotate.disableRotation();
    let fallbackTimer: number | undefined;
    const onLoad = () => {
      if (loaded) return;
      loaded = true;
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      if (initialBounds) {
        m.fitBounds(initialBounds, { padding: 48, maxZoom: 15, duration: 0 });
      }
      setMap(m);
      onReadyRef.current?.(m);
    };
    const fallBack = () => {
      if (loaded || fellBack) return;
      fellBack = true;
      setStyleFailed(true);
      m.setStyle(FALLBACK_STYLE);
      m.once('styledata', onLoad);
    };
    m.on('load', onLoad);
    m.on('error', (e) => {
      // A failed style document never fires `load`: switch to the plain fallback so data layers still work.
      // Errors for other resources (sprites, glyphs, tiles) do not block `load` and are ignored here.
      if (loaded || fellBack) return;
      const err = (e as { error?: { url?: string; message?: string } }).error;
      if (!err) return;
      const msg = typeof err.message === 'string' ? err.message : '';
      const aboutStyle =
        (styleUrl !== null && (err.url === styleUrl || msg.includes(styleUrl))) || (!err.url && !m.isStyleLoaded());
      if (aboutStyle) fallBack();
    });
    // A hung style request (no load, no error) also falls back after 15 s.
    fallbackTimer = window.setTimeout(fallBack, 15_000);
    m.on('click', (e) => {
      if (!onClickRef.current) return;
      // Clicks on interactive features are handled by their layer, not as a background click.
      if (hitsInteractiveLayer(m, e.point)) return;
      onClickRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng }, e);
    });
    const ro = new ResizeObserver(() => m.resize());
    ro.observe(container);
    return () => {
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      ro.disconnect();
      setMap(null);
      m.remove();
    };
    // The map is created once; later centre/zoom changes are driven by <FitBounds> / <FlyTo> in children.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (map) map.getCanvas().style.cursor = cursor ?? '';
  }, [map, cursor]);

  return (
    <div className={cn('relative h-full min-h-[240px] w-full overflow-hidden bg-slate-100', className)}>
      <div ref={containerRef} className="absolute inset-0" role="region" aria-label={ariaLabel ?? translate('common.map')} />
      {styleFailed && (
        <div className="pointer-events-none absolute inset-x-0 top-2 z-10 mx-auto w-fit max-w-[90%] rounded-md border border-amber-200 bg-amber-50/95 px-3 py-1.5 text-xs text-amber-900 shadow-sm">
          {translate('common.mapUnavailable')}
        </div>
      )}
      {map && <MapContext.Provider value={map}>{children}</MapContext.Provider>}
    </div>
  );
}
