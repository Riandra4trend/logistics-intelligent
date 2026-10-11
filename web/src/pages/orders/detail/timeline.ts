// Order history (OrderDetail.timeline). The server localizes every label (Accept-Language), including one
// entry per driver event, with the event payload in `data` (untyped: recipient_name, reason, note, amount,
// method, … plus the event processing status). Older servers sent the raw event type as the label
// ("cod collected"): `isRawLabel` detects that and the UI labels the event itself. Pure helpers (unit-tested).
import type { DriverEventType, OrderDetail } from '@/api/types';
import { isRecord } from '../shared/orderUtils';

export const DRIVER_EVENT_TYPES: readonly DriverEventType[] = [
  'shift_start',
  'shift_end',
  'arrived',
  'departed',
  'picked_up',
  'delivered',
  'failed',
  'cod_collected',
  'break_start',
  'break_end',
  'incident',
  'stop_swap',
];

export function isDriverEventType(type: string): type is DriverEventType {
  return (DRIVER_EVENT_TYPES as readonly string[]).includes(type);
}

/** True when the server sent the raw event type instead of a human label ("cod collected"). */
export function isRawLabel(type: string, label: string): boolean {
  const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
  return label.trim() === '' || norm(label) === norm(type);
}

export interface EventDetails {
  /** Driver event processing status (accepted / duplicate / rejected / conflict). */
  status: string | null;
  reason: string | null;
  recipient: string | null;
  note: string | null;
  amount: number | null;
  method: string | null;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function eventDetails(data: unknown): EventDetails {
  if (!isRecord(data)) return { status: null, reason: null, recipient: null, note: null, amount: null, method: null };
  return {
    status: str(data.status),
    reason: str(data.reason),
    recipient: str(data.recipient_name),
    note: str(data.note) ?? str(data.description),
    amount: num(data.amount),
    method: str(data.method),
  };
}

export type TimelineEntryData = OrderDetail['timeline'][number];

/** Oldest first; stable for equal timestamps. Entries without a valid time go last. */
export function sortTimeline(entries: readonly TimelineEntryData[]): TimelineEntryData[] {
  const time = (e: TimelineEntryData) => {
    const ms = Date.parse(e.at);
    return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
  };
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => time(a.e) - time(b.e) || a.i - b.i)
    .map(({ e }) => e);
}
