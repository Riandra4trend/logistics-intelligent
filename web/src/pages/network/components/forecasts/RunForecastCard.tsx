// "Jalankan prakiraan": POST /network/forecasts → Job (result { forecast_id }), progress via JobProgress.
import { useMemo, useState } from 'react';
import { PlayIcon } from 'lucide-react';
import { useRunForecast } from '@/api/hooks/networkPlanning';
import { isApiRequestError } from '@/api/client';
import type { Job, LocalDate } from '@/api/types';
import { JobProgress } from '@/components/JobProgress';
import { Button } from '@/components/ui/Button';
import { Field, Input, parseNumberInput } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { todayInTz } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { useSiteIndex, useSkuIndex } from '../hooks';
import { isLocalDate } from '../networkUtils';
import { SearchableMultiSelect, type PickOption } from '../SearchableMultiSelect';

export interface RunMeta {
  start: LocalDate;
  horizon: number;
  siteIds: string[];
  skuIds: string[];
}

/** Sites a forecast covers by default (backend forecast job: active stores and dark stores). */
export const FORECAST_SITE_KINDS = ['store', 'dark_store'] as const;

const MIN_HORIZON = 1;
const MAX_HORIZON = 60;

export function RunForecastCard({
  jobId,
  onStarted,
  onDone,
  onFailed,
}: {
  jobId: string | null;
  onStarted: (job: Job, meta: RunMeta) => void;
  onDone: (result: unknown) => void;
  onFailed: (job: Job) => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const run = useRunForecast();
  const sites = useSiteIndex();
  const skus = useSkuIndex();
  const [siteIds, setSiteIds] = useState<string[]>([]);
  const [skuIds, setSkuIds] = useState<string[]>([]);
  const [start, setStart] = useState<string>(() => todayInTz(f.tz));
  const [horizon, setHorizon] = useState('14');
  const [submitted, setSubmitted] = useState(false);

  const siteOptions = useMemo<PickOption[]>(
    () =>
      sites.sites
        .filter((s) => s.is_active && (FORECAST_SITE_KINDS as readonly string[]).includes(s.kind))
        .map((s) => ({ value: s.id, label: s.code, hint: s.name })),
    [sites.sites],
  );
  const skuOptions = useMemo<PickOption[]>(
    () => skus.skus.filter((s) => s.is_active).map((s) => ({ value: s.id, label: s.code, hint: s.name })),
    [skus.skus],
  );

  const horizonNum = parseNumberInput(horizon);
  const startError = isLocalDate(start) ? null : t('net.fc.errStart');
  const horizonError =
    horizonNum === null || !Number.isInteger(horizonNum) || horizonNum < MIN_HORIZON || horizonNum > MAX_HORIZON
      ? t('net.fc.errHorizon', { min: MIN_HORIZON, max: MAX_HORIZON })
      : null;
  const server = isApiRequestError(run.error) ? run.error.fieldErrors : {};
  const busy = run.isPending || !!jobId;

  const submit = () => {
    setSubmitted(true);
    if (startError || horizonError || horizonNum === null) return;
    const meta: RunMeta = { start, horizon: horizonNum, siteIds, skuIds };
    run.mutate(
      {
        start,
        horizon_days: horizonNum,
        site_ids: siteIds.length > 0 ? siteIds : undefined,
        sku_ids: skuIds.length > 0 ? skuIds : undefined,
      },
      { onSuccess: (job) => onStarted(job, meta) },
    );
  };

  return (
    <Card title={t('net.fc.runTitle')} subtitle={t('net.fc.runSubtitle')}>
      <form
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={t('net.fc.sites')} hint={t('net.fc.sitesHint')} error={server.site_ids} htmlFor="fc-sites">
          <SearchableMultiSelect
            id="fc-sites"
            label={t('net.fc.sites')}
            options={siteOptions}
            value={siteIds}
            onChange={setSiteIds}
            allLabel={t('net.fc.allSites')}
            loading={sites.query.isPending}
            disabled={busy}
          />
        </Field>
        <Field label={t('net.fc.skus')} hint={t('net.fc.skusHint')} error={server.sku_ids} htmlFor="fc-skus">
          <SearchableMultiSelect
            id="fc-skus"
            label={t('net.fc.skus')}
            options={skuOptions}
            value={skuIds}
            onChange={setSkuIds}
            allLabel={t('net.fc.allSkus')}
            loading={skus.query.isPending}
            disabled={busy}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('net.fc.start')} error={(submitted ? startError : null) ?? server.start} required>
            <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} disabled={busy} />
          </Field>
          <Field label={t('net.fc.horizon')} error={(submitted ? horizonError : null) ?? server.horizon_days} required>
            <Input
              type="number"
              inputMode="numeric"
              min={MIN_HORIZON}
              max={MAX_HORIZON}
              step={1}
              value={horizon}
              onChange={(e) => setHorizon(e.target.value)}
              disabled={busy}
            />
          </Field>
        </div>
        <p className="text-xs text-slate-500">{t('net.fc.featuresNote')}</p>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" icon={<PlayIcon className="size-3.5" />} loading={run.isPending} disabled={!!jobId}>
            {t('net.fc.runAction')}
          </Button>
        </div>
        {jobId && (
          <Notice tone="neutral">
            <JobProgress jobId={jobId} onDone={(result) => onDone(result)} onFailed={onFailed} />
          </Notice>
        )}
      </form>
    </Card>
  );
}
