import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { NetworkDashboard, NetworkKpiValues } from '@/api/payloads';
import type { SiteKind } from '@/api/types';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput, Select } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import type { TFunction } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { SiteKindBadge } from '../badges';
import { SITE_KINDS } from '../networkUtils';
import { PROMISE_HIT_TARGET, TRUCK_FILL_TARGET } from './DashboardKpis';

type RegionRow = NetworkDashboard['by_region'][number];
type SiteRow = NetworkDashboard['by_site'][number];

function below(value: number | null | undefined, target: number): boolean {
  return value !== null && value !== undefined && value < target;
}

/** The four comparable KPI columns shared by the region and site tables. */
function kpiColumns<T extends NetworkKpiValues>(t: TFunction, f: Formatters): Column<T>[] {
  const head = (short: string, full: string) => <span title={full}>{short}</span>;
  return [
    {
      key: 'cost_per_case',
      header: head(t('net.kpi.costPerCaseShort'), t('net.kpi.costPerCase')),
      align: 'right',
      cell: (r) => f.money(r.cost_per_case),
      sortValue: (r) => r.cost_per_case,
    },
    {
      key: 'truck_fill',
      header: head(t('net.kpi.truckFillShort'), t('net.kpi.truckFill')),
      align: 'right',
      cell: (r) => <span className={cn(below(r.truck_fill, TRUCK_FILL_TARGET) && 'text-amber-700')}>{f.percent(r.truck_fill, 1)}</span>,
      sortValue: (r) => r.truck_fill,
    },
    {
      key: 'osa',
      header: head(t('net.kpi.osaShort'), t('net.kpi.osa')),
      align: 'right',
      cell: (r) => f.percent(r.on_shelf_availability, 1),
      sortValue: (r) => r.on_shelf_availability,
    },
    {
      key: 'promise',
      header: head(t('net.kpi.promiseHitShort'), t('net.kpi.promiseHit')),
      align: 'right',
      cell: (r) => (
        <span className={cn(below(r.promise_hit_rate, PROMISE_HIT_TARGET) && 'text-amber-700')}>{f.percent(r.promise_hit_rate, 1)}</span>
      ),
      sortValue: (r) => r.promise_hit_rate,
    },
  ];
}

interface TableState {
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
}

export function ByRegionTable({
  rows,
  selected,
  onSelect,
  ...state
}: TableState & { rows: RegionRow[] | undefined; selected: string; onSelect: (region: string) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const columns = useMemo<Column<RegionRow>[]>(
    () => [
      { key: 'region', header: t('common.region'), cell: (r) => <span className="font-medium">{r.region}</span>, sortValue: (r) => r.region },
      ...kpiColumns<RegionRow>(t, f),
    ],
    [t, f],
  );
  return (
    <DataTable
      dense
      columns={columns}
      rows={rows}
      rowKey={(r) => r.region}
      onRowClick={(r) => onSelect(r.region === selected ? '' : r.region)}
      selectedKey={selected || null}
      caption={t('net.dash.byRegion')}
      emptyTitle={t('net.dash.emptyRegions')}
      className="max-h-[420px]"
      {...state}
    />
  );
}

export function BySiteTable({ rows, ...state }: TableState & { rows: SiteRow[] | undefined }) {
  const { t } = useI18n();
  const f = useFormat();
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<SiteKind | ''>('');
  const filtered = useMemo(() => {
    if (!rows) return rows;
    const s = q.trim().toLowerCase();
    return rows.filter(
      (r) => (!kind || r.kind === kind) && (!s || r.site_code.toLowerCase().includes(s) || r.site_name.toLowerCase().includes(s)),
    );
  }, [rows, q, kind]);
  const columns = useMemo<Column<SiteRow>[]>(
    () => [
      {
        key: 'site',
        header: t('common.site'),
        cell: (r) => (
          <Link
            to={`/network/sites?site=${encodeURIComponent(r.site_id)}`}
            className="inline-flex min-w-0 items-baseline gap-1.5 text-blue-700 hover:underline"
            title={t('net.dash.openSite')}
          >
            <span className="font-medium whitespace-nowrap">{r.site_code}</span>
            <span className="truncate text-xs text-slate-600">{r.site_name}</span>
          </Link>
        ),
        sortValue: (r) => r.site_code,
      },
      { key: 'kind', header: t('net.common.kind'), cell: (r) => <SiteKindBadge kind={r.kind} />, sortValue: (r) => r.kind },
      { key: 'region', header: t('common.region'), cell: (r) => r.region ?? <span className="text-slate-500">{t('net.common.noRegion')}</span>, sortValue: (r) => r.region },
      ...kpiColumns<SiteRow>(t, f),
    ],
    [t, f],
  );
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          value={q}
          onChange={setQ}
          size="sm"
          className="w-56"
          placeholder={t('net.dash.searchSite')}
          aria-label={t('net.dash.searchSite')}
          clearLabel={t('common.clear')}
        />
        <Select
          size="sm"
          className="w-48"
          aria-label={t('net.common.kind')}
          value={kind}
          onChange={(e) => setKind(e.target.value as SiteKind | '')}
          placeholder={t('net.common.allKinds')}
          options={SITE_KINDS.map((k) => ({ value: k, label: t(`enum.siteKind.${k}`) }))}
        />
        {filtered && rows && filtered.length !== rows.length && (
          <span className="text-xs text-slate-500">{t('net.common.filteredCount', { shown: filtered.length, total: rows.length })}</span>
        )}
      </div>
      <DataTable
        dense
        columns={columns}
        rows={filtered}
        rowKey={(r) => r.site_id}
        caption={t('net.dash.bySite')}
        emptyTitle={rows && rows.length > 0 ? t('common.emptyFiltered') : t('net.dash.emptySites')}
        className="max-h-[520px]"
        initialSort={{ key: 'site', dir: 'asc' }}
        {...state}
      />
    </div>
  );
}
