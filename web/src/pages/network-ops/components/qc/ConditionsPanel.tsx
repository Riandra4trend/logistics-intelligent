// Operating conditions that shrink the serviceable area (LG-FR-103): rain and a peak override.
// GET/PUT /network/qc/conditions; saving re-computes every dark store's radius server-side.
import { useState, type FormEvent } from 'react';
import { CloudRainIcon, SaveIcon } from 'lucide-react';
import type { UseQueryResult } from '@tanstack/react-query';
import { isApiRequestError } from '@/api/client';
import { useSaveQcConditions } from '@/api/hooks/networkQc';
import type { QcConditions, QcConditionsInput } from '@/api/payloads';
import { Button } from '@/components/ui/Button';
import { Field, Input, Switch, parseNumberInput } from '@/components/ui/form';
import { Card, DescriptionList } from '@/components/ui/layout';
import { ErrorState, SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';

/** Server bounds (ConditionsIn): rain 0..200 mm/h, peak override 0.2..1. */
const RAIN_MAX = 200;
const PEAK_MIN = 0.2;
const PEAK_MAX = 1;

export function ConditionsPanel({ query, editable }: { query: UseQueryResult<QcConditions>; editable: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const data = query.data;
  return (
    <Card
      title={t('netops.qc.conditionsTitle')}
      subtitle={data?.updated_at ? t('netops.qc.conditionsUpdated', { time: f.dateTime(data.updated_at) }) : t('netops.qc.conditionsSubtitle')}
    >
      {query.isPending ? (
        <SkeletonBlock lines={3} />
      ) : query.isError && !data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} compact />
      ) : data ? (
        editable ? (
          <ConditionsForm key={data.updated_at ?? 'none'} initial={data} />
        ) : (
          <ConditionsView conditions={data} />
        )
      ) : null}
    </Card>
  );
}

function ConditionsView({ conditions: c }: { conditions: QcConditions }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <DescriptionList
      columns={1}
      items={[
        { label: t('netops.qc.raining'), value: c.raining ? t('common.yes') : t('common.no') },
        { label: t('netops.qc.rainIntensity'), value: c.rain_mm_h !== undefined ? t('netops.qc.mmPerHour', { value: f.number(c.rain_mm_h, 1) }) : EMPTY },
        {
          label: t('netops.qc.peakOverride'),
          value: c.peak_override !== null && c.peak_override !== undefined ? `×${f.number(c.peak_override, 2)}` : t('netops.qc.peakAuto'),
        },
      ]}
    />
  );
}

function ConditionsForm({ initial }: { initial: QcConditions }) {
  const { t } = useI18n();
  const f = useFormat();
  const save = useSaveQcConditions();
  const [raining, setRaining] = useState(initial.raining);
  const [rain, setRain] = useState(initial.raining && initial.rain_mm_h !== undefined ? String(initial.rain_mm_h) : '');
  const [peakOn, setPeakOn] = useState(initial.peak_override !== null && initial.peak_override !== undefined);
  const [peak, setPeak] = useState(initial.peak_override !== null && initial.peak_override !== undefined ? String(initial.peak_override) : '0.7');
  const [touched, setTouched] = useState(false);
  const server = isApiRequestError(save.error) ? save.error.fieldErrors : {};

  const rainValue = parseNumberInput(rain);
  const peakValue = parseNumberInput(peak);
  const rainError =
    raining && rain.trim() !== '' && (rainValue === null || rainValue < 0 || rainValue > RAIN_MAX)
      ? t('netops.qc.rainRange', { max: f.number(RAIN_MAX) })
      : (server.rain_mm_h ?? null);
  const peakError =
    peakOn && (peakValue === null || peakValue < PEAK_MIN || peakValue > PEAK_MAX)
      ? t('netops.qc.peakRange', { min: f.number(PEAK_MIN, 2), max: f.number(PEAK_MAX, 2) })
      : (server.peak_override ?? null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if ((raining && rainError) || (peakOn && peakError)) return;
    // Not raining → intensity 0, so the server does not keep shrinking the area for rain.
    const body: QcConditionsInput = {
      raining,
      ...(raining ? (rainValue !== null ? { rain_mm_h: rainValue } : {}) : { rain_mm_h: 0 }),
      peak_override: peakOn ? peakValue : null,
    };
    save.mutate(body, { onSuccess: () => toast.success(t('netops.qc.conditionsSaved')) });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
      <Switch
        checked={raining}
        onChange={setRaining}
        disabled={save.isPending}
        label={
          <span className="inline-flex items-center gap-1.5">
            <CloudRainIcon className="size-4 text-slate-500" aria-hidden />
            {t('netops.qc.raining')}
          </span>
        }
      />
      <Field label={t('netops.qc.rainIntensity')} hint={t('netops.qc.rainHint')} error={touched || server.rain_mm_h ? rainError : null}>
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          max={RAIN_MAX}
          step={0.5}
          value={rain}
          disabled={!raining || save.isPending}
          onChange={(e) => setRain(e.target.value)}
          className="w-32 text-right"
        />
      </Field>
      <Switch checked={peakOn} onChange={setPeakOn} disabled={save.isPending} label={t('netops.qc.peakOverride')} />
      <Field label={t('netops.qc.peakFactor')} hint={t('netops.qc.peakHint')} error={touched || server.peak_override ? peakError : null}>
        <Input
          type="number"
          inputMode="decimal"
          min={PEAK_MIN}
          max={PEAK_MAX}
          step={0.05}
          value={peak}
          disabled={!peakOn || save.isPending}
          onChange={(e) => setPeak(e.target.value)}
          className="w-32 text-right"
        />
      </Field>
      <div>
        <Button type="submit" icon={<SaveIcon className="size-4" aria-hidden />} loading={save.isPending}>
          {t('netops.qc.saveConditions')}
        </Button>
      </div>
    </form>
  );
}
