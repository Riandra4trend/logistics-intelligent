import { useState } from 'react';
import type { LatLng } from '@/api/types';
import { BaseMap, DraggableMarker, FlyTo } from '@/components/map';
import { Field, Input } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { DEFAULT_CENTER, isValidLatLng } from '@/lib/geo';

const round6 = (n: number) => String(Math.round(n * 1e6) / 1e6);

function parse(lat: string, lng: string): LatLng | null {
  const p = { lat: Number(lat.replace(',', '.')), lng: Number(lng.replace(',', '.')) };
  return lat.trim() !== '' && lng.trim() !== '' && isValidLatLng(p) ? p : null;
}

/**
 * Pin picker: click the map or drag the pin; latitude / longitude inputs are the keyboard
 * alternative (typing moves the map to the new point).
 */
export function LocationPicker({
  lat,
  lng,
  onChange,
  latError,
  lngError,
  disabled,
}: {
  lat: string;
  lng: string;
  onChange: (lat: string, lng: string) => void;
  latError?: string | null;
  lngError?: string | null;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const position = parse(lat, lng);
  // Only typed coordinates move the camera; map clicks / drags already show the point.
  const [flyTarget, setFlyTarget] = useState<LatLng | null>(null);
  const fromMap = (p: LatLng) => onChange(round6(p.lat), round6(p.lng));
  const typed = (nextLat: string, nextLng: string) => {
    onChange(nextLat, nextLng);
    setFlyTarget(parse(nextLat, nextLng));
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="h-60 overflow-hidden rounded-md border border-slate-200">
        <BaseMap
          center={position ?? DEFAULT_CENTER}
          zoom={position ? 14 : 11}
          onClick={disabled ? undefined : fromMap}
          cursor={disabled ? undefined : 'crosshair'}
          ariaLabel={t('net.sites.locationMap')}
        >
          <DraggableMarker position={position} onChange={disabled ? undefined : fromMap} draggable={!disabled} />
          <FlyTo target={flyTarget} zoom={14} />
        </BaseMap>
      </div>
      {!disabled && <p className="text-xs text-slate-500">{position ? t('common.dragPinHint') : t('common.pickOnMap')}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('common.lat')} error={latError} required>
          <Input inputMode="decimal" value={lat} disabled={disabled} onChange={(e) => typed(e.target.value, lng)} placeholder="-6.9175" />
        </Field>
        <Field label={t('common.lng')} error={lngError} required>
          <Input inputMode="decimal" value={lng} disabled={disabled} onChange={(e) => typed(lat, e.target.value)} placeholder="107.6191" />
        </Field>
      </div>
    </div>
  );
}
