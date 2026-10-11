import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { CrosshairIcon, XIcon } from 'lucide-react';
import type { LatLng } from '@/api/types';
import { BaseMap, DraggableMarker, useMap } from '@/components/map';
import { Button } from '@/components/ui/Button';
import { Input, parseNumberInput } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { DEFAULT_CENTER, isValidLatLng } from '@/lib/geo';
import { InlineError } from './forms';

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const roundLatLng = (p: LatLng): LatLng => ({ lat: round6(p.lat), lng: round6(p.lng) });

/** Eases to `target` every time `nonce` changes (also for the same coordinates, unlike FlyTo). */
export function Recenter({ target, nonce, zoom = 14 }: { target: LatLng | null; nonce: number; zoom?: number }) {
  const map = useMap();
  useEffect(() => {
    if (!target || nonce === 0) return;
    map.easeTo({ center: [target.lng, target.lat], zoom: Math.max(map.getZoom(), zoom), duration: 400 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, nonce]);
  return null;
}

/**
 * Location picker: click the map or drag the pin, or type latitude / longitude (keyboard path).
 * `value` null = no pin yet. `clearable` adds a "remove pin" action (optional locations).
 */
export function PinPicker({
  value,
  onChange,
  disabled,
  fallbackCenter,
  clearable,
  error,
  mapLabel,
  className,
}: {
  value: LatLng | null;
  onChange: (v: LatLng | null) => void;
  disabled?: boolean;
  /** Initial map centre when there is no pin (e.g. the depot of a driver). */
  fallbackCenter?: LatLng | null;
  clearable?: boolean;
  error?: string | null;
  mapLabel: string;
  className?: string;
}) {
  const { t } = useI18n();
  const latId = useId();
  const lngId = useId();
  const [lat, setLat] = useState(value ? String(value.lat) : '');
  const [lng, setLng] = useState(value ? String(value.lng) : '');
  const [typedInvalid, setTypedInvalid] = useState(false);
  const [fly, setFly] = useState<{ target: LatLng | null; nonce: number }>({ target: null, nonce: 0 });

  // Keep the text inputs in sync when the pin moves on the map (or the form is reset).
  useEffect(() => {
    setLat(value ? String(value.lat) : '');
    setLng(value ? String(value.lng) : '');
    setTypedInvalid(false);
  }, [value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const flyTo = (target: LatLng) => setFly((f) => ({ target, nonce: f.nonce + 1 }));

  const commitTyped = () => {
    if (lat.trim() === '' && lng.trim() === '') {
      setTypedInvalid(false);
      if (clearable && value) onChange(null);
      return;
    }
    const a = parseNumberInput(lat);
    const b = parseNumberInput(lng);
    const p = a !== null && b !== null ? { lat: a, lng: b } : null;
    if (!p || !isValidLatLng(p)) {
      setTypedInvalid(true);
      return;
    }
    setTypedInvalid(false);
    const next = roundLatLng(p);
    if (!value || value.lat !== next.lat || value.lng !== next.lng) {
      onChange(next);
      flyTo(next);
    }
  };

  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    commitTyped();
  };

  const center = value ?? fallbackCenter ?? DEFAULT_CENTER;
  const shownError = typedInvalid ? t('master.pin.invalid') : error;

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div className={cn('h-64 overflow-hidden rounded-md border', shownError ? 'border-red-400' : 'border-slate-200')}>
        <BaseMap
          center={center}
          zoom={value ? 14 : 12}
          ariaLabel={mapLabel}
          cursor={disabled ? undefined : 'crosshair'}
          onClick={disabled ? undefined : (p) => onChange(roundLatLng(p))}
        >
          {/* key: the marker must be re-created when its draggability changes */}
          <DraggableMarker key={disabled ? 'ro' : 'rw'} position={value} draggable={!disabled} onChange={(p) => onChange(roundLatLng(p))} />
          <Recenter target={fly.target} nonce={fly.nonce} />
        </BaseMap>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-32 flex-1 flex-col gap-1">
          <label htmlFor={latId} className="text-xs font-medium text-slate-700">
            {t('common.lat')}
          </label>
          <Input
            id={latId}
            inputMode="decimal"
            value={lat}
            disabled={disabled}
            invalid={!!shownError}
            placeholder="-6.917500"
            onChange={(e) => setLat(e.target.value)}
            onBlur={commitTyped}
            onKeyDown={onEnter}
          />
        </div>
        <div className="flex min-w-32 flex-1 flex-col gap-1">
          <label htmlFor={lngId} className="text-xs font-medium text-slate-700">
            {t('common.lng')}
          </label>
          <Input
            id={lngId}
            inputMode="decimal"
            value={lng}
            disabled={disabled}
            invalid={!!shownError}
            placeholder="107.619100"
            onChange={(e) => setLng(e.target.value)}
            onBlur={commitTyped}
            onKeyDown={onEnter}
          />
        </div>
        {value && (
          <Button variant="secondary" icon={<CrosshairIcon className="size-3.5" aria-hidden />} onClick={() => flyTo(value)}>
            {t('master.pin.center')}
          </Button>
        )}
        {clearable && value && !disabled && (
          <Button variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} onClick={() => onChange(null)}>
            {t('master.pin.clear')}
          </Button>
        )}
      </div>
      {shownError ? (
        <InlineError>{shownError}</InlineError>
      ) : (
        !disabled && <p className="text-xs text-slate-500">{value ? t('common.dragPinHint') : t('common.pickOnMap')}</p>
      )}
    </div>
  );
}
