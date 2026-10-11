import { describe, expect, it } from 'vitest';
import { eventDetails, isDriverEventType, isRawLabel, sortTimeline } from './timeline';

describe('order timeline helpers', () => {
  it('detects raw driver-event labels from the server', () => {
    expect(isRawLabel('cod_collected', 'cod collected')).toBe(true);
    expect(isRawLabel('arrived', 'arrived')).toBe(true);
    expect(isRawLabel('created', 'Pesanan diterima')).toBe(false);
    expect(isDriverEventType('delivered')).toBe(true);
    expect(isDriverEventType('created')).toBe(false);
  });

  it('extracts known payload fields and ignores the rest', () => {
    expect(eventDetails({ status: 'accepted', reason: 'customer_absent', amount: 25000, note: ' ', extra: 1 })).toEqual({
      status: 'accepted',
      reason: 'customer_absent',
      recipient: null,
      note: null,
      amount: 25000,
      method: null,
    });
    expect(eventDetails(null).status).toBeNull();
    expect(eventDetails(['x']).reason).toBeNull();
  });

  it('sorts oldest first, keeps ties stable and puts invalid times last', () => {
    const e = (at: string, type: string) => ({ at, type, label: type, actor: null });
    const sorted = sortTimeline([e('2026-10-05T03:00:00Z', 'b'), e('bad', 'x'), e('2026-10-05T01:00:00Z', 'a'), e('2026-10-05T03:00:00Z', 'c')]);
    expect(sorted.map((x) => x.type)).toEqual(['a', 'b', 'c', 'x']);
  });
});
