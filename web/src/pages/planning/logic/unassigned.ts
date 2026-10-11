// Unassigned orders of a plan grouped by reason (pure).
import type { UnassignedOrder } from '@/api/types';

export type UnassignedReason = UnassignedOrder['reason_code'];

export interface ReasonCount {
  code: UnassignedReason;
  count: number;
}

/** Reason codes with their counts, most frequent first (ties: alphabetical). */
export function countByReason(items: readonly UnassignedOrder[] | null | undefined): ReasonCount[] {
  const counts = new Map<UnassignedReason, number>();
  for (const u of items ?? []) counts.set(u.reason_code, (counts.get(u.reason_code) ?? 0) + 1);
  return [...counts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

/** Items filtered by reason (null = all), ordered by reason then order reference. */
export function filterUnassigned(items: readonly UnassignedOrder[] | null | undefined, reason: UnassignedReason | null): UnassignedOrder[] {
  return (items ?? [])
    .filter((u) => reason === null || u.reason_code === reason)
    .sort((a, b) => a.reason_code.localeCompare(b.reason_code) || a.external_ref.localeCompare(b.external_ref));
}
