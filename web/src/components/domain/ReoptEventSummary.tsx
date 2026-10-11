// Re-optimization proposal (ReoptEvent, LG-FR-30..35): trigger, explanation, before→after metrics and
// the StopChange table. Approve / reject buttons are supplied by the caller via `actions`.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightIcon, TimerIcon } from 'lucide-react';
import type { ReoptEvent } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { useNow } from '@/lib/hooks';
import { EMPTY } from '@/lib/format';
import { BeforeAfter } from '@/components/ui/metrics';
import { Badge, SourceBadge } from '@/components/ui/Badge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ReoptStatusBadge } from './statusBadges';

type Change = ReoptEvent['changes'][number];

export function ReoptEventSummary({
  event,
  actions,
  showChanges = true,
  compact = false,
}: {
  event: ReoptEvent;
  actions?: ReactNode;
  showChanges?: boolean;
  compact?: boolean;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const now = useNow(15_000);
  const expiresInS = event.expires_at && event.status === 'pending_approval' ? Math.round((Date.parse(event.expires_at) - now) / 1000) : null;

  const columns: Column<Change>[] = [
    { key: 'change', header: t('common.change'), cell: (c) => tOr(`enum.stopChange.${c.change}`, c.change) },
    {
      key: 'order',
      header: t('common.orders'),
      cell: (c) => (c.order_id ? <Link className="font-medium text-blue-700 hover:underline" to={`/orders/${c.order_id}`}>{c.order_ref ?? c.order_id}</Link> : c.order_ref ?? EMPTY),
    },
    {
      key: 'driver',
      header: t('common.driver'),
      cell: (c) => (
        <span className="inline-flex items-center gap-1 whitespace-nowrap">
          <span className="text-slate-600">{c.from_driver_name ?? EMPTY}</span>
          <ArrowRightIcon className="size-3 text-slate-500" aria-hidden />
          <span className="font-medium">{c.to_driver_name ?? EMPTY}</span>
        </span>
      ),
    },
    {
      key: 'seq',
      header: t('common.sequence'),
      align: 'right',
      cell: (c) => `${c.from_sequence ?? EMPTY} → ${c.to_sequence ?? EMPTY}`,
    },
    {
      key: 'eta',
      header: t('common.eta'),
      align: 'right',
      cell: (c) => `${f.time(c.eta_before)} → ${f.time(c.eta_after)}`,
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <ReoptStatusBadge status={event.status} />
        <Badge tone="neutral">{tOr(`enum.reoptTrigger.${event.trigger}`, event.trigger)}</Badge>
        {event.trigger_ref && <span className="text-xs text-slate-500">{event.trigger_ref}</span>}
        <span className="num text-xs text-slate-500">{t('common.stopsTouched', { count: event.touched_stops })}</span>
        {event.requires_approval && <Badge tone="warning">{t('common.requiresApproval')}</Badge>}
        {expiresInS !== null && (
          <span className={`inline-flex items-center gap-1 text-xs ${expiresInS < 180 ? 'text-red-700' : 'text-slate-600'}`}>
            <TimerIcon className="size-3.5" aria-hidden />
            {expiresInS > 0 ? t('common.expiresIn', { time: f.age(expiresInS) }) : t('enum.reoptStatus.expired')}
          </span>
        )}
        <span className="num ml-auto text-xs text-slate-500" title={t('common.computeTime', { ms: event.compute_ms })}>
          {f.dateTime(event.created_at)}
        </span>
      </div>

      {event.explanation && (
        <div className="flex items-start gap-2 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-800">
          <p className="min-w-0 flex-1">{event.explanation}</p>
          <SourceBadge
            source={event.explanation_source}
            label={event.explanation_source ? t(`enum.explanationSource.${event.explanation_source}`) : ''}
          />
        </div>
      )}

      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <div className="rounded-md border border-slate-200 px-3 py-2">
          <dt className="text-xs text-slate-500">{t('common.cost')}</dt>
          <dd className="text-sm">
            <BeforeAfter before={event.cost_before} after={event.cost_after} format={f.money} />
          </dd>
        </div>
        <div className="rounded-md border border-slate-200 px-3 py-2">
          <dt className="text-xs text-slate-500">{t('common.distance')}</dt>
          <dd className="text-sm">
            <BeforeAfter before={event.distance_before_m} after={event.distance_after_m} format={f.distance} />
          </dd>
        </div>
        <div className="rounded-md border border-slate-200 px-3 py-2">
          <dt className="text-xs text-slate-500">{t('common.late')}</dt>
          <dd className="text-sm">
            <BeforeAfter before={event.late_before} after={event.late_after} format={(v) => f.number(v)} />
          </dd>
        </div>
      </dl>

      {event.unassigned_order_ids.length > 0 && (
        <p className="text-xs text-amber-800">{t('common.unplacedOrders', { count: event.unassigned_order_ids.length })}</p>
      )}

      {showChanges && event.changes.length > 0 && (
        <DataTable
          columns={columns}
          rows={event.changes}
          rowKey={(c) => `${c.route_stop_id ?? c.order_id ?? ''}-${c.change}-${c.to_route_id ?? ''}`}
          dense
          className={compact ? 'max-h-64' : 'max-h-96'}
        />
      )}

      {(event.decided_by || event.decision_note) && (
        <p className="text-xs text-slate-600">
          {[event.decided_by, event.decided_at ? f.dateTime(event.decided_at) : null, event.decision_note].filter(Boolean).join(' · ')}
        </p>
      )}

      {actions && <div className="flex flex-wrap justify-end gap-2">{actions}</div>}
    </div>
  );
}
