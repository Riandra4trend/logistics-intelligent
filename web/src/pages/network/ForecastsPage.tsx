import { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useForecast, useForecastRuns } from '@/api/hooks/networkPlanning';
import { qk } from '@/api/keys';
import type { Job } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { Field, Select } from '@/components/ui/form';
import { Card, PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { CopyButton, Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useLocalStorageState } from '@/lib/hooks';
import { DEFAULT_TZ, todayInTz } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { ForecastChart } from './components/forecasts/ForecastChart';
import {
  isForecastJobResult,
  mergeForecast,
  RECENT_KEY,
  RECENT_MAX,
  sanitizeRecent,
  seriesTotals,
  skuTotals,
  type ForecastRow,
} from './components/forecasts/forecastModel';
import { FORECAST_SITE_KINDS, RunForecastCard, type RunMeta } from './components/forecasts/RunForecastCard';
import { useSiteIndex, useSkuIndex, useUrlParams } from './components/hooks';

/**
 * LG-FR-91: run a demand-forecast job and inspect one site × SKU (history, median forecast, P10–P90).
 * The forecast id, site and SKU live in the URL so a result can be shared and reopened.
 */
export default function ForecastsPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const location = useLocation();
  const [params, update] = useUrlParams();
  const forecastId = params.get('forecast');
  const siteId = params.get('site') ?? '';
  const skuId = params.get('sku') ?? '';
  const jobId = params.get('job');

  const sites = useSiteIndex();
  const skus = useSkuIndex();
  // Recent runs come from GET /network/forecasts; the per-browser list is only a fallback
  // (endpoint unavailable) and bridges the moment between a job finishing and the list refetch.
  const qc = useQueryClient();
  const runs = useForecastRuns(20);
  const [recentRaw, setRecent] = useLocalStorageState<unknown>(RECENT_KEY, []);
  const recent = useMemo(() => sanitizeRecent(recentRaw), [recentRaw]);
  const runMeta = useRef<RunMeta | null>(null);

  // Site-level response: which SKUs have a forecast at this site (and model / metrics).
  const siteLevel = useForecast(forecastId && siteId ? forecastId : null, siteId || undefined);
  // Pair response: history + forecast of the chosen SKU at the site.
  const pair = useForecast(forecastId && siteId && skuId ? forecastId : null, siteId || undefined, skuId || undefined);

  const site = siteId ? sites.byId.get(siteId) : undefined;
  const tz = site?.timezone || DEFAULT_TZ;
  const fs = useFormat(tz);
  const siteOptions = useMemo(
    () =>
      sites.sites
        .filter((s) => (FORECAST_SITE_KINDS as readonly string[]).includes(s.kind) || s.id === siteId)
        .map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
    [sites.sites, siteId],
  );
  const siteSkus = useMemo(() => (siteLevel.data ? skuTotals(siteLevel.data.series) : null), [siteLevel.data]);
  const skuOptions = useMemo(() => {
    if (siteSkus && siteSkus.length > 0) {
      const list = siteSkus.map(({ skuId: id, total }) => {
        const s = skus.byId.get(id);
        return { value: id, label: `${s ? `${s.code} · ${s.name}` : id} (${t('net.fc.skuTotal', { total: f.number(total) })})` };
      });
      if (skuId && !list.some((o) => o.value === skuId)) {
        const s = skus.byId.get(skuId);
        list.push({ value: skuId, label: s ? `${s.code} · ${s.name}` : skuId });
      }
      return list;
    }
    return skus.skus.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }));
  }, [siteSkus, skus.byId, skus.skus, skuId, t, f]);

  // Pick the SKU with the largest forecast once the site's SKUs are known.
  useEffect(() => {
    if (forecastId && siteId && !skuId && siteSkus && siteSkus.length > 0) update({ sku: siteSkus[0].skuId });
  }, [forecastId, siteId, skuId, siteSkus, update]);

  const meta = pair.data ?? siteLevel.data;
  const pairSeries = useMemo(
    () => (pair.data ? pair.data.series.filter((s) => s.site_id === siteId && s.sku_id === skuId) : []),
    [pair.data, siteId, skuId],
  );
  const rows = useMemo<ForecastRow[]>(() => (pair.data ? mergeForecast(pair.data.history, pairSeries) : []), [pair.data, pairSeries]);
  const totals = useMemo(() => seriesTotals(pairSeries), [pairSeries]);
  const sku = skuId ? skus.byId.get(skuId) : undefined;

  const onStarted = (job: Job, m: RunMeta) => {
    runMeta.current = m;
    update({ job: job.id });
  };
  const onDone = (result: unknown) => {
    if (!isForecastJobResult(result)) {
      toast.error(t('net.fc.noResultToast'));
      update({ job: null });
      return;
    }
    const m = runMeta.current;
    runMeta.current = null;
    const id = result.forecast_id;
    setRecent((prev: unknown) =>
      [
        { id, at: new Date().toISOString(), start: m?.start ?? '', horizon: m?.horizon ?? 0, sites: m?.siteIds.length ?? 0, skus: m?.skuIds.length ?? 0 },
        ...sanitizeRecent(prev).filter((r) => r.id !== id),
      ].slice(0, RECENT_MAX),
    );
    const keepSite = siteId && (!m || m.siteIds.length === 0 || m.siteIds.includes(siteId));
    const nextSite = keepSite ? siteId : (m?.siteIds[0] ?? siteOptions[0]?.value ?? null);
    const keepSku = skuId && nextSite === siteId && (!m || m.skuIds.length === 0 || m.skuIds.includes(skuId));
    update({ job: null, forecast: id, site: nextSite, sku: keepSku ? skuId : (m?.skuIds[0] ?? null) });
    void qc.invalidateQueries({ queryKey: qk.network.forecastRunsAll });
    toast.success(t('net.fc.doneToast'));
  };
  const onFailed = (job: Job) => {
    runMeta.current = null;
    toast.error(t('net.fc.failedToast', { error: job.error ?? t('common.unknown') }));
    update({ job: null });
  };

  const recentOptions = useMemo(() => {
    const label = (at: string, start: string | null | undefined, horizon: number | null | undefined) =>
      start && horizon && horizon > 0
        ? t('net.fc.recentOption', { time: f.dateTime(at), start: f.date(start), days: horizon })
        : t('net.fc.recentOptionShort', { time: f.dateTime(at) });
    // Server runs first (newest first), then browser-kept runs the server list does not contain (yet).
    const list = (runs.data ?? []).map((r) => ({ value: r.id, label: label(r.created_at, r.start, r.horizon_days) }));
    for (const r of recent) {
      if (!list.some((o) => o.value === r.id)) list.push({ value: r.id, label: label(r.at, r.start, r.horizon) });
    }
    if (forecastId && !list.some((o) => o.value === forecastId)) {
      list.unshift({ value: forecastId, label: t('net.fc.sharedOption', { id: forecastId.slice(0, 8) }) });
    }
    return list;
  }, [runs.data, recent, forecastId, t, f]);

  const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}${location.pathname}${location.search}` : '';
  const pairEmpty = !!pair.data && rows.length === 0;
  const siteNotInForecast = !!siteLevel.data && siteLevel.data.series.length === 0;
  const today = todayInTz(tz);
  const biasText =
    meta?.metrics.bias === null || meta?.metrics.bias === undefined
      ? EMPTY
      : `${meta.metrics.bias > 0 ? '+' : ''}${f.percent(meta.metrics.bias, 1)}`;

  return (
    <PageContainer>
      <PageHeader title={t('nav.forecasts')} subtitle={t('net.fc.subtitle')} />

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
        {editable ? (
          <RunForecastCard jobId={jobId} onStarted={onStarted} onDone={onDone} onFailed={onFailed} />
        ) : (
          <Card title={t('net.fc.runTitle')}>
            <p className="text-sm text-slate-600">{t('net.fc.readOnlyRun')}</p>
          </Card>
        )}

        <Card
          title={t('net.fc.resultTitle')}
          subtitle={meta ? t('net.fc.resultSubtitle', { model: meta.model, time: f.dateTime(meta.created_at) }) : undefined}
          actions={forecastId && shareUrl ? <CopyButton text={shareUrl} size="xs" label={t('net.fc.copyLink')} /> : undefined}
        >
          <div className="flex flex-col gap-4">
            <Toolbar>
              <Field label={t('net.fc.forecastPick')} className="w-full sm:w-72">
                <Select
                  value={forecastId ?? ''}
                  onChange={(e) => update({ forecast: e.target.value || null })}
                  placeholder={runs.isPending ? t('common.loading') : recentOptions.length === 0 ? t('net.fc.noRecent') : t('net.fc.pickForecast')}
                  options={recentOptions}
                  disabled={recentOptions.length === 0}
                />
              </Field>
              {forecastId && (
                <>
                  <Field label={t('common.site')} className="w-full sm:w-64">
                    <Select
                      value={siteId}
                      onChange={(e) => update({ site: e.target.value || null, sku: null })}
                      placeholder={t('net.common.selectSite')}
                      disabled={sites.query.isPending}
                      options={siteOptions}
                    />
                  </Field>
                  <Field label={t('net.common.sku')} className="w-full sm:w-72">
                    <Select
                      value={skuId}
                      onChange={(e) => update({ sku: e.target.value || null })}
                      placeholder={t('net.common.selectSku')}
                      disabled={!siteId || skus.query.isPending || siteLevel.isFetching}
                      options={skuOptions}
                    />
                  </Field>
                </>
              )}
            </Toolbar>

            {!forecastId ? (
              <EmptyState
                title={t('net.fc.noForecast')}
                description={editable ? t('net.fc.noForecastHint') : t('net.fc.noForecastHintReadOnly')}
              />
            ) : siteLevel.isError && !siteLevel.data ? (
              <ErrorState error={siteLevel.error} onRetry={() => void siteLevel.refetch()} />
            ) : !siteId ? (
              <EmptyState title={t('net.fc.pickSitePrompt')} description={t('net.fc.pickSiteHint')} />
            ) : siteNotInForecast ? (
              <Notice tone="warning">{t('net.fc.siteNotInForecast', { site: site?.code ?? t('net.common.unknownSite') })}</Notice>
            ) : !skuId ? (
              siteLevel.isPending ? <SkeletonBlock lines={4} /> : <EmptyState title={t('net.fc.pickSkuPrompt')} />
            ) : pair.isPending ? (
              <div className="h-80 animate-pulse rounded bg-slate-100" aria-hidden />
            ) : pair.isError && !pair.data ? (
              <ErrorState error={pair.error} onRetry={() => void pair.refetch()} />
            ) : pairEmpty ? (
              <EmptyState title={t('net.fc.pairEmpty')} description={t('net.fc.pairEmptyHint')} />
            ) : (
              <>
                <KpiGrid cols={5}>
                  <KpiCard
                    label={t('net.fc.total')}
                    value={f.number(totals.total)}
                    sub={totals.first && totals.last ? t('net.fc.totalSub', { from: f.date(totals.first), to: f.date(totals.last) }) : undefined}
                  />
                  <KpiCard
                    label={t('net.fc.perDay')}
                    value={f.number(totals.days > 0 ? totals.total / totals.days : null, 1)}
                    sub={t('net.fc.bandSub', { lo: f.number(totals.lo), hi: f.number(totals.hi) })}
                  />
                  <KpiCard label={t('net.fc.wape')} value={f.percent(meta?.metrics.wape, 1)} sub={t('net.fc.wapeSub')} />
                  <KpiCard label={t('net.fc.bias')} value={biasText} sub={t('net.fc.biasSub')} />
                  <KpiCard label={t('net.fc.model')} value={<span className="text-base">{meta?.model ?? EMPTY}</span>} title={meta?.model} sub={t('net.fc.modelSub')} />
                </KpiGrid>
                <ForecastChart
                  rows={rows}
                  today={today}
                  tz={tz}
                  ariaLabel={t('net.fc.chartAria', {
                    sku: sku?.code ?? t('net.common.sku'),
                    site: site?.code ?? t('net.common.unknownSite'),
                    from: fs.date(rows[0]?.date),
                    to: fs.date(rows[rows.length - 1]?.date),
                  })}
                />
                <p className="text-xs text-slate-500">{t('net.fc.chartNote', { tz })}</p>
                <details className="rounded-md border border-slate-200">
                  <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">
                    {t('net.fc.dataTable', { count: rows.length })}
                  </summary>
                  <div className="scrollbar-thin max-h-80 overflow-auto border-t border-slate-200">
                    <table className="w-full text-sm">
                      <caption className="sr-only">{t('net.fc.dataTableCaption')}</caption>
                      <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                        <tr>
                          <th scope="col" className="px-3 py-1.5 text-left font-medium">
                            {t('common.date')}
                          </th>
                          <th scope="col" className="px-3 py-1.5 text-right font-medium">
                            {t('net.fc.actual')}
                          </th>
                          <th scope="col" className="px-3 py-1.5 text-right font-medium">
                            {t('net.fc.forecastLine')}
                          </th>
                          <th scope="col" className="px-3 py-1.5 text-right font-medium">
                            {t('net.fc.p10')}
                          </th>
                          <th scope="col" className="px-3 py-1.5 text-right font-medium">
                            {t('net.fc.p90')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => (
                          <tr key={r.date} className="border-t border-slate-100">
                            <td className="num px-3 py-1">{fs.date(r.date, 'weekday')}</td>
                            <td className="num px-3 py-1 text-right">{f.number(r.actual, 1)}</td>
                            <td className="num px-3 py-1 text-right">{f.number(r.forecast, 1)}</td>
                            <td className="num px-3 py-1 text-right">{f.number(r.lo, 1)}</td>
                            <td className="num px-3 py-1 text-right">{f.number(r.hi, 1)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              </>
            )}
          </div>
        </Card>
      </div>
    </PageContainer>
  );
}
