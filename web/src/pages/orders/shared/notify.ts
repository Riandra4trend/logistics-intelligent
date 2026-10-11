// POST /orders/{id}/notify returns the Notification it created. A 2xx does not mean the customer got
// the message: `status` may be skipped (e.g. no consent / channel off) or failed (provider error).
import type { Notification } from '@/api/types';
import type { TFunction } from '@/i18n/core';
import { toast } from '@/components/ui/toast';

export const NOTIFY_MESSAGE_MAX = 600;

export function toastNotificationResult(n: Notification, t: TFunction): void {
  const to = n.to_masked || undefined;
  switch (n.status) {
    case 'sent':
      toast.success(t('orders.notify.sent'), { description: to });
      return;
    case 'queued':
      toast.success(t('orders.notify.queued'), { description: to });
      return;
    case 'skipped':
      toast.warning(t('orders.notify.skipped'), { description: n.error ?? undefined });
      return;
    case 'failed':
    default:
      toast.error(t('orders.notify.failed'), { description: n.error ?? undefined });
  }
}
