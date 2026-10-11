// Pure helpers shared by the orders, customer-service and tracking pages.
import type { LatLng, OrderStatus } from '@/api/types';
import { isValidLatLng } from '@/lib/geo';

export const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending',
  'needs_geocode',
  'assigned',
  'out_for_delivery',
  'delivered',
  'failed',
  'cancelled',
  'returned',
];

const CLOSED_STATUSES: ReadonlySet<OrderStatus> = new Set<OrderStatus>(['delivered', 'cancelled', 'returned']);

/** Delivered / cancelled / returned: no more edits, cancellations or ETA messages. */
export function isOrderClosed(status: OrderStatus): boolean {
  return CLOSED_STATUSES.has(status);
}

/** Orders whose ETA keeps moving while the routes run (detail pages refresh them periodically). */
export function isOrderLive(status: OrderStatus): boolean {
  return status === 'assigned' || status === 'out_for_delivery';
}

/** An "ETA changed" message only makes sense while the order is still on its way. */
export function canSendEtaUpdate(status: OrderStatus): boolean {
  return !isOrderClosed(status) && status !== 'failed';
}

/** "Send ETA update" needs an order that is still on its way AND has an ETA to tell the customer. */
export function canNotifyEta(order: { status: OrderStatus; eta: unknown }): boolean {
  return canSendEtaUpdate(order.status) && order.eta !== null && order.eta !== undefined;
}

/** Orders that may still be cancelled (the server answers 409 for delivered / returned). */
export function isOrderCancellable(status: OrderStatus): boolean {
  return !isOrderClosed(status);
}

/** Narrowing helper for untyped payloads (timeline `data`, …). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

/** The contract does not say whether `tracking_url` is absolute: resolve it against this origin. */
export function absoluteUrl(url: string): string {
  try {
    return new URL(url, window.location.origin).toString();
  } catch {
    return url;
  }
}

export function isLocalDate(value: string | null | undefined): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Lenient number parsing for text inputs ("1,5" → 1.5); '' or garbage → null. */
export function parseNum(value: string): number | null {
  const s = value.trim();
  if (s === '') return null;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** Latitude / longitude input strings → LatLng when both are present and valid. */
export function parseLatLng(lat: string, lng: string): LatLng | null {
  const a = parseNum(lat);
  const b = parseNum(lng);
  if (a === null || b === null) return null;
  const p = { lat: a, lng: b };
  return isValidLatLng(p) ? p : null;
}

/** 6 decimals ≈ 10 cm: enough for a delivery pin. */
export function formatCoord(n: number): string {
  return n.toFixed(6);
}

/**
 * Coordinates for display: GPS notation with a decimal point in every UI language
 * ("-6.88810, 107.59743"); a locale decimal comma would clash with the separator.
 */
export function formatLatLng(p: LatLng): string {
  return `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
}
