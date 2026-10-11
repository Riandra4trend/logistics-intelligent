// Quick-commerce helpers shared by the board, the drawer, the map and the test-order form.
import { useCallback, useMemo } from 'react';
import { AlarmClockIcon, CircleCheckIcon, CircleXIcon } from 'lucide-react';
import type { QcOrderStatusUpdate } from '@/api/payloads';
import type { DarkStoreStatus, ID, QcOrder, QcOrderStatus } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { RISK_COLORS, categoricalColor } from '@/lib/status';

/** Board columns in flow order; cancelled / rejected share one collapsed column. */
export const BOARD_STATUSES: QcOrderStatus[] = ['received', 'allocated', 'picking', 'ready', 'assigned', 'picked_up', 'delivered'];
export const CLOSED_STATUSES: QcOrderStatus[] = ['cancelled', 'rejected'];
export const ALL_QC_STATUSES: QcOrderStatus[] = [...BOARD_STATUSES, ...CLOSED_STATUSES];
export const TERMINAL_STATUSES: QcOrderStatus[] = ['delivered', 'cancelled', 'rejected'];
/** Statuses an operator may still cancel from (once picked up, the order is with the rider). */
export const CANCELLABLE_STATUSES: QcOrderStatus[] = ['received', 'allocated', 'picking', 'ready', 'assigned'];

export const isOpenOrder = (o: Pick<QcOrder, 'status'>) => !TERMINAL_STATUSES.includes(o.status);

export const isQcStatus = (v: string | null | undefined): v is QcOrderStatus => !!v && (ALL_QC_STATUSES as string[]).includes(v);

/** Operator transitions offered per status (the server validates; cancel is offered separately). */
export const NEXT_STATUS: Partial<Record<QcOrderStatus, QcOrderStatusUpdate['status']>> = {
  allocated: 'picking',
  picking: 'ready',
  ready: 'picked_up',
  assigned: 'picked_up',
  picked_up: 'delivered',
};

/** A split parent is driven by its child orders: only cancelling it is allowed. */
export const isSplitParent = (o: QcOrder) => !!o.allocation?.split && o.parent_order_id === null;

export function nextStatusOf(o: QcOrder): QcOrderStatusUpdate['status'] | undefined {
  return isSplitParent(o) ? undefined : NEXT_STATUS[o.status];
}

export const canCancel = (o: QcOrder) => CANCELLABLE_STATUSES.includes(o.status);

export const itemQty = (o: Pick<QcOrder, 'items'>) => o.items.reduce((s, i) => s + (Number.isFinite(i.qty) ? i.qty : 0), 0);

/** ETA later than the promised time on an open order (both from the API). */
export function etaPastPromise(o: QcOrder): boolean {
  if (!isOpenOrder(o) || !o.eta_at || !o.promised_at) return false;
  return Date.parse(o.eta_at) > Date.parse(o.promised_at);
}

/** Stable colour per dark store (sorted by code, so filtering never repaints a store). */
export function useStoreColors(stores: DarkStoreStatus[] | undefined): Map<ID, string> {
  return useMemo(() => {
    const sorted = [...(stores ?? [])].sort((a, b) => a.site.code.localeCompare(b.site.code));
    return new Map(sorted.map((s, i) => [s.site.id, categoricalColor(i)]));
  }, [stores]);
}

/**
 * Allocation / promise / reject reasons are machine codes (`out_of_stock`, `area_reduced`…);
 * cancel reasons are operator text. Known codes are translated, anything else is shown as sent.
 */
export function useReasonLabel(): (reason: string | null | undefined) => string | null {
  const { tOr } = useI18n();
  return useCallback(
    (reason: string | null | undefined) => {
      if (!reason) return null;
      const code = reason.trim().toLowerCase().replace(/[\s-]+/g, '_');
      return tOr(`netops.qc.reason.${code}`, reason);
    },
    [tOr],
  );
}

/** On-time / late marker for delivered orders, or "ETA past promise" for open ones. */
export function OnTimeMark({ order }: { order: QcOrder }) {
  const { t } = useI18n();
  if (order.on_time !== null) {
    const label = order.on_time ? t('netops.qc.onTime') : t('netops.qc.late');
    return (
      <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs font-medium text-slate-700" title={label}>
        {order.on_time ? (
          <CircleCheckIcon className="size-3.5" style={{ color: RISK_COLORS.low }} aria-hidden />
        ) : (
          <CircleXIcon className="size-3.5" style={{ color: RISK_COLORS.high }} aria-hidden />
        )}
        {label}
      </span>
    );
  }
  if (etaPastPromise(order)) {
    const label = t('netops.qc.etaPastPromise');
    return (
      <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs font-medium text-slate-700" title={label}>
        <AlarmClockIcon className="size-3.5" style={{ color: RISK_COLORS.high }} aria-hidden />
        <span className="sr-only">{label}</span>
      </span>
    );
  }
  return null;
}

/** "TEST-<timestamp>" external reference for test orders (unique per click; the API is idempotent on it). */
export const newTestRef = () => `TEST-${Date.now()}`;
