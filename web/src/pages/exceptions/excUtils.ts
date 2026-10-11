// Pure helpers for the exceptions page (no React). Unit-tested in excUtils.test.ts.
import type { AtRiskItem, LatLng, Order, ReoptEvent, SuggestedAction } from '@/api/types';
import type { StopActionRequest } from '@/api/payloads';

export const EXC_TABS = ['at-risk', 'approvals', 'geocode', 'actions'] as const;
export type ExcTab = (typeof EXC_TABS)[number];

/** Min-risk filter of the at-risk queue (URL param `risk`); the server default is 0.3. */
export const MIN_RISK_PARAMS = ['0.1', '0.3', '0.5', '0.7'] as const;
export type MinRiskParam = (typeof MIN_RISK_PARAMS)[number];
export const DEFAULT_MIN_RISK_PARAM: MinRiskParam = '0.3';

/** Change-control rule (LG-FR-33, mirrored from the backend settings for the explanation text). */
export const AUTO_APPLY_MAX_STOPS = 3;
export const FREEZE_MINUTES = 10;
export const PROPOSAL_TTL_MINUTES = 15;

/** Server `geocode_confidence` below this sends an order to the review queue (API §3). */
export const LOW_GEOCODE_CONFIDENCE = 0.6;

export function isPendingEvent(ev: Pick<ReoptEvent, 'status'>): boolean {
  return ev.status === 'pending_approval';
}

/**
 * Pending proposals, most urgent first (earliest expiry; proposals without expiry last, newest first).
 * Filters client-side as well: the list may contain events whose status changed since the request.
 */
export function pendingEvents(events: readonly ReoptEvent[] | undefined): ReoptEvent[] {
  return (events ?? []).filter(isPendingEvent).sort((a, b) => {
    const ea = a.expires_at ? Date.parse(a.expires_at) : Number.POSITIVE_INFINITY;
    const eb = b.expires_at ? Date.parse(b.expires_at) : Number.POSITIVE_INFINITY;
    if (ea !== eb) return ea - eb;
    return Date.parse(b.created_at) - Date.parse(a.created_at);
  });
}

/** Decided / automatic events (everything but pending), newest first. */
export function historyEvents(events: readonly ReoptEvent[] | undefined): ReoptEvent[] {
  return (events ?? []).filter((e) => !isPendingEvent(e)).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Suggestions that change routes (fail with 409 stop_frozen on a frozen stop). */
export function isRouteChange(action: SuggestedAction['action']): boolean {
  return action === 'swap_driver' || action === 'move_earlier';
}

/**
 * Body for POST /route-stops/{id}/actions from a server suggestion. Only the contract keys are sent
 * (`params.template` is informational: the server picks the template from `message`).
 */
export function stopActionBody(s: Pick<SuggestedAction, 'action' | 'params'>, message?: string): StopActionRequest {
  const body: StopActionRequest = { action: s.action };
  if (s.params.to_route_id) body.to_route_id = s.params.to_route_id;
  if (typeof s.params.to_position === 'number' && Number.isFinite(s.params.to_position)) body.to_position = s.params.to_position;
  if (s.action === 'notify_customer') {
    // Contract: template 'custom' requires a message; without one the ETA template is sent.
    const msg = message?.trim();
    if (msg) {
      body.template = 'custom';
      body.message = msg;
    } else {
      body.template = 'eta_changed';
    }
  }
  return body;
}

/** Case-insensitive search over the fields a dispatcher knows (order ref, customer, driver, plate, area, address). */
export function matchesAtRiskQuery(item: AtRiskItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const s = item.stop;
  return [s.order_ref, s.customer_name, s.area_name, s.address, item.driver_name, item.vehicle_plate].some((v) =>
    (v ?? '').toLowerCase().includes(q),
  );
}

/** Expected delay rounded to whole minutes (never negative); `under` when 0 < delay < 1 minute. */
export function delayMinutes(value: number | null | undefined): { minutes: number; under: boolean } {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return { minutes: 0, under: false };
  const minutes = Math.round(value);
  return { minutes, under: minutes === 0 };
}

/** The order to review after `currentId` is resolved: the next one in the list, else the previous one. */
export function nextOrderId(orders: readonly Pick<Order, 'id'>[], currentId: string): string | null {
  const idx = orders.findIndex((o) => o.id === currentId);
  if (idx === -1) return orders[0]?.id ?? null;
  return orders[idx + 1]?.id ?? orders[idx - 1]?.id ?? null;
}

/** The order shown after skipping `currentId`: the next one, wrapping around to the first. */
export function skipOrderId(orders: readonly Pick<Order, 'id'>[], currentId: string): string | null {
  if (orders.length < 2) return null;
  const idx = orders.findIndex((o) => o.id === currentId);
  return orders[(idx + 1) % orders.length].id;
}

/** Same point within ~1 cm. */
export function sameLatLng(a: LatLng | null | undefined, b: LatLng | null | undefined): boolean {
  if (!a || !b) return false;
  return Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7;
}

/** A ReoptEvent produced by an action on this page, shown as a card until dismissed. */
export interface ProposalResult {
  event: ReoptEvent;
  title: string;
  subtitle?: string;
}

/** Newest result first, without duplicates; keeps the list short. */
export function addProposalResult(list: readonly ProposalResult[], next: ProposalResult, max = 6): ProposalResult[] {
  return [next, ...list.filter((r) => r.event.id !== next.event.id)].slice(0, max);
}

/** Distinct values in first-seen order. */
export function uniqueValues<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
