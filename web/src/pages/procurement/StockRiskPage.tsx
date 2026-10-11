import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { PackagePlusIcon, PlayIcon, RotateCcwIcon, SlidersHorizontalIcon } from 'lucide-react';
import { useRiskSummary, useRunRiskMonitor, useStockoutRisks } from '@/api/hooks/networkProcurement';
import { qk } from '@/api/keys';
import type { RiskRunResult } from '@/api/payloads';
import type { StockoutRisk } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { RiskSeverityBadge } from '@/components/domain/statusBadges';
import { JobProgress } from '@/components/JobProgress';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Drawer } from '@/components/ui/Dialog';
import { Checkbox, Field, Segmented, Select } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { KpiCard, KpiGrid } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { CodeName } from '@/pages/network/components/badges';
import { useSiteIndex, useTzFormat, useUrlParams } from '@/pages/network/components/hooks';
import { intParam, PAGE_SIZES } from '@/pages/network/components/networkUtils';
import { ReadOnlyBadge } from '@/pages/network-ops/components/ui';
import { CreateRequestDialog } from './components/CreateRequestDialog';
import { AbcBadge, ProbabilityBar, Stat, WeightChips } from './components/display';
import { ProcurementKpiPanel } from './components/KpiPanel';
import { PolicyDialog } from './components/PolicyDialog';

const TABS = ['risks', 'performance'] as const;
type Tab = (typeof TABS)[number];
const SEVERITIES = ['critical', 'warning', 'all'] as const;
type SeverityFilter = (typeof SEVERITIES)[number];
const isSeverity = (v: string | null): v is SeverityFilter => !!v && (SEVERITIES as readonly string[]).includes(v);

/**
 * UC-02: stock-out risk per merchant × SKU before the next regular delivery, with the weights that explain the
 * demand ("Sabtu ×1,30, pra-Natal ×1,20"), queued by potential lost sales. CRITICAL risks open emergency requests.
 */
