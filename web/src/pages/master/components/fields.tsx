// Field widgets shared by several master-data editors.
import { useId, useMemo, useState, type KeyboardEvent, type SelectHTMLAttributes } from 'react';
import { ChevronDownIcon, PlusIcon, XIcon } from 'lucide-react';
import { useDepots } from '@/api/hooks/depots';
import type { Depot, VehicleType } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox, Input, Select, type InputProps } from '@/components/ui/form';
import { Popover } from '@/components/ui/Popover';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { KNOWN_SKILLS, VEHICLE_TYPES, isKnownSkill, numberOrNaN, numberValue, uniqueStrings } from './validation';

// ---- numbers -----------------------------------------------------------------------------------------

/**
 * Right-aligned numeric input bound to a number state (NaN = empty). Accepts the id / aria /
 * `invalid` props that <Field> injects into its child.
 */
export function NumberInput({
  value,
  onChange,
  step,
  min = 0,
  className,
  ...rest
}: { value: number; onChange: (v: number) => void; step?: number | 'any'; min?: number } & Omit<InputProps, 'value' | 'onChange' | 'type' | 'step' | 'min'>) {
  return (
    <Input
      {...rest}
      type="number"
      inputMode="decimal"
      min={min}
      step={step}
      className={cn('num text-right', className)}
      value={numberValue(value)}
      onChange={(e) => onChange(numberOrNaN(e.target.value))}
    />
  );
}

// ---- depots ------------------------------------------------------------------------------------------

/** id → Depot over GET /depots (accessible depots, including inactive ones). */
export function useDepotLookup(): { depots: Depot[]; byId: Map<string, Depot>; isPending: boolean } {
  const q = useDepots();
  return useMemo(() => {
    const depots = q.data ?? [];
    return { depots, byId: new Map(depots.map((d) => [d.id, d])), isPending: q.isPending };
  }, [q.data, q.isPending]);
}

type DepotSelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'value' | 'onChange'> & {
  value: string;
  onChange: (id: string) => void;
  /** Label of the empty option ("Semua depo" for filters); omit to force a choice. */
  placeholder?: string;
  size?: 'sm' | 'md';
  invalid?: boolean;
  /** Hide inactive depots (e.g. when creating a new record). Keeps the current value visible. */
  activeOnly?: boolean;
};

export function DepotSelect({ value, onChange, placeholder, activeOnly, ...rest }: DepotSelectProps) {
  const { t } = useI18n();
  const { depots, isPending } = useDepotLookup();
  const options = depots
    .filter((d) => !activeOnly || d.is_active || d.id === value)
    .map((d) => ({ value: d.id, label: `${d.code} · ${d.name}${d.is_active ? '' : ` (${t('common.inactive')})`}` }));
  return (
    <Select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={rest.disabled || isPending}
      placeholder={isPending ? t('common.loading') : placeholder}
      options={options}
    />
  );
}

// ---- vehicle types -----------------------------------------------------------------------------------

/** Checkbox group of vehicle types. `emptyHint` explains what an empty list means for this field. */
export function VehicleTypeChecks({
  value,
  onChange,
  disabled,
  label,
  emptyHint,
  id,
}: {
  value: VehicleType[];
  onChange: (v: VehicleType[]) => void;
  disabled?: boolean;
  label: string;
  emptyHint?: string;
  id?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div id={id} role="group" aria-label={label} className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
        {VEHICLE_TYPES.map((vt) => (
          <VehicleTypeCheck key={vt} type={vt} checked={value.includes(vt)} disabled={disabled} onToggle={(on) => onChange(on ? VEHICLE_TYPES.filter((x) => x === vt || value.includes(x)) : value.filter((x) => x !== vt))} />
        ))}
      </div>
      {value.length === 0 && emptyHint && <p className="text-xs text-slate-500">{emptyHint}</p>}
    </div>
  );
}

function VehicleTypeCheck({ type, checked, disabled, onToggle }: { type: VehicleType; checked: boolean; disabled?: boolean; onToggle: (on: boolean) => void }) {
  const { t } = useI18n();
  return <Checkbox label={t(`enum.vehicleType.${type}`)} checked={checked} disabled={disabled} onChange={(e) => onToggle(e.target.checked)} />;
}

/** "Motor, Van" or the given fallback when the list is empty. */
export function useVehicleTypesText() {
  const { t } = useI18n();
  return (types: VehicleType[], emptyLabel: string) => (types.length === 0 ? emptyLabel : types.map((vt) => t(`enum.vehicleType.${vt}`)).join(', '));
}

// ---- skills -------------------------------------------------------------------------------------------

export function useSkillLabel() {
  const { tOr } = useI18n();
  return (skill: string) => tOr(`enum.skill.${skill}`, skill);
}

/** Read-only skill chips (known skills translated, custom ones as typed). */
export function SkillBadges({ skills, emptyLabel }: { skills: string[]; emptyLabel?: string }) {
  const label = useSkillLabel();
  if (skills.length === 0) return <span className="text-slate-500">{emptyLabel ?? EMPTY}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {skills.map((s) => (
        <Badge key={s} tone={isKnownSkill(s) ? 'info' : 'neutral'}>
          {label(s)}
        </Badge>
      ))}
    </span>
  );
}

