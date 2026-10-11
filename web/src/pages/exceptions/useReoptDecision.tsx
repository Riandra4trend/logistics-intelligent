// Approve / reject a re-optimization proposal with an optional note (confirm dialog) and toasts.
// Call it once per tab (not per card): the card may unmount when the list refreshes, and the
// mutation callbacks only fire while the calling component is mounted.
import { CheckIcon, XIcon } from 'lucide-react';
import { useApproveReopt, useRejectReopt } from '@/api/hooks/reopt';
import type { ReoptEvent } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { useNow } from '@/lib/hooks';

export function useReoptDecision() {
  const { t, tOr } = useI18n();
  const confirm = useConfirm();
  const approve = useApproveReopt();
  const reject = useRejectReopt();

  const onApprove = async (ev: ReoptEvent) => {
    const r = await confirm({
      title: t('exc.decision.approveTitle'),
      message: t('exc.decision.approveMessage', { count: ev.touched_stops }),
      confirmLabel: t('exc.decision.approveConfirm'),
      input: { label: t('exc.decision.noteLabel'), placeholder: t('common.notePlaceholder') },
    });
    if (!r) return;
    approve.mutate(
      { id: ev.id, body: r.value ? { note: r.value } : {} },
      {
        onSuccess: (res) => {
          if (res.status === 'approved') toast.success(t('exc.decision.approved'), { description: res.explanation ?? undefined });
          else toast.warning(t('exc.decision.notApplied', { status: tOr(`enum.reoptStatus.${res.status}`, res.status) }));
        },
      },
    );
  };

  const onReject = async (ev: ReoptEvent) => {
    const r = await confirm({
      title: t('exc.decision.rejectTitle'),
      message: t('exc.decision.rejectMessage'),
      confirmLabel: t('exc.decision.rejectConfirm'),
      tone: 'danger',
      input: { label: t('exc.decision.noteLabel'), placeholder: t('common.notePlaceholder') },
    });
    if (!r) return;
    reject.mutate({ id: ev.id, body: r.value ? { note: r.value } : {} }, { onSuccess: () => toast.success(t('exc.decision.rejected')) });
  };

  const pendingId = approve.isPending ? (approve.variables?.id ?? null) : reject.isPending ? (reject.variables?.id ?? null) : null;
  const pendingAction: 'approve' | 'reject' | null = approve.isPending ? 'approve' : reject.isPending ? 'reject' : null;

  return { onApprove, onReject, pendingId, pendingAction };
}

export type ReoptDecision = ReturnType<typeof useReoptDecision>;

/** Approve / reject buttons for a pending proposal (hidden for read-only roles and decided events). */
export function DecisionButtons({ event, decision }: { event: ReoptEvent; decision: ReoptDecision }) {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const now = useNow(5000);
  if (!canEdit('planning') || event.status !== 'pending_approval') return null;
  const expired = !!event.expires_at && Date.parse(event.expires_at) <= now;
  const busy = decision.pendingId === event.id;
  const anyBusy = decision.pendingId !== null;
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        icon={<XIcon className="size-3.5" aria-hidden />}
        loading={busy && decision.pendingAction === 'reject'}
        disabled={expired || anyBusy}
        title={expired ? t('exc.decision.expiredHint') : undefined}
        onClick={() => void decision.onReject(event)}
      >
        {t('exc.decision.reject')}
      </Button>
      <Button
        size="sm"
        variant="primary"
        icon={<CheckIcon className="size-3.5" aria-hidden />}
        loading={busy && decision.pendingAction === 'approve'}
        disabled={expired || anyBusy}
        title={expired ? t('exc.decision.expiredHint') : undefined}
        onClick={() => void decision.onApprove(event)}
      >
        {t('exc.decision.approve')}
      </Button>
    </>
  );
}
