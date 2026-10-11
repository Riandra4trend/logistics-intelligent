import { describe, expect, it } from 'vitest';
import type { Order } from '@/api/types';
import { translate, type TKey, type TParams } from '@/i18n/core';
import { orders } from '@/test/fixtures';
import { draftFromOrder, locationErrorsToDraftKeys, planEdit, validateEdit } from './editModel';

const TZ = 'Asia/Jakarta';
const t = (key: TKey, params?: TParams) => translate(key, params, 'en');
const ctx = { t, timezone: TZ, windowEndRequired: false };
// ORD-1002: window 09:00–10:00 WIB, pin set, P&D.
const order: Order = orders[1];

describe('order edit model', () => {
  it('sends null to clear a window side', () => {
    const initial = draftFromOrder(order, TZ);
    const plan = planEdit({ ...initial, window_start: '', window_end: '' }, initial, TZ);
    expect(plan).toEqual({ kind: 'update', body: { window_start: null, window_end: null } });
  });

  it('builds the draft in the depot time zone', () => {
    const d = draftFromOrder(order, TZ);
    expect(d.window_start).toBe('2026-10-05T09:00');
    expect(d.window_end).toBe('2026-10-05T10:00');
    expect(d.lat).toBe('-6.905000');
    expect(d.address_type).toBe('house');
  });

  it('plans nothing for an untouched draft', () => {
    const d = draftFromOrder(order, TZ);
    expect(planEdit(d, d, TZ)).toEqual({ kind: 'none' });
    expect(validateEdit(d, d, ctx)).toEqual({});
  });

  it('sends only the changed window field as UTC', () => {
    const initial = draftFromOrder(order, TZ);
    const plan = planEdit({ ...initial, window_end: '2026-10-05T11:30' }, initial, TZ);
    expect(plan).toEqual({ kind: 'update', body: { window_end: '2026-10-05T04:30:00Z' } });
  });

  it('uses the manual-pin endpoint when only the pin moved', () => {
    const initial = draftFromOrder(order, TZ);
    const plan = planEdit({ ...initial, lat: '-6.9', lng: '107.6', address_type: 'office' }, initial, TZ);
    expect(plan).toEqual({ kind: 'location', body: { lat: -6.9, lng: 107.6, address_type: 'office' } });
  });

  it('sends the full drop-off (keeping pin, type and contacts) when the address changes', () => {
    const initial = { ...draftFromOrder(order, TZ), contact_name: 'Pak RT' };
    const plan = planEdit({ ...initial, address: 'Jl. Merdeka No. 7' }, initial, TZ);
    expect(plan).toEqual({
      kind: 'update',
      body: { dropoff: { address: 'Jl. Merdeka No. 7', address_type: 'house', lat: -6.905, lng: 107.62, contact_name: 'Pak RT' } },
    });
  });

  it('drops the pin from the PATCH when it was removed (server geocodes again)', () => {
    const initial = draftFromOrder(order, TZ);
    const plan = planEdit({ ...initial, lat: '', lng: '' }, initial, TZ);
    expect(plan).toEqual({ kind: 'update', body: { dropoff: { address: 'Jl. Merdeka No. 5', address_type: 'house' } } });
  });

  it('validates window order, pin pairs and phone (clearing a window is allowed)', () => {
    const initial = draftFromOrder(order, TZ);
    const errors = validateEdit(
      { ...initial, window_start: '', window_end: '2026-10-05T08:00', lat: '-6.9', lng: '', contact_phone: 'abc', address: 'ab' },
      initial,
      ctx,
    );
    expect(Object.keys(errors).sort()).toEqual(['dropoff.address', 'dropoff.contact_phone', 'dropoff.lng']);
    const order2 = validateEdit({ ...initial, window_end: '2026-10-05T08:30' }, initial, ctx);
    expect(order2.window_end).toBe(t('orders.v.windowOrder'));
  });

  it('requires the window end for customer-window service types', () => {
    const empty = { ...draftFromOrder({ ...order, window_start: null, window_end: null }, TZ) };
    expect(validateEdit(empty, empty, { ...ctx, windowEndRequired: true }).window_end).toBe(t('orders.create.windowRequiredByService'));
  });

  it('maps manual-pin field errors onto the drop-off fields', () => {
    expect(locationErrorsToDraftKeys({ lat: 'invalid location', other: 'x' })).toEqual({ 'dropoff.lat': 'invalid location', other: 'x' });
  });
});
