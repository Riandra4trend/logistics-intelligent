import type { KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckIcon, HistoryIcon, PencilIcon, PowerIcon, RotateCcwIcon, XIcon } from 'lucide-react';
import { useCreateServiceType, useDeactivateServiceType, useUpdateServiceType } from '@/api/hooks/master';
import { qk } from '@/api/keys';
import type { ServiceType } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { Badge, ServiceTypeChip } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Checkbox, Input, Switch } from '@/components/ui/form';
import { Notice } from '@/components/ui/misc';
import { cn } from '@/components/ui/cn';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { NumberInput, SkillBadges, useVehicleTypesText } from '../components/fields';
import { ActiveBadge, DirtyMarker, InlineError, UnmappedServerErrors, serverFieldErrors, useErrLookup } from '../components/forms';
import { ColorInput, CompactSkillsEditor, CompactVehicleTypes, DeadlineRuleEditor, useDeadlineText } from './cells';
import {
  MAX_PRIORITY,
  MIN_PRIORITY,
  draftFrom,
  draftPatch,
  draftToCreate,
  isDraftDirty,
  validateDraft,
  type RowEdit,
  type StDraft,
} from './model';

/** Number of columns of the SLA matrix (colSpan of the message row). */
export const SLA_COLUMNS = 17;

const KNOWN_FIELDS = [
  'code',
  'name_id',
  'name_en',
  'cutoff_time',
  'deadline_rule',
  'lateness_penalty_per_min',
  'unserved_penalty',
  'hard_deadline',
  'required_skills',
  'allowed_vehicle_types',
  'dynamic_insertion',
  'priority',
  'color',
  'is_active',
];

const CELL = 'px-2.5 py-2 align-top';
const STICKY_LEFT = 'sticky left-0 z-[1] border-r border-slate-100';
const STICKY_RIGHT = 'sticky right-0 z-[1] border-l border-slate-100';

function hasUnmapped(error: unknown): boolean {
  return Object.keys(serverFieldErrors(error)).some((k) => !KNOWN_FIELDS.some((p) => k === p || k.startsWith(`${p}.`)));
}

export function SlaTableHead() {
  const { t } = useI18n();
  const th = (extra?: string) => cn('border-b border-slate-200 bg-slate-50 px-2.5 py-2 text-left text-xs font-medium whitespace-nowrap text-slate-500', extra);
  return (
    <thead>
      <tr>
        <th scope="col" className={th(cn(STICKY_LEFT, 'z-[2]'))}>
          {t('master.sla.code')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.nameId')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.nameEn')}
        </th>
        <th scope="col" className={th()} title={t('master.sla.cutoffHint')}>
          {t('master.sla.cutoff')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.deadline')}
        </th>
        <th scope="col" className={th('text-right')} title={t('master.sla.latenessHint')}>
          {t('master.sla.latenessPenalty')}
        </th>
        <th scope="col" className={th('text-right')} title={t('master.sla.unservedHint')}>
          {t('master.sla.unservedPenalty')}
        </th>
        <th scope="col" className={th()} title={t('master.sla.hardDeadlineHint')}>
          {t('master.sla.hardDeadline')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.requiredSkills')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.allowedTypes')}
        </th>
        <th scope="col" className={th()} title={t('master.sla.dynamicInsertionHint')}>
          {t('master.sla.dynamicInsertion')}
        </th>
        <th scope="col" className={th('text-right')} title={t('master.sla.priorityHint')}>
          {t('master.sla.priority')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.color')}
        </th>
        <th scope="col" className={th()}>
          {t('common.status')}
        </th>
        <th scope="col" className={th('text-right')}>
          {t('common.version')}
        </th>
        <th scope="col" className={th()}>
          {t('master.sla.updated')}
        </th>
        <th scope="col" className={th(cn(STICKY_RIGHT, 'z-[2] text-right'))}>
          <span className="sr-only">{t('common.actions')}</span>
        </th>
      </tr>
    </thead>
  );
}

/**
 * One SLA matrix row. View mode shows the values; edit mode (when `edit` is set) turns every
 * editable field into an inline control with its own Save / Cancel. `st` null = the new row.
 */
