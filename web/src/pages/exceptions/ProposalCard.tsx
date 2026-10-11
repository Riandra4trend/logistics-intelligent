// A re-optimization result (ReoptEvent) returned by an action, kept live through the detail cache
// (seeded by the mutation, updated by WS reopt.updated), with approve / reject and a link to approvals.
import { ListChecksIcon, XIcon } from 'lucide-react';
import { useReoptEvent } from '@/api/hooks/reopt';
import type { ReoptEvent } from '@/api/types';
import { ReoptEventSummary } from '@/components/domain/ReoptEventSummary';
import { Button, IconButton } from '@/components/ui/Button';
import { Card } from '@/components/ui/layout';
import { useI18n } from '@/i18n/I18nProvider';
import { isPendingEvent } from './excUtils';
import { DecisionButtons, type ReoptDecision } from './useReoptDecision';

export function ProposalCard({
  event: initial,
  title,
  subtitle,
  decision,
  onDismiss,
  onOpenApprovals,
}: {
  event: ReoptEvent;
  title: string;
  subtitle?: string;
  decision: ReoptDecision;
  onDismiss: () => void;
  onOpenApprovals?: () => void;
}) {
  const { t } = useI18n();
  const live = useReoptEvent(initial.id);
  const event = live.data ?? initial;
  const pending = isPendingEvent(event);
  return (
    <Card
      title={title}
      subtitle={subtitle}
      actions={
        <IconButton size="sm" label={t('exc.proposal.dismiss')} icon={<XIcon className="size-4" aria-hidden />} onClick={onDismiss} />
      }
    >
      <ReoptEventSummary
        event={event}
        compact
        actions={
          pending ? (
            <>
              {onOpenApprovals && (
                <Button size="sm" variant="ghost" icon={<ListChecksIcon className="size-3.5" aria-hidden />} onClick={onOpenApprovals}>
                  {t('exc.proposal.openApprovals')}
                </Button>
              )}
              <DecisionButtons event={event} decision={decision} />
            </>
          ) : undefined
        }
      />
    </Card>
  );
}
