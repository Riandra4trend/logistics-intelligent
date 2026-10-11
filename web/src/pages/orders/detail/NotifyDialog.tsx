// Message the customer (POST /orders/{id}/notify): the latest ETA window, or a free-text message.
import { useId, useState, type FormEvent } from 'react';
import type { Order } from '@/api/types';
import type { NotifyRequest } from '@/api/payloads';
import { useNotifyOrder } from '@/api/hooks/orders';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Field, Segmented, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { canNotifyEta } from '../shared/orderUtils';
import { NOTIFY_MESSAGE_MAX, toastNotificationResult } from '../shared/notify';

type Template = NotifyRequest['template'];

export function NotifyDialog({ order, f, onClose }: { order: Order; f: Formatters; onClose: () => void }) {
  const { t } = useI18n();
  const formId = useId();
  const notify = useNotifyOrder();
  const etaPossible = canNotifyEta(order);
  const [template, setTemplate] = useState<Template>(etaPossible ? 'eta_changed' : 'custom');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pending = notify.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pending) return;
    let body: NotifyRequest;
    if (template === 'custom') {
      const text = message.trim();
      if (!text) {
        setError(t('orders.notify.messageRequired'));
        return;
      }
      if (text.length > NOTIFY_MESSAGE_MAX) {
        setError(t('orders.v.maxChars', { max: NOTIFY_MESSAGE_MAX }));
        return;
      }
      body = { template: 'custom', message: text };
    } else {
      body = { template: 'eta_changed' };
    }
    setError(null);
    notify.mutate(
      { id: order.id, body },
      {
        onSuccess: (n) => {
          toastNotificationResult(n, t);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!pending}
      size="md"
      title={t('orders.notify.title', { ref: order.external_ref })}
      description={t('orders.notify.description', { name: order.customer_name, phone: order.customer_phone })}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={pending}>
            {t('orders.notify.send')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-3">
        {etaPossible ? (
          <Segmented<Template>
            label={t('orders.notify.template')}
            value={template}
            onChange={(v) => {
              setTemplate(v);
              setError(null);
            }}
            options={[
              { value: 'eta_changed', label: t('orders.notify.etaChanged') },
              { value: 'custom', label: t('orders.notify.custom') },
            ]}
          />
        ) : (
          <Notice tone="neutral">{t('orders.notify.etaUnavailable')}</Notice>
        )}
        {template === 'eta_changed' && order.eta ? (
          <p className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
            {t('orders.notify.etaPreview', { window: f.timeRange(order.eta.window_start, order.eta.window_end) })}
          </p>
        ) : (
          <Field
            label={t('orders.notify.message')}
            required
            error={error}
            hint={t('common.characters', { count: `${message.trim().length}/${NOTIFY_MESSAGE_MAX}` })}
          >
            <Textarea
              rows={4}
              autoFocus
              maxLength={NOTIFY_MESSAGE_MAX}
              value={message}
              disabled={pending}
              placeholder={t('orders.notify.messagePlaceholder')}
              onChange={(e) => {
                setMessage(e.target.value);
                setError(null);
              }}
            />
          </Field>
        )}
      </form>
    </Dialog>
  );
}
