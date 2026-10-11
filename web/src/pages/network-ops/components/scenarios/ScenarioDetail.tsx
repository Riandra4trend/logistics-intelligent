// Scenario result (LG-FR-111/114): GET /network/scenarios/{id} (polled while queued/running),
// baseline vs scenario KPIs, sites side by side, a results map and the plain-language explanation
// (POST …/explain: Gemini or a template explains the optimizer output; it never picks sites).
import { useMemo, useState } from 'react';
import { ArrowRightIcon, LoaderCircleIcon, MessageSquareTextIcon } from 'lucide-react';
import { useExplainScenario, useScenario } from '@/api/hooks/networkPlanning';
import type { ExplanationResponse } from '@/api/payloads';
import type { ID, NetworkScenario, ScenarioResult } from '@/api/types';
import { ScenarioStatusBadge } from '@/components/domain/statusBadges';
import { Badge, SourceBadge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Card, DescriptionList } from '@/components/ui/layout';
import { KpiCard, KpiGrid, UtilizationBar, type KpiTone } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { ErrorState, SkeletonBlock } from '@/components/ui/states';
import { BaseMap, FitBounds, MapLegend, MapOverlay, PointsLayer, RoutesLayer, type MapPoint, type RouteLine } from '@/components/map';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { boundsOfPoints, isValidLatLng } from '@/lib/geo';
import { useFormat } from '@/lib/useFormat';
import { SCENARIO_SITE_COLORS } from '../colors';
import { siteCode, type SiteIndex } from '../sites';
import { compareSites, pctToRatio, type SiteComparison, type SiteOutcome } from './scenarioModel';

const OUTCOME_COLOR: Record<SiteOutcome, string> = {
  kept: SCENARIO_SITE_COLORS.open,
  closed: SCENARIO_SITE_COLORS.closed,
  merged: SCENARIO_SITE_COLORS.merged,
  opened: SCENARIO_SITE_COLORS.new,
  notOpened: SCENARIO_SITE_COLORS.closed,
  unused: SCENARIO_SITE_COLORS.closed,
};

export function ScenarioDetail({ id, index }: { id: ID; index: SiteIndex }) {
  const { t } = useI18n();
  const q = useScenario(id);
  if (q.isPending) {
    return (
      <Card>
        <SkeletonBlock lines={6} />
      </Card>
    );
  }
  if (q.isError && !q.data) {
    return (
      <Card>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} title={t('netops.sc.loadError')} />
      </Card>
    );
  }
  if (!q.data) return null;
  return <ScenarioView key={q.data.id} scenario={q.data} index={index} />;
}

