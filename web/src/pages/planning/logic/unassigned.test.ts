import { describe, expect, it } from 'vitest';
import type { UnassignedOrder } from '@/api/types';
import { countByReason, filterUnassigned } from './unassigned';

const u = (ref: string, reason_code: UnassignedOrder['reason_code']): UnassignedOrder => ({
  order_id: `o-${ref}`,
  external_ref: ref,
  service_type: 'normal',
  reason_code,
  reason: reason_code,
});

describe('unassigned orders', () => {
  const items = [u('B', 'capacity'), u('A', 'time_window'), u('C', 'capacity'), u('D', 'skills')];

  it('counts by reason, most frequent first', () => {
    expect(countByReason(items)).toEqual([
      { code: 'capacity', count: 2 },
      { code: 'skills', count: 1 },
      { code: 'time_window', count: 1 },
    ]);
    expect(countByReason(null)).toEqual([]);
  });

  it('filters by reason and sorts by reason then reference', () => {
    expect(filterUnassigned(items, null).map((x) => x.external_ref)).toEqual(['B', 'C', 'D', 'A']);
    expect(filterUnassigned(items, 'capacity').map((x) => x.external_ref)).toEqual(['B', 'C']);
  });
});
