import { useEffect, useRef, type ReactNode } from 'react';
import maplibregl from 'maplibre-gl';
import type { LatLng } from '@/api/types';
import type { Bounds } from '@/lib/geo';
import { cn } from '@/components/ui/cn';
import { useMap } from './BaseMap';

/**
 * Fits the map to `bounds` whenever `fitKey` changes (e.g. depot id, plan id) — not on every
 * data refresh, so live updates never yank the viewport away from the dispatcher.
 */
export function FitBounds({ bounds, fitKey, padding = 56, maxZoom = 15 }: { bounds: Bounds | null; fitKey: string; padding?: number; maxZoom?: number }) {
  const map = useMap();
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (!bounds || fitted.current === fitKey) return;
    fitted.current = fitKey;
    const [[w, s], [e, n]] = bounds;
    if (w === e && s === n) map.easeTo({ center: [w, s], zoom: Math.min(maxZoom, 14), duration: 400 });
    else map.fitBounds(bounds, { padding, maxZoom, duration: 400 });
  }, [map, bounds, fitKey, padding, maxZoom]);
  return null;
}

/** Imperatively fly to a point when `target` changes (e.g. clicking a row in a side list). */
export function FlyTo({ target, zoom = 15 }: { target: LatLng | null | undefined; zoom?: number }) {
  const map = useMap();
  const key = target ? `${target.lat},${target.lng}` : '';
  useEffect(() => {
    if (!target) return;
    map.easeTo({ center: [target.lng, target.lat], zoom: Math.max(map.getZoom(), zoom), duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

/** Draggable pin (MapLibre Marker) for pin pickers. */
export function DraggableMarker({
  position,
  onChange,
  color = '#dc2626',
  draggable = true,
}: {
  position: LatLng | null;
  onChange?: (p: LatLng) => void;
  color?: string;
  draggable?: boolean;
}) {
  const map = useMap();
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const positionRef = useRef(position);
  positionRef.current = position;

  useEffect(() => {
    const marker = new maplibregl.Marker({ color, draggable });
    marker.on('dragend', () => {
      const ll = marker.getLngLat();
      onChangeRef.current?.({ lat: ll.lat, lng: ll.lng });
    });
    markerRef.current = marker;
    // (re)created marker: place it at the current position right away
    const p = positionRef.current;
    if (p) marker.setLngLat([p.lng, p.lat]).addTo(map);
    return () => {
      marker.remove();
      markerRef.current = null;
    };
  }, [map, color, draggable]);

  useEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    if (position) marker.setLngLat([position.lng, position.lat]).addTo(map);
    else marker.remove();
  }, [map, position?.lat, position?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

export interface LegendItem {
  label: string;
  color: string;
  shape?: 'dot' | 'line' | 'ring' | 'square';
  /** For 'ring': inner fill colour. */
  fill?: string;
}

export function MapLegend({ title, groups, className }: { title?: string; groups: { title?: string; items: LegendItem[] }[]; className?: string }) {
  return (
    <div className={cn('rounded-md border border-slate-200 bg-white/95 px-2.5 py-2 text-xs shadow-sm backdrop-blur', className)}>
      {title && <p className="mb-1 text-xs font-semibold text-slate-700">{title}</p>}
      <div className="flex flex-col gap-2">
        {groups.map((g, gi) => (
          <div key={gi}>
            {g.title && <p className="mb-0.5 text-2xs font-medium text-slate-500">{g.title}</p>}
            <ul className="flex flex-col gap-0.5">
              {g.items.map((it) => (
                <li key={`${it.label}-${it.color}`} className="flex items-center gap-1.5 text-slate-700">
                  <LegendSwatch item={it} />
                  <span>{it.label}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}

function LegendSwatch({ item }: { item: LegendItem }) {
  switch (item.shape) {
    case 'line':
      return <span aria-hidden className="inline-block h-1 w-4 rounded" style={{ backgroundColor: item.color }} />;
    case 'ring':
      return (
        <span
          aria-hidden
          className="inline-block size-3 rounded-full"
          style={{ backgroundColor: item.fill ?? '#94a3b8', boxShadow: `0 0 0 2px ${item.color}` }}
        />
      );
    case 'square':
      return <span aria-hidden className="inline-block size-3 rounded-sm" style={{ backgroundColor: item.color }} />;
    default:
      return <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ backgroundColor: item.color }} />;
  }
}

/** Absolutely positioned container on top of the map (filters, legends, panels). */
export function MapOverlay({
  position,
  children,
  className,
}: {
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'top-center';
  children: ReactNode;
  className?: string;
}) {
  const pos = {
    'top-left': 'top-2 left-2',
    'top-right': 'top-2 right-12',
    'bottom-left': 'bottom-8 left-2',
    'bottom-right': 'bottom-8 right-2',
    'top-center': 'top-2 left-1/2 -translate-x-1/2',
  }[position];
  return <div className={cn('absolute z-10', pos, className)}>{children}</div>;
}
