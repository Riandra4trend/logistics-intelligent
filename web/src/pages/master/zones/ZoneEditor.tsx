import { useId, useMemo, useState, type FormEvent } from 'react';
import type { Polygon } from 'geojson';
import { ArrowLeftIcon, Trash2Icon } from 'lucide-react';
import { useCreateRestrictionZone, useDeleteRestrictionZone, useUpdateRestrictionZone } from '@/api/hooks/master';
import type { RestrictionZone, VehicleType } from '@/api/types';
import type { RestrictionZoneCreate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Button } from '@/components/ui/Button';
import { Field, Input, Select, Switch, Textarea } from '@/components/ui/form';
import { StatusBadge } from '@/components/ui/Badge';
import { Notice } from '@/components/ui/misc';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { VehicleTypeChecks } from '../components/fields';
import { FormSection, InlineError, UnmappedServerErrors, useErrLookup } from '../components/forms';
import { PolygonDrawControls, type Drawing } from '../components/PolygonDrawer';
import { ScheduleEditor } from '../components/ScheduleEditor';
import { ZONE_KINDS, blankToNull, changedFields, subErrors, validateSchedule, withPrefix } from '../components/validation';
import { ZONE_KIND_COLORS, toZonePolygon, vertexCount } from './zoneUtils';

const KNOWN_FIELDS = ['name', 'kind', 'polygon', 'vehicle_types', 'schedule', 'is_active', 'notes'];

const KIND_HINTS: Record<RestrictionZone['kind'], TKey> = {
  odd_even: 'master.zones.kindHintOddEven',
  truck_ban: 'master.zones.kindHintTruckBan',
  no_entry: 'master.zones.kindHintNoEntry',
};

interface FormState {
  name: string;
  kind: RestrictionZone['kind'];
  vehicle_types: VehicleType[];
  schedule: RestrictionZone['schedule'];
  is_active: boolean;
  notes: string;
}

