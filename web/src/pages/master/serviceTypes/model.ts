// SLA matrix editing model (no React): row drafts, validation (i18n keys), PATCH building and the
// before → after diff used by the history drawer.
import type { DeadlineRule, ServiceType, VehicleType } from '@/api/types';
import type { ServiceTypeCreate, ServiceTypeUpdate } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { categoricalColor } from '@/lib/status';
import { changedFields, isHHMM, isHexColor, isValidServiceCode, makeDeadlineRule, uniqueStrings, validateDeadlineRule } from '../components/validation';

/** Server limits (POST /service-types). */
export const MAX_LATENESS_PENALTY = 10_000_000;
export const MAX_UNSERVED_PENALTY = 1_000_000_000;
export const MIN_PRIORITY = 1;
export const MAX_PRIORITY = 10;

/** Key of the "new service type" draft row. */
export const NEW_ROW = '__new__';

/** Editable copy of one SLA matrix row. `deadline_by` / `deadline_hours` are kept while switching kinds. */
export interface StDraft {
  code: string;
  name_id: string;
  name_en: string;
  cutoff_time: string;
  deadline_kind: DeadlineRule['kind'];
  deadline_by: string;
  deadline_hours: number; // NaN = empty
  lateness_penalty_per_min: number;
  unserved_penalty: number;
  hard_deadline: boolean;
  required_skills: string[];
  allowed_vehicle_types: VehicleType[];
  dynamic_insertion: boolean;
  priority: number;
  color: string;
  is_active: boolean;
}

/** One row in edit mode: the draft, the version it started from and whether a save was attempted. */
export interface RowEdit {
  draft: StDraft;
  baseVersion: number;
  submitted: boolean;
}

export function draftFrom(st: ServiceType): StDraft {
  const r = st.deadline_rule;
  return {
    code: st.code,
    name_id: st.name_id,
    name_en: st.name_en,
    cutoff_time: st.cutoff_time,
    deadline_kind: r.kind,
    deadline_by: r.kind === 'same_day' || r.kind === 'next_day' ? r.by : '21:00',
    deadline_hours: r.kind === 'within_hours' ? r.hours : 4,
    lateness_penalty_per_min: st.lateness_penalty_per_min,
    unserved_penalty: st.unserved_penalty,
    hard_deadline: st.hard_deadline,
    required_skills: [...st.required_skills],
    allowed_vehicle_types: [...st.allowed_vehicle_types],
    dynamic_insertion: st.dynamic_insertion,
    priority: st.priority,
    color: st.color,
    is_active: st.is_active,
  };
}

/** Defaults for a new service type (same values the server uses when fields are omitted). */
export function newDraft(index: number): StDraft {
  return {
    code: '',
    name_id: '',
    name_en: '',
    cutoff_time: '14:00',
    deadline_kind: 'same_day',
    deadline_by: '21:00',
    deadline_hours: 4,
    lateness_penalty_per_min: 0,
    unserved_penalty: 0,
    hard_deadline: false,
    required_skills: [],
    allowed_vehicle_types: [],
    dynamic_insertion: false,
    priority: 5,
    color: categoricalColor(index),
    is_active: true,
  };
}

export function draftDeadlineRule(d: StDraft): DeadlineRule {
  return makeDeadlineRule(d.deadline_kind, d.deadline_by, Number.isFinite(d.deadline_hours) ? d.deadline_hours : null);
}

/** Body fields shared by POST and PATCH (everything except `code` and the concurrency token). */
export function draftToUpdate(d: StDraft): Required<Omit<ServiceTypeUpdate, 'expected_version'>> {
  return {
    name_id: d.name_id.trim(),
    name_en: d.name_en.trim(),
    cutoff_time: d.cutoff_time,
    deadline_rule: draftDeadlineRule(d),
    lateness_penalty_per_min: d.lateness_penalty_per_min,
    unserved_penalty: d.unserved_penalty,
    hard_deadline: d.hard_deadline,
    required_skills: uniqueStrings(d.required_skills),
    allowed_vehicle_types: d.allowed_vehicle_types,
    dynamic_insertion: d.dynamic_insertion,
    priority: d.priority,
    color: d.color.toLowerCase(),
    is_active: d.is_active,
  };
}

