// Test order creator (POST /network/qc/orders, allocated in ≤ 2 s): shows the allocation decision.
import { useState, type FormEvent } from 'react';
import { ExternalLinkIcon, SendIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useCreateQcOrder } from '@/api/hooks/networkQc';
import type { QcOrderCreate } from '@/api/payloads';
import type { ID, LatLng, QcOrder } from '@/api/types';
import { QcOrderStatusBadge } from '@/components/domain/statusBadges';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select } from '@/components/ui/form';
import { Card, DescriptionList } from '@/components/ui/layout';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { SiteLabel, type SiteIndex, type SkuIndex } from '../sites';
import { AllocationDetails, OrderItems } from './AllocationDetails';
import { ItemRowsEditor, validItems, type ItemRow } from './ItemRowsEditor';
import { newTestRef, useReasonLabel } from './qcShared';

type Policy = NonNullable<QcOrderCreate['missing_item_policy']>;
const POLICIES: Policy[] = ['substitute', 'split', 'reject'];

export function TestOrderForm({
  point,
  items,
  onItemsChange,
  skus,
  index,
  formatFor,
  onOpenOrder,
  onCreated,
}: {
  point: LatLng | null;
  items: ItemRow[];
  onItemsChange: (rows: ItemRow[]) => void;
  skus: SkuIndex;
  index: SiteIndex;
  formatFor: (siteId: ID | null | undefined) => Formatters;
  onOpenOrder: (o: QcOrder) => void;
  /** Called with the allocated (or rejected) order, e.g. to mark it on the map. */
  onCreated?: (o: QcOrder) => void;
}) {
  const { t, tOr } = useI18n();
  const reasonLabel = useReasonLabel();
  const create = useCreateQcOrder();
  const [ref, setRef] = useState(newTestRef);
  const [policy, setPolicy] = useState<Policy>('substitute');
  const [touched, setTouched] = useState(false);
  const [created, setCreated] = useState<QcOrder | null>(null);
  const server = isApiRequestError(create.error) ? create.error.fieldErrors : {};
  const lines = validItems(items);

  const refError = touched && !ref.trim() ? t('common.required') : (server.external_ref ?? null);
  const locationError =
    touched && !point ? t('netops.qc.pickPointFirst') : (server.location ?? server['location.lat'] ?? server['location.lng'] ?? null);
  const itemsError = touched && lines.length === 0 ? t('netops.qc.itemsRequired') : (server.items ?? null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!point || !ref.trim() || lines.length === 0) return;
    create.mutate(
      { external_ref: ref.trim(), location: point, items: lines, missing_item_policy: policy },
      {
        onSuccess: (o) => {
          setCreated(o);
          onCreated?.(o);
          setTouched(false);
          setRef(newTestRef());
          toast.success(t('netops.qc.testOrderCreated', { ref: o.external_ref, status: tOr(`enum.qcOrderStatus.${o.status}`, o.status) }));
        },
      },
    );
  };

  const f = formatFor(created?.dark_store_id);

  return (
    <Card title={t('netops.qc.testOrderTitle')} subtitle={t('netops.qc.testOrderSubtitle')}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label={t('netops.qc.externalRef')} required error={refError}>
          <Input value={ref} onChange={(e) => setRef(e.target.value)} disabled={create.isPending} className="font-mono" />
        </Field>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700">{t('netops.qc.deliveryPoint')}</span>
          <p className="num text-sm text-slate-800">
            {point ? `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}` : <span className="text-slate-500">{t('netops.qc.noPointYet')}</span>}
          </p>
          {locationError && (
            <p role="alert" className="text-xs text-red-700">
              {locationError}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700">{t('netops.qc.items')}</span>
          <ItemRowsEditor rows={items} onChange={onItemsChange} skus={skus} disabled={create.isPending} errors={server} />
          {itemsError && (
            <p role="alert" className="text-xs text-red-700">
              {itemsError}
            </p>
          )}
        </div>
        <Field label={t('netops.qc.missingPolicy')} hint={t(`netops.qc.policyHint.${policy}`)}>
          <Select
            value={policy}
            onChange={(e) => setPolicy(POLICIES.find((p) => p === e.target.value) ?? 'substitute')}
            disabled={create.isPending}
            options={POLICIES.map((p) => ({ value: p, label: t(`netops.qc.policy.${p}`) }))}
          />
        </Field>
        <div>
          <Button type="submit" variant="primary" icon={<SendIcon className="size-4" aria-hidden />} loading={create.isPending}>
            {t('netops.qc.createTestOrder')}
          </Button>
        </div>
      </form>

      {created && (
        <section className="mt-4 flex flex-col gap-3 border-t border-slate-100 pt-4" aria-labelledby="qc-test-result" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="qc-test-result" className="text-sm font-semibold text-slate-900">
              {t('netops.qc.testOrderResult', { ref: created.external_ref })}
            </h3>
            <Button size="sm" variant="secondary" icon={<ExternalLinkIcon className="size-3.5" aria-hidden />} onClick={() => onOpenOrder(created)}>
              {t('netops.qc.openDetails')}
            </Button>
          </div>
          <DescriptionList
            columns={2}
            items={[
              { label: t('common.status'), value: <QcOrderStatusBadge status={created.status} /> },
              { label: t('netops.qc.darkStore'), value: <SiteLabel id={created.dark_store_id} code={created.dark_store_code} index={index} /> },
              { label: t('netops.qc.promise'), value: f.minutes(created.promise_minutes) },
              { label: t('common.eta'), value: <span className="num">{f.time(created.eta_at)}</span> },
              ...(created.reject_reason ? [{ label: t('netops.qc.rejectReason'), value: reasonLabel(created.reject_reason), full: true }] : []),
            ]}
          />
          <AllocationDetails order={created} index={index} />
          <OrderItems order={created} skus={skus} />
        </section>
      )}
    </Card>
  );
}
