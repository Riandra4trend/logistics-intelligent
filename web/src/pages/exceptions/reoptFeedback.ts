// Toast for a ReoptEvent returned by an exception action (at-risk suggestion, driver unavailable,
// vehicle breakdown). Pending proposals are also shown as a card by the caller.
import type { ReoptEvent } from '@/api/types';
import { toast } from '@/components/ui/toast';
import type { TFunction, TParams } from '@/i18n/core';

type TOr = (key: string, fallback: string, params?: TParams) => string;

export function announceReoptResult(
  ev: ReoptEvent,
  { t, tOr }: { t: TFunction; tOr: TOr },
  { subject, onOpenApprovals }: { subject: string; onOpenApprovals?: () => void },
): void {
  switch (ev.status) {
    case 'pending_approval':
      toast.info(t('exc.result.pending', { subject }), {
        description: t('exc.result.pendingHint', { count: ev.touched_stops }),
        action: onOpenApprovals ? { label: t('exc.proposal.openApprovals'), onClick: onOpenApprovals } : undefined,
      });
      return;
    case 'auto_applied':
    case 'approved':
      toast.success(t('exc.result.applied', { subject }), { description: ev.explanation ?? undefined });
      return;
    case 'no_change':
      toast.info(t('exc.result.noChange', { subject }));
      return;
    case 'failed':
      toast.warning(t('exc.result.failed', { subject }), {
        description: ev.unassigned_order_ids.length > 0 ? t('common.unplacedOrders', { count: ev.unassigned_order_ids.length }) : undefined,
      });
      return;
    default:
      toast.info(t('exc.result.status', { subject, status: tOr(`enum.reoptStatus.${ev.status}`, ev.status) }));
  }
}