export function draftToCreate(d: StDraft): ServiceTypeCreate {
  return { code: d.code.trim(), ...draftToUpdate(d) };
}

/** Only the fields that differ from the saved row (PATCH bumps the version server-side). */
export function draftPatch(original: ServiceType, d: StDraft): ServiceTypeUpdate {
  return changedFields(draftToUpdate(draftFrom(original)), draftToUpdate(d));
}

export function isDraftDirty(original: ServiceType | undefined, d: StDraft): boolean {
  return !original || Object.keys(draftPatch(original, d)).length > 0;
}

const isIntIn = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

/** Client errors keyed by contract field (`deadline_rule.by`, `deadline_rule.hours` for the rule). */
export function validateDraft(d: StDraft, creating: boolean, existingCodes: string[]): Record<string, TKey> {
  const e: Record<string, TKey> = {};
  if (creating) {
    const code = d.code.trim();
    if (!code) e.code = 'common.required';
    else if (!isValidServiceCode(code)) e.code = 'master.sla.codeInvalid';
    else if (existingCodes.includes(code)) e.code = 'master.sla.codeTaken';
  }
  if (!d.name_id.trim()) e.name_id = 'common.required';
  else if (d.name_id.trim().length > 100) e.name_id = 'master.val.tooLong100';
  if (!d.name_en.trim()) e.name_en = 'common.required';
  else if (d.name_en.trim().length > 100) e.name_en = 'master.val.tooLong100';
  if (!isHHMM(d.cutoff_time)) e.cutoff_time = 'master.val.timeInvalid';
  const rule = validateDeadlineRule(draftDeadlineRule(d));
  if (rule.by) e['deadline_rule.by'] = rule.by;
  if (rule.hours) e['deadline_rule.hours'] = rule.hours;
  if (!isIntIn(d.lateness_penalty_per_min, 0, MAX_LATENESS_PENALTY)) e.lateness_penalty_per_min = 'master.sla.latenessRange';
  if (!isIntIn(d.unserved_penalty, 0, MAX_UNSERVED_PENALTY)) e.unserved_penalty = 'master.sla.unservedRange';
  if (!isIntIn(d.priority, MIN_PRIORITY, MAX_PRIORITY)) e.priority = 'master.sla.priorityRange';
  if (!isHexColor(d.color)) e.color = 'master.sla.colorInvalid';
  return e;
}

// ---- history diff -------------------------------------------------------------------------------------

/** Field order of the SLA matrix (history diff rows follow it). */
export const SLA_FIELDS = [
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
] as const;

/** Audit metadata that changes on every save and is shown in the entry header instead. */
const META_FIELDS = new Set(['name', 'version', 'updated_at', 'updated_by']);

export function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Keys whose value differs between two snapshots, in SLA matrix order (unknown keys last). */
export function changedKeys(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const differs = [...keys].filter(
    (k) => !META_FIELDS.has(k) && JSON.stringify(before?.[k] ?? null) !== JSON.stringify(after?.[k] ?? null),
  );
  const order = (k: string) => {
    const i = (SLA_FIELDS as readonly string[]).indexOf(k);
    return i < 0 ? SLA_FIELDS.length : i;
  };
  return differs.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

/** Initial values of a creation entry (no `before`), in SLA matrix order. */
export function createdKeys(after: Record<string, unknown> | null): string[] {
  if (!after) return [];
  return Object.keys(after)
    .filter((k) => !META_FIELDS.has(k))
    .sort((a, b) => {
      const ia = (SLA_FIELDS as readonly string[]).indexOf(a);
      const ib = (SLA_FIELDS as readonly string[]).indexOf(b);
      return (ia < 0 ? SLA_FIELDS.length : ia) - (ib < 0 ? SLA_FIELDS.length : ib) || a.localeCompare(b);
    });
}

/** Narrows an unknown snapshot value to a DeadlineRule (history entries are untyped JSON). */
export function asDeadlineRule(v: unknown): DeadlineRule | null {
  const r = asRecord(v);
  if (!r) return null;
  if ((r.kind === 'same_day' || r.kind === 'next_day') && typeof r.by === 'string') return { kind: r.kind, by: r.by };
  if (r.kind === 'within_hours' && typeof r.hours === 'number') return { kind: 'within_hours', hours: r.hours };
  if (r.kind === 'customer_window') return { kind: 'customer_window' };
  return null;
}
