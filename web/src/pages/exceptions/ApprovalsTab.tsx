// (b) Re-optimization approvals (LG-FR-32/33/35): pending ReoptEvents with approve / reject, the
// change-control rule, and the day's history of automatic and decided changes.
import { useId, useMemo, useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { ChevronRightIcon, ClipboardCheckIcon, HistoryIcon, InfoIcon } from 'lucide-react';
import { useReoptEvents } from '@/api/hooks/reopt';
import type { ReoptEvent } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { ReoptEventSummary } from '@/components/domain/ReoptEventSummary';
import { ReoptStatusBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { AUTO_APPLY_MAX_STOPS, FREEZE_MINUTES, historyEvents, PROPOSAL_TTL_MINUTES } from './excUtils';
import { DecisionButtons, type ReoptDecision } from './useReoptDecision';

const HISTORY_PAGE = 20;

export function ApprovalsTab({
  pendingQuery,
  pending,
  decision,
}: {
  pendingQuery: UseQueryResult<ReoptEvent[]>;
  /** Pending proposals (already filtered and sorted by urgency). */
  pending: ReoptEvent[];
  decision: ReoptDecision;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const { depotId, date } = useDepot();
  const history = useReoptEvents({ depot_id: depotId ?? undefined, date });
  const past = useMemo(() => historyEvents(history.data), [history.data]);

  return (
    <div className="flex flex-col gap-4">
      <ChangeControlNotice />

      <section aria-labelledby="exc-pending-title" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="exc-pending-title" className="text-sm font-semibold text-slate-900">
            {t('exc.approvals.pendingTitle')}
            {pendingQuery.data && <span className="num ml-2 font-normal text-slate-500">{f.number(pending.length)}</span>}
          </h2>
          {!canEdit('planning') && <span className="text-xs text-slate-500">{t('exc.approvals.readOnly')}</span>}
        </div>
        {pendingQuery.isPending ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <SkeletonBlock lines={5} className="p-4" />
          </div>
        ) : pendingQuery.isError && !pendingQuery.data ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <ErrorState error={pendingQuery.error} onRetry={() => void pendingQuery.refetch()} />
          </div>
        ) : pending.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <EmptyState
              compact
              icon={<ClipboardCheckIcon className="size-6" aria-hidden />}
              title={t('exc.approvals.emptyTitle')}
              description={t('exc.approvals.emptyBody')}
            />
          </div>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={t('exc.approvals.pendingTitle')}>
            {pending.map((ev) => (
              <li key={ev.id}>
                <Card>
                  <ReoptEventSummary event={ev} actions={canEdit('planning') ? <DecisionButtons event={ev} decision={decision} /> : undefined} />
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="exc-history-title" className="flex flex-col gap-2">
        <h2 id="exc-history-title" className="text-sm font-semibold text-slate-900">
          {t('exc.approvals.historyTitle', { date: f.date(date) })}
          {history.data && <span className="num ml-2 font-normal text-slate-500">{f.number(past.length)}</span>}
        </h2>
        {history.isPending ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <SkeletonBlock lines={4} className="p-4" />
          </div>
        ) : history.isError && !history.data ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <ErrorState compact error={history.error} onRetry={() => void history.refetch()} />
          </div>
        ) : past.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <EmptyState
              compact
              icon={<HistoryIcon className="size-6" aria-hidden />}
              title={t('exc.approvals.historyEmpty', { date: f.date(date) })}
              description={t('exc.approvals.historyEmptyBody')}
            />
          </div>
        ) : (
          <HistoryList events={past} />
        )}
      </section>
    </div>
  );
}

function ChangeControlNotice() {
  const { t } = useI18n();
  return (
    <Notice tone="info" icon={<InfoIcon className="size-4" aria-hidden />} title={t('exc.rule.title')}>
      <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
        <li>{t('exc.rule.auto', { max: AUTO_APPLY_MAX_STOPS })}</li>
        <li>{t('exc.rule.approval', { max: AUTO_APPLY_MAX_STOPS })}</li>
        <li>{t('exc.rule.frozen', { minutes: FREEZE_MINUTES })}</li>
        <li>{t('exc.rule.expiry', { minutes: PROPOSAL_TTL_MINUTES })}</li>
      </ul>
    </Notice>
  );
}

function HistoryList({ events }: { events: ReoptEvent[] }) {
  const { t } = useI18n();
  const f = useFormat();
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(() => new Set());
  const shown = events.slice(0, limit);
  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <ul className="divide-y divide-slate-100" aria-label={t('exc.approvals.historyLabel')}>
        {shown.map((ev) => (
          <HistoryRow key={ev.id} event={ev} open={openIds.has(ev.id)} onToggle={() => toggle(ev.id)} />
        ))}
      </ul>
      {events.length > limit && (
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/60 px-3 py-1.5 text-xs text-slate-600">
          <span className="num">{t('exc.approvals.historyShown', { shown: f.number(shown.length), total: f.number(events.length) })}</span>
          <Button size="xs" variant="secondary" onClick={() => setLimit((l) => l + HISTORY_PAGE)}>
            {t('common.showMore')}
          </Button>
        </div>
      )}
    </div>
  );
}

function HistoryRow({ event: ev, open, onToggle }: { event: ReoptEvent; open: boolean; onToggle: () => void }) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const bodyId = useId();
  const costDelta = ev.cost_after - ev.cost_before;
  const lateDelta = ev.late_after - ev.late_before;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-sm transition-colors hover:bg-slate-50"
      >
        <ChevronRightIcon className={cn('size-4 shrink-0 text-slate-500 transition-transform', open && 'rotate-90')} aria-hidden />
        <span className="num w-12 shrink-0 text-xs text-slate-500" title={f.timestamp(ev.created_at)}>
          {f.time(ev.created_at)}
        </span>
        <ReoptStatusBadge status={ev.status} />
        <Badge tone="neutral">{tOr(`enum.reoptTrigger.${ev.trigger}`, ev.trigger)}</Badge>
        {ev.trigger_ref && <span className="max-w-[12rem] truncate text-xs text-slate-600">{ev.trigger_ref}</span>}
        <span className="num text-xs text-slate-600">{t('common.stopsTouched', { count: ev.touched_stops })}</span>
        <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          <span className={cn('num', costDelta > 0 ? 'text-red-700' : costDelta < 0 ? 'text-green-700' : 'text-slate-600')}>
            {t('exc.approvals.costDelta', { amount: f.moneyDelta(costDelta) })}
          </span>
          <span className={cn('num', lateDelta > 0 ? 'text-red-700' : lateDelta < 0 ? 'text-green-700' : 'text-slate-600')}>
            {t('exc.approvals.lateChange', { before: f.number(ev.late_before), after: f.number(ev.late_after) })}
          </span>
          {ev.decided_by && <span className="max-w-[14rem] truncate text-slate-500">{t('exc.approvals.decidedBy', { name: ev.decided_by })}</span>}
        </span>
      </button>
      {open && (
        <div id={bodyId} className="border-t border-slate-100 bg-slate-50/50 px-4 py-3">
          <ReoptEventSummary event={ev} compact />
        </div>
      )}
    </li>
  );
}