/** Custom skill codes are stored lower-case with underscores ("forklift", "b3_license"). */
export function normalizeSkill(v: string): string {
  return v.trim().toLowerCase().replace(/\s+/g, '_');
}

function CustomSkillInput({ onAdd, suggestions, disabled }: { onAdd: (skill: string) => void; suggestions: string[]; disabled?: boolean }) {
  const { t } = useI18n();
  const id = useId();
  const [draft, setDraft] = useState('');
  const add = () => {
    const s = normalizeSkill(draft);
    if (!s) return;
    onAdd(s);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      add();
    }
  };
  return (
    <div className="flex items-center gap-1.5">
      <label htmlFor={id} className="sr-only">
        {t('master.skills.custom')}
      </label>
      <Input
        id={id}
        size="sm"
        value={draft}
        disabled={disabled}
        placeholder={t('master.skills.customPlaceholder')}
        list={suggestions.length ? `${id}-list` : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKey}
        className="max-w-56"
      />
      {suggestions.length > 0 && (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
      <Button size="sm" variant="secondary" icon={<PlusIcon className="size-3.5" aria-hidden />} disabled={disabled || !normalizeSkill(draft)} onClick={add}>
        {t('common.add')}
      </Button>
    </div>
  );
}

/**
 * Inline skills editor: checkboxes for the known skills plus free-text custom skills
 * (removable chips). `suggestions` = custom skills already used elsewhere.
 */
export function SkillsEditor({
  value,
  onChange,
  disabled,
  label,
  suggestions = [],
}: {
  value: string[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
  label: string;
  suggestions?: string[];
}) {
  const { t } = useI18n();
  const skillLabel = useSkillLabel();
  const custom = value.filter((s) => !isKnownSkill(s));
  const toggle = (s: string, on: boolean) => onChange(on ? uniqueStrings([...value, s]) : value.filter((x) => x !== s));
  return (
    <div className="flex flex-col gap-2" role="group" aria-label={label}>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
        {KNOWN_SKILLS.map((s) => (
          <Checkbox key={s} label={skillLabel(s)} checked={value.includes(s)} disabled={disabled} onChange={(e) => toggle(s, e.target.checked)} />
        ))}
      </div>
      {custom.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('master.skills.customList')}>
          {custom.map((s) => (
            <li key={s} className="inline-flex h-6 items-center gap-1 rounded border border-slate-300 bg-slate-50 pr-0.5 pl-2 text-xs text-slate-800">
              {s}
              {!disabled && (
                <button
                  type="button"
                  className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
                  aria-label={t('master.skills.removeCustom', { skill: s })}
                  onClick={() => toggle(s, false)}
                >
                  <XIcon className="size-3" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <CustomSkillInput
          disabled={disabled}
          suggestions={suggestions.filter((s) => !isKnownSkill(s) && !value.includes(s))}
          onAdd={(s) => toggle(s, true)}
        />
      )}
    </div>
  );
}

/** Compact skills picker for dense grids (popover with checkboxes + custom input). */
export function SkillsPopover({
  value,
  onChange,
  label,
  suggestions = [],
  invalid,
  emptyLabel,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  label: string;
  suggestions?: string[];
  invalid?: boolean;
  emptyLabel: string;
}) {
  const skillLabel = useSkillLabel();
  const summary = value.length === 0 ? emptyLabel : value.map(skillLabel).join(', ');
  const options = uniqueStrings([...KNOWN_SKILLS, ...suggestions, ...value]);
  const toggle = (s: string, on: boolean) => onChange(on ? uniqueStrings([...value, s]) : value.filter((x) => x !== s));
  return (
    <Popover
      label={label}
      panelClassName="w-64"
      trigger={(p) => (
        <button
          type="button"
          {...p}
          aria-label={`${label}: ${summary}`}
          className={cn(
            'inline-flex h-7 w-full min-w-28 items-center justify-between gap-1 rounded-md border bg-white px-2 text-left text-xs shadow-xs hover:border-slate-400',
            invalid ? 'border-red-500' : 'border-slate-300',
          )}
        >
          <span className={cn('truncate', value.length === 0 && 'text-slate-500')}>{summary}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-slate-500" aria-hidden />
        </button>
      )}
    >
      <div className="flex flex-col gap-1 p-1">
        <div className="max-h-56 overflow-y-auto">
          {options.map((s) => (
            <label key={s} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-slate-100">
              <input type="checkbox" className="size-4 accent-blue-700" checked={value.includes(s)} onChange={(e) => toggle(s, e.target.checked)} />
              <span className="text-sm text-slate-800">{skillLabel(s)}</span>
            </label>
          ))}
        </div>
        <div className="border-t border-slate-100 pt-1.5">
          <CustomSkillInput suggestions={[]} onAdd={(s) => toggle(s, true)} />
        </div>
      </div>
    </Popover>
  );
}