function initialState(z: RestrictionZone | null): FormState {
  return {
    name: z?.name ?? '',
    kind: z?.kind ?? 'odd_even',
    vehicle_types: z?.vehicle_types ?? [],
    schedule: z?.schedule ?? [{ weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:00', end: '10:00' }],
    is_active: z?.is_active ?? true,
    notes: z?.notes ?? '',
  };
}

function toBody(s: FormState, polygon: Polygon | RestrictionZone['polygon'] | null): RestrictionZoneCreate {
  return {
    name: s.name.trim(),
    kind: s.kind,
    polygon: polygon ? toZonePolygon({ type: 'Polygon', coordinates: polygon.coordinates }) : { type: 'Polygon', coordinates: [] },
    vehicle_types: s.vehicle_types,
    schedule: s.schedule.map((r) => ({ weekdays: r.weekdays, start: r.start, end: r.end })),
    is_active: s.is_active,
    notes: blankToNull(s.notes),
  };
}

function validate(s: FormState, polygon: Polygon | null): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (!s.name.trim()) e.name = 'common.required';
  else if (s.name.trim().length > 200) e.name = 'master.val.tooLong200';
  if (!polygon || vertexCount(polygon) < 3) e.polygon = 'master.zones.polygonRequired';
  return { ...e, ...withPrefix(validateSchedule(s.schedule), 'schedule') };
}

/**
 * Inline (non-modal) editor of one restriction zone, shown next to the map so the polygon can be
 * drawn there. The page owns the draft polygon (`polygon`) and the drawing state (`drawing`).
 */
export function ZoneEditor({
  zone,
  readOnly,
  polygon,
  onPolygonChange,
  drawing,
  onClose,
  onSaved,
}: {
  zone: RestrictionZone | null;
  readOnly: boolean;
  polygon: Polygon | null;
  onPolygonChange: (p: Polygon) => void;
  drawing: Drawing;
  onClose: () => void;
  onSaved: (z: RestrictionZone) => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const confirm = useConfirm();
  const create = useCreateRestrictionZone();
  const update = useUpdateRestrictionZone();
  const remove = useDeleteRestrictionZone();
  const mutation = zone ? update : create;
  const pending = create.isPending || update.isPending || remove.isPending;

  const initial = useMemo(() => initialState(zone), [zone]);
  const [s, setS] = useState<FormState>(initial);
  const [submitted, setSubmitted] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const clientErrors = submitted ? validate(s, polygon) : {};
  const err = useErrLookup(clientErrors, mutation.error);
  const scheduleErr = useErrLookup(subErrors(clientErrors, 'schedule'), mutation.error, 'schedule');

  const body = toBody(s, polygon);
  const patch = zone ? changedFields(toBody(initial, zone.polygon), body) : body;
  const dirty = !zone || Object.keys(patch).length > 0;

  const close = async () => {
    const touched = zone ? dirty : !!s.name.trim() || !!polygon;
    if (!readOnly && touched) {
      const ok = await confirm({
        title: t('master.zones.discardTitle'),
        message: t('master.zones.discardMessage'),
        tone: 'danger',
        confirmLabel: t('common.discard'),
      });
      if (!ok) return;
    }
    drawing.cancel();
    onClose();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    setSubmitted(true);
    if (drawing.state.active) {
      toast.warning(t('master.zones.finishDrawingFirst'));
      return;
    }
    if (Object.keys(validate(s, polygon)).length > 0) return;
    if (zone) {
      if (Object.keys(patch).length === 0) {
        onClose();
        return;
      }
      update.mutate(
        { id: zone.id, body: patch },
        {
          onSuccess: (z) => {
            toast.success(t('master.zones.saved', { name: z.name }));
            onSaved(z);
          },
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: (z) => {
          toast.success(t('master.zones.created', { name: z.name }));
          onSaved(z);
        },
      });
    }
  };

  const onDelete = async () => {
    if (!zone) return;
    const ok = await confirm({
      title: t('master.zones.deleteTitle', { name: zone.name }),
      message: t('master.zones.deleteMessage'),
      tone: 'danger',
      confirmLabel: t('common.delete'),
    });
    if (!ok) return;
    remove.mutate(zone.id, {
      onSuccess: () => {
        toast.success(t('master.zones.deleted', { name: zone.name }));
        drawing.cancel();
        onClose();
      },
    });
  };

  const title = !zone ? t('master.zones.createTitle') : readOnly ? t('master.zones.viewTitle', { name: zone.name }) : t('master.zones.editTitle', { name: zone.name });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1 border-b border-slate-200 px-4 py-2.5">
        <div>
          <Button size="sm" variant="ghost" className="-ml-2" icon={<ArrowLeftIcon className="size-3.5" aria-hidden />} onClick={() => void close()} disabled={pending}>
            {t('master.zones.backToList')}
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 truncate text-base font-semibold text-slate-900">{title}</h2>
          <StatusBadge color={ZONE_KIND_COLORS[s.kind]} label={t(`enum.zoneKind.${s.kind}`)} />
        </div>
      </div>

      <form id={formId} onSubmit={onSubmit} noValidate className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-4">
        <FormSection title={t('master.zones.sectionIdentity')} disabled={readOnly}>
          <Field label={t('master.zones.name')} required error={err('name')}>
            <Input value={s.name} maxLength={200} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field label={t('master.zones.kind')} required error={err('kind')}>
              <Select
                value={s.kind}
                onChange={(e) => set('kind', e.target.value as RestrictionZone['kind'])}
                options={ZONE_KINDS.map((k) => ({ value: k, label: t(`enum.zoneKind.${k}`) }))}
              />
            </Field>
            <Switch
              checked={s.is_active}
              onChange={(v) => set('is_active', v)}
              disabled={readOnly}
              label={s.is_active ? t('common.active') : t('common.inactive')}
              className="sm:mb-1.5"
            />
          </div>
          <p className="text-xs text-slate-600">{t(KIND_HINTS[s.kind])}</p>
        </FormSection>

        <FormSection title={t('master.zones.sectionArea')} description={readOnly ? undefined : t('master.zones.sectionAreaHint')}>
          <PolygonDrawControls
            polygon={polygon}
            drawing={drawing}
            onApplyPolygon={onPolygonChange}
            disabled={readOnly}
            error={err('polygon')}
          />
        </FormSection>

        <FormSection title={t('master.zones.vehicleTypes')} disabled={readOnly}>
          <VehicleTypeChecks
            value={s.vehicle_types}
            onChange={(v) => set('vehicle_types', v)}
            disabled={readOnly}
            label={t('master.zones.vehicleTypes')}
            emptyHint={t('master.zones.allTypesHint')}
          />
          <InlineError>{err('vehicle_types')}</InlineError>
        </FormSection>

        <FormSection title={t('master.zones.schedule')} description={t('master.zones.scheduleHint')} disabled={readOnly}>
          <ScheduleEditor value={s.schedule} onChange={(v) => set('schedule', v)} errors={scheduleErr} disabled={readOnly} />
          {s.schedule.length === 0 &&
            (s.kind === 'no_entry' ? (
              <Notice tone="info">{t('master.zones.scheduleEmptyAlways')}</Notice>
            ) : (
              <Notice tone="warning">{t('master.zones.scheduleEmptyNever')}</Notice>
            ))}
        </FormSection>

        <FormSection title={t('common.notes')} disabled={readOnly}>
          <Field label={t('common.notes')} optionalLabel={t('common.optional')} error={err('notes')}>
            <Textarea rows={3} value={s.notes} onChange={(e) => set('notes', e.target.value)} />
          </Field>
        </FormSection>

        <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
      </form>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">
        {readOnly ? (
          <Button onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            {zone && (
              <Button
                className="mr-auto"
                icon={<Trash2Icon className="size-3.5 text-red-600" aria-hidden />}
                onClick={() => void onDelete()}
                loading={remove.isPending}
                disabled={pending}
              >
                {t('common.delete')}
              </Button>
            )}
            <Button onClick={() => void close()} disabled={pending}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" type="submit" form={formId} loading={mutation.isPending} disabled={pending || (!!zone && !dirty)}>
              {zone ? t('common.saveChanges') : t('master.zones.create')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
