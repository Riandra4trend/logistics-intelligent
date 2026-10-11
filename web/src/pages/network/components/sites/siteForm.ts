// Site editor form model: string inputs ↔ the Site contract, with client-side validation.
// Error keys use the API's dotted field paths (e.g. "opening_hours.mon.0.close") so 422
// `details.fields` from the server land on the same inputs.
import type { SiteCreate } from '@/api/payloads';
import type { OpeningHours, Site, SiteKind, TempZone, VehicleType, Weekday } from '@/api/types';
import type { TKey } from '@/i18n/core';
import { WEEKDAYS } from '@/lib/time';
import { FACILITY_KINDS, isLocalTime } from '../networkUtils';

export interface OpenInterval {
  open: string;
  close: string;
}
export interface TimeWindow {
  start: string;
  end: string;
}
export interface ContactRow {
  name: string;
  role: 'pic' | 'manager';
  phone: string;
  email: string;
}

export interface SiteForm {
  code: string;
  name: string;
  kind: SiteKind;
  region: string;
  address: string;
  lat: string;
  lng: string;
  timezone: string;
  opening_hours: Record<Weekday, OpenInterval[]>;
  receiving_windows: TimeWindow[];
  max_vehicle_type: VehicleType | '';
  pickers: string;
  avg_pick_minutes: string;
  promise_minutes: string;
  temperature_zones: TempZone[];
  dock_count: string;
  storage_capacity_m3: string;
  throughput_cases_per_day: string;
  fixed_cost_per_day: string;
  contacts: ContactRow[];
  is_active: boolean;
}

export type FormErrors = Record<string, TKey>;

const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

function emptyWeek(): Record<Weekday, OpenInterval[]> {
  return { mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] };
}

export function blankSiteForm(kind: SiteKind = 'store', timezone = 'Asia/Jakarta'): SiteForm {
  return {
    code: '',
    name: '',
    kind,
    region: '',
    address: '',
    lat: '',
    lng: '',
    timezone,
    opening_hours: emptyWeek(),
    receiving_windows: [],
    max_vehicle_type: '',
    pickers: '0',
    avg_pick_minutes: '',
    promise_minutes: '',
    temperature_zones: [],
    dock_count: '0',
    storage_capacity_m3: '',
    throughput_cases_per_day: '',
    fixed_cost_per_day: '',
    contacts: [],
    is_active: true,
  };
}

export function siteToForm(s: Site): SiteForm {
  const week = emptyWeek();
  for (const d of WEEKDAYS) week[d] = (s.opening_hours?.[d] ?? []).map((iv) => ({ open: iv.open, close: iv.close }));
  return {
    code: s.code,
    name: s.name,
    kind: s.kind,
    region: s.region ?? '',
    address: s.address ?? '',
    lat: str(s.location?.lat),
    lng: str(s.location?.lng),
    timezone: s.timezone || 'Asia/Jakarta',
    opening_hours: week,
    receiving_windows: (s.receiving_windows ?? []).map((w) => ({ start: w.start, end: w.end })),
    max_vehicle_type: s.max_vehicle_type ?? '',
    pickers: str(s.pickers),
    avg_pick_minutes: str(s.avg_pick_minutes),
    promise_minutes: str(s.promise_minutes),
    temperature_zones: [...(s.temperature_zones ?? [])],
    dock_count: str(s.dock_count),
    storage_capacity_m3: str(s.storage_capacity_m3),
    throughput_cases_per_day: str(s.throughput_cases_per_day),
    fixed_cost_per_day: str(s.fixed_cost_per_day),
    contacts: (s.contacts ?? []).map((c) => ({ name: c.name, role: c.role, phone: c.phone ?? '', email: c.email ?? '' })),
    is_active: s.is_active,
  };
}

