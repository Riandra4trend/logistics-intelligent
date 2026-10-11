// Create-order form: draft state, client validation and OrderCreate payload (LG-FR-04).
// Error keys use the same dotted paths as the API's 422 details (dropoff.address, items.0.qty, …)
// so client and server errors land on the same fields.
import type { AddressType, OrderCreate } from '@/api/types';
import type { TFunction } from '@/i18n/core';
import { dateTimeLocalInputToIso } from '@/lib/time';
import { parseLatLng, parseNum } from '../shared/orderUtils';

export const KNOWN_SKILLS = ['fragile', 'cod', 'cold_chain', 'heavy', 'bulky'] as const;
export type KnownSkill = (typeof KNOWN_SKILLS)[number];

export const ADDRESS_TYPES: readonly AddressType[] = ['house', 'apartment', 'mall', 'office', 'shop', 'warehouse', 'other'];

export interface LocationDraft {
  address: string;
  lat: string;
  lng: string;
  address_type: AddressType | '';
  contact_name: string;
  contact_phone: string;
  /** datetime-local values; only used for the pickup window of P&D orders. */
  window_start: string;
  window_end: string;
}

export interface ItemDraft {
  key: number;
  name: string;
  qty: string;
  sku: string;
}

export interface OrderDraft {
  external_ref: string;
  service_type: string;
  customer_name: string;
  customer_phone: string;
  dropoff: LocationDraft;
  isPickupDelivery: boolean;
  pickup: LocationDraft;
  /** datetime-local values in the depot time zone. */
  window_start: string;
  window_end: string;
  weight_kg: string;
  volume_m3: string;
  parcel_count: string;
  cod_amount: string;
  handling_notes: string;
  items: ItemDraft[];
  /** Explicitly requested skills (service-type skills are added by the server). */
  required_skills: string[];
}

export type FormErrors = Record<string, string>;

export function emptyLocation(): LocationDraft {
  return { address: '', lat: '', lng: '', address_type: '', contact_name: '', contact_phone: '', window_start: '', window_end: '' };
}

export function emptyDraft(): OrderDraft {
  return {
    external_ref: '',
    service_type: '',
    customer_name: '',
    customer_phone: '',
    dropoff: emptyLocation(),
    isPickupDelivery: false,
    pickup: emptyLocation(),
    window_start: '',
    window_end: '',
    weight_kg: '',
    volume_m3: '',
    parcel_count: '',
    cod_amount: '',
    handling_notes: '',
    items: [],
    required_skills: [],
  };
}

let itemSeq = 0;
export function newItem(): ItemDraft {
  itemSeq += 1;
  return { key: itemSeq, name: '', qty: '1', sku: '' };
}

const PHONE_CHARS = /^[+\d\s().-]+$/;

/** Light sanity check only; the server normalizes to +62… and rejects what it cannot parse. */
export function isPlausiblePhone(value: string): boolean {
  const s = value.trim();
  return PHONE_CHARS.test(s) && s.replace(/\D/g, '').length >= 8;
}

/** datetime-local value → UTC ISO in `tz`; '' or malformed → null. */
export function localInputToIso(value: string, tz: string): string | null {
  if (!value) return null;
  try {
    return dateTimeLocalInputToIso(value, tz);
  } catch {
    return null;
  }
}

export interface ValidateContext {
  t: TFunction;
  timezone: string;
  /** Service type with deadline_rule `customer_window`: the window end is the promised deadline. */
  windowEndRequired: boolean;
}

function validateWindow(startKey: string, endKey: string, start: string, end: string, errors: FormErrors, ctx: ValidateContext) {
  const s = localInputToIso(start, ctx.timezone);
  const e = localInputToIso(end, ctx.timezone);
  if (start && !s) errors[startKey] = ctx.t('orders.v.dateTime');
  if (end && !e) errors[endKey] = ctx.t('orders.v.dateTime');
  if (s && e && Date.parse(e) <= Date.parse(s)) errors[endKey] = ctx.t('orders.v.windowOrder');
}

function validateLocation(prefix: 'dropoff' | 'pickup', loc: LocationDraft, errors: FormErrors, ctx: ValidateContext) {
  const { t } = ctx;
  if (!loc.address.trim()) errors[`${prefix}.address`] = t('common.required');
  const hasLat = loc.lat.trim() !== '';
  const hasLng = loc.lng.trim() !== '';
  if (hasLat !== hasLng) {
    errors[hasLat ? `${prefix}.lng` : `${prefix}.lat`] = t('orders.v.latLngPair');
  } else if (hasLat) {
    const lat = parseNum(loc.lat);
    const lng = parseNum(loc.lng);
    if (lat === null || Math.abs(lat) > 90) errors[`${prefix}.lat`] = t('orders.v.lat');
    if (lng === null || Math.abs(lng) > 180) errors[`${prefix}.lng`] = t('orders.v.lng');
  }
  if (loc.contact_phone.trim() && !isPlausiblePhone(loc.contact_phone)) errors[`${prefix}.contact_phone`] = t('orders.v.phone');
  if (prefix === 'pickup') validateWindow('pickup.window_start', 'pickup.window_end', loc.window_start, loc.window_end, errors, ctx);
}

function checkNumber(
  key: string,
  raw: string,
  errors: FormErrors,
  t: TFunction,
  opts: { integer?: boolean; min: number; required?: boolean },
) {
  if (raw.trim() === '') {
    if (opts.required) errors[key] = t('common.required');
    return;
  }
  const n = parseNum(raw);
  if (n === null) errors[key] = t('orders.v.number');
  else if (opts.integer && !Number.isInteger(n)) errors[key] = t('orders.v.integer');
  else if (n < opts.min) errors[key] = opts.min === 0 ? t('orders.v.nonNegative') : t('orders.v.min', { min: opts.min });
}