function ScenarioView({ scenario: s, index }: { scenario: NetworkScenario; index: SiteIndex }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const explain = useExplainScenario();
  const [source, setSource] = useState<ExplanationResponse['source'] | null>(null);
  const running = s.status === 'queued' || s.status === 'running';
  const p = s.params;

  const runExplain = () => explain.mutate(s.id, { onSuccess: (r) => setSource(r.source) });
  // The scenario now carries its own explanation source; the explain response refines it right after a run.

  return (
    <div className="flex flex-col gap-4">
      <Card padded={false}>
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-slate-900">{s.name}</h2>
              <p className="text-xs text-slate-500">
                {t('netops.sc.detailMeta', {
                  kind: tOr(`enum.siteKind.${s.site_kind}`, s.site_kind),
                  min: f.number(p.reach_minutes),
                  time: f.dateTime(s.created_at),
                })}
              </p>
            </div>
            <ScenarioStatusBadge status={s.status} />
          </div>
          <DescriptionList
            columns={2}
            items={[
              {
                label: t('netops.sc.closedSites'),
                value: p.close_site_ids.length ? p.close_site_ids.map((sid) => siteCode(index, sid, sid.slice(0, 8))).join(', ') : EMPTY,
              },
              {
                label: t('netops.sc.mergedSites'),
                value: p.merge.length ? (
                  <span className="flex flex-col gap-0.5">
                    {p.merge.map((m) => (
                      <span key={`${m.from_site_id}:${m.into_site_id}`} className="inline-flex items-center gap-1">
                        {siteCode(index, m.from_site_id, m.from_site_id.slice(0, 8))}
                        <ArrowRightIcon className="size-3 text-slate-400" aria-hidden />
                        <span className="sr-only">{t('netops.common.to')}</span>
                        {siteCode(index, m.into_site_id, m.into_site_id.slice(0, 8))}
                      </span>
                    ))}
                  </span>
                ) : (
                  EMPTY
                ),
              },
              {
                label: t('netops.sc.newSites'),
                value: p.open_sites.length ? p.open_sites.map((o) => o.name).join(', ') : EMPTY,
              },
              { label: t('netops.sc.letOptimizerChooseShort'), value: p.let_optimizer_choose ? t('common.yes') : t('common.no') },
            ]}
          />
        </div>
      </Card>

      {running && (
        <Notice tone="info" icon={<LoaderCircleIcon className="size-4 animate-spin" aria-hidden />} title={t('netops.sc.runningTitle')}>
          {t('netops.sc.runningHint')}
        </Notice>
      )}
      {s.status === 'failed' && (
        <Notice tone="danger" title={t('netops.sc.failedTitle')}>
          {s.error ?? t('netops.sc.failedNoDetail')}
        </Notice>
      )}

      {s.status === 'completed' && s.baseline && s.result && (
        <>
          <ResultKpis baseline={s.baseline} result={s.result} reach={p.reach_minutes} />
          <SitesComparison scenario={s} index={index} />
        </>
      )}
      {s.status === 'completed' && (!s.baseline || !s.result) && <Notice tone="warning">{t('netops.sc.noResult')}</Notice>}

      {s.status === 'completed' && (
        <Card
          title={t('netops.sc.explanationTitle')}
          actions={
            <span className="flex items-center gap-2">
              {(source ?? s.explanation_source) && (
                <SourceBadge
                  source={source ?? s.explanation_source}
                  label={tOr(`enum.explanationSource.${source ?? s.explanation_source}`, String(source ?? s.explanation_source))}
                />
              )}
              <Button size="sm" icon={<MessageSquareTextIcon className="size-3.5" aria-hidden />} loading={explain.isPending} onClick={runExplain}>
                {s.explanation ? t('netops.sc.explainAgain') : t('common.explain')}
              </Button>
            </span>
          }
        >
          <div aria-live="polite">
            {s.explanation ? (
              <p className="text-sm leading-6 whitespace-pre-line text-slate-800">{s.explanation}</p>
            ) : (
              <p className="text-sm text-slate-500">{t('netops.sc.noExplanation')}</p>
            )}
          </div>
          <p className="mt-3 text-xs text-slate-500">{t('netops.sc.explanationNote')}</p>
        </Card>
      )}
    </div>
  );
}

