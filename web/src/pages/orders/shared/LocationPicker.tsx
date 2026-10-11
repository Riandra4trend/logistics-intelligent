// Map pin picker (LG-FR-05: a customer/manual pin beats geocoding). Click the map or drag the pin,
// pick a geocoder candidate ("Cari alamat"), or type coordinates (keyboard alternative to the map).
import { useRef, useState } from 'react';
import { MapPinIcon, MapPinOffIcon, SearchIcon } from 'lucide-react';
import type { LatLng } from '@/api/types';
import { useGeocodeSearch } from '@/api/hooks/orders';
import { BaseMap, DraggableMarker, FlyTo, PointsLayer } from '@/components/map';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/form';
import { ErrorState, Spinner } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { DEFAULT_CENTER } from '@/lib/geo';
import { formatCoord, parseLatLng } from './orderUtils';

/** Neutral marker for the depot (a facility, not a status). */
export const DEPOT_COLOR = '#0f172a';
const LOW_CONFIDENCE = 0.6;

export function LocationPicker({
  idPrefix,
  label,
  address,
  lat,
  lng,
  onChange,
  errors,
  depotId,
  depotLocation,
  allowClear = true,
  disabled,
}: {
  /** Unique per map on the page (MapLibre layer ids). */
  idPrefix: string;
  /** What the pin is for ("Alamat antar"), used in accessible names. */
  label: string;
  /** Address text used for "Cari alamat". */
  address: string;
  lat: string;
  lng: string;
  onChange: (lat: string, lng: string) => void;
  errors?: { lat?: string; lng?: string };
  depotId: string | undefined;
  depotLocation?: LatLng | null;
  allowClear?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const position = parseLatLng(lat, lng);
  const initialView = useRef({ center: position ?? depotLocation ?? DEFAULT_CENTER, zoom: position ? 15 : 12 });
  const [flyTarget, setFlyTarget] = useState<LatLng | null>(null);
  const [term, setTerm] = useState('');
  const search = useGeocodeSearch(term, depotId);
  const candidates = search.data?.candidates ?? [];
  const canSearch = address.trim().length >= 3 && !disabled;

  const setPin = (p: LatLng, fly: boolean) => {
    if (disabled) return;
    onChange(formatCoord(p.lat), formatCoord(p.lng));
    if (fly) setFlyTarget(p);
  };

  const flyToTyped = () => {
    const p = parseLatLng(lat, lng);
    if (p) setFlyTarget(p);
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          icon={<SearchIcon className="size-3.5" aria-hidden />}
          disabled={!canSearch}
          loading={search.isFetching && term.length >= 3}
          onClick={() => setTerm(address.trim())}
          title={canSearch ? undefined : t('orders.loc.typeAddressFirst')}
        >
          {t('orders.loc.searchAddress')}
        </Button>
        {allowClear && position && !disabled && (
          <Button size="sm" variant="ghost" icon={<MapPinOffIcon className="size-3.5" aria-hidden />} onClick={() => onChange('', '')}>
            {t('orders.loc.clearPin')}
          </Button>
        )}
        <span className="text-xs text-slate-500">{t('common.dragPinHint')}</span>
      </div>

      {term.length >= 3 && (
        <div className="rounded-md border border-slate-200" aria-live="polite">
          <p className="border-b border-slate-100 px-3 py-1.5 text-xs text-slate-500">{t('orders.loc.resultsFor', { q: term })}</p>
          {search.isPending ? (
            <div className="px-3 py-3">
              <Spinner label={t('orders.loc.searching')} />
            </div>
          ) : search.isError && !search.data ? (
            <ErrorState error={search.error} onRetry={() => void search.refetch()} compact />
          ) : candidates.length === 0 ? (
            <p className="px-3 py-3 text-sm text-slate-600">{t('orders.loc.noCandidates')}</p>
          ) : (
            <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
              {candidates.map((c, i) => {
                const selected = !!position && Math.abs(position.lat - c.location.lat) < 1e-6 && Math.abs(position.lng - c.location.lng) < 1e-6;
                const low = c.confidence < LOW_CONFIDENCE;
                return (
                  <li key={`${c.location.lat},${c.location.lng},${i}`} className={cn('flex items-start gap-2 px-3 py-2', selected && 'bg-blue-50/70')}>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm break-words text-slate-800">{c.address}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                        {c.area_name && <span>{c.area_name}</span>}
                        <Badge tone={low ? 'warning' : 'neutral'} title={low ? t('orders.loc.lowConfidence') : undefined}>
                          {t('orders.loc.confidence', { pct: f.percent(c.confidence) })}
                        </Badge>
                        <span>{c.source}</span>
                      </p>
                    </div>
                    <Button
                      size="xs"
                      variant={selected ? 'subtle' : 'secondary'}
                      icon={<MapPinIcon className="size-3" aria-hidden />}
                      onClick={() => setPin(c.location, true)}
                      disabled={disabled}
                      aria-label={t('orders.loc.useCandidateFor', { address: c.address })}
                    >
                      {t('orders.loc.useCandidate')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <div className="h-60 overflow-hidden rounded-md border border-slate-200">
        <BaseMap
          center={initialView.current.center}
          zoom={initialView.current.zoom}
          onClick={(p) => setPin(p, false)}
          cursor={disabled ? undefined : 'crosshair'}
          ariaLabel={t('orders.loc.mapLabel', { label })}
        >
          {depotLocation && (
            <PointsLayer
              idPrefix={`${idPrefix}-depot`}
              points={[{ id: 'depot', location: depotLocation, color: DEPOT_COLOR, emphasis: true, label: t('orders.loc.depot') }]}
            />
          )}
          <DraggableMarker position={position} onChange={(p) => setPin(p, false)} draggable={!disabled} />
          <FlyTo target={flyTarget} />
        </BaseMap>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label={t('common.lat')} error={errors?.lat}>
          <Input
            size="sm"
            inputMode="decimal"
            value={lat}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value, lng)}
            onBlur={flyToTyped}
            placeholder="-6.917500"
          />
        </Field>
        <Field label={t('common.lng')} error={errors?.lng}>
          <Input
            size="sm"
            inputMode="decimal"
            value={lng}
            disabled={disabled}
            onChange={(e) => onChange(lat, e.target.value)}
            onBlur={flyToTyped}
            placeholder="107.619100"
          />
        </Field>
      </div>
      <p className="text-xs text-slate-500">{position ? t('orders.loc.pinSet') : t('orders.loc.noPin')}</p>
    </div>
  );
}
