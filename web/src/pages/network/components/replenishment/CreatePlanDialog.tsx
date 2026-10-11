// "Rencana baru": POST /network/replenishment/plans (LG-FR-90/92/104), then open the plan detail.
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCreateReplenishmentPlan } from '@/api/hooks/networkPlanning';
import { isApiRequestError } from '@/api/client';
import type { ReplenishmentPlan, SiteKind } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Segmented, Switch, parseNumberInput } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { addDays, todayInTz } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { useSiteIndex } from '../hooks';
import { isLocalDate, SOURCE_KINDS } from '../networkUtils';
import { SearchableMultiSelect, type PickOption } from '../SearchableMultiSelect';

type Kind = Exclude<ReplenishmentPlan['kind'], 'emergency'>;   // emergency plans come from requests
type FieldKey = 'plan_date' | 'delivery_date' | 'cover_days' | 'service_level' | 'time_limit_s';

/** Server defaults (backend create_replenishment): cover 2 days for stores, 1 day for dark stores. */
const DEFAULT_COVER: Record<Kind, string> = { store_replenishment: '2', dark_store_restock: '1' };
const DEST_KIND: Record<Kind, SiteKind> = { store_replenishment: 'store', dark_store_restock: 'dark_store' };

export function CreatePlanDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const navigate = useNavigate();
  const create = useCreateReplenishmentPlan();
  const { sites, query: sitesQuery } = useSiteIndex();
  const today = todayInTz(f.tz);

  const [kind, setKind] = useState<Kind>('store_replenishment');
  const [planDate, setPlanDate] = useState(today);
  const [deliveryDate, setDeliveryDate] = useState(addDays(today, 1));
  const [deliveryTouched, setDeliveryTouched] = useState(false);
  const [sources, setSources] = useState<string[]>([]);
  const [destinations, setDestinations] = useState<string[]>([]);
  const [coverDays, setCoverDays] = useState(DEFAULT_COVER.store_replenishment);
  const [coverTouched, setCoverTouched] = useState(false);
  const [serviceLevel, setServiceLevel] = useState('95');
  const [timeLimit, setTimeLimit] = useState('30');
  const [includeRouting, setIncludeRouting] = useState(true);
  // Store plans without explicit destinations only serve stores scheduled for the delivery weekday.
  const [ignoreDeliveryDays, setIgnoreDeliveryDays] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const defaultDelivery = (k: Kind, plan: string) => (k === 'dark_store_restock' ? plan : addDays(plan, 1));

  const changeKind = (k: Kind) => {
    setKind(k);
    setDestinations([]);
    if (!coverTouched) setCoverDays(DEFAULT_COVER[k]);
    if (!deliveryTouched && isLocalDate(planDate)) setDeliveryDate(defaultDelivery(k, planDate));
  };
  const changePlanDate = (v: string) => {
    setPlanDate(v);
    if (!deliveryTouched && isLocalDate(v)) setDeliveryDate(defaultDelivery(kind, v));
  };

  const sourceOptions = useMemo<PickOption[]>(
    () => sites.filter((s) => s.is_active && SOURCE_KINDS.includes(s.kind)).map((s) => ({ value: s.id, label: s.code, hint: s.name })),
    [sites],
  );
  const destOptions = useMemo<PickOption[]>(
    () => sites.filter((s) => s.is_active && s.kind === DEST_KIND[kind]).map((s) => ({ value: s.id, label: s.code, hint: s.name })),
    [sites, kind],
  );

  const cover = parseNumberInput(coverDays);
  const level = parseNumberInput(serviceLevel);
  const limit = parseNumberInput(timeLimit);
  const errors: Partial<Record<FieldKey, string>> = {};
  if (!isLocalDate(planDate)) errors.plan_date = t('net.repl.errDate');
  if (!isLocalDate(deliveryDate)) errors.delivery_date = t('net.repl.errDate');
  else if (isLocalDate(planDate) && deliveryDate < planDate) errors.delivery_date = t('net.repl.errDeliveryBeforePlan');
  if (cover === null || cover <= 0 || cover > 30) errors.cover_days = t('net.repl.errCoverDays');
  if (level === null || level < 50 || level > 99.9) errors.service_level = t('net.repl.errServiceLevel');
  if (limit === null || !Number.isInteger(limit) || limit < 3 || limit > 600) errors.time_limit_s = t('net.repl.errTimeLimit');
  const hasErrors = Object.keys(errors).length > 0;

  const server = isApiRequestError(create.error) ? create.error.fieldErrors : {};
  const err = (k: FieldKey, serverKey: string = k) => (submitted ? errors[k] : undefined) ?? server[serverKey];
  const rootError = server.body ?? server._;

  const submit = () => {
    setSubmitted(true);
    if (hasErrors || cover === null || level === null || limit === null) return;
    create.mutate(
      {
        kind,
        plan_date: planDate,
        delivery_date: deliveryDate,
        source_site_ids: sources.length > 0 ? sources : undefined,
        destination_site_ids: destinations.length > 0 ? destinations : undefined,
        params: {
          cover_days: cover,
          service_level: Math.round(level * 10) / 1000,
          include_routing: includeRouting,
          time_limit_s: limit,
          // only meaningful without an explicit destination list (explicit lists are always delivered)
          ...(destinations.length === 0 && ignoreDeliveryDays ? { ignore_delivery_days: true } : {}),
        },
      },
      {
        onSuccess: (plan) => {
          toast.success(t('net.repl.createdToast'));
          onClose();
          navigate(`/network/replenishment/${encodeURIComponent(plan.id)}`);
        },
      },
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      dismissible={!create.isPending}
      size="lg"
      title={t('net.repl.newTitle')}
      description={t('net.repl.newDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={create.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" loading={create.isPending} onClick={submit}>
            {t('net.repl.createAction')}
          </Button>
        </>
      }
    >
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {submitted && hasErrors && <Notice tone="danger">{t('net.form.fixErrors')}</Notice>}
        {rootError && <Notice tone="danger">{rootError}</Notice>}

        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-700" aria-hidden>
            {t('net.repl.kind')}
          </span>
          <Segmented<Kind>
            label={t('net.repl.kind')}
            value={kind}
            onChange={changeKind}
            className="self-start"
            options={(['store_replenishment', 'dark_store_restock'] as const).map((k) => ({ value: k, label: t(`enum.replenishmentKind.${k}`) }))}
          />
          <p className="text-xs text-slate-500">{kind === 'store_replenishment' ? t('net.repl.kindStoreHint') : t('net.repl.kindRestockHint')}</p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t('net.repl.planDate')} error={err('plan_date')} required>
            <Input type="date" value={planDate} onChange={(e) => changePlanDate(e.target.value)} />
          </Field>
          <Field label={t('net.repl.deliveryDate')} error={err('delivery_date')} required>
            <Input
              type="date"
              value={deliveryDate}
              min={isLocalDate(planDate) ? planDate : undefined}
              onChange={(e) => {
                setDeliveryDate(e.target.value);
                setDeliveryTouched(true);
              }}
            />
          </Field>
          <Field label={t('net.repl.sources')} hint={t('net.repl.sourcesHint')} error={server.source_site_ids} htmlFor="repl-sources">
            <SearchableMultiSelect
              id="repl-sources"
              label={t('net.repl.sources')}
              options={sourceOptions}
              value={sources}
              onChange={setSources}
              allLabel={t('net.repl.sourcesAll')}
              loading={sitesQuery.isPending}
              invalid={!!server.source_site_ids}
            />
          </Field>
          <Field label={t('net.repl.destinations')} hint={t('net.repl.destinationsHint')} error={server.destination_site_ids} htmlFor="repl-destinations">
            <SearchableMultiSelect
              id="repl-destinations"
              label={t('net.repl.destinations')}
              options={destOptions}
              value={destinations}
              onChange={setDestinations}
              allLabel={kind === 'store_replenishment' ? t('net.repl.allStores') : t('net.repl.allDarkStores')}
              loading={sitesQuery.isPending}
              invalid={!!server.destination_site_ids}
            />
          </Field>
        </div>

        <fieldset className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-xs font-medium text-slate-700">{t('net.repl.paramsTitle')}</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label={t('net.repl.coverDays')} hint={t('net.repl.coverDaysHint')} error={err('cover_days', 'params.cover_days')} required>
              <Input
                type="number"
                inputMode="decimal"
                min={0.5}
                max={30}
                step={0.5}
                value={coverDays}
                onChange={(e) => {
                  setCoverDays(e.target.value);
                  setCoverTouched(true);
                }}
              />
            </Field>
            <Field label={t('net.repl.serviceLevel')} hint={t('net.repl.serviceLevelHint')} error={err('service_level', 'params.service_level')} required>
              <Input type="number" inputMode="decimal" min={50} max={99.9} step={0.5} value={serviceLevel} onChange={(e) => setServiceLevel(e.target.value)} />
            </Field>
            <Field label={t('net.repl.timeLimit')} hint={t('net.repl.timeLimitHint')} error={err('time_limit_s', 'params.time_limit_s')} required>
              <Input type="number" inputMode="numeric" min={3} max={600} step={1} value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} />
            </Field>
          </div>
          <Switch checked={includeRouting} onChange={setIncludeRouting} label={t('net.repl.includeRouting')} />
          <Switch
            checked={ignoreDeliveryDays && destinations.length === 0}
            onChange={setIgnoreDeliveryDays}
            disabled={destinations.length > 0}
            label={t('net.repl.ignoreDeliveryDays')}
          />
          <p className="-mt-1 text-xs text-slate-500">
            {destinations.length > 0 ? t('net.repl.deliveryDaysExplicit') : t('net.repl.deliveryDaysHint')}
          </p>
          {!includeRouting && <p className="-mt-1 text-xs text-slate-500">{t('net.repl.includeRoutingOff')}</p>}
        </fieldset>
      </form>
    </Dialog>
  );
}