export function validateDraft(d: OrderDraft, ctx: ValidateContext): FormErrors {
  const { t } = ctx;
  const errors: FormErrors = {};
  const required = (key: string, value: string) => {
    if (!value.trim()) errors[key] = t('common.required');
  };
  required('external_ref', d.external_ref);
  required('service_type', d.service_type);
  required('customer_name', d.customer_name);
  required('customer_phone', d.customer_phone);
  if (d.customer_phone.trim() && !isPlausiblePhone(d.customer_phone)) errors.customer_phone = t('orders.v.phone');

  validateLocation('dropoff', d.dropoff, errors, ctx);
  if (d.isPickupDelivery) validateLocation('pickup', d.pickup, errors, ctx);

  validateWindow('window_start', 'window_end', d.window_start, d.window_end, errors, ctx);
  if (ctx.windowEndRequired && !d.window_end && !errors.window_end) errors.window_end = t('orders.create.windowRequiredByService');

  checkNumber('weight_kg', d.weight_kg, errors, t, { min: 0 });
  checkNumber('volume_m3', d.volume_m3, errors, t, { min: 0 });
  checkNumber('parcel_count', d.parcel_count, errors, t, { min: 1, integer: true });
  checkNumber('cod_amount', d.cod_amount, errors, t, { min: 0, integer: true });

  d.items.forEach((item, i) => {
    if (!item.name.trim()) errors[`items.${i}.name`] = t('common.required');
    checkNumber(`items.${i}.qty`, item.qty, errors, t, { min: 1, integer: true, required: true });
  });
  return errors;
}

function locationPayload(loc: LocationDraft): OrderCreate['dropoff'] {
  const out: OrderCreate['dropoff'] = { address: loc.address.trim() };
  const p = parseLatLng(loc.lat, loc.lng);
  if (p) {
    out.lat = p.lat;
    out.lng = p.lng;
  }
  if (loc.address_type) out.address_type = loc.address_type;
  const contactName = loc.contact_name.trim();
  if (contactName) out.contact_name = contactName;
  const contactPhone = loc.contact_phone.trim();
  if (contactPhone) out.contact_phone = contactPhone;
  return out;
}

export interface PayloadContext {
  timezone: string;
  depotId: string;
  /** Skills already implied by the service type (not repeated in required_skills). */
  impliedSkills: readonly string[];
}

/** Valid draft → OrderCreate. Optional fields are omitted (not sent as null) so server defaults apply. */
export function draftToPayload(d: OrderDraft, ctx: PayloadContext): OrderCreate {
  const body: OrderCreate = {
    external_ref: d.external_ref.trim(),
    depot_id: ctx.depotId,
    service_type: d.service_type,
    customer_name: d.customer_name.trim(),
    customer_phone: d.customer_phone.trim(),
    dropoff: locationPayload(d.dropoff),
  };
  if (d.isPickupDelivery) {
    const pickup: NonNullable<OrderCreate['pickup']> = locationPayload(d.pickup);
    const ps = localInputToIso(d.pickup.window_start, ctx.timezone);
    const pe = localInputToIso(d.pickup.window_end, ctx.timezone);
    if (ps) pickup.window_start = ps;
    if (pe) pickup.window_end = pe;
    body.pickup = pickup;
  }
  const ws = localInputToIso(d.window_start, ctx.timezone);
  const we = localInputToIso(d.window_end, ctx.timezone);
  if (ws) body.window_start = ws;
  if (we) body.window_end = we;

  const weight = parseNum(d.weight_kg);
  if (weight !== null) body.weight_kg = weight;
  const volume = parseNum(d.volume_m3);
  if (volume !== null) body.volume_m3 = volume;
  const parcels = parseNum(d.parcel_count);
  if (parcels !== null) body.parcel_count = Math.round(parcels);
  const cod = parseNum(d.cod_amount);
  if (cod !== null && cod > 0) body.cod_amount = Math.round(cod);

  const notes = d.handling_notes.trim();
  if (notes) body.handling_notes = notes;

  if (d.items.length > 0) {
    body.items = d.items.map((it) => {
      const item: { name: string; qty: number; sku?: string } = { name: it.name.trim(), qty: Math.round(parseNum(it.qty) ?? 1) };
      const sku = it.sku.trim();
      if (sku) item.sku = sku;
      return item;
    });
  }
  const skills = d.required_skills.filter((s) => !ctx.impliedSkills.includes(s));
  if (skills.length > 0) body.required_skills = skills;
  return body;
}

/** Field paths rendered by the form; other server error keys are listed in a notice above it. */
export function renderedFieldKeys(d: OrderDraft): Set<string> {
  const loc = (p: string) => [`${p}.address`, `${p}.lat`, `${p}.lng`, `${p}.address_type`, `${p}.contact_name`, `${p}.contact_phone`];
  const keys = [
    'external_ref',
    'service_type',
    'customer_name',
    'customer_phone',
    ...loc('dropoff'),
    'window_start',
    'window_end',
    'weight_kg',
    'volume_m3',
    'parcel_count',
    'cod_amount',
    'handling_notes',
  ];
  if (d.isPickupDelivery) keys.push(...loc('pickup'), 'pickup.window_start', 'pickup.window_end');
  d.items.forEach((_, i) => keys.push(`items.${i}.name`, `items.${i}.qty`, `items.${i}.sku`));
  return new Set(keys);
}

/** "WEB-20261005-K3P9Q": a readable reference for orders typed in by hand. */
export function generateExternalRef(today: string): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(5);
  crypto.getRandomValues(bytes);
  const suffix = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `WEB-${today.replace(/-/g, '')}-${suffix}`;
}
