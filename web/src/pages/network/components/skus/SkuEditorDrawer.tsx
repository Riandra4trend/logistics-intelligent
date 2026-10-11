import { useId, useMemo, useState } from 'react';
import { Trash2Icon } from 'lucide-react';
import { useCreateSku, useDeleteSku, useUpdateSku } from '@/api/hooks/networkCore';
import { isApiRequestError } from '@/api/client';
import type { Sku, TempZone } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Drawer } from '@/components/ui/Dialog';
import { Field, Input, Select, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { TEMP_ZONES } from '../networkUtils';
import { blankSkuForm, skuToForm, validateSkuForm, type SkuForm } from './skuForm';
import { SubstitutesEditor } from './SubstitutesEditor';

/** Create / edit / view a SKU. Read-only roles get the same view with every control disabled. */
export function SkuEditorDrawer({
  sku,
  skus,
  categories,
  readOnly,
  onClose,
}: {
  sku: Sku | null;
  skus: Sku[];
  categories: string[];
  readOnly: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const formId = useId();
  const categoryListId = useId();
  const create = useCreateSku();
  const update = useUpdateSku();
  const del = useDeleteSku();
  const pending = create.isPending || update.isPending || del.isPending;
  const error = sku ? update.error : create.error;
  const [form, setForm] = useState<SkuForm>(() => (sku ? skuToForm(sku) : blankSkuForm()));
  const [submitted, setSubmitted] = useState(false);
  const known = useMemo(() => new Set(skus.map((s) => s.code)), [skus]);
  const { errors, body } = useMemo(() => validateSkuForm(form, known), [form, known]);
  const serverErrors = isApiRequestError(error) ? error.fieldErrors : {};
  const errorOf = (key: string): string | null => (submitted && errors[key] ? t(errors[key]) : (serverErrors[key] ?? null));
  const set = <K extends keyof SkuForm>(key: K, value: SkuForm[K]) => setForm((s) => ({ ...s, [key]: value }));

  const price = Number(form.price);
  const cost = Number(form.unit_cost);
  const margin = form.price !== '' && form.unit_cost !== '' && price > 0 && Number.isFinite(cost) ? (price - cost) / price : null;

  const submit = () => {
    setSubmitted(true);
    if (!body || readOnly) return;
    const done = (s: Sku, key: 'net.skus.savedToast' | 'net.skus.createdToast') => {
      toast.success(t(key, { code: s.code }));
      onClose();
    };
    if (sku) update.mutate({ id: sku.id, body }, { onSuccess: (s) => done(s, 'net.skus.savedToast') });
    else create.mutate(body, { onSuccess: (s) => done(s, 'net.skus.createdToast') });
  };

  const onDelete = async () => {
    if (!sku) return;
    const ok = await confirm({
      title: t('net.skus.deleteTitle', { code: sku.code }),
      message: t('net.skus.deleteMessage'),
      tone: 'danger',
      confirmLabel: t('net.skus.deleteAction'),
    });
    if (!ok) return;
    del.mutate(sku.id, {
      onSuccess: () => {
        toast.success(t('net.skus.deletedToast', { code: sku.code }));
        onClose();
      },
    });
  };

  return (
    <Drawer
      open
      onClose={onClose}
      width="md"
      dismissible={!pending}
      title={sku ? (readOnly ? sku.code : t('net.skus.editTitle', { code: sku.code })) : t('net.skus.newTitle')}
      description={sku ? sku.name : t('net.skus.newDescription')}
      footer={
        readOnly ? (
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            {sku && (
              <Button
                variant="ghost"
                className="mr-auto text-red-700 hover:bg-red-50"
                icon={<Trash2Icon className="size-3.5" />}
                loading={del.isPending}
                disabled={pending && !del.isPending}
                onClick={() => void onDelete()}
              >
                {t('common.delete')}
              </Button>
            )}
            <Button variant="secondary" onClick={onClose} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={create.isPending || update.isPending} disabled={del.isPending}>
              {sku ? t('common.saveChanges') : t('net.skus.createAction')}
            </Button>
          </>
        )
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4">
          {submitted && !body && <Notice tone="danger">{t('net.form.fixErrors')}</Notice>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={t('common.code')} required error={errorOf('code')}>
              <Input value={form.code} onChange={(e) => set('code', e.target.value)} autoComplete="off" maxLength={60} />
            </Field>
            <Field label={t('net.skus.category')} required error={errorOf('category')}>
              <Input value={form.category} onChange={(e) => set('category', e.target.value)} list={categoryListId} maxLength={80} />
            </Field>
            <datalist id={categoryListId}>
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
            <Field label={t('common.name')} required error={errorOf('name')} className="sm:col-span-2">
              <Input value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />
            </Field>
            <Field label={t('net.skus.tempZone')} required error={errorOf('temp_zone')}>
              <Select
                value={form.temp_zone}
                onChange={(e) => set('temp_zone', e.target.value as TempZone)}
                options={TEMP_ZONES.map((z) => ({ value: z, label: t(`enum.tempZone.${z}`) }))}
              />
            </Field>
            <Field label={t('net.skus.casePack')} required hint={t('net.skus.casePackHint')} error={errorOf('case_pack')}>
              <Input type="number" min={1} step={1} value={form.case_pack} onChange={(e) => set('case_pack', e.target.value)} />
            </Field>
            <Field label={t('net.skus.unitWeight')} required error={errorOf('unit_weight_kg')}>
              <Input type="number" min={0} step="any" value={form.unit_weight_kg} onChange={(e) => set('unit_weight_kg', e.target.value)} />
            </Field>
            <Field label={t('net.skus.unitVolume')} required error={errorOf('unit_volume_m3')}>
              <Input type="number" min={0} step="any" value={form.unit_volume_m3} onChange={(e) => set('unit_volume_m3', e.target.value)} />
            </Field>
            <Field label={t('net.skus.price')} required error={errorOf('price')}>
              <Input type="number" min={0} step={100} value={form.price} onChange={(e) => set('price', e.target.value)} />
            </Field>
            <Field
              label={t('net.skus.unitCost')}
              required
              error={errorOf('unit_cost')}
              hint={margin !== null ? t('net.skus.marginHint', { margin: f.percent(margin, 1) }) : undefined}
            >
              <Input type="number" min={0} step={100} value={form.unit_cost} onChange={(e) => set('unit_cost', e.target.value)} />
            </Field>
          </div>
          <Switch checked={form.is_active} onChange={(v) => set('is_active', v)} label={t('net.skus.activeLabel')} disabled={readOnly} />
          <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold text-slate-900">{t('net.skus.procurementSection')}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label={t('net.skus.shelfLife')}
                optionalLabel={t('common.optional')}
                hint={t('net.skus.shelfLifeHint')}
                error={errorOf('shelf_life_days')}
              >
                <Input type="number" min={1} step={1} value={form.shelf_life_days} onChange={(e) => set('shelf_life_days', e.target.value)} />
              </Field>
              <Field label={t('net.skus.abcClass')} hint={t('net.skus.abcClassHint')} error={errorOf('abc_class')}>
                <Select
                  value={form.abc_class}
                  onChange={(e) => set('abc_class', e.target.value as SkuForm['abc_class'])}
                  placeholder={t('net.skus.abcAuto')}
                  options={(['A', 'B', 'C'] as const).map((c) => ({ value: c, label: t('net.skus.abcOption', { cls: c }) }))}
                />
              </Field>
            </div>
            <Switch
              checked={form.allocation_controlled}
              onChange={(v) => set('allocation_controlled', v)}
              label={t('net.skus.allocationControlled')}
              disabled={readOnly}
            />
            <p className="-mt-2 text-xs text-slate-500">{t('net.skus.allocationControlledHint')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-semibold text-slate-900">{t('net.skus.substitutes')}</p>
            <p className="text-xs text-slate-500">{t('net.skus.substitutesHint')}</p>
            <SubstitutesEditor
              value={form.substitutes}
              onChange={(v) => set('substitutes', v)}
              selfCode={form.code}
              skus={skus}
              known={known}
              errorOf={errorOf}
              disabled={readOnly}
            />
          </div>
        </fieldset>
      </form>
    </Drawer>
  );
}
