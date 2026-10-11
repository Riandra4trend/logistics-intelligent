// Polygon drawing for restriction zones: (a) click the map to add vertices (undo / clear / finish,
// ≥ 3 vertices, ring closed with closeRing) or (b) paste GeoJSON (Polygon / Feature /
// FeatureCollection) parsed with parsePolygonGeoJson. The page owns the map; this module provides
// the state hook, the map layers for the draft and the side-panel controls.
import { useCallback, useEffect, useId, useState } from 'react';
import type { Polygon } from 'geojson';
import { CheckIcon, ClipboardPasteIcon, PenLineIcon, RotateCcwIcon, Trash2Icon, XIcon } from 'lucide-react';
import type { LatLng } from '@/api/types';
import { PointsLayer, PolygonsLayer, TraceLayer, type MapPoint } from '@/components/map';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/form';
import { CopyButton } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { closeRing, parsePolygonGeoJson, type LngLat } from '@/lib/geo';
import { InlineError } from './forms';

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export interface DrawingState {
  active: boolean;
  vertices: LngLat[];
}

/** Keys pressed in fields, on buttons/links or inside an open dialog keep their native meaning. */
function isEditableTarget(t: EventTarget | null): boolean {
  if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return true;
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(t.tagName);
}

/**
 * Drawing state + actions. While drawing: Enter finishes, Esc cancels, Backspace / Ctrl+Z undoes
 * the last vertex (ignored while typing in a field). `onFinish` receives the closed polygon.
 */
export function useDrawing(onFinish: (p: Polygon) => void) {
  const [state, setState] = useState<DrawingState>({ active: false, vertices: [] });

  const start = useCallback(() => setState({ active: true, vertices: [] }), []);
  const add = useCallback((p: LatLng) => setState((s) => (s.active ? { ...s, vertices: [...s.vertices, [round6(p.lng), round6(p.lat)]] } : s)), []);
  const undo = useCallback(() => setState((s) => ({ ...s, vertices: s.vertices.slice(0, -1) })), []);
  const clear = useCallback(() => setState((s) => ({ ...s, vertices: [] })), []);
  const cancel = useCallback(() => setState({ active: false, vertices: [] }), []);
  const finish = useCallback(() => {
    if (state.vertices.length < 3) return;
    onFinish({ type: 'Polygon', coordinates: [closeRing(state.vertices)] });
    setState({ active: false, vertices: [] });
  }, [state.vertices, onFinish]);

  useEffect(() => {
    if (!state.active) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target) || e.defaultPrevented) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        finish();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      } else if (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state.active, finish, cancel, undo]);

  return { state, start, add, undo, clear, cancel, finish };
}

export type Drawing = ReturnType<typeof useDrawing>;

/** Draft vertices + outline (closing edge dashed) + light fill once there are 3 vertices. */
export function DrawingLayers({ drawing, color, onFirstVertexClick }: { drawing: DrawingState; color: string; onFirstVertexClick?: () => void }) {
  const v = drawing.vertices;
  const points: MapPoint[] = v.map((c, i) => ({ id: `v${i}`, location: { lng: c[0], lat: c[1] }, color, radius: i === 0 ? 6 : 4, emphasis: i === 0 }));
  return (
    <>
      {v.length >= 3 && (
        <PolygonsLayer
          idPrefix="draft-fill"
          polygons={[{ id: 'draft', geometry: { type: 'Polygon', coordinates: [closeRing(v)] }, color, fillOpacity: 0.12, dashed: true }]}
        />
      )}
      <TraceLayer idPrefix="draft-line" coordinates={v.length >= 2 ? v : []} color={color} width={2.5} />
      <TraceLayer idPrefix="draft-close" coordinates={v.length >= 3 ? [v[v.length - 1], v[0]] : []} color={color} width={1.5} dashed />
      <PointsLayer
        idPrefix="draft-vertices"
        points={points}
        showLabels={false}
        onPointClick={onFirstVertexClick && v.length >= 3 ? (id) => id === 'v0' && onFirstVertexClick() : undefined}
      />
    </>
  );
}

