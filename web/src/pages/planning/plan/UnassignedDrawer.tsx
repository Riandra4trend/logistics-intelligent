// Orders the solver could not place (Plan.unassigned), with reason badges and a reason filter.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { UnassignedOrder } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { cn } from '@/components/ui/cn';
import { Drawer } from '@/components/ui/Dialog';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { countByReason, filterUnassigned, type UnassignedReason } from '../logic/unassigned';

/** Badge tone per reason: hard constraints amber/red, data problems sky, trade-offs neutral. */
export const REASON_TONES: Record<UnassignedReason, BadgeTone> = {
  capacity: 'warning',
  time_window: 'danger',
  skills: 'violet',
  vehicle_type: 'violet',
  shift: 'warning',
  no_vehicle: 'danger',
  geocode: 'info',
  restriction: 'info',
  penalty_tradeoff: 'neutral',
  unknown: 'neutral',
};

export function ReasonBadge({ code }: { code: UnassignedReason }) {
  const { tOr } = useI18n();
  return <Badge tone={REASON_TONES[code] ?? 'neutral'}>{tOr(`enum.unassignedReason.${code}`, code)}</Badge>;
}

export function UnassignedDrawer({ open, onClose, items, subtitle }: { open: boolean; onClose: () => void; items: UnassignedOrder[]; subtitle?: string }) {
  const { t, tOr } = useI18n();
  const [reason, setReason] = useState<UnassignedReason | null>(null);
  const counts = useMemo(() => countByReason(items), [items]);
  const rows = useMemo(() => filterUnassigned(items, reason), [items, reason]);

  const columns: Column<UnassignedOrder>[] = [
    {
      key: 'order',
      header: t('common.orders'),
      sortValue: (u) => u.external_ref,
      cell: (u) => (
        <Link to={`/orders/${encodeURIComponent(u.order_id)}`} className="font-medium text-blue-700 hover:underline">
          {u.external_ref}
        </Link>
      ),
    },
    { key: 'service', header: t('plan.unassigned.service'), sortValue: (u) => u.service_type, cell: (u) => <ServiceTypeLabel code={u.service_type} /> },
    {
      key: 'reason',
      header: t('common.reason'),
      sortValue: (u) => u.reason_code,
      cell: (u) => (
        <div className="flex flex-col items-start gap-0.5">
          <ReasonBadge code={u.reason_code} />
          {u.reason && <span className="text-xs text-slate-600">{u.reason}</span>}
        </div>
      ),
    },
  ];

  return (
    <Drawer open={open} onClose={onClose} width="lg" title={t('plan.unassigned.title', { count: items.length })} description={subtitle}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-slate-600">{t('plan.unassigned.hint')}</p>
        {counts.length > 0 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('plan.unassigned.filter')}>
            <button
              type="button"
              aria-pressed={reason === null}
              onClick={() => setReason(null)}
              className={cn(
                'num inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium',
                reason === null ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
              )}
            >
              {t('common.all')} ({items.length})
            </button>
            {counts.map(({ code, count }) => (
              <button
                key={code}
                type="button"
                aria-pressed={reason === code}
                onClick={() => setReason(reason === code ? null : code)}
                className={cn(
                  'num inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium',
                  reason === code ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
                )}
              >
                {tOr(`enum.unassignedReason.${code}`, code)} ({count})
              </button>
            ))}
          </div>
        )}
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(u) => u.order_id}
          dense
          caption={t('plan.unassigned.caption')}
          emptyTitle={t('plan.unassigned.empty')}
        />
      </div>
    </Drawer>
  );
}
