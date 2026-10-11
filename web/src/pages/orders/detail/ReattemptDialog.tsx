// Re-attempt a failed delivery (POST /orders/{id}/reattempt): failed → pending, optional target date.
import { useId, useState, type FormEvent } from 'react';
import type { OrderDetail } from '@/api/types';
import { useReattemptOrder } from '@/api/hooks/orders';
import { isApiRequestError } from '@/api/client';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/form';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { todayInTz } from '@/lib/time';
import { isLocalDate } from '../shared/orderUtils';

export function ReattemptDialog({ order, timezone, onClose }: { order: OrderDetail; timezone: string; onClose: () => void }) {
  const { t, tOr } = useI18n();
  const formId = useId();
  const reattempt = useReattemptOrder();
  const [date, setDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const today = todayInTz(timezone);
  const pending = reattempt.isPending;
  const reason = order.failure_reason ? tOr(`enum.failureReason.${order.failure_reason}`, order.failure_reason) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (date && !isLocalDate(date)) {
      setError(t('orders.v.date'));
      return;
    }
    if (date && date < today) {
      setError(t('orders.reattempt.datePast'));
      return;
    }
    setError(null);
    reattempt.mutate(
      { id: order.id, body: date ? { date } : {} },
      {
        onSuccess: () => {
          toast.success(t('orders.reattempt.done', { ref: order.external_ref }));
          onClose();
        },
        onError: (err) => {
          if (isApiRequestError(err) && err.fieldErrors.date) setError(err.fieldErrors.date);
        },
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!pending}
      size="sm"
      title={t('orders.reattempt.title', { ref: order.external_ref })}
      description={t('orders.reattempt.description')}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={pending}>
            {t('orders.reattempt.submit')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-3">
        {reason && <p className="text-sm text-slate-700">{t('orders.reattempt.lastFailure', { reason })}</p>}
        <Field label={t('orders.reattempt.date')} optionalLabel={t('common.optional')} error={error} hint={t('orders.reattempt.dateHint')}>
          <Input
            type="date"
            min={today}
            value={date}
            disabled={pending}
            onChange={(e) => {
              setDate(e.target.value);
              setError(null);
            }}
          />
        </Field>
      </form>
    </Dialog>
  );
}