export default function StockRiskPage() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const fmt = useTzFormat();
  const qc = useQueryClient();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [tab, setTab] = useSearchParamState<Tab>('tab', 'risks', TABS);
  const [params, update] = useUrlParams();
  const sevRaw = params.get('severity');
  const severity: SeverityFilter = isSeverity(sevRaw) ? sevRaw : 'critical';
  const siteId = params.get('site') ?? '';
  const abc = params.get('abc') ?? '';
  const resolved = params.get('resolved') === '1';
  const staleOnly = params.get('stale') === '1';
  const page = intParam(params.get('page'), 1);
  const pageSize = intParam(params.get('size'), 50, 1, 500);
  const [selected, setSelected] = useState<StockoutRisk | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [requestFor, setRequestFor] = useState<StockoutRisk | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const sites = useSiteIndex();
  const summary = useRiskSummary();
  const run = useRunRiskMonitor();
  const list = useStockoutRisks({
    severity: severity === 'all' ? undefined : severity,
    status: resolved ? 'resolved' : 'open',
    site_id: siteId || undefined,
    abc: abc || undefined,
    stale: staleOnly ? true : undefined,
    page,
    page_size: pageSize,
  });
  const filtered = severity !== 'critical' || !!siteId || !!abc || resolved || staleOnly;
  const merchants = useMemo(() => sites.sites.filter((s) => s.kind === 'store' || s.kind === 'dark_store'), [sites.sites]);

  const columns = useMemo<Column<StockoutRisk>[]>(() => {
    const n1 = (v: number) => f.number(v, 1);
    return [
      {
        key: 'site',
        header: t('proc.common.merchant'),
        cell: (r) => <CodeName code={r.site_code} name={r.site_name} className="max-w-44" />,
      },
      {
        key: 'sku',
        header: t('net.common.sku'),
        cell: (r) => (
          <span className="flex items-center gap-1.5">
            <AbcBadge cls={r.abc_class} />
            <CodeName code={r.sku_code} name={r.sku_name} className="max-w-52" />
          </span>
        ),
      },
      {
        key: 'severity',
        header: t('proc.risk.colSeverity'),
        cell: (r) => (
          <span className="flex flex-wrap items-center gap-1">
            <RiskSeverityBadge status={r.severity} />
            {r.stale && <Badge tone="danger">{t('proc.risk.staleBadge')}</Badge>}
          </span>
        ),
      },
      { key: 'p', header: t('proc.risk.colProbability'), cell: (r) => <ProbabilityBar p={r.p_stockout} severity={r.severity} /> },
      {
        key: 'stock',
        header: t('proc.risk.colAvailable'),
        align: 'right',
        cell: (r) => (
          <span className="num" title={r.inbound > 0 ? t('proc.risk.inboundTitle', { qty: n1(r.inbound) }) : undefined}>
            {n1(r.available)}
            {r.inbound > 0 && <span className="text-xs text-slate-500"> (+{n1(r.inbound)})</span>}
          </span>
        ),
      },
      {
        key: 'demand',
        header: t('proc.risk.colDemand'),
        align: 'right',
        cell: (r) => (
          <span className="num whitespace-nowrap" title={t('proc.risk.windowTitle', { days: f.number(r.window_days, 1) })}>
            {n1(r.mu_t)} <span className="text-xs text-slate-500">± {n1(r.sigma_t)}</span>
          </span>
        ),
      },
      {
        key: 'stockout',
        header: t('proc.risk.colStockout'),
        cell: (r) => {
          const tz = sites.byId.get(r.site_id)?.timezone;
          return r.stockout_at ? (
            <span className="num whitespace-nowrap font-medium text-red-700">{fmt(tz).dateTime(r.stockout_at)}</span>
          ) : (
            <span className="text-xs text-slate-500">{t('proc.risk.notExpected')}</span>
          );
        },
      },
      {
        key: 'next',
        header: t('proc.risk.colNextDelivery'),
        cell: (r) => <span className="num whitespace-nowrap">{fmt(sites.byId.get(r.site_id)?.timezone).dateTime(r.next_delivery_at)}</span>,
      },
      { key: 'lost', header: t('proc.risk.colLostValue'), align: 'right', cell: (r) => <span className="num font-medium">{f.money(r.lost_value)}</span> },
      {
        key: 'request',
        header: t('proc.risk.colRequest'),
        cell: (r) =>
          r.request_id ? (
            <Link className="text-xs font-medium text-blue-700 hover:underline" to={`/network/requests?site=${r.site_id}&status=all`}>
              {t('proc.risk.viewRequest')}
            </Link>
          ) : r.no_request_reason ? (
            <span className="text-xs text-slate-500">{tOr(`enum.noRequestReason.${r.no_request_reason}`, r.no_request_reason)}</span>
          ) : (
            <span className="text-slate-500">{EMPTY}</span>
          ),
      },
      {
        key: 'why',
        header: t('proc.risk.colWhy'),
        cell: (r) => (r.explanation ? <span className="block max-w-64 truncate text-xs text-slate-600" title={r.explanation}>{r.explanation}</span> : <span className="text-slate-500">{EMPTY}</span>),
      },
    ];
  }, [t, tOr, f, fmt, sites.byId]);

  const runNow = () =>
    run.mutate(siteId ? [siteId] : undefined, {
      onSuccess: (job) => setJobId(job.id),
    });

  const s = summary.data;
  return (
    <PageContainer wide>
      <PageHeader
        title={t('nav.stockRisk')}
        subtitle={t('proc.risk.subtitle')}
        actions={
          <>
            <Button variant="secondary" icon={<SlidersHorizontalIcon className="size-4" aria-hidden />} onClick={() => setPolicyOpen(true)}>
              {t('proc.policy.open')}
            </Button>
            {editable ? (
              <Button variant="primary" icon={<PlayIcon className="size-4" aria-hidden />} loading={run.isPending} onClick={runNow}>
                {siteId ? t('proc.risk.runSite') : t('proc.risk.runNow')}
              </Button>
            ) : (
              <ReadOnlyBadge />
            )}
          </>
        }
      />
      {jobId && (
        <JobProgress<RiskRunResult>
          jobId={jobId}
          compact
          onDone={(res) => {
            void qc.invalidateQueries({ queryKey: qk.network.risks.all });
            void qc.invalidateQueries({ queryKey: qk.network.requests.all });
            if (res) toast.success(t('proc.risk.doneToast', { critical: res.critical, warning: res.warning, requests: res.requests }));
            setJobId(null);
          }}
          onFailed={(job) => toast.error(t('proc.risk.failedToast', { error: job.error ?? EMPTY }))}
        />
      )}
      <KpiGrid cols={6}>
        <KpiCard label={t('proc.risk.kpiCritical')} value={f.number(s?.critical)} tone={s?.critical ? 'bad' : 'good'} loading={summary.isPending} />
        <KpiCard label={t('proc.risk.kpiWarning')} value={f.number(s?.warning)} tone={s?.warning ? 'warn' : 'default'} loading={summary.isPending} />
        <KpiCard label={t('proc.risk.kpiLostValue')} value={f.moneyCompact(s?.lost_value)} sub={t('proc.risk.kpiLostValueSub')} loading={summary.isPending} />
        <KpiCard label={t('proc.risk.kpiSites')} value={f.number(s?.sites)} loading={summary.isPending} />
        <KpiCard label={t('proc.risk.kpiStale')} value={f.number(s?.stale)} tone={s?.stale ? 'warn' : 'default'} sub={t('proc.risk.kpiStaleSub')} loading={summary.isPending} />
        <KpiCard
          label={t('proc.risk.kpiPending')}
          value={f.number(s?.pending_requests)}
          sub={s?.unfulfillable_requests ? t('proc.risk.kpiUnfulfillable', { n: s.unfulfillable_requests }) : undefined}
          tone={s?.pending_requests ? 'info' : 'default'}
          loading={summary.isPending}
        />
      </KpiGrid>
      <p className="-mt-2 text-xs text-slate-500">
        {s?.last_run_at
          ? t('proc.risk.lastRun', { when: f.relative(s.last_run_at), minutes: s.interval_minutes })
          : t('proc.risk.neverRun')}
      </p>
      <Tabs
        idBase="risk"
        label={t('proc.kpi.tabsLabel')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'risks', label: t('proc.kpi.tabRisks') },
          { value: 'performance', label: t('proc.kpi.tabPerformance') },
        ]}
      />
      <TabPanel idBase="risk" value={tab}>
        {tab === 'performance' ? (
          <ProcurementKpiPanel />
        ) : (
          <div className="flex flex-col gap-3">
            <Toolbar>
              <Segmented
                label={t('proc.risk.colSeverity')}
                value={severity}
                onChange={(v) => update({ severity: v === 'critical' ? null : v, page: null })}
                options={SEVERITIES.map((v) => ({ value: v, label: v === 'all' ? t('common.all') : tOr(`enum.riskSeverity.${v}`, v) }))}
              />
              <Field label={t('proc.common.merchant')} className="w-60">
                <Select
                  value={siteId}
                  onChange={(e) => update({ site: e.target.value, page: null })}
                  placeholder={t('net.common.allSites')}
                  options={merchants.map((m) => ({ value: m.id, label: `${m.code} · ${m.name}` }))}
                />
              </Field>
              <Field label={t('proc.policy.abcClass')} className="w-32">
                <Select
                  value={abc}
                  onChange={(e) => update({ abc: e.target.value, page: null })}
                  placeholder={t('common.all')}
                  options={(['A', 'B', 'C'] as const).map((c) => ({ value: c, label: t('proc.policy.classLabel', { cls: c }) }))}
                />
              </Field>
              <div className="flex flex-col gap-1 pb-1.5">
                <Checkbox checked={staleOnly} onChange={(e) => update({ stale: e.target.checked ? '1' : null, page: null })} label={t('proc.risk.staleOnly')} />
                <Checkbox checked={resolved} onChange={(e) => update({ resolved: e.target.checked ? '1' : null, page: null })} label={t('proc.risk.showResolved')} />
              </div>
              {filtered && (
                <Button variant="ghost" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ severity: null, site: null, abc: null, stale: null, resolved: null, page: null })}>
                  {t('common.reset')}
                </Button>
              )}
            </Toolbar>
            <DataTable
              dense
              columns={columns}
              rows={list.data?.items}
              rowKey={(r) => r.id}
              isLoading={list.isPending}
              isFetching={list.isFetching}
              error={list.error}
              onRetry={() => void list.refetch()}
              onRowClick={setSelected}
              selectedKey={selected?.id ?? null}
              rowClassName={(r) => (r.stale ? 'bg-red-50/50' : undefined)}
              caption={t('nav.stockRisk')}
              emptyTitle={filtered ? t('common.emptyFiltered') : t('proc.risk.empty')}
              emptyDescription={filtered ? undefined : t('proc.risk.emptyHint')}
              pagination={
                list.data
                  ? {
                      page,
                      pageSize,
                      total: list.data.total,
                      pageSizeOptions: PAGE_SIZES,
                      onPageChange: (p) => update({ page: p === 1 ? null : p }),
                      onPageSizeChange: (sz) => update({ size: sz === 50 ? null : sz, page: null }),
                    }
                  : undefined
              }
            />
            <p className="text-xs text-slate-500">{t('proc.risk.formula')}</p>
          </div>
        )}
      </TabPanel>
      {selected && (
        <RiskDrawer
          risk={selected}
          editable={editable}
          onClose={() => setSelected(null)}
          onCreateRequest={() => setRequestFor(selected)}
        />
      )}
      <PolicyDialog open={policyOpen} onClose={() => setPolicyOpen(false)} editable={editable} />
      {requestFor && (
        <CreateRequestDialog open siteId={requestFor.site_id} skuId={requestFor.sku_id} onClose={() => setRequestFor(null)} />
      )}
    </PageContainer>
  );
}

