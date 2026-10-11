import { useId, useMemo, useState } from 'react';
import { PackagePlusIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useCreateReplenishmentRequest } from '@/api/hooks/networkProcurement';
import type { ID, ReplenishmentRequest } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { useSiteIndex, useSkuIndex } from '@/pages/network/components/hooks';

/**
 * Manual emergency request (POST /network/replenishment/requests). Without a quantity the server computes the
 * order-up-to quantity from the stock-out risk; it is sourced and auto-approved by the same rules as automatic ones.
 */
export function CreateRequestDialog({
  open,
  onClose,
  siteId: initialSite,
  skuId: initialSku,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  siteId?: ID;
  skuId?: ID;
  onCreated?: (r: ReplenishmentRequest) => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const sites = useSiteIndex();
  const skus = useSkuIndex(open);
  const create = useCreateReplenishmentRequest();
  const [siteId, setSiteId] = useState(initialSite ?? '');
  const [skuId, setSkuId] = useState(initialSku ?? '');
  const [qty, setQty] = useState('');
  const [neededBy, setNeededBy] = useState('');
  const [note, setNote] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const merchants = useMemo(() => sites.sites.filter((s) => s.is_active && (s.kind === 'store' || s.kind === 'dark_store')), [sites.sites]);
  const qtyNum = qty.trim() === '' ? null : Number(qty);
  const errors = {
    site: !siteId ? t('common.required') : null,
    sku: !skuId ? t('common.required') : null,
    qty: qtyNum !== null && (!Number.isInteger(qtyNum) || qtyNum < 1) ? t('proc.req.errQty') : null,
  };
  const valid = !errors.site && !errors.sku && !errors.qty;
  const sku = skus.byId.get(skuId);
  const serverError = isApiRequestError(create.error) ? create.error.message : null;

  const submit = () => {
    setSubmitted(true);
    if (!valid) return;
    create.mutate(
      {
        site_id: siteId,
        sku_id: skuId,
        ...(qtyNum ? { qty: qtyNum } : {}),
        ...(neededBy ? { needed_by: new Date(neededBy).toISOString() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      {
        onSuccess: (r) => {
          toast.success(t('proc.req.createdToast', { site: r.site_code, sku: r.sku_code, cases: r.cases }));
          onCreated?.(r);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      dismissible={!create.isPending}
      title={t('proc.req.createTitle')}
      description={t('proc.req.createDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={create.isPending} icon={<PackagePlusIcon className="size-4" aria-hidden />}>
            {t('proc.req.createAction')}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {serverError && <Notice tone="danger">{serverError}</Notice>}
        <Field label={t('proc.common.merchant')} required error={submitted ? errors.site : null}>
          <Select
            value={siteId}
            onChange={(e) => setSiteId(e.target.value)}
            placeholder={t('net.common.selectSite')}
            options={merchants.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        <Field label={t('net.common.sku')} required error={submitted ? errors.sku : null}>
          <Select
            value={skuId}
            onChange={(e) => setSkuId(e.target.value)}
            placeholder={t('net.common.selectSku')}
            options={skus.skus.filter((s) => s.is_active).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
          />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field
            label={t('proc.req.qtyUnits')}
            optionalLabel={t('common.optional')}
            hint={sku ? t('proc.req.qtyHint', { pack: sku.case_pack }) : t('proc.req.qtyHintNoSku')}
            error={submitted ? errors.qty : null}
          >
            <Input type="number" min={1} step={1} value={qty} onChange={(e) => setQty(e.target.value)} />
          </Field>
          <Field label={t('proc.req.neededBy')} optionalLabel={t('common.optional')} hint={t('proc.req.neededByHint')}>
            <Input type="datetime-local" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
          </Field>
        </div>
        <Field label={t('proc.req.note')} optionalLabel={t('common.optional')}>
          <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
