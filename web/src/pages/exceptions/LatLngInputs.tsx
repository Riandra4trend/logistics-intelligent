// Latitude / longitude inputs: the keyboard alternative to placing a pin on a map.
import { useEffect, useId, useRef, useState } from 'react';
import type { LatLng } from '@/api/types';
import { Field, Input, parseNumberInput } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';

const fmt = (n: number) => n.toFixed(6);

export function LatLngInputs({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: LatLng | null;
  onChange: (p: LatLng) => void;
  errors?: { lat?: string | null; lng?: string | null };
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const [lat, setLat] = useState(value ? fmt(value.lat) : '');
  const [lng, setLng] = useState(value ? fmt(value.lng) : '');

  // Reflect pins placed on the map; keep what the user typed when it already means the same point.
  const hadValue = useRef(!!value);
  useEffect(() => {
    if (!value) {
      // pin removed from outside (e.g. "clear location"): empty the inputs too
      if (hadValue.current) {
        setLat('');
        setLng('');
      }
    } else {
      if (parseNumberInput(lat) !== value.lat) setLat(fmt(value.lat));
      if (parseNumberInput(lng) !== value.lng) setLng(fmt(value.lng));
    }
    hadValue.current = !!value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng, !!value]);

  const latNum = parseNumberInput(lat);
  const lngNum = parseNumberInput(lng);
  const latRange = latNum !== null && Math.abs(latNum) > 90 ? t('exc.geo.latRange') : null;
  const lngRange = lngNum !== null && Math.abs(lngNum) > 180 ? t('exc.geo.lngRange') : null;

  const commit = (nextLat: string, nextLng: string) => {
    const a = parseNumberInput(nextLat);
    const b = parseNumberInput(nextLng);
    if (a !== null && b !== null && Math.abs(a) <= 90 && Math.abs(b) <= 180) onChange({ lat: a, lng: b });
  };

  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label={t('common.lat')} error={latRange ?? errors?.lat ?? null}>
        <Input
          id={`${id}-lat`}
          inputMode="decimal"
          value={lat}
          disabled={disabled}
          placeholder="-6.917500"
          onChange={(e) => {
            setLat(e.target.value);
            commit(e.target.value, lng);
          }}
        />
      </Field>
      <Field label={t('common.lng')} error={lngRange ?? errors?.lng ?? null}>
        <Input
          id={`${id}-lng`}
          inputMode="decimal"
          value={lng}
          disabled={disabled}
          placeholder="107.619100"
          onChange={(e) => {
            setLng(e.target.value);
            commit(lat, e.target.value);
          }}
        />
      </Field>
    </div>
  );
}
