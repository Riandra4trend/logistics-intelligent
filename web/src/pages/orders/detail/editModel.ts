// "Edit window & address" on the order detail page: draft from the order, validation, and the request
// to send. Pure functions (unit-tested).
//  - Only a moved pin (plus optionally the address type) → POST /orders/{id}/location (manual pin,
//    clears needs_geocode: the contract's dedicated endpoint for a corrected location, LG-FR-05).
//  - Anything else → PATCH /orders/{id} with the changed window fields and/or the FULL drop-off object
//    (the server replaces the drop-off: omitted contact fields would be cleared, an omitted pin means
//    "geocode the address again").
import type { AddressType, Order } from '@/api/types';
import type { OrderUpdate, SetOrderLocationRequest } from '@/api/payloads';
import type { TFunction } from '@/i18n/core';
import { isoToDateTimeLocalInput } from '@/lib/time';
import { formatCoord, parseLatLng, parseNum } from '../shared/orderUtils';
import { isPlausiblePhone, localInputToIso, type FormErrors } from '../create/formModel';

export const ADDRESS_MIN = 3;
export const ADDRESS_MAX = 500;
export const CONTACT_NAME_MAX = 200;

export interface EditDraft {
  /** datetime-local values in the order's depot time zone. */
  window_start: string;
  window_end: string;
  address: string;
  lat: string;
  lng: string;
  address_type: AddressType;
  contact_name: string;
  contact_phone: string;
}

export function draftFromOrder(o: Order, tz: string): EditDraft {
  const d = o.dropoff;
  return {
    window_start: isoToDateTimeLocalInput(o.window_start, tz),
    window_end: isoToDateTimeLocalInput(o.window_end, tz),
    address: d.address,
    lat: d.location ? formatCoord(d.location.lat) : '',
    lng: d.location ? formatCoord(d.location.lng) : '',
    address_type: d.address_type,
    contact_name: d.contact_name ?? '',
    contact_phone: d.contact_phone ?? '',
  };
}

export interface EditValidateContext {
  t: TFunction;
  timezone: string;
  /** Service type with deadline_rule customer_window: the window end is the promised deadline. */
  windowEndRequired: boolean;
}

// `_initial` is kept in the signature for callers: clearing a window no longer depends on the saved value.
export function validateEdit(d: EditDraft, _initial: EditDraft, ctx: EditValidateContext): FormErrors {
  const { t } = ctx;
  const errors: FormErrors = {};

  const ws = localInputToIso(d.window_start, ctx.timezone);
  const we = localInputToIso(d.window_end, ctx.timezone);
  if (d.window_start && !ws) errors.window_start = t('orders.v.dateTime');
  if (d.window_end && !we) errors.window_end = t('orders.v.dateTime');
  // An emptied field clears the window (PATCH accepts null for window_start / window_end).
  if (ws && we && Date.parse(we) <= Date.parse(ws)) errors.window_end = t('orders.v.windowOrder');
  if (ctx.windowEndRequired && !d.window_end && !errors.window_end) errors.window_end = t('orders.create.windowRequiredByService');

  const address = d.address.trim();
  if (!address) errors['dropoff.address'] = t('common.required');
  else if (address.length < ADDRESS_MIN) errors['dropoff.address'] = t('orders.v.minChars', { min: ADDRESS_MIN });
  else if (address.length > ADDRESS_MAX) errors['dropoff.address'] = t('orders.v.maxChars', { max: ADDRESS_MAX });

  const hasLat = d.lat.trim() !== '';
  const hasLng = d.lng.trim() !== '';
  if (hasLat !== hasLng) {
    errors[hasLat ? 'dropoff.lng' : 'dropoff.lat'] = t('orders.v.latLngPair');
  } else if (hasLat) {
    const lat = parseNum(d.lat);
    const lng = parseNum(d.lng);
    if (lat === null || Math.abs(lat) > 90) errors['dropoff.lat'] = t('orders.v.lat');
    if (lng === null || Math.abs(lng) > 180) errors['dropoff.lng'] = t('orders.v.lng');
  }

  if (d.contact_name.trim().length > CONTACT_NAME_MAX) errors['dropoff.contact_name'] = t('orders.v.maxChars', { max: CONTACT_NAME_MAX });
  if (d.contact_phone.trim() && !isPlausiblePhone(d.contact_phone)) errors['dropoff.contact_phone'] = t('orders.v.phone');
  return errors;
}

