// Compact cell editors for the SLA matrix grid. They render inline (no popovers) so nothing is
// clipped by the horizontally scrolling table.
import { useId, useState, type KeyboardEvent } from 'react';
import { PlusIcon } from 'lucide-react';
import type { DeadlineRule, VehicleType } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { IconButton } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { useFormat } from '@/lib/useFormat';
import { useSkillLabel, normalizeSkill } from '../components/fields';
import { InlineError } from '../components/forms';
import { DEADLINE_KINDS, KNOWN_SKILLS, VEHICLE_TYPES, isHexColor, numberOrNaN, numberValue, uniqueStrings } from '../components/validation';

/** "Hari yang sama, paling lambat 20:00" style description of a deadline rule. */
export function useDeadlineText() {
  const { t } = useI18n();
  const f = useFormat();
  return (rule: DeadlineRule): string => {
    switch (rule.kind) {
      case 'same_day':
        return t('master.sla.dlSameDay', { by: rule.by });
      case 'next_day':
        return t('master.sla.dlNextDay', { by: rule.by });
      case 'within_hours':
        return t('master.sla.dlWithinHours', { hours: f.number(rule.hours, 1) });
      default:
        return t('master.sla.dlCustomerWindow');
    }
  };
}

const KIND_HINT = {
  same_day: 'master.sla.dlSameDayHint',
  next_day: 'master.sla.dlNextDayHint',
  within_hours: 'master.sla.dlWithinHoursHint',
  customer_window: 'master.sla.dlCustomerWindowHint',
} as const;

/** Deadline rule editor: kind + `by` (same_day / next_day) or `hours` (within_hours). */
export function DeadlineRuleEditor({
  kind,
  by,
  hours,
  onChange,
  rowLabel,
  errors,
}: {
  kind: DeadlineRule['kind'];
  by: string;
  hours: number;
  onChange: (patch: { deadline_kind?: DeadlineRule['kind']; deadline_by?: string; deadline_hours?: number }) => void;
  rowLabel: string;
  errors: { kind: string | null; by: string | null; hours: string | null };
}) {
  const { t } = useI18n();
  return (
    <div className="flex w-44 flex-col gap-1">
      <Select
        size="sm"
        value={kind}
        invalid={!!errors.kind}
        aria-label={t('master.sla.deadlineKindOf', { name: rowLabel })}
        title={t(KIND_HINT[kind])}
        onChange={(e) => onChange({ deadline_kind: e.target.value as DeadlineRule['kind'] })}
        options={DEADLINE_KINDS.map((k) => ({ value: k, label: t(`enum.deadlineRule.${k}`) }))}
      />
      {(kind === 'same_day' || kind === 'next_day') && (
        <div className="flex items-center gap-1.5">
          <span className="text-xs text-slate-600">{t('master.sla.byLabel')}</span>
          <Input
            size="sm"
            type="time"
            step={60}
            className="num w-24"
            value={by}
            invalid={!!errors.by}
            aria-label={t('master.sla.deadlineByOf', { name: rowLabel })}
            onChange={(e) => onChange({ deadline_by: e.target.value })}
          />
        </div>
      )}
      {kind === 'within_hours' && (
        <div className="flex items-center gap-1.5">
          <Input
            size="sm"
            type="number"
            inputMode="decimal"
            min={0.5}
            max={168}
            step={0.5}
            className="num w-20 text-right"
            value={numberValue(hours)}
            invalid={!!errors.hours}
            aria-label={t('master.sla.deadlineHoursOf', { name: rowLabel })}
            onChange={(e) => onChange({ deadline_hours: numberOrNaN(e.target.value) })}
          />
          <span className="text-xs text-slate-600">{t('master.sla.hoursUnit')}</span>
        </div>
      )}
      <p className="text-2xs leading-4 text-slate-500">{t(KIND_HINT[kind])}</p>
      <InlineError>{errors.by ?? errors.hours ?? errors.kind}</InlineError>
    </div>
  );
}