export function ServiceTypeRow({
  st,
  edit,
  writable,
  existingCodes,
  skillSuggestions,
  onStartEdit,
  onChange,
  onEndEdit,
  onHistory,
}: {
  st: ServiceType | null;
  edit: RowEdit | null;
  writable: boolean;
  existingCodes: string[];
  skillSuggestions: string[];
  onStartEdit: () => void;
  onChange: (e: RowEdit) => void;
  onEndEdit: () => void;
  onHistory: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const update = useUpdateServiceType();
  const create = useCreateServiceType();
  const deactivate = useDeactivateServiceType();
  const deadlineText = useDeadlineText();
  const typesText = useVehicleTypesText();
  const creating = !st;
  const mutation = creating ? create : update;
  const pending = update.isPending || create.isPending || deactivate.isPending;

  const clientErrors = edit?.submitted ? validateDraft(edit.draft, creating, existingCodes) : {};
  const err = useErrLookup(clientErrors, edit ? mutation.error : null);
  const errExact = useErrLookup(clientErrors, edit ? mutation.error : null, undefined, false);

  const rowLabel = st?.name ?? (edit?.draft.name_id.trim() || t('master.sla.newRow'));

  // ---- actions ------------------------------------------------------------------------------------
  const startEdit = () => {
    update.reset();
    onStartEdit();
  };

  const save = () => {
    if (!edit) return;
    const errors = validateDraft(edit.draft, creating, existingCodes);
    if (Object.keys(errors).length > 0) {
      onChange({ ...edit, submitted: true });
      return;
    }
    if (!st) {
      create.mutate(draftToCreate(edit.draft), {
        onSuccess: (created) => {
          // Show the new row right away (the list is also refetched by the hook).
          qc.setQueryData<ServiceType[]>(qk.serviceTypes.list(), (old) => (old && !old.some((x) => x.code === created.code) ? [...old, created] : old));
          toast.success(t('master.sla.created', { name: created.name }));
          onEndEdit();
        },
      });
      return;
    }
    const patch = draftPatch(st, edit.draft);
    if (Object.keys(patch).length === 0) {
      onEndEdit();
      return;
    }
    // expected_version = the version this edit started from: the server answers 409 version_conflict
    // (handled globally: refetch + explanation) when someone saved the row in the meantime.
    update.mutate(
      { code: st.code, body: { ...patch, expected_version: edit.baseVersion } },
      {
        onSuccess: (saved) => {
          qc.setQueryData<ServiceType[]>(qk.serviceTypes.list(), (old) => old?.map((x) => (x.code === saved.code ? saved : x)));
          toast.success(t('master.sla.saved', { name: saved.name, version: saved.version }));
          onEndEdit();
        },
      },
    );
  };

  const cancel = async () => {
    if (!edit) return;
    const untouchedNew = creating && !edit.draft.code.trim() && !edit.draft.name_id.trim() && !edit.draft.name_en.trim();
    if (!untouchedNew && isDraftDirty(st ?? undefined, edit.draft)) {
      const ok = await confirm({
        title: t('master.sla.discardTitle', { name: rowLabel }),
        message: t('master.sla.discardMessage'),
        tone: 'danger',
        confirmLabel: t('common.discard'),
      });
      if (!ok) return;
    }
    mutation.reset();
    onEndEdit();
  };

  const onDeactivate = async () => {
    if (!st) return;
    const ok = await confirm({
      title: t('master.sla.deactivateTitle', { name: st.name }),
      message: t('master.sla.deactivateMessage'),
      tone: 'danger',
      confirmLabel: t('common.deactivate'),
    });
    if (!ok) return;
    deactivate.mutate(st.code, { onSuccess: () => toast.success(t('master.sla.deactivated', { name: st.name })) });
  };

  const onActivate = () => {
    if (!st) return;
    update.mutate(
      { code: st.code, body: { is_active: true, expected_version: st.version } },
      { onSuccess: (s) => toast.success(t('master.sla.activated', { name: s.name })) },
    );
  };

  // ---- view mode ----------------------------------------------------------------------------------
  if (!edit) {
    if (!st) return null;
    const bg = 'bg-white';
    return (
      <tr className={cn('border-b border-slate-100 last:border-0', !st.is_active && 'text-slate-500')}>
        <td className={cn(CELL, STICKY_LEFT, bg)}>
          <div className="flex min-w-28 flex-col items-start gap-1">
            <span className="font-mono text-xs font-medium text-slate-900">{st.code}</span>
            <ServiceTypeChip code={st.code} name={st.name} color={st.color} />
          </div>
        </td>
        <td className={cn(CELL, bg, 'whitespace-nowrap')}>{st.name_id}</td>
        <td className={cn(CELL, bg, 'whitespace-nowrap')}>{st.name_en}</td>
        <td className={cn(CELL, bg, 'num whitespace-nowrap')}>{st.cutoff_time}</td>
        <td className={cn(CELL, bg)}>
          <span className="block min-w-40">{deadlineText(st.deadline_rule)}</span>
        </td>
        <td className={cn(CELL, bg, 'num text-right whitespace-nowrap')}>{t('master.sla.perMinute', { amount: f.money(st.lateness_penalty_per_min) })}</td>
        <td className={cn(CELL, bg, 'num text-right whitespace-nowrap')}>{f.money(st.unserved_penalty)}</td>
        <td className={cn(CELL, bg)}>{st.hard_deadline ? <Badge tone="warning">{t('common.yes')}</Badge> : t('common.no')}</td>
        <td className={cn(CELL, bg)}>
          <SkillBadges skills={st.required_skills} emptyLabel={EMPTY} />
        </td>
        <td className={cn(CELL, bg)}>
          <span className="block min-w-24 text-xs">{typesText(st.allowed_vehicle_types, t('master.sla.anyVehicle'))}</span>
        </td>
        <td className={cn(CELL, bg)}>{st.dynamic_insertion ? t('common.yes') : t('common.no')}</td>
        <td className={cn(CELL, bg, 'num text-right')}>{f.number(st.priority)}</td>
        <td className={cn(CELL, bg)}>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-3 shrink-0 rounded-sm ring-1 ring-black/10" style={{ backgroundColor: st.color }} aria-hidden />
            <span className="font-mono text-xs">{st.color}</span>
          </span>
        </td>
        <td className={cn(CELL, bg)}>
          <ActiveBadge active={st.is_active} />
        </td>
        <td className={cn(CELL, bg, 'num text-right')}>{t('master.sla.versionValue', { version: st.version })}</td>
        <td className={cn(CELL, bg, 'whitespace-nowrap')}>
          <UpdatedCell st={st} />
        </td>
        <td className={cn(CELL, STICKY_RIGHT, bg)}>
          <div className="flex justify-end gap-0.5">
            {writable && (
              <IconButton size="sm" label={t('master.sla.editAria', { name: st.name })} icon={<PencilIcon className="size-3.5" />} onClick={startEdit} disabled={pending} />
            )}
            <IconButton size="sm" label={t('master.sla.historyAria', { name: st.name })} icon={<HistoryIcon className="size-3.5" />} onClick={onHistory} />
            {writable &&
              (st.is_active ? (
                <IconButton
                  size="sm"
                  label={t('master.sla.deactivateAria', { name: st.name })}
                  icon={<PowerIcon className="size-3.5 text-red-600" />}
                  onClick={() => void onDeactivate()}
                  loading={deactivate.isPending}
                  disabled={pending}
                />
              ) : (
                <IconButton
                  size="sm"
                  label={t('master.sla.activateAria', { name: st.name })}
                  icon={<RotateCcwIcon className="size-3.5 text-green-700" />}
                  onClick={onActivate}
                  loading={update.isPending}
                  disabled={pending}
                />
              ))}
          </div>
        </td>
      </tr>
    );
  }

  // ---- edit mode ----------------------------------------------------------------------------------
  const d = edit.draft;
  const setDraft = (patch: Partial<StDraft>) => onChange({ ...edit, draft: { ...d, ...patch } });
  const dirty = isDraftDirty(st ?? undefined, d);
  const stale = !!st && st.version !== edit.baseVersion;
  const bg = 'bg-blue-50';
  const showMessages = stale || hasUnmapped(mutation.error);

  const onKeyDown = (e: KeyboardEvent<HTMLTableRowElement>) => {
    const el = e.target as HTMLElement;
    if (e.key !== 'Enter' || el.tagName !== 'INPUT') return;
    const type = (el as HTMLInputElement).type;
    if (type === 'checkbox' || type === 'color') return;
    e.preventDefault();
    save();
  };

  return (
    <>
      <tr className={cn('border-b border-blue-100', showMessages && 'border-b-0')} onKeyDown={onKeyDown} aria-label={t('master.sla.editingRow', { name: rowLabel })}>
        <td className={cn(CELL, STICKY_LEFT, bg)}>
          {st ? (
            <div className="flex min-w-28 flex-col items-start gap-1">
              <span className="font-mono text-xs font-medium text-slate-900">{st.code}</span>
              <ServiceTypeChip code={st.code} name={st.name} color={st.color} />
              {dirty ? <DirtyMarker label={t('master.sla.unsaved')} /> : <span className="text-2xs text-slate-500">{t('master.sla.editing')}</span>}
            </div>
          ) : (
            <div className="flex w-32 flex-col gap-1">
              <Badge tone="accent" className="self-start">
                {t('common.new')}
              </Badge>
              <Input
                size="sm"
                value={d.code}
                maxLength={32}
                autoComplete="off"
                spellCheck={false}
                placeholder="same_day"
                className="font-mono"
                invalid={!!err('code')}
                aria-label={t('master.sla.code')}
                onChange={(e) => setDraft({ code: e.target.value.toLowerCase().replace(/\s+/g, '_') })}
              />
              {err('code') ? <InlineError>{err('code')}</InlineError> : <p className="text-2xs leading-4 text-slate-500">{t('master.sla.codeHint')}</p>}
            </div>
          )}
        </td>
        <td className={cn(CELL, bg)}>
          <div className="w-36">
            <Input
              size="sm"
              value={d.name_id}
              maxLength={100}
              invalid={!!err('name_id')}
              aria-label={t('master.sla.nameIdOf', { name: rowLabel })}
              onChange={(e) => setDraft({ name_id: e.target.value })}
            />
            <InlineError>{err('name_id')}</InlineError>
          </div>
        </td>
        <td className={cn(CELL, bg)}>
          <div className="w-36">
            <Input
              size="sm"
              value={d.name_en}
              maxLength={100}
              invalid={!!err('name_en')}
              aria-label={t('master.sla.nameEnOf', { name: rowLabel })}
              onChange={(e) => setDraft({ name_en: e.target.value })}
            />
            <InlineError>{err('name_en')}</InlineError>
          </div>
        </td>
        <td className={cn(CELL, bg)}>
          <div className="w-24">
            <Input
              size="sm"
              type="time"
              step={60}
              className="num"
              value={d.cutoff_time}
              invalid={!!err('cutoff_time')}
              aria-label={t('master.sla.cutoffOf', { name: rowLabel })}
              onChange={(e) => setDraft({ cutoff_time: e.target.value })}
            />
            <InlineError>{err('cutoff_time')}</InlineError>
          </div>
        </td>
        <td className={cn(CELL, bg)}>
          <DeadlineRuleEditor
            kind={d.deadline_kind}
            by={d.deadline_by}
            hours={d.deadline_hours}
            rowLabel={rowLabel}
            onChange={setDraft}
            errors={{
              kind: errExact('deadline_rule') ?? errExact('deadline_rule.kind'),
              by: err('deadline_rule.by'),
              hours: err('deadline_rule.hours'),
            }}
          />
        </td>
        <td className={cn(CELL, bg)}>
          <div className="ml-auto flex w-28 flex-col items-end gap-0.5">
            <NumberInput
              size="sm"
              step={100}
              value={d.lateness_penalty_per_min}
              invalid={!!err('lateness_penalty_per_min')}
              aria-label={t('master.sla.latenessOf', { name: rowLabel })}
              onChange={(v) => setDraft({ lateness_penalty_per_min: v })}
            />
            {err('lateness_penalty_per_min') ? (
              <InlineError>{err('lateness_penalty_per_min')}</InlineError>
            ) : (
              <span className="num text-2xs text-slate-500">{t('master.sla.perMinute', { amount: f.money(Number.isFinite(d.lateness_penalty_per_min) ? d.lateness_penalty_per_min : null) })}</span>
            )}
          </div>
        </td>
        <td className={cn(CELL, bg)}>
          <div className="ml-auto flex w-32 flex-col items-end gap-0.5">
            <NumberInput
              size="sm"
              step={10000}
              value={d.unserved_penalty}
              invalid={!!err('unserved_penalty')}
              aria-label={t('master.sla.unservedOf', { name: rowLabel })}
              onChange={(v) => setDraft({ unserved_penalty: v })}
            />
            {err('unserved_penalty') ? (
              <InlineError>{err('unserved_penalty')}</InlineError>
            ) : (
              <span className="num text-2xs text-slate-500">{f.money(Number.isFinite(d.unserved_penalty) ? d.unserved_penalty : null)}</span>
            )}
          </div>
        </td>
        <td className={cn(CELL, bg)}>
          <Checkbox
            checked={d.hard_deadline}
            aria-label={t('master.sla.hardDeadlineOf', { name: rowLabel })}
            onChange={(e) => setDraft({ hard_deadline: e.target.checked })}
            className="mt-1.5"
          />
          <InlineError>{err('hard_deadline')}</InlineError>
        </td>
        <td className={cn(CELL, bg)}>
          <CompactSkillsEditor value={d.required_skills} onChange={(v) => setDraft({ required_skills: v })} suggestions={skillSuggestions} rowLabel={rowLabel} />
          <InlineError>{err('required_skills')}</InlineError>
        </td>
        <td className={cn(CELL, bg)}>
          <CompactVehicleTypes value={d.allowed_vehicle_types} onChange={(v) => setDraft({ allowed_vehicle_types: v })} rowLabel={rowLabel} />
          <InlineError>{err('allowed_vehicle_types')}</InlineError>
        </td>
        <td className={cn(CELL, bg)}>
          <Checkbox
            checked={d.dynamic_insertion}
            aria-label={t('master.sla.dynamicInsertionOf', { name: rowLabel })}
            onChange={(e) => setDraft({ dynamic_insertion: e.target.checked })}
            className="mt-1.5"
          />
          <InlineError>{err('dynamic_insertion')}</InlineError>
        </td>
        <td className={cn(CELL, bg)}>
          <div className="ml-auto w-16">
            <NumberInput
              size="sm"
              step={1}
              min={MIN_PRIORITY}
              max={MAX_PRIORITY}
              value={d.priority}
              invalid={!!err('priority')}
              aria-label={t('master.sla.priorityOf', { name: rowLabel })}
              onChange={(v) => setDraft({ priority: v })}
            />
          </div>
          <InlineError>{err('priority')}</InlineError>
        </td>
        <td className={cn(CELL, bg)}>
          <ColorInput value={d.color} onChange={(v) => setDraft({ color: v })} invalid={!!err('color')} rowLabel={rowLabel} />
          <InlineError>{err('color')}</InlineError>
        </td>
        <td className={cn(CELL, bg)}>
          <Switch
            size="sm"
            checked={d.is_active}
            onChange={(v) => setDraft({ is_active: v })}
            label={d.is_active ? t('common.active') : t('common.inactive')}
            className="mt-1"
          />
        </td>
        <td className={cn(CELL, bg, 'num text-right')}>{st ? t('master.sla.versionValue', { version: st.version }) : EMPTY}</td>
        <td className={cn(CELL, bg, 'whitespace-nowrap')}>{st ? <UpdatedCell st={st} /> : EMPTY}</td>
        <td className={cn(CELL, STICKY_RIGHT, bg)}>
          <div className="flex flex-col items-stretch gap-1">
            <Button size="xs" variant="primary" icon={<CheckIcon className="size-3.5" aria-hidden />} loading={mutation.isPending} onClick={save}>
              {st ? t('common.save') : t('common.create')}
            </Button>
            <Button size="xs" variant="ghost" icon={<XIcon className="size-3.5" aria-hidden />} disabled={mutation.isPending} onClick={() => void cancel()}>
              {t('common.cancel')}
            </Button>
          </div>
        </td>
      </tr>
      {showMessages && (
        <tr className="border-b border-blue-100">
          <td colSpan={SLA_COLUMNS} className={cn('px-2.5 pb-2.5', bg)}>
            <div className="sticky left-2.5 flex max-w-3xl flex-col gap-2">
              {stale && st && (
                <Notice
                  tone="warning"
                  action={
                    <Button size="xs" onClick={() => onChange({ draft: draftFrom(st), baseVersion: st.version, submitted: false })}>
                      {t('master.sla.reloadLatest')}
                    </Button>
                  }
                >
                  {t('master.sla.staleVersion', { version: st.version, by: st.updated_by ?? t('master.sla.historySystem') })}
                </Notice>
              )}
              <UnmappedServerErrors error={mutation.error} known={KNOWN_FIELDS} />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function UpdatedCell({ st }: { st: ServiceType }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <div className="text-xs">
      <p className="num text-slate-700">{f.dateTime(st.updated_at)}</p>
      <p className="text-slate-500">{st.updated_by ?? t('master.sla.historySystem')}</p>
    </div>
  );
}
