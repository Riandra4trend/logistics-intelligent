// Runtime guards for Job.result payloads (typed `any` in the contract): a job id pasted into the URL
// may belong to another job kind, so the result shape is checked before it is rendered.
import type { AssignmentOptimizeResult, DeliveryDaysOptimizeResult } from '@/api/payloads';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function asAssignmentResult(v: unknown): AssignmentOptimizeResult | null {
  if (!isObject(v) || !Array.isArray(v.changes) || !Array.isArray(v.dc_load)) return null;
  return v as unknown as AssignmentOptimizeResult;
}

export function asDeliveryDaysResult(v: unknown): DeliveryDaysOptimizeResult | null {
  if (!isObject(v) || !Array.isArray(v.schedules) || !Array.isArray(v.daily_load_before) || !Array.isArray(v.daily_load_after)) {
    return null;
  }
  return v as unknown as DeliveryDaysOptimizeResult;
}
