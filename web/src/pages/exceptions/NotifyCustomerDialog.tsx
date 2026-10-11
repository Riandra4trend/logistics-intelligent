// "Kabari pelanggan" for an at-risk stop: optional custom message; empty sends the server's
// "ETA changed" template with the latest ETA window (POST /route-stops/{id}/actions, notify_customer).
import { useState } from 'react';
import { SendIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import type { AtRiskItem } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Textarea } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';

/** Server limit for `message` (StopActionIn.message max_length). */
const MAX_MESSAGE = 600;

export function NotifyCustomerDialog({
  open,
  item,
  pending,
  error,
  onClose,
  onSend,
}: {
  open: boolean;
  item: AtRiskItem;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSend: (message: string) => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const [message, setMessage] = useState('');
  const s = item.stop;
  const ref = s.order_ref ?? s.customer_name ?? EMPTY;
  const fieldError = isApiRequestError(error) ? (error.fieldErrors.message ?? null) : null;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!pending}
      size="md"
      title={t('exc.notify.title', { ref })}
      description={t('exc.notify.description')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon={<SendIcon className="size-3.5" aria-hidden />} loading={pending} onClick={() => onSend(message)}>
            {message.trim() ? t('exc.notify.sendCustom') : t('exc.notify.sendTemplate')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-md bg-slate-50 px-3 py-2 text-xs">
          <dt className="text-slate-500">{t('ct.stop.customer')}</dt>
          <dd className="text-slate-900">{s.customer_name ?? EMPTY}</dd>
          <dt className="text-slate-500">{t('common.eta')}</dt>
          <dd className="num text-slate-900">
            {f.time(s.eta)}
            {(s.eta_p10 || s.eta_p90) && <span className="ml-1 text-slate-500">({f.timeRange(s.eta_p10, s.eta_p90)})</span>}
          </dd>
          <dt className="text-slate-500">{t('common.reason')}</dt>
          <dd className="text-slate-900">{item.reason || EMPTY}</dd>
        </dl>
        <Field label={t('exc.notify.message')} optionalLabel={t('common.optional')} hint={t('exc.notify.messageHint')} error={fieldError}>
          <Textarea
            rows={4}
            maxLength={MAX_MESSAGE}
            value={message}
            disabled={pending}
            placeholder={t('exc.notify.placeholder')}
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>
        <p className="num -mt-2 text-right text-xs text-slate-500">
          {f.number(message.length)}/{f.number(MAX_MESSAGE)}
        </p>
      </div>
    </Dialog>
  );
}
