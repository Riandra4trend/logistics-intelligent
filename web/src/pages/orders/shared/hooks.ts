// Small React hooks shared by the orders, CS and order-detail pages.
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { usePermissions } from '@/auth/usePermissions';
import { toast } from '@/components/ui/toast';
import { isValidTimeZone } from '@/lib/time';

/**
 * Time zone of the depot an order belongs to. An order opened from a link (or found by the CS lookup)
 * may belong to another depot than the one selected in the top bar.
 */
export function useDepotTimezone(depotId: string | null | undefined): string {
  const { depots, timezone } = useDepot();
  const depot = depotId ? depots.find((d) => d.id === depotId) : undefined;
  return depot && isValidTimeZone(depot.timezone) ? depot.timezone : timezone;
}

/** Labels for <RiskBadge> (tooltip text per risk level). */
export function useRiskLabels() {
  const { t } = useI18n();
  return useMemo(
    () => ({ low: t('common.lowRisk'), medium: t('common.mediumRisk'), high: t('common.highRisk'), none: t('common.noRisk') }),
    [t],
  );
}

/**
 * A mutation that returned a non-null `reopt_event_id` changed a live route (LG-FR-30/31).
 * Tell the user and link the approvals queue for roles that may open it.
 */
export function useReoptNotice() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const canPlan = can('planning');
  return (reoptEventId: string | null | undefined, message: string) => {
    if (!reoptEventId) return;
    toast.info(message, {
      description: t('orders.reopt.description'),
      action: canPlan ? { label: t('orders.reopt.view'), onClick: () => navigate('/exceptions?tab=approvals') } : undefined,
      duration: 10_000,
    });
  };
}