function ResultKpis({ baseline: b, result: r, reach }: { baseline: ScenarioResult; result: ScenarioResult; reach: number }) {
  const { t } = useI18n();
  const f = useFormat();

  const tone = (delta: number, lowerIsBetter: boolean): KpiTone => (delta === 0 ? 'default' : (delta < 0) === lowerIsBetter ? 'good' : 'bad');
  const signed = (v: number, fmt: (x: number) => string) => (v > 0 ? `+${fmt(v)}` : v < 0 ? `−${fmt(Math.abs(v))}` : fmt(0));

  const within = { b: pctToRatio(b.demand_within_minutes_pct), r: pctToRatio(r.demand_within_minutes_pct) };
  const ppDelta = (x: number | null, y: number | null) => (x === null || y === null ? null : (y - x) * 100);
  const withinPp = ppDelta(within.b, within.r);
  const servicePp = ppDelta(b.service_level, r.service_level);
  const minutesDelta = r.avg_minutes - b.avg_minutes;

  return (
    <section className="flex flex-col gap-2" aria-labelledby="sc-kpis">
      <h3 id="sc-kpis" className="text-sm font-semibold text-slate-900">
        {t('netops.sc.kpiTitle')}
      </h3>
      <KpiGrid cols={3}>
        <KpiCard
          label={t('netops.sc.totalCost')}
          value={f.money(r.total_cost)}
          tone={tone(r.total_cost - b.total_cost, true)}
          sub={t('netops.sc.vsBaseline', { value: f.money(b.total_cost), delta: f.moneyDelta(r.total_cost - b.total_cost) })}
        />
        <KpiCard
          label={t('netops.sc.withinMinutes', { min: f.number(reach) })}
          value={f.percent(within.r, 1)}
          tone={withinPp === null ? 'default' : tone(withinPp, false)}
          sub={t('netops.sc.vsBaseline', {
            value: f.percent(within.b, 1),
            delta: withinPp === null ? EMPTY : t('netops.sc.pp', { value: signed(withinPp, (x) => f.number(x, 1)) }),
          })}
        />
        <KpiCard
          label={t('netops.sc.serviceLevel')}
          value={f.percent(r.service_level, 1)}
          tone={servicePp === null ? 'default' : tone(servicePp, false)}
          sub={t('netops.sc.vsBaseline', {
            value: f.percent(b.service_level, 1),
            delta: servicePp === null ? EMPTY : t('netops.sc.pp', { value: signed(servicePp, (x) => f.number(x, 1)) }),
          })}
        />
        <KpiCard
          label={t('netops.sc.transportCost')}
          value={f.money(r.transport_cost)}
          tone={tone(r.transport_cost - b.transport_cost, true)}
          sub={t('netops.sc.vsBaseline', { value: f.money(b.transport_cost), delta: f.moneyDelta(r.transport_cost - b.transport_cost) })}
        />
        <KpiCard
          label={t('netops.sc.fixedCost')}
          value={f.money(r.fixed_cost)}
          tone={tone(r.fixed_cost - b.fixed_cost, true)}
          sub={t('netops.sc.vsBaseline', { value: f.money(b.fixed_cost), delta: f.moneyDelta(r.fixed_cost - b.fixed_cost) })}
        />
        <KpiCard
          label={t('netops.sc.avgMinutes')}
          value={t('netops.sc.minutesValue', { value: f.number(r.avg_minutes, 1) })}
          tone={tone(Math.round(minutesDelta * 10) / 10, true)}
          sub={t('netops.sc.vsBaseline', {
            value: t('netops.sc.minutesValue', { value: f.number(b.avg_minutes, 1) }),
            delta: t('netops.sc.minutesValue', { value: signed(minutesDelta, (x) => f.number(x, 1)) }),
          })}
        />
      </KpiGrid>
      <p className="text-xs text-slate-500">{t('netops.sc.costNote')}</p>
    </section>
  );
}

function SitesComparison({ scenario, index }: { scenario: NetworkScenario; index: SiteIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  const rows = useMemo(() => compareSites(scenario), [scenario]);
  const [selected, setSelected] = useState<string | null>(null);

  const outcomeLabel = (c: SiteComparison) => {
    switch (c.outcome) {
      case 'kept':
        return t('netops.sc.outcomeKept');
      case 'closed':
        return t('netops.sc.outcomeClosed');
      case 'merged':
        return t('netops.sc.outcomeMerged', { site: c.mergedInto ? siteCode(index, c.mergedInto, EMPTY) : EMPTY });
      case 'opened':
        return t('netops.sc.outcomeOpened');
      case 'notOpened':
        return t('netops.sc.outcomeNotOpened');
      default:
        return t('netops.sc.outcomeUnused');
    }
  };

  const columns: Column<SiteComparison>[] = [
    {
      key: 'site',
      header: t('netops.sc.site'),
      cell: (c) => {
        const site = c.siteId ? index.byId.get(c.siteId) : undefined;
        return (
          <span className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: OUTCOME_COLOR[c.outcome] }} />
            <span className="flex min-w-0 flex-col">
              <span className="font-medium text-slate-900">{site?.code ?? c.name}</span>
              {site && site.name !== c.name && <span className="truncate text-xs text-slate-500">{site.name}</span>}
            </span>
            {c.isNew && <Badge tone="warning">{t('netops.sc.newBadge')}</Badge>}
          </span>
        );
      },
      sortValue: (c) => c.name,
    },
    { key: 'outcome', header: t('netops.sc.outcome'), cell: (c) => <span className="text-slate-800">{outcomeLabel(c)}</span>, sortValue: (c) => c.outcome },
    {
      key: 'demand',
      header: t('netops.sc.assignedDemand'),
      align: 'right',
      cell: (c) => (
        <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
          <span className="text-slate-500">{f.number(c.baselineDemand, 1)}</span>
          <span aria-hidden className="text-slate-500">
            →
          </span>
          <span className="sr-only">{t('netops.common.to')}</span>
          <span className="font-medium text-slate-900">{f.number(c.resultDemand, 1)}</span>
        </span>
      ),
      sortValue: (c) => c.resultDemand,
    },
    {
      key: 'util',
      header: t('netops.sc.utilization'),
      cell: (c) =>
        c.resultUtilization !== null ? (
          <span className="flex min-w-28 items-center gap-2">
            <UtilizationBar value={c.resultUtilization} className="w-16" label={t('netops.sc.utilizationAria', { site: c.name, pct: f.percent(c.resultUtilization) })} />
            <span className="num text-xs text-slate-700">{f.percent(c.resultUtilization, 1)}</span>
          </span>
        ) : (
          <span className="text-slate-500">{EMPTY}</span>
        ),
      sortValue: (c) => c.resultUtilization,
    },
  ];

  return (
    <section className="flex flex-col gap-2" aria-labelledby="sc-sites">
      <h3 id="sc-sites" className="text-sm font-semibold text-slate-900">
        {t('netops.sc.sitesTitle')}
      </h3>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(c) => c.key}
          onRowClick={(c) => setSelected((cur) => (cur === c.key ? null : c.key))}
          selectedKey={selected}
          dense
          caption={t('netops.sc.sitesTitle')}
          emptyTitle={t('netops.sc.noSites')}
          className="max-h-[420px]"
        />
        <ResultMap rows={rows} index={index} selected={selected} onSelect={setSelected} fitKey={scenario.id} />
      </div>
      <p className="text-xs text-slate-500">{t('netops.sc.demandNote')}</p>
    </section>
  );
}

