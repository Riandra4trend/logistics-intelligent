import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PlusIcon, RotateCcwIcon } from 'lucide-react';
import { useReplenishmentPlans } from '@/api/hooks/networkPlanning';
import type { ReplenishmentPlan } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { ReplenishmentStatusBadge } from '@/components/domain/statusBadges';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Field, Input, Select } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { ProgressBar } from '@/components/ui/metrics';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { REPLENISHMENT_STATUS_COLORS } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { useSiteIndex, useUrlParams } from './components/hooks';
import { isLocalDate } from './components/networkUtils';
import { CreatePlanDialog } from './components/replenishment/CreatePlanDialog';

type Kind = ReplenishmentPlan['kind'];
const KINDS: readonly Kind[] = ['store_replenishment', 'dark_store_restock', 'emergency'];

const isKind = (v: string | null): v is Kind => !!v && (KINDS as readonly string[]).includes(v);
const isRunning = (p: ReplenishmentPlan) => p.status === 'queued' || p.status === 'running';

/** LG-FR-90/92/95/104: replenishment plans (store replenishment and dark-store restock). */
export default function ReplenishmentPage() {
  const { t } = useI18n();
  const f = useFormat();
  const navigate = useNavigate();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [params, update] = useUrlParams();
  const kindRaw = params.get('kind');
  const kind = isKind(kindRaw) ? kindRaw : '';
  const dateRaw = params.get('date');
  const date = isLocalDate(dateRaw) ? dateRaw : '';
  const query = useReplenishmentPlans({ kind: kind || undefined, date: date || undefined });
  const { byId } = useSiteIndex();
  const [creating, setCreating] = useState(false);
  const filtered = !!kind || !!date;

  const awaiting = (query.data ?? []).filter((p) => p.status === 'completed').length;
  const running = (query.data ?? []).filter(isRunning).length;

  const columns = useMemo<Column<ReplenishmentPlan>[]>(
    () => [
      {
        key: 'plan',
        header: t('net.repl.colPlan'),
        cell: (p) => (
          <span className="flex flex-col leading-tight">
            <span className="font-medium text-slate-900">{t(`enum.replenishmentKind.${p.kind}`)}</span>
            <span className="num text-xs text-slate-500">{t('net.repl.createdAt', { time: f.dateTime(p.created_at) })}</span>
          </span>
        ),
        sortValue: (p) => p.kind,
      },
      {
        key: 'dates',
        header: t('net.repl.colDates'),
        cell: (p) => (
          <span className="flex flex-col leading-tight">
            <span className="num whitespace-nowrap">{f.date(p.plan_date)}</span>
            <span className="num text-xs whitespace-nowrap text-slate-500">{t('net.repl.deliverOn', { date: f.date(p.delivery_date) })}</span>
          </span>
        ),
        sortValue: (p) => p.plan_date,
      },
      {
        key: 'sources',
        header: t('net.repl.colSources'),
        cell: (p) =>
          p.source_site_ids.length === 0 ? (
            <span className="text-slate-500">{t('net.repl.allSources')}</span>
          ) : (
            <span className="text-xs text-slate-700">{p.source_site_ids.map((id) => byId.get(id)?.code ?? t('net.common.unknownSite')).join(', ')}</span>
          ),
      },
      {
        key: 'status',
        header: t('common.status'),
        cell: (p) => (
          <span className="flex min-w-32 flex-col gap-1">
            <ReplenishmentStatusBadge status={p.status} className="self-start" />
            {isRunning(p) && (
              <ProgressBar
                value={p.progress}
                color={REPLENISHMENT_STATUS_COLORS.running}
                label={t('net.repl.progressLabel', { pct: f.percent(p.progress) })}
              />
            )}
            {p.status === 'failed' && p.error && (
              <span className="line-clamp-1 max-w-56 text-xs text-red-700" title={p.error}>
                {p.error}
              </span>
            )}
          </span>
        ),
        sortValue: (p) => p.status,
      },
      { key: 'dest', header: t('net.repl.colDestinations'), align: 'right', cell: (p) => f.number(p.metrics?.destinations), sortValue: (p) => p.metrics?.destinations },
      { key: 'cases', header: t('net.repl.colCases'), align: 'right', cell: (p) => f.number(p.metrics?.cases), sortValue: (p) => p.metrics?.cases },
      { key: 'trips', header: t('net.repl.colTrips'), align: 'right', cell: (p) => f.number(p.metrics?.trips), sortValue: (p) => p.metrics?.trips },
      { key: 'cost', header: t('net.repl.colCost'), align: 'right', cell: (p) => f.money(p.metrics?.total_cost), sortValue: (p) => p.metrics?.total_cost },
      {
        key: 'cpc',
        header: t('net.kpi.costPerCaseShort'),
        align: 'right',
        cell: (p) => f.money(p.metrics?.cost_per_case),
        sortValue: (p) => p.metrics?.cost_per_case,
      },
      {
        key: 'fill',
        header: t('net.kpi.truckFillShort'),
        align: 'right',
        cell: (p) => f.percent(p.metrics?.avg_fill_rate),
        sortValue: (p) => p.metrics?.avg_fill_rate,
      },
      {
        key: 'approved',
        header: t('net.repl.colApproved'),
        cell: (p) =>
          p.approved_at ? (
            <span className="flex flex-col leading-tight">
              <span className="num whitespace-nowrap">{f.dateTime(p.approved_at)}</span>
              {p.approved_by && <span className="text-xs text-slate-500">{p.approved_by}</span>}
            </span>
          ) : (
            <span className="text-slate-500">{EMPTY}</span>
          ),
        sortValue: (p) => p.approved_at,
      },
    ],
    [t, f, byId],
  );

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.replenishment')}
        subtitle={t('net.repl.subtitle')}
        actions={
          editable && (
            <Button variant="primary" icon={<PlusIcon className="size-4" />} onClick={() => setCreating(true)}>
              {t('net.repl.newAction')}
            </Button>
          )
        }
      />
      <Toolbar>
        <Field label={t('net.repl.kind')} className="w-56">
          <Select
            value={kind}
            onChange={(e) => update({ kind: e.target.value })}
            placeholder={t('net.repl.allKinds')}
            options={KINDS.map((k) => ({ value: k, label: t(`enum.replenishmentKind.${k}`) }))}
          />
        </Field>
        <Field label={t('net.repl.planDate')} className="w-44">
          <Input type="date" value={date} onChange={(e) => update({ date: e.target.value })} />
        </Field>
        {filtered && (
          <Button variant="ghost" className="mb-0.5" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ kind: null, date: null })}>
            {t('common.reset')}
          </Button>
        )}
        {query.data && (
          <span className="num mb-1.5 ml-auto text-xs text-slate-500">
            {t('net.repl.listSummary', { count: query.data.length, awaiting, running })}
          </span>
        )}
      </Toolbar>
      {!editable && <p className="-mt-2 text-xs text-slate-500">{t('net.common.readOnly')}</p>}

      <DataTable
        dense
        columns={columns}
        rows={query.data}
        rowKey={(p) => p.id}
        isLoading={query.isPending}
        isFetching={query.isFetching}
        error={query.error}
        onRetry={() => void query.refetch()}
        onRowClick={(p) => navigate(`/network/replenishment/${encodeURIComponent(p.id)}`)}
        caption={t('nav.replenishment')}
        emptyTitle={filtered ? t('common.emptyFiltered') : t('net.repl.empty')}
        emptyDescription={filtered ? undefined : t('net.repl.emptyHint')}
        emptyAction={
          !filtered && editable ? (
            <Button size="sm" variant="secondary" icon={<PlusIcon className="size-3.5" />} onClick={() => setCreating(true)}>
              {t('net.repl.newAction')}
            </Button>
          ) : undefined
        }
        className="max-h-[calc(100vh-14rem)]"
      />

      {creating && <CreatePlanDialog onClose={() => setCreating(false)} />}
    </PageContainer>
  );
}
