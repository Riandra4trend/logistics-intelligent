import { useMemo } from 'react';
import { RotateCcwIcon } from 'lucide-react';
import { useNetworkDashboard } from '@/api/hooks/networkCore';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/form';
import { Card, PageContainer, PageHeader, Toolbar, ToolbarDivider } from '@/components/ui/layout';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { addDays, todayInTz } from '@/lib/time';
import { DashboardKpis } from './components/dashboard/DashboardKpis';
import { ByRegionTable, BySiteTable } from './components/dashboard/KpiTables';
import { SeriesChart } from './components/dashboard/SeriesChart';
import { useSiteIndex, useUrlParams } from './components/hooks';
import { isLocalDate, uniqSorted } from './components/networkUtils';

const PRESETS = [7, 30, 90] as const;

/** LG-FR-113: network KPIs by site and region with a daily series. */
export default function NetworkDashboardPage() {
  const { t } = useI18n();
  const f = useFormat();
  const [params, update] = useUrlParams();
  const today = todayInTz(f.tz);
  const fromRaw = params.get('from');
  const toRaw = params.get('to');
  const from = isLocalDate(fromRaw) ? fromRaw : addDays(today, -29);
  const to = isLocalDate(toRaw) ? toRaw : today;
  const region = params.get('region') ?? '';
  const rangeInvalid = from > to;

  const query = useNetworkDashboard({ region: region || undefined, from, to }, !rangeInvalid);
  const { sites } = useSiteIndex();
  const data = query.data;

  const regions = useMemo(
    () => uniqSorted([...(data?.by_region ?? []).map((r) => r.region), ...sites.map((s) => s.region), region]),
    [data?.by_region, sites, region],
  );
  const activePreset = PRESETS.find((n) => to === today && from === addDays(today, -(n - 1)));
  const filtered = !!region || !!fromRaw || !!toRaw;
  const blockingError = query.isError && !data;

  return (
    <PageContainer>
      <PageHeader title={t('nav.networkDashboard')} subtitle={t('net.dash.subtitle')} />

      <Toolbar>
        <Field label={t('common.region')} className="w-48">
          <Select
            value={region}
            onChange={(e) => update({ region: e.target.value })}
            placeholder={t('net.common.allRegions')}
            options={regions.map((r) => ({ value: r, label: r }))}
          />
        </Field>
        <Field label={t('common.from')} className="w-40">
          <Input type="date" value={from} max={to} onChange={(e) => update({ from: e.target.value })} invalid={rangeInvalid} />
        </Field>
        <Field label={t('common.to')} className="w-40">
          <Input type="date" value={to} min={from} onChange={(e) => update({ to: e.target.value })} invalid={rangeInvalid} />
        </Field>
        <div className="flex items-center gap-1 pb-0.5" role="group" aria-label={t('common.dateRange')}>
          {PRESETS.map((n) => (
            <Button
              key={n}
              size="sm"
              variant={activePreset === n ? 'subtle' : 'ghost'}
              aria-pressed={activePreset === n}
              onClick={() => update({ from: addDays(today, -(n - 1)), to: today })}
            >
              {t('net.dash.lastDays', { n })}
            </Button>
          ))}
        </div>
        {filtered && (
          <>
            <ToolbarDivider />
            <Button size="sm" variant="ghost" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ region: null, from: null, to: null })}>
              {t('common.reset')}
            </Button>
          </>
        )}
      </Toolbar>

      {rangeInvalid && <Notice tone="warning">{t('net.common.rangeInvalid')}</Notice>}

      {blockingError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : (
        <>
          <DashboardKpis kpis={data?.kpis} loading={query.isPending && !rangeInvalid} />

          <Card
            title={t('net.dash.trend')}
            subtitle={t('net.dash.trendSub', { from: f.date(from), to: f.date(to) })}
          >
            {query.isPending && !rangeInvalid ? (
              <div className="h-72 animate-pulse rounded bg-slate-100" aria-hidden />
            ) : data && data.series.length > 0 ? (
              <SeriesChart series={data.series} />
            ) : (
              <EmptyState title={t('net.dash.emptySeries')} description={t('net.dash.emptySeriesHint')} compact />
            )}
          </Card>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Card title={t('net.dash.byRegion')} subtitle={t('net.dash.byRegionHint')} padded={false} bodyClassName="p-3">
              <ByRegionTable
                rows={data?.by_region}
                isLoading={query.isPending && !rangeInvalid}
                error={query.error}
                onRetry={() => void query.refetch()}
                selected={region}
                onSelect={(r) => update({ region: r })}
              />
            </Card>
            <Card title={t('net.dash.bySite')} subtitle={t('net.dash.bySiteHint')} padded={false} bodyClassName="p-3">
              <BySiteTable
                rows={data?.by_site}
                isLoading={query.isPending && !rangeInvalid}
                error={query.error}
                onRetry={() => void query.refetch()}
              />
            </Card>
          </div>
        </>
      )}
    </PageContainer>
  );
}