function RiskDrawer({ risk: r, editable, onClose, onCreateRequest }: { risk: StockoutRisk; editable: boolean; onClose: () => void; onCreateRequest: () => void }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const fmt = useTzFormat();
  const sites = useSiteIndex();
  const tz = sites.byId.get(r.site_id)?.timezone;
  const n1 = (v: number) => f.number(v, 1);
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={`${r.site_code} · ${r.sku_code}`}
      description={`${r.site_name} · ${r.sku_name}`}
      footer={
        <>
          {r.request_id ? (
            <Link className="text-sm font-medium text-blue-700 hover:underline" to={`/network/requests?site=${r.site_id}&status=all`}>
              {t('proc.risk.viewRequest')}
            </Link>
          ) : (
            editable &&
            r.status === 'open' && (
              <Button variant="primary" icon={<PackagePlusIcon className="size-4" aria-hidden />} onClick={onCreateRequest}>
                {t('proc.risk.createRequest')}
              </Button>
            )
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <RiskSeverityBadge status={r.severity} />
          <AbcBadge cls={r.abc_class} />
          {r.stale && <Badge tone="danger">{t('proc.risk.staleBadge')}</Badge>}
          <ProbabilityBar p={r.p_stockout} severity={r.severity} />
        </div>
        {r.stale && <Notice tone="warning">{t('proc.risk.staleNotice')}</Notice>}
        {r.explanation && (
          <Notice tone="neutral" title={t('proc.risk.whyTitle')}>
            {r.explanation}
          </Notice>
        )}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label={t('proc.risk.statAvailable')} value={n1(r.available)} hint={t('proc.risk.statAvailableHint', { onHand: n1(r.on_hand), inbound: n1(r.inbound) })} />
          <Stat label={t('proc.risk.statDemand')} value={`${n1(r.mu_t)} ± ${n1(r.sigma_t)}`} hint={t('proc.risk.windowTitle', { days: f.number(r.window_days, 1) })} />
          <Stat label={t('proc.risk.statShort')} value={n1(r.expected_short)} hint={f.money(r.lost_value)} />
          <Stat label={t('proc.risk.colStockout')} value={r.stockout_at ? fmt(tz).dateTime(r.stockout_at) : t('proc.risk.notExpected')} />
          <Stat label={t('proc.risk.colNextDelivery')} value={fmt(tz).dateTime(r.next_delivery_at)} />
          <Stat
            label={t('proc.risk.statMethod')}
            value={tOr(`enum.riskMethod.${r.method}`, r.method)}
            hint={r.demand_source ? tOr(`enum.demandSource.${r.demand_source}`, r.demand_source) : undefined}
          />
          <Stat label={t('proc.risk.statOpened')} value={fmt(tz).dateTime(r.opened_at)} />
          <Stat label={t('proc.risk.statFirstCritical')} value={r.first_critical_at ? fmt(tz).dateTime(r.first_critical_at) : EMPTY} />
          <Stat label={t('proc.risk.statComputed')} value={fmt(tz).dateTime(r.computed_at)} />
        </dl>
        <section aria-labelledby="risk-days" className="flex flex-col gap-2">
          <h3 id="risk-days" className="text-sm font-semibold text-slate-900">
            {t('proc.risk.daysTitle')}
          </h3>
          <div className="overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('proc.risk.daysTitle')}</caption>
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-2 py-1.5 font-medium">{t('proc.risk.dayDate')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.risk.dayDemand')}</th>
                  <th scope="col" className="px-2 py-1.5 text-right font-medium">{t('proc.risk.dayRemaining')}</th>
                  <th scope="col" className="px-2 py-1.5 font-medium">{t('proc.risk.dayWeights')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {r.days.map((d) => (
                  <tr key={d.date}>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {f.date(d.date, 'weekday')}
                      {d.share < 0.999 && <span className="ml-1 text-xs text-slate-500">({f.percent(d.share)})</span>}
                    </td>
                    <td className="num px-2 py-1.5 text-right">{n1(d.mu)}</td>
                    <td className={`num px-2 py-1.5 text-right ${d.remaining < 0 ? 'font-semibold text-red-700' : ''}`}>{n1(d.remaining)}</td>
                    <td className="px-2 py-1.5">
                      <WeightChips parts={d.weights} max={4} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">{t('proc.risk.daysHint')}</p>
        </section>
      </div>
    </Drawer>
  );
}