/** Vertical skill checklist (known skills + custom ones) with a small "add skill" input. */
export function CompactSkillsEditor({
  value,
  onChange,
  suggestions,
  rowLabel,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  suggestions: string[];
  rowLabel: string;
}) {
  const { t } = useI18n();
  const skillLabel = useSkillLabel();
  const inputId = useId();
  const [draft, setDraft] = useState('');
  const options = uniqueStrings([...KNOWN_SKILLS, ...suggestions, ...value]);
  const toggle = (s: string, on: boolean) => onChange(on ? uniqueStrings([...value, s]) : value.filter((x) => x !== s));
  const add = () => {
    const s = normalizeSkill(draft);
    if (!s) return;
    toggle(s, true);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      add();
    }
  };
  return (
    <div className="flex w-44 flex-col gap-1" role="group" aria-label={t('master.sla.requiredSkillsOf', { name: rowLabel })}>
      {options.map((s) => (
        <label key={s} className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-800">
          <input type="checkbox" className="size-3.5 accent-blue-700" checked={value.includes(s)} onChange={(e) => toggle(s, e.target.checked)} />
          {skillLabel(s)}
        </label>
      ))}
      <div className="mt-0.5 flex items-center gap-1">
        <label htmlFor={inputId} className="sr-only">
          {t('master.skills.custom')}
        </label>
        <Input
          id={inputId}
          size="sm"
          value={draft}
          placeholder={t('master.sla.addSkill')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          className="w-32"
        />
        <IconButton size="xs" variant="secondary" label={t('master.sla.addSkillAria')} icon={<PlusIcon className="size-3" />} disabled={!normalizeSkill(draft)} onClick={add} />
      </div>
    </div>
  );
}

/** Two-column vehicle-type checklist; [] = any type. */
export function CompactVehicleTypes({ value, onChange, rowLabel }: { value: VehicleType[]; onChange: (v: VehicleType[]) => void; rowLabel: string }) {
  const { t } = useI18n();
  const toggle = (vt: VehicleType, on: boolean) => onChange(on ? VEHICLE_TYPES.filter((x) => x === vt || value.includes(x)) : value.filter((x) => x !== vt));
  return (
    <div className="flex w-44 flex-col gap-1">
      <div role="group" aria-label={t('master.sla.allowedTypesOf', { name: rowLabel })} className="grid grid-cols-2 gap-x-2 gap-y-1">
        {VEHICLE_TYPES.map((vt) => (
          <label key={vt} className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-800">
            <input type="checkbox" className="size-3.5 accent-blue-700" checked={value.includes(vt)} onChange={(e) => toggle(vt, e.target.checked)} />
            {t(`enum.vehicleType.${vt}`)}
          </label>
        ))}
      </div>
      {value.length === 0 && <p className="text-2xs leading-4 text-slate-500">{t('master.sla.anyVehicleHint')}</p>}
    </div>
  );
}

/** Colour picker + hex text input (the text input accepts typing a full #rrggbb value). */
export function ColorInput({ value, onChange, invalid, rowLabel }: { value: string; onChange: (v: string) => void; invalid?: boolean; rowLabel: string }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="color"
        value={isHexColor(value) ? value.toLowerCase() : '#64748b'}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t('master.sla.colorPickerOf', { name: rowLabel })}
        className={cn('h-7 w-8 shrink-0 cursor-pointer rounded border bg-white p-0.5', invalid ? 'border-red-500' : 'border-slate-300')}
      />
      <Input
        size="sm"
        value={value}
        maxLength={7}
        spellCheck={false}
        invalid={invalid}
        aria-label={t('master.sla.colorHexOf', { name: rowLabel })}
        className="w-20 font-mono"
        onChange={(e) => onChange(e.target.value.trim())}
      />
    </div>
  );
}