/** Side-panel controls for the polygon of a zone. */
export function PolygonDrawControls({
  polygon,
  drawing,
  onApplyPolygon,
  disabled,
  error,
}: {
  polygon: Polygon | null;
  drawing: Drawing;
  onApplyPolygon: (p: Polygon) => void;
  disabled?: boolean;
  error?: string | null;
}) {
  const { t } = useI18n();
  const [pasteOpen, setPasteOpen] = useState(false);
  const { state } = drawing;
  const vertexCount = polygon ? Math.max(0, (polygon.coordinates[0]?.length ?? 1) - 1) : 0;

  if (state.active) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-blue-200 bg-blue-50/60 p-2.5">
        <p className="text-sm font-medium text-blue-900" role="status" aria-live="polite">
          {t('master.polygon.drawingStatus', { count: state.vertices.length })}
        </p>
        <p className="text-xs text-slate-600">{t('master.polygon.drawingHint')}</p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" icon={<RotateCcwIcon className="size-3.5" aria-hidden />} disabled={state.vertices.length === 0} onClick={drawing.undo}>
            {t('master.polygon.undo')}
          </Button>
          <Button size="sm" variant="secondary" icon={<Trash2Icon className="size-3.5" aria-hidden />} disabled={state.vertices.length === 0} onClick={drawing.clear}>
            {t('master.polygon.clear')}
          </Button>
          <Button size="sm" variant="primary" icon={<CheckIcon className="size-3.5" aria-hidden />} disabled={state.vertices.length < 3} onClick={drawing.finish}>
            {t('master.polygon.finish')}
          </Button>
          <Button size="sm" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} onClick={drawing.cancel}>
            {t('master.polygon.cancelDrawing')}
          </Button>
        </div>
        {state.vertices.length > 0 && state.vertices.length < 3 && <p className="text-xs text-slate-600">{t('master.polygon.needThree')}</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className={polygon ? 'text-sm text-slate-800' : 'text-sm text-slate-500'}>
        {polygon ? t('master.polygon.summary', { count: vertexCount }) : t('master.polygon.none')}
      </p>
      {!disabled && (
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            icon={<PenLineIcon className="size-3.5" aria-hidden />}
            onClick={() => {
              setPasteOpen(false);
              drawing.start();
            }}
          >
            {polygon ? t('master.polygon.redraw') : t('master.polygon.draw')}
          </Button>
          <Button
            size="sm"
            variant={pasteOpen ? 'subtle' : 'secondary'}
            icon={<ClipboardPasteIcon className="size-3.5" aria-hidden />}
            aria-expanded={pasteOpen}
            onClick={() => setPasteOpen((o) => !o)}
          >
            {t('master.polygon.paste')}
          </Button>
          {polygon && <CopyButton text={JSON.stringify(polygon)} label={t('master.polygon.copy')} />}
        </div>
      )}
      {disabled && polygon && (
        <div>
          <CopyButton text={JSON.stringify(polygon)} label={t('master.polygon.copy')} />
        </div>
      )}
      {pasteOpen && !disabled && (
        <GeoJsonPasteBox
          onApply={(p) => {
            onApplyPolygon(p);
            setPasteOpen(false);
          }}
          onCancel={() => setPasteOpen(false)}
        />
      )}
      <InlineError>{error}</InlineError>
    </div>
  );
}

/** Paste a GeoJSON Polygon, Feature or FeatureCollection (first feature) and validate it. */
export function GeoJsonPasteBox({ onApply, onCancel }: { onApply: (p: Polygon) => void; onCancel: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  const apply = () => {
    const p = parsePolygonGeoJson(text.trim());
    if (!p) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setText('');
    onApply({ type: 'Polygon', coordinates: p.coordinates.map((ring) => closeRing(ring.map((c) => [c[0], c[1]] as LngLat))) });
  };
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-slate-200 bg-slate-50 p-2.5">
      <label htmlFor={id} className="text-xs font-medium text-slate-700">
        {t('master.polygon.pasteLabel')}
      </label>
      <Textarea
        id={id}
        rows={6}
        value={text}
        invalid={invalid}
        spellCheck={false}
        className="font-mono text-xs"
        placeholder='{"type":"Polygon","coordinates":[[[107.60,-6.91],[107.62,-6.91],[107.62,-6.93],[107.60,-6.91]]]}'
        onChange={(e) => {
          setText(e.target.value);
          if (invalid) setInvalid(false);
        }}
        aria-describedby={invalid ? `${id}-err` : `${id}-hint`}
      />
      {invalid ? (
        <InlineError id={`${id}-err`}>{t('master.polygon.invalidGeoJson')}</InlineError>
      ) : (
        <p id={`${id}-hint`} className="text-xs text-slate-500">
          {t('master.polygon.pasteHint')}
        </p>
      )}
      <div className="flex gap-1.5">
        <Button size="sm" variant="primary" disabled={!text.trim()} onClick={apply}>
          {t('master.polygon.applyGeoJson')}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  );
}
