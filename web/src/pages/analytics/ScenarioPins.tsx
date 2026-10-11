// What-if depot pins: "move the depot to" and "add a depot at". Click the map (active pin) or drag a pin;
// latitude / longitude inputs are the keyboard path.
import { useEffect, useId, useState, type KeyboardEvent } from 'react';
import { XIcon } from 'lucide-react';
import type { LatLng } from '@/api/types';
import { BaseMap, DraggableMarker, PointsLayer } from '@/components/map';
import { StatusDot } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Segmented, parseNumberInput } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { isValidLatLng } from '@/lib/geo';
import { categoricalColor } from '@/lib/status';

export type PinKind = 'move' | 'add';

export const PIN_COLORS: Record<PinKind, string> = { move: categoricalColor(0), add: categoricalColor(4) };
const DEPOT_COLOR = '#0f172a';

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const roundLatLng = (p: LatLng): LatLng => ({ lat: round6(p.lat), lng: round6(p.lng) });

function PinFields({
  kind,
  label,
  value,
  onChange,
  disabled,
}: {
  kind: PinKind;
  label: string;
  value: LatLng | null;
  onChange: (p: LatLng | null) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const baseId = useId();
  const [lat, setLat] = useState(value ? String(value.lat) : '');
  const [lng, setLng] = useState(value ? String(value.lng) : '');
  const [invalid, setInvalid] = useState(false);

  // Follow the pin when it is placed / dragged on the map (or cleared).
  useEffect(() => {
    setLat(value ? String(value.lat) : '');
    setLng(value ? String(value.lng) : '');
    setInvalid(false);
  }, [value?.lat, value?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = () => {
    if (lat.trim() === '' && lng.trim() === '') {
      setInvalid(false);
      if (value) onChange(null);
      return;
    }
    const a = parseNumberInput(lat);
    const b = parseNumberInput(lng);
    const p = a !== null && b !== null ? { lat: a, lng: b } : null;
    if (!p || !isValidLatLng(p)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const next = roundLatLng(p);
    if (!value || value.lat !== next.lat || value.lng !== next.lng) onChange(next);
  };

  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // do not submit the scenario form
    commit();
  };

  const errorId = `${baseId}-error`;
  return (
    <div role="group" aria-labelledby={`${baseId}-label`} className="flex flex-col gap-1">
      <p id={`${baseId}-label`} className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
        <StatusDot color={PIN_COLORS[kind]} />
        {label}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-28 flex-1 flex-col gap-0.5">
          <label htmlFor={`${baseId}-lat`} className="text-2xs text-slate-500">
            {t('common.lat')}
          </label>
          <Input
            id={`${baseId}-lat`}
            size="sm"
            inputMode="decimal"
            placeholder="-6.917500"
            value={lat}
            disabled={disabled}
            invalid={invalid}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => setLat(e.target.value)}
            onBlur={commit}
            onKeyDown={onEnter}
          />
        </div>
        <div className="flex min-w-28 flex-1 flex-col gap-0.5">
          <label htmlFor={`${baseId}-lng`} className="text-2xs text-slate-500">
            {t('common.lng')}
          </label>
          <Input
            id={`${baseId}-lng`}
            size="sm"
            inputMode="decimal"
            placeholder="107.619100"
            value={lng}
            disabled={disabled}
            invalid={invalid}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => setLng(e.target.value)}
            onBlur={commit}
            onKeyDown={onEnter}
          />
        </div>
        {value && !disabled && (
          <Button size="sm" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} onClick={() => onChange(null)}>
            {t('an.whatif.pinClear')}
          </Button>
        )}
      </div>
      {invalid && (
        <p id={errorId} role="alert" className="text-xs text-red-700">
          {t('an.whatif.pinTypedInvalid')}
        </p>
      )}
    </div>
  );
}

export function ScenarioPins({
  moveTo,
  addAt,
  onChange,
  depotLocation,
  depotName,
  disabled,
  error,
}: {
  moveTo: LatLng | null;
  addAt: LatLng | null;
  onChange: (kind: PinKind, p: LatLng | null) => void;
  depotLocation: LatLng | null;
  depotName: string;
  disabled?: boolean;
  error?: string | null;
}) {
  const { t } = useI18n();
  const [active, setActive] = useState<PinKind>('move');
  const place = (p: LatLng) => onChange(active, roundLatLng(p));

  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-xs font-medium text-slate-700">
        {t('an.whatif.pinsTitle')} <span className="font-normal text-slate-500">({t('common.optional')})</span>
      </legend>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented<PinKind>
          size="sm"
          label={t('an.whatif.activePin')}
          value={active}
          onChange={setActive}
          options={[
            { value: 'move', label: t('an.whatif.pinMove') },
            { value: 'add', label: t('an.whatif.pinAdd') },
          ]}
        />
        <p className="text-xs text-slate-500">{t('an.whatif.pinHint')}</p>
      </div>
      <div className="h-60 overflow-hidden rounded-md border border-slate-200">
        <BaseMap
          center={depotLocation}
          zoom={11}
          ariaLabel={t('an.whatif.mapAria')}
          cursor={disabled ? undefined : 'crosshair'}
          onClick={disabled ? undefined : place}
        >
          {depotLocation && (
            <PointsLayer idPrefix="wi-depot" points={[{ id: 'depot', location: depotLocation, color: DEPOT_COLOR, emphasis: true, label: depotName }]} />
          )}
          {/* key: a marker is re-created when its draggability changes */}
          <DraggableMarker
            key={`move-${disabled ? 'ro' : 'rw'}`}
            position={moveTo}
            color={PIN_COLORS.move}
            draggable={!disabled}
            onChange={(p) => onChange('move', roundLatLng(p))}
          />
          <DraggableMarker
            key={`add-${disabled ? 'ro' : 'rw'}`}
            position={addAt}
            color={PIN_COLORS.add}
            draggable={!disabled}
            onChange={(p) => onChange('add', roundLatLng(p))}
          />
        </BaseMap>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600" aria-label={t('common.legend')}>
        <li className="flex items-center gap-1.5">
          <StatusDot color={DEPOT_COLOR} />
          {t('an.whatif.currentDepot')}
        </li>
        <li className="flex items-center gap-1.5">
          <StatusDot color={PIN_COLORS.move} />
          {t('an.whatif.pinMove')}
        </li>
        <li className="flex items-center gap-1.5">
          <StatusDot color={PIN_COLORS.add} />
          {t('an.whatif.pinAdd')}
        </li>
      </ul>
      <PinFields kind="move" label={t('an.whatif.moveDepotTo')} value={moveTo} onChange={(p) => onChange('move', p)} disabled={disabled} />
      <PinFields kind="add" label={t('an.whatif.addDepotAt')} value={addAt} onChange={(p) => onChange('add', p)} disabled={disabled} />
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </fieldset>
  );
}