function ResultMap({
  rows,
  index,
  selected,
  onSelect,
  fitKey,
}: {
  rows: SiteComparison[];
  index: SiteIndex;
  selected: string | null;
  onSelect: (key: string) => void;
  fitKey: string;
}) {
  const { t } = useI18n();
  const points = useMemo<MapPoint[]>(
    () =>
      rows
        .filter((c) => isValidLatLng(c.location))
        .map((c) => ({
          id: c.key,
          location: c.location,
          color: OUTCOME_COLOR[c.outcome],
          label: c.siteId ? (index.byId.get(c.siteId)?.code ?? c.name) : c.name,
          emphasis: !c.isNew,
          radius: c.isNew ? 8 : undefined,
        })),
    [rows, index],
  );
  const mergeLines = useMemo<RouteLine[]>(() => {
    const byId = new Map(rows.filter((c) => c.siteId).map((c) => [c.siteId as string, c]));
    const out: RouteLine[] = [];
    for (const c of rows) {
      if (c.outcome !== 'merged' || !c.mergedInto) continue;
      const into = byId.get(c.mergedInto);
      if (into && isValidLatLng(c.location) && isValidLatLng(into.location)) {
        out.push({ id: c.key, color: SCENARIO_SITE_COLORS.merged, geometry: null, points: [c.location, into.location], dashed: true });
      }
    }
    return out;
  }, [rows]);
  const bounds = useMemo(() => boundsOfPoints(rows.map((c) => c.location)), [rows]);
  return (
    <div className="relative h-[420px] overflow-hidden rounded-lg border border-slate-200">
      <BaseMap ariaLabel={t('netops.sc.resultMapAria')}>
        <RoutesLayer idPrefix="sc-res-merge" routes={mergeLines} width={3} dimOthers={false} />
        <PointsLayer idPrefix="sc-res-sites" points={points} selectedId={selected} onPointClick={onSelect} />
        <FitBounds bounds={bounds} fitKey={`result-${fitKey}`} />
      </BaseMap>
      <MapOverlay position="bottom-right">
        <MapLegend
          groups={[
            {
              items: [
                { label: t('netops.sc.legendKeep'), color: SCENARIO_SITE_COLORS.open },
                { label: t('netops.sc.legendClosedResult'), color: SCENARIO_SITE_COLORS.closed },
                { label: t('netops.sc.legendMerge'), color: SCENARIO_SITE_COLORS.merged },
                { label: t('netops.sc.legendOpened'), color: SCENARIO_SITE_COLORS.new },
              ],
            },
          ]}
        />
      </MapOverlay>
    </div>
  );
}
