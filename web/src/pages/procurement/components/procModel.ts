// Pure helpers shared by the procurement pages (unit-tested in procModel.test.ts).
import type { ProcurementPolicy, WeightPart } from '@/api/types';
import type { PolicyPatch } from '@/api/payloads';
import type { TKey, TParams } from '@/i18n/core';

/** '×1,30' / '×1.30' (multipliers always show two decimals). */
export function formatMultiplier(w: number, locale: 'id' | 'en'): string {
  const s = w.toFixed(2);
  return `×${locale === 'id' ? s.replace('.', ',') : s}`;
}

/** Tailwind text colour for a weight: up = green, down = red, neutral within ±3 %. */
export function weightTone(w: number): string {
  if (w >= 1.03) return 'text-green-700';
  if (w <= 0.97) return 'text-red-700';
  return 'text-slate-600';
}

/** 'lebaran:-3' → { event: 'lebaran', offset: -3 }; period events have offset 0. */
export function parseEventKey(key: string): { event: string; offset: number } {
  const i = key.lastIndexOf(':');
  if (i < 0) return { event: key, offset: 0 };
  const n = Number(key.slice(i + 1));
  return { event: key.slice(0, i), offset: Number.isFinite(n) ? n : 0 };
}

/** H-3 / H / H+2 (Indonesian convention for days around an event anchor). */
export function offsetLabel(offset: number): string {
  if (offset === 0) return 'H';
  return offset < 0 ? `H${offset}` : `H+${offset}`;
}

type Translate = (key: TKey, params?: TParams) => string;
type TranslateOr = (key: string, fallback: string, params?: TParams) => string;

/** Readable name of a weight part: weekday, month, 'Lebaran H-3', 'gajian'. */
export function weightPartLabel(p: Pick<WeightPart, 'factor' | 'key'>, t: Translate, tOr: TranslateOr): string {
  if (p.factor === 'dow') return tOr(`enum.weekday.${p.key}`, p.key);
  if (p.factor === 'month') return tOr(`enum.month.${p.key}`, p.key);
  if (p.factor === 'payday') return t('proc.common.payday');
  const { event, offset } = parseEventKey(p.key);
  const name = tOr(`enum.event.${event}`, event);
  return offset === 0 && !['lebaran', 'nataru', 'idul_adha', 'imlek', 'ramadan'].includes(event) ? name : `${name} ${offsetLabel(offset)}`;
}

/** Event keys of one anchored event, sorted by offset. */
export function eventCurve<T extends { factor: string; key: string }>(items: T[], event: string): T[] {
  return items
    .filter((i) => i.factor === 'event' && parseEventKey(i.key).event === event)
    .sort((a, b) => parseEventKey(a.key).offset - parseEventKey(b.key).offset);
}

// ---- policy form -----------------------------------------------------------------------------------

export interface PolicyForm {
  risk_interval_minutes: string;
  thresholds: Record<'A' | 'B' | 'C', { critical: string; warning: string }>;
  hysteresis_pp: string;
  critical_on_expected_stockout: boolean;
  auto_request: boolean;
  service_level_pct: string;
  lead_store_h: string;
  lead_dark_h: string;
  buffer_h: string;
  loading_minutes: string;
  auto_approve_max_value: string;
  batch_cutoff_minutes: string;
  ack_escalation_minutes: string;
  sourcing_level: '0' | '1' | '2';
  cost_per_case_km: string;
  drop_cost: string;
  deviation_penalty_per_case: string;
  dc_safety_days: string;
  po_service_level_pct: string;
  po_review_days: string;
  order_cost: string;
  holding_rate_pct: string;
  eoq_min_lot: boolean;
  truck_ban_pct: string;
  backroom_pct: string;
  store_open: string;
  store_close: string;
  dark_open: string;
  dark_close: string;
  regular_arrival_time: string;
}

const pct = (v: number) => String(Math.round(v * 1000) / 10);

export function policyToForm(p: ProcurementPolicy): PolicyForm {
  const th = (c: 'A' | 'B' | 'C') => ({ critical: pct(p.risk_thresholds[c].critical), warning: pct(p.risk_thresholds[c].warning) });
  return {
    risk_interval_minutes: String(p.risk_interval_minutes),
    thresholds: { A: th('A'), B: th('B'), C: th('C') },
    hysteresis_pp: pct(p.hysteresis),
    critical_on_expected_stockout: p.critical_on_expected_stockout,
    auto_request: p.auto_request,
    service_level_pct: pct(p.service_level),
    lead_store_h: String(p.emergency_lead_hours.store),
    lead_dark_h: String(p.emergency_lead_hours.dark_store),
    buffer_h: String(p.needed_by_buffer_hours),
    loading_minutes: String(p.loading_minutes),
    auto_approve_max_value: String(p.auto_approve_max_value),
    batch_cutoff_minutes: String(p.batch_cutoff_minutes),
    ack_escalation_minutes: String(p.ack_escalation_minutes),
    sourcing_level: String(p.sourcing_level) as PolicyForm['sourcing_level'],
    cost_per_case_km: String(p.cost_per_case_km),
    drop_cost: String(p.drop_cost),
    deviation_penalty_per_case: String(p.deviation_penalty_per_case),
    dc_safety_days: String(p.dc_safety_days),
    po_service_level_pct: pct(p.po_service_level),
    po_review_days: String(p.po_review_days),
    order_cost: String(p.order_cost),
    holding_rate_pct: pct(p.holding_cost_rate),
    eoq_min_lot: p.eoq_min_lot,
    truck_ban_pct: pct(p.truck_ban_capacity_factor),
    backroom_pct: pct(p.backroom_factor),
    store_open: p.trading_hours.store[0],
    store_close: p.trading_hours.store[1],
    dark_open: p.trading_hours.dark_store[0],
    dark_close: p.trading_hours.dark_store[1],
    regular_arrival_time: p.regular_arrival_time,
  };
}