export type EditPlan =
  | { kind: 'none' }
  | { kind: 'location'; body: SetOrderLocationRequest }
  | { kind: 'update'; body: OrderUpdate };

function samePin(a: EditDraft, b: EditDraft): boolean {
  const pa = parseLatLng(a.lat, a.lng);
  const pb = parseLatLng(b.lat, b.lng);
  if (!pa || !pb) return !pa && !pb && a.lat.trim() === b.lat.trim() && a.lng.trim() === b.lng.trim();
  return Math.abs(pa.lat - pb.lat) < 1e-7 && Math.abs(pa.lng - pb.lng) < 1e-7;
}

/** What to send for a VALID draft (call validateEdit first). */
export function planEdit(d: EditDraft, initial: EditDraft, tz: string): EditPlan {
  const startChanged = d.window_start !== initial.window_start;
  const endChanged = d.window_end !== initial.window_end;
  const pinChanged = !samePin(d, initial);
  const typeChanged = d.address_type !== initial.address_type;
  const addressChanged = d.address.trim() !== initial.address.trim();
  const contactChanged = d.contact_name.trim() !== initial.contact_name.trim() || d.contact_phone.trim() !== initial.contact_phone.trim();
  const windowChanged = startChanged || endChanged;
  const dropoffChanged = pinChanged || typeChanged || addressChanged || contactChanged;
  if (!windowChanged && !dropoffChanged) return { kind: 'none' };

  const pin = parseLatLng(d.lat, d.lng);
  if (pinChanged && pin && !windowChanged && !addressChanged && !contactChanged) {
    const body: SetOrderLocationRequest = { lat: pin.lat, lng: pin.lng };
    if (typeChanged) body.address_type = d.address_type;
    return { kind: 'location', body };
  }

  const body: OrderUpdate = {};
  // A field emptied by the user clears that side of the window (null), per the contract.
  if (startChanged) body.window_start = d.window_start ? localInputToIso(d.window_start, tz) : null;
  if (endChanged) body.window_end = d.window_end ? localInputToIso(d.window_end, tz) : null;
  if (dropoffChanged) {
    const dropoff: NonNullable<OrderUpdate['dropoff']> = { address: d.address.trim(), address_type: d.address_type };
    if (pin) {
      dropoff.lat = pin.lat;
      dropoff.lng = pin.lng;
    }
    const contactName = d.contact_name.trim();
    if (contactName) dropoff.contact_name = contactName;
    const contactPhone = d.contact_phone.trim();
    if (contactPhone) dropoff.contact_phone = contactPhone;
    body.dropoff = dropoff;
  }
  return { kind: 'update', body };
}

/** Error keys rendered by the dialog; server errors on other keys are listed in a notice. */
export const EDIT_FIELD_KEYS: ReadonlySet<string> = new Set([
  'window_start',
  'window_end',
  'dropoff',
  'dropoff.address',
  'dropoff.lat',
  'dropoff.lng',
  'dropoff.address_type',
  'dropoff.contact_name',
  'dropoff.contact_phone',
]);

/** 422 field errors of POST /orders/{id}/location use top-level keys (lat, lng, address_type). */
export function locationErrorsToDraftKeys(fieldErrors: Record<string, string>): FormErrors {
  const out: FormErrors = {};
  for (const [key, msg] of Object.entries(fieldErrors)) {
    out[key === 'lat' || key === 'lng' || key === 'address_type' ? `dropoff.${key}` : key] = msg;
  }
  return out;
}