function num(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Number(v.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

type NumRule = { required?: boolean; integer?: boolean; min?: number; exclusiveMin?: boolean };

/** Parses a numeric field; records an error and returns null when invalid. */
function checkNumber(value: string, key: string, rule: NumRule, errors: FormErrors): number | null {
  const n = num(value);
  if (n === null) {
    if (rule.required) errors[key] = 'common.required';
    return null;
  }
  if (Number.isNaN(n)) {
    errors[key] = 'net.form.errNumber';
    return null;
  }
  if (rule.integer && !Number.isInteger(n)) {
    errors[key] = 'net.form.errInteger';
    return null;
  }
  const min = rule.min ?? 0;
  if (rule.exclusiveMin ? n <= min : n < min) {
    errors[key] = rule.exclusiveMin ? 'net.form.errPositive' : 'net.form.errNonNegative';
    return null;
  }
  return n;
}

export function isFacility(kind: SiteKind): boolean {
  return FACILITY_KINDS.includes(kind);
}

/** Validates the form and builds the POST/PATCH body (null when there are errors). */
export function validateSiteForm(form: SiteForm): { errors: FormErrors; body: SiteCreate | null } {
  const errors: FormErrors = {};
  const code = form.code.trim();
  const name = form.name.trim();
  if (!code) errors.code = 'common.required';
  if (!name) errors.name = 'common.required';
  if (!form.timezone) errors.timezone = 'common.required';

  const lat = num(form.lat);
  const lng = num(form.lng);
  if (lat === null || Number.isNaN(lat) || Math.abs(lat) > 90) errors['location.lat'] = 'net.sites.errLat';
  if (lng === null || Number.isNaN(lng) || Math.abs(lng) > 180) errors['location.lng'] = 'net.sites.errLng';

  const opening_hours: OpeningHours = {};
  for (const d of WEEKDAYS) {
    const list = form.opening_hours[d];
    list.forEach((iv, i) => {
      const base = `opening_hours.${d}.${i}`;
      if (!isLocalTime(iv.open)) errors[`${base}.open`] = 'net.form.errTime';
      if (!isLocalTime(iv.close)) errors[`${base}.close`] = 'net.form.errTime';
      else if (isLocalTime(iv.open) && iv.close <= iv.open) errors[`${base}.close`] = 'net.sites.errCloseAfterOpen';
    });
    if (list.length > 0) opening_hours[d] = list.map((iv) => ({ open: iv.open, close: iv.close }));
  }

  const isStore = form.kind === 'store';
  const receiving_windows: TimeWindow[] = [];
  form.receiving_windows.forEach((w, i) => {
    const valid = isLocalTime(w.start) && isLocalTime(w.end) && w.start < w.end;
    if (isStore) {
      const base = `receiving_windows.${i}`;
      if (!isLocalTime(w.start)) errors[`${base}.start`] = 'net.form.errTime';
      if (!isLocalTime(w.end)) errors[`${base}.end`] = 'net.form.errTime';
      else if (isLocalTime(w.start) && w.end <= w.start) errors[`${base}.end`] = 'net.sites.errEndAfterStart';
    }
    // windows of other kinds are kept only when valid (they are hidden in the form)
    if (isStore || valid) receiving_windows.push({ start: w.start, end: w.end });
  });

  const isDark = form.kind === 'dark_store';
  const facility = isFacility(form.kind);
  const pickers = checkNumber(form.pickers, 'pickers', { integer: true, required: isDark }, errors);
  const avgPick = checkNumber(form.avg_pick_minutes, 'avg_pick_minutes', { required: isDark, exclusiveMin: true }, errors);
  const promise = checkNumber(form.promise_minutes, 'promise_minutes', { integer: true, exclusiveMin: true }, errors);
  const docks = checkNumber(form.dock_count, 'dock_count', { integer: true, required: facility }, errors);
  const storage = checkNumber(form.storage_capacity_m3, 'storage_capacity_m3', {}, errors);
  const throughput = checkNumber(form.throughput_cases_per_day, 'throughput_cases_per_day', { integer: true }, errors);
  const fixedCost = checkNumber(form.fixed_cost_per_day, 'fixed_cost_per_day', { integer: true }, errors);
  form.contacts.forEach((c, i) => {
    if (!c.name.trim()) errors[`contacts.${i}.name`] = 'common.required';
    if (c.phone.trim() && !/^\+?[0-9 ()-]{8,20}$/.test(c.phone.trim())) errors[`contacts.${i}.phone`] = 'net.sites.errPhone';
    if (c.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email.trim())) errors[`contacts.${i}.email`] = 'net.sites.errEmail';
    if (!c.phone.trim() && !c.email.trim()) errors[`contacts.${i}.phone`] = 'net.sites.errContactChannel';
  });

  // Errors on fields hidden for this kind must not block saving: drop them and send the stored value.
  const visible = (key: string) => {
    if (key === 'pickers' || key === 'avg_pick_minutes' || key === 'promise_minutes') return isDark;
    if (key === 'dock_count' || key === 'storage_capacity_m3' || key === 'throughput_cases_per_day') return facility;
    return true;
  };
  for (const key of Object.keys(errors)) if (!visible(key)) delete errors[key];

  if (Object.keys(errors).length > 0 || lat === null || lng === null) return { errors, body: null };

  const body: SiteCreate = {
    code,
    name,
    kind: form.kind,
    region: form.region.trim() || null,
    address: form.address.trim(),
    location: { lat, lng },
    timezone: form.timezone,
    opening_hours,
    receiving_windows,
    dock_count: docks ?? 0,
    storage_capacity_m3: storage,
    temperature_zones: [...form.temperature_zones],
    max_vehicle_type: form.max_vehicle_type || null,
    pickers: pickers ?? 0,
    avg_pick_minutes: avgPick ?? 0,
    promise_minutes: promise,
    throughput_cases_per_day: throughput,
    fixed_cost_per_day: fixedCost,
    contacts: form.contacts.map((c) => ({
      name: c.name.trim(),
      role: c.role,
      phone: c.phone.trim() || null,
      email: c.email.trim() || null,
    })),
    is_active: form.is_active,
  };
  return { errors, body };
}
