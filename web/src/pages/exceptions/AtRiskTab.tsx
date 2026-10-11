// (a) At-risk queue (LG-FR-41/42): GET /at-risk sorted by risk, with the server's suggested actions
// (swap driver, move earlier, notify customer) run in one click via POST /route-stops/{id}/actions.
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import {
  ArrowRightLeftIcon,
  ArrowUpToLineIcon,
  LockIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  SnowflakeIcon,
  TruckIcon,
} from 'lucide-react';
import { useStopAction } from '@/api/hooks/eta';
import type { AtRiskItem, Notification, SuggestedAction } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { Badge, RiskBadge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, SearchInput, Segmented, Select } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { riskLevel } from '@/lib/status';
import { isoToLocalDate } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import {
  addProposalResult,
  delayMinutes,
  isRouteChange,
  matchesAtRiskQuery,
  MIN_RISK_PARAMS,
  stopActionBody,
  uniqueValues,
  type MinRiskParam,
  type ProposalResult,
} from './excUtils';
import { NotifyCustomerDialog } from './NotifyCustomerDialog';
import { ProposalCard } from './ProposalCard';
import { announceReoptResult } from './reoptFeedback';
import type { ReoptDecision } from './useReoptDecision';

const ACTION_ICONS: Record<SuggestedAction['action'], ReactNode> = {
  swap_driver: <ArrowRightLeftIcon className="size-3.5" aria-hidden />,
  move_earlier: <ArrowUpToLineIcon className="size-3.5" aria-hidden />,
  notify_customer: <MessageSquareTextIcon className="size-3.5" aria-hidden />,
};

/** Order reference shown for a stop (order ref, else customer, else EMPTY). */
function stopRef(item: AtRiskItem): string {
  return item.stop.order_ref ?? item.stop.customer_name ?? EMPTY;
}