export type PolicyErrors = Partial<Record<string, TKey>>;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Validates the form (same limits as the server) and builds the PUT body. */
export function validatePolicyForm(f: PolicyForm): { errors: PolicyErrors; body: PolicyPatch | null } {
  const errors: PolicyErrors = {};
  const num = (key: string, v: string, min: number, max: number, integer = false): number => {
    const n = Number(v.replace(',', '.'));
    if (v.trim() === '' || !Number.isFinite(n)) errors[key] = 'proc.form.errNumber';
    else if (integer && !Number.isInteger(n)) errors[key] = 'proc.form.errInteger';
    else if (n < min || n > max) errors[key] = 'proc.form.errRange';
    return n;
  };
  const time = (key: string, v: string) => {
    if (!HHMM.test(v)) errors[key] = 'proc.form.errTime';
    return v;
  };
  const thresholds = {} as ProcurementPolicy['risk_thresholds'];
  for (const c of ['A', 'B', 'C'] as const) {
    const crit = num(`th.${c}.critical`, f.thresholds[c].critical, 5, 99) / 100;
    const warn = num(`th.${c}.warning`, f.thresholds[c].warning, 1, 95) / 100;
    if (!errors[`th.${c}.critical`] && !errors[`th.${c}.warning`] && warn >= crit) errors[`th.${c}.warning`] = 'proc.form.errWarnBelowCritical';
    thresholds[c] = { critical: crit, warning: warn };
  }
  const storeOpen = time('store_open', f.store_open);
  const storeClose = time('store_close', f.store_close);
  const darkOpen = time('dark_open', f.dark_open);
  const darkClose = time('dark_close', f.dark_close);
  if (!errors.store_close && !errors.store_open && storeClose <= storeOpen) errors.store_close = 'proc.form.errCloseAfterOpen';
  if (!errors.dark_close && !errors.dark_open && darkClose <= darkOpen) errors.dark_close = 'proc.form.errCloseAfterOpen';
  const body: PolicyPatch = {
    risk_interval_minutes: num('risk_interval_minutes', f.risk_interval_minutes, 5, 1440, true),
    risk_thresholds: thresholds,
    hysteresis: num('hysteresis_pp', f.hysteresis_pp, 0, 30) / 100,
    critical_on_expected_stockout: f.critical_on_expected_stockout,
    auto_request: f.auto_request,
    service_level: num('service_level_pct', f.service_level_pct, 50, 99.9) / 100,
    emergency_lead_hours: { store: num('lead_store_h', f.lead_store_h, 0, 168), dark_store: num('lead_dark_h', f.lead_dark_h, 0, 168) },
    needed_by_buffer_hours: num('buffer_h', f.buffer_h, 0, 48),
    loading_minutes: num('loading_minutes', f.loading_minutes, 0, 480, true),
    auto_approve_max_value: num('auto_approve_max_value', f.auto_approve_max_value, 0, 1e12, true),
    batch_cutoff_minutes: num('batch_cutoff_minutes', f.batch_cutoff_minutes, 15, 1440, true),
    ack_escalation_minutes: num('ack_escalation_minutes', f.ack_escalation_minutes, 5, 1440, true),
    sourcing_level: Number(f.sourcing_level) as 0 | 1 | 2,
    cost_per_case_km: num('cost_per_case_km', f.cost_per_case_km, 0, 1e7),
    drop_cost: num('drop_cost', f.drop_cost, 0, 1e9, true),
    deviation_penalty_per_case: num('deviation_penalty_per_case', f.deviation_penalty_per_case, 0, 1e7, true),
    dc_safety_days: num('dc_safety_days', f.dc_safety_days, 0, 30),
    po_service_level: num('po_service_level_pct', f.po_service_level_pct, 50, 99.9) / 100,
    po_review_days: num('po_review_days', f.po_review_days, 1, 60, true),
    order_cost: num('order_cost', f.order_cost, 0, 1e10, true),
    holding_cost_rate: num('holding_rate_pct', f.holding_rate_pct, 1, 200) / 100,
    eoq_min_lot: f.eoq_min_lot,
    truck_ban_capacity_factor: num('truck_ban_pct', f.truck_ban_pct, 0, 100) / 100,
    backroom_factor: num('backroom_pct', f.backroom_pct, 0, 500) / 100,
    trading_hours: { store: [storeOpen, storeClose], dark_store: [darkOpen, darkClose] },
    regular_arrival_time: time('regular_arrival_time', f.regular_arrival_time),
  };
  return { errors, body: Object.keys(errors).length ? null : body };
}