export function AtRiskTab({
  query,
  minRisk,
  onMinRiskChange,
  decision,
  onOpenApprovals,
}: {
  query: UseQueryResult<AtRiskItem[]>;
  minRisk: MinRiskParam;
  onMinRiskChange: (v: MinRiskParam) => void;
  decision: ReoptDecision;
  onOpenApprovals: () => void;
}) {
  const i18n = useI18n();
  const { t, tOr } = i18n;
  const f = useFormat();
  const { canEdit } = usePermissions();
  const { isToday } = useDepot();
  const canAct = canEdit('planning');
  const stopAction = useStopAction();
  const [q, setQ] = useState('');
  const [reason, setReason] = useState('');
  const [results, setResults] = useState<ProposalResult[]>([]);
  // The dialog stays mounted after closing so the browser closes it properly (focus returns to the
  // trigger); every opening gets a new key, so the message starts empty.
  const [notify, setNotify] = useState<{ item: AtRiskItem; suggestion: SuggestedAction; key: number } | null>(null);
  const [notifyOpen, setNotifyOpen] = useState(false);

  const items = useMemo(() => query.data ?? [], [query.data]);
  // Keep the selected reason listed even when no item has it any more (after a refetch).
  const reasons = useMemo(() => uniqueValues([...items.map((i) => i.reason_code as string), ...(reason ? [reason] : [])]), [items, reason]);
  const rows = useMemo(
    () => items.filter((i) => (!reason || i.reason_code === reason) && matchesAtRiskQuery(i, q)),
    [items, reason, q],
  );
  const highCount = items.filter((i) => riskLevel(i.risk) === 'high').length;
  const filtered = rows.length !== items.length;

  const busyKey = stopAction.isPending && stopAction.variables ? `${stopAction.variables.stopId}:${stopAction.variables.body.action}` : null;

  const announceNotification = (n: Notification | null, ref: string) => {
    if (!n) {
      toast.success(t('exc.notify.sent', { ref }));
      return;
    }
    const channel = tOr(`enum.notificationChannel.${n.channel}`, n.channel);
    if (n.status === 'failed') toast.warning(t('exc.notify.failed', { ref }), { description: n.error ?? undefined });
    else if (n.status === 'skipped') toast.info(t('exc.notify.skipped', { ref }), { description: n.error ?? undefined });
    else toast.success(t('exc.notify.sent', { ref }), { description: t('exc.notify.sentTo', { channel, to: n.to_masked }) });
  };

  const run = (item: AtRiskItem, s: SuggestedAction, message?: string) => {
    const ref = stopRef(item);
    stopAction.mutate(
      { stopId: item.stop.id, body: stopActionBody(s, message) },
      {
        onSuccess: (res) => {
          if (res.result === 'sent') {
            setNotifyOpen(false);
            announceNotification(res.notification, ref);
            return;
          }
          const ev = res.reopt_event;
          if (!ev) {
            toast.success(t('exc.result.applied', { subject: ref }));
            return;
          }
          // result: applied | proposed (pending approval) | no_change | failed — the toast explains each;
          // only a proposal waiting for approval is kept as a card to decide on.
          const proposed = res.result === 'proposed';
          announceReoptResult(ev, i18n, { subject: ref, onOpenApprovals: proposed ? onOpenApprovals : undefined });
          if (proposed) setResults((prev) => addProposalResult(prev, { event: ev, title: `${ref}: ${s.label}`, subtitle: item.reason }));
        },
      },
    );
  };

  const onSuggestion = (item: AtRiskItem, s: SuggestedAction) => {
    if (s.action === 'notify_customer') {
      setNotify((prev) => ({ item, suggestion: s, key: (prev?.key ?? 0) + 1 }));
      setNotifyOpen(true);
    } else {
      run(item, s);
    }
  };

  const resetFilters = () => {
    setQ('');
    setReason('');
  };

  return (
    <div className="flex flex-col gap-3">
      {results.length > 0 && (
        <section aria-labelledby="exc-risk-results" className="flex flex-col gap-2">
          <h2 id="exc-risk-results" className="text-sm font-semibold text-slate-900">
            {t('exc.risk.resultsTitle')}
          </h2>
          {results.map((r) => (
            <ProposalCard
              key={r.event.id}
              event={r.event}
              title={r.title}
              subtitle={r.subtitle}
              decision={decision}
              onOpenApprovals={onOpenApprovals}
              onDismiss={() => setResults((prev) => prev.filter((x) => x.event.id !== r.event.id))}
            />
          ))}
        </section>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700" aria-hidden>
              {t('exc.risk.minRisk')}
            </span>
            <Segmented<MinRiskParam>
              size="sm"
              label={t('exc.risk.minRisk')}
              value={minRisk}
              onChange={onMinRiskChange}
              options={MIN_RISK_PARAMS.map((p) => ({ value: p, label: t('exc.risk.minRiskOption', { pct: f.percent(Number(p)) }) }))}
            />
          </div>
          <Field label={t('exc.risk.reasonFilter')} className="w-48">
            <Select
              size="sm"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t('exc.risk.allReasons')}
              options={reasons.map((r) => ({ value: r, label: tOr(`enum.atRiskReason.${r}`, r) }))}
            />
          </Field>
          <SearchInput
            size="sm"
            className="w-64"
            value={q}
            onChange={setQ}
            placeholder={t('exc.risk.search')}
            aria-label={t('exc.risk.search')}
            clearLabel={t('common.clear')}
          />
        </div>
        <div className="flex items-center gap-1.5 text-xs text-slate-500">
          {query.dataUpdatedAt > 0 && (
            <span className="num" title={f.timestamp(new Date(query.dataUpdatedAt).toISOString())}>
              {t('common.lastUpdated', { time: f.time(new Date(query.dataUpdatedAt).toISOString()) })}
            </span>
          )}
          <IconButton
            size="sm"
            label={t('exc.risk.refresh')}
            icon={<RefreshCwIcon className={cn('size-4', query.isFetching && 'animate-spin')} aria-hidden />}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          />
        </div>
      </div>

      {!isToday && <Notice tone="neutral">{t('exc.risk.liveOnly')}</Notice>}

      {query.data && items.length > 0 && (
        <p className="num flex flex-wrap items-center gap-x-2 text-xs text-slate-600">
          <span>{t('exc.risk.summary', { count: f.number(items.length), high: f.number(highCount) })}</span>
          {filtered && (
            <>
              <span aria-hidden>·</span>
              <span>{t('exc.risk.filtered', { shown: f.number(rows.length), total: f.number(items.length) })}</span>
              <Button variant="link" size="xs" className="text-xs" onClick={resetFilters}>
                {t('exc.risk.resetFilters')}
              </Button>
            </>
          )}
        </p>
      )}

      {query.isPending ? (
        <div className="rounded-lg border border-slate-200 bg-white">
          <SkeletonBlock lines={6} className="p-4" />
        </div>
      ) : query.isError && !query.data ? (
        <div className="rounded-lg border border-slate-200 bg-white">
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white">
          <EmptyState
            icon={<ShieldCheckIcon className="size-8" aria-hidden />}
            title={t('exc.risk.emptyTitle', { pct: f.percent(Number(minRisk)) })}
            description={t('exc.risk.emptyBody')}
          />
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white">
          <EmptyState
            compact
            title={t('common.emptyFiltered')}
            action={
              <Button size="sm" variant="secondary" onClick={resetFilters}>
                {t('exc.risk.resetFilters')}
              </Button>
            }
          />
        </div>
      ) : (
        <ul aria-label={t('exc.risk.listLabel')} aria-busy={query.isFetching || undefined} className="flex flex-col gap-2">
          {rows.map((item) => (
            <AtRiskRow
              key={item.stop.id}
              item={item}
              canAct={canAct}
              busyKey={busyKey}
              anyBusy={stopAction.isPending}
              onSuggestion={onSuggestion}
            />
          ))}
        </ul>
      )}

      {notify && (
        <NotifyCustomerDialog
          key={notify.key}
          open={notifyOpen}
          item={notify.item}
          pending={stopAction.isPending}
          error={
            stopAction.variables?.stopId === notify.item.stop.id && stopAction.variables.body.action === 'notify_customer' ? stopAction.error : null
          }
          onClose={() => {
            if (!stopAction.isPending) setNotifyOpen(false);
          }}
          onSend={(message) => run(notify.item, notify.suggestion, message)}
        />
      )}
    </div>
  );
}

function AtRiskRow({
  item,
  canAct,
  busyKey,
  anyBusy,
  onSuggestion,
}: {
  item: AtRiskItem;
  canAct: boolean;
  busyKey: string | null;
  anyBusy: boolean;
  onSuggestion: (item: AtRiskItem, s: SuggestedAction) => void;
}) {
  const { t, tOr, locale } = useI18n();
  const f = useFormat();
  const { can } = usePermissions();
  const { today, timezone } = useDepot();
  const s = item.stop;
  const ref = stopRef(item);
  const delay = delayMinutes(item.expected_delay_min);
  const hasRouteChange = item.suggestions.some((x) => isRouteChange(x.action));
  /** Time today, date + time otherwise (deadlines may be on another day). */
  const at = (iso: string | null) => (iso && isoToLocalDate(iso, timezone) === today ? f.time(iso) : f.dateTime(iso));

  const orderLabel =
    s.order_id && can('orders') ? (
      <Link to={`/orders/${encodeURIComponent(s.order_id)}`} className="font-semibold text-blue-700 hover:underline">
        {ref}
      </Link>
    ) : (
      <span className="font-semibold text-slate-900">{ref}</span>
    );

  return (
    <li className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-slate-200 bg-white px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_minmax(0,1.2fr)]">
      {/* stop, reason, driver */}
      <div className="flex min-w-0 gap-3">
        <div className="w-14 shrink-0 pt-0.5">
          <RiskBadge
            risk={item.risk}
            locale={locale}
            labels={{ low: t('common.lowRisk'), medium: t('common.mediumRisk'), high: t('common.highRisk'), none: t('common.noRisk') }}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {orderLabel}
            <span className="num text-xs text-slate-500">{t('exc.risk.stopSeq', { sequence: s.sequence })}</span>
            {s.kind !== 'delivery' && <Badge tone="neutral">{tOr(`enum.stopKind.${s.kind}`, s.kind)}</Badge>}
            <ServiceTypeLabel code={s.service_type} />
            {s.frozen && (
              <Badge tone="info" icon={<SnowflakeIcon className="size-3" aria-hidden />} title={t('ct.stop.frozenHint')}>
                {t('ct.stop.frozen')}
              </Badge>
            )}
            {s.locked && (
              <Badge tone="neutral" icon={<LockIcon className="size-3" aria-hidden />} title={t('ct.stop.lockedHint')}>
                {t('common.locked')}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 truncate text-sm text-slate-800">
            {[s.customer_name, s.area_name].filter(Boolean).join(' · ') || EMPTY}
          </p>
          <p className="truncate text-xs text-slate-500" title={s.address}>
            {s.address || EMPTY}
          </p>
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-800">
            <Badge tone="warning">{tOr(`enum.atRiskReason.${item.reason_code}`, item.reason_code)}</Badge>
            {item.reason && <span className="min-w-0">{item.reason}</span>}
          </p>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-600">
            <TruckIcon className="size-3.5 shrink-0 text-slate-400" aria-hidden />
            <span className="truncate">
              {item.driver_name || EMPTY} · {item.vehicle_plate || EMPTY}
            </span>
          </p>
        </div>
      </div>

      {/* timing */}
      <dl className="grid grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 text-xs">
        <dt className="text-slate-500">{t('common.eta')}</dt>
        <dd className="num text-slate-900">
          {f.time(s.eta)}
          {(s.eta_p10 || s.eta_p90) && <span className="ml-1 text-slate-500">({f.timeRange(s.eta_p10, s.eta_p90)})</span>}
        </dd>
        <dt className="text-slate-500">{t('common.deadline')}</dt>
        <dd className="num text-slate-900">{at(s.deadline)}</dd>
        {(s.window_start || s.window_end) && (
          <>
            <dt className="text-slate-500">{t('common.window')}</dt>
            <dd className="num text-slate-900">{f.timeRange(s.window_start, s.window_end)}</dd>
          </>
        )}
        <dt className="text-slate-500">{t('exc.risk.expectedDelay')}</dt>
        <dd className={cn('num', delay.minutes > 0 || delay.under ? 'font-semibold text-red-700' : 'text-slate-900')}>
          {delay.under
            ? t('exc.risk.delayUnderMinute')
            : delay.minutes > 0
              ? t('exc.risk.delayValue', { min: f.number(delay.minutes) })
              : t('exc.risk.noDelay')}
        </dd>
      </dl>

      {/* suggested actions */}
      <div className="min-w-0 md:col-span-2 lg:col-span-1">
        <p className="mb-1.5 text-xs font-medium text-slate-500">{t('exc.risk.suggestions')}</p>
        {item.suggestions.length === 0 ? (
          <p className="text-xs text-slate-600">{t('exc.risk.noSuggestions')}</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {item.suggestions.map((sg, i) => {
              const key = `${s.id}:${sg.action}`;
              const blocked = s.frozen && isRouteChange(sg.action);
              const meta = [
                sg.expected_risk_after !== null ? t('exc.risk.riskAfter', { pct: f.percent(sg.expected_risk_after) }) : null,
                sg.cost_delta !== null && sg.action !== 'notify_customer' ? t('exc.risk.costDelta', { amount: f.moneyDelta(sg.cost_delta) }) : null,
              ].filter((x): x is string => !!x);
              return (
                <li key={`${sg.action}-${i}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {canAct ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={ACTION_ICONS[sg.action]}
                      loading={busyKey === key}
                      disabled={anyBusy || blocked}
                      aria-label={t('exc.risk.actionAria', { label: sg.label, ref })}
                      title={blocked ? t('exc.risk.frozenBlocked') : tOr(`enum.suggestedAction.${sg.action}`, sg.action)}
                      onClick={() => onSuggestion(item, sg)}
                    >
                      {sg.label}
                    </Button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-sm text-slate-800">
                      {ACTION_ICONS[sg.action]}
                      {sg.label}
                    </span>
                  )}
                  {meta.length > 0 && <span className="num text-xs text-slate-600">{meta.join(' · ')}</span>}
                </li>
              );
            })}
          </ul>
        )}
        {s.frozen && hasRouteChange && canAct && <p className="mt-1.5 text-xs text-slate-600">{t('exc.risk.frozenBlocked')}</p>}
      </div>
    </li>
  );
}
