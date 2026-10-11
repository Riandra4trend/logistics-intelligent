// "Peringatan" tab (LG-FR-62): GET /alerts (paginated), acknowledge / resolve; new alerts arrive via WS
// (alert.created is inserted into the first page by the cache reducer).
import { useEffect, useRef, useState } from 'react';
import { BellIcon, CheckCheckIcon, CheckIcon, ExternalLinkIcon, LocateFixedIcon } from 'lucide-react';
import { useAckAlert, useAlerts, useResolveAlert } from '@/api/hooks/monitor';
import type { Alert } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { AlertSeverityBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Pagination } from '@/components/ui/DataTable';
import { Segmented } from '@/components/ui/form';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { useNow } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { LinkButton } from './LinkButton';
import type { ControlTowerData, Selection } from './useControlTowerData';

const PAGE_SIZE = 20;
type AlertFilter = 'open' | 'acknowledged';

type EntityAction = { kind: 'select'; selection: Selection; label: string } | { kind: 'link'; to: string; label: string } | null;

function useEntityAction(data: ControlTowerData) {
  const { t } = useI18n();
  const { can } = usePermissions();
  return (a: Alert): EntityAction => {
    const showVehicle = t('ct.alerts.showVehicle');
    switch (a.entity_type) {
      case 'vehicle':
        return data.vehicleById.has(a.entity_id) ? { kind: 'select', selection: { kind: 'vehicle', id: a.entity_id }, label: showVehicle } : null;
      case 'driver': {
        const v = data.vehicleByDriver.get(a.entity_id);
        return v ? { kind: 'select', selection: { kind: 'vehicle', id: v.vehicle_id }, label: showVehicle } : null;
      }
      case 'route': {
        const v = data.vehicleByRoute.get(a.entity_id);
        if (v) return { kind: 'select', selection: { kind: 'vehicle', id: v.vehicle_id }, label: showVehicle };
        return can('planning') ? { kind: 'link', to: `/planning?route=${encodeURIComponent(a.entity_id)}`, label: t('ct.alerts.openRoute') } : null;
      }
      case 'route_stop':
        return data.stopById.has(a.entity_id)
          ? { kind: 'select', selection: { kind: 'stop', id: a.entity_id }, label: t('ct.alerts.showStop') }
          : null;
      case 'order':
        return can('orders') ? { kind: 'link', to: `/orders/${encodeURIComponent(a.entity_id)}`, label: t('ct.alerts.openOrder') } : null;
      case 'reopt_event':
        return can('planning') ? { kind: 'link', to: '/exceptions?tab=approvals', label: t('ct.alerts.openApprovals') } : null;
      default:
        return null;
    }
  };
}

export function AlertsPanel({
  depotId,
  data,
  onSelect,
}: {
  depotId: string | undefined;
  data: ControlTowerData;
  onSelect: (sel: Selection) => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const canAct = canEdit('monitoring');
  useNow(30_000); // keeps the relative times ("3 menit yang lalu") fresh
  const mountedAt = useRef(Date.now());
  const [status, setStatus] = useState<AlertFilter>('open');
  const [page, setPage] = useState(1);
  const query = useAlerts({ depot_id: depotId, status, page, page_size: PAGE_SIZE });
  const ack = useAckAlert();
  const resolve = useResolveAlert();
  const entityAction = useEntityAction(data);

  const changeStatus = (s: AlertFilter) => {
    setStatus(s);
    setPage(1);
  };
  // Acknowledging / resolving the last item of a page empties it: step back one page.
  const items = query.data?.items;
  useEffect(() => {
    if (items && items.length === 0 && page > 1 && !query.isFetching) setPage((p) => Math.max(1, p - 1));
  }, [items, page, query.isFetching]);

  const busyId = (ack.isPending ? ack.variables : null) ?? (resolve.isPending ? resolve.variables : null);

  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-[1] flex items-center justify-between gap-2 border-b border-slate-100 bg-white px-3 py-2">
        <Segmented<AlertFilter>
          size="sm"
          label={t('ct.alerts.statusFilter')}
          value={status}
          onChange={changeStatus}
          options={[
            { value: 'open', label: t('enum.alertStatus.open') },
            { value: 'acknowledged', label: t('enum.alertStatus.acknowledged') },
          ]}
        />
        {query.data && (
          <span className="num text-2xs text-slate-500">{t('ct.alerts.total', { count: f.number(query.data.total) })}</span>
        )}
      </div>

      {query.isPending ? (
        <SkeletonBlock lines={6} className="p-3" />
      ) : query.isError && !query.data ? (
        <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
      ) : !items || items.length === 0 ? (
        <EmptyState
          compact
          icon={<BellIcon className="size-6" aria-hidden />}
          title={status === 'open' ? t('ct.alerts.emptyOpen') : t('ct.alerts.emptyAcknowledged')}
          description={t('ct.alerts.emptyBody')}
        />
      ) : (
        <ul aria-label={t('ct.alerts.listLabel')} className="flex-1 divide-y divide-slate-100" aria-busy={query.isFetching || undefined}>
          {items.map((a) => {
            const action = entityAction(a);
            const isNew = Date.parse(a.created_at) > mountedAt.current;
            const busy = busyId === a.id;
            return (
              <li key={a.id} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <AlertSeverityBadge status={a.severity} />
                  <Badge tone="neutral">{tOr(`enum.alertType.${a.type}`, a.type)}</Badge>
                  {isNew && <Badge tone="accent">{t('ct.alerts.new')}</Badge>}
                  <span className="num ml-auto text-2xs text-slate-500" title={f.timestamp(a.created_at)}>
                    {f.time(a.created_at)} · {f.relative(a.created_at)}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium text-slate-900">{a.title}</p>
                {a.message && <p className="mt-0.5 text-xs text-slate-600">{a.message}</p>}
                {a.status === 'acknowledged' && a.acknowledged_by && (
                  <p className="mt-0.5 text-2xs text-slate-500">{t('ct.alerts.ackedBy', { name: a.acknowledged_by })}</p>
                )}
                {(action || canAct) && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {action?.kind === 'select' && (
                      <Button size="xs" variant="ghost" icon={<LocateFixedIcon className="size-3.5" aria-hidden />} onClick={() => onSelect(action.selection)}>
                        {action.label}
                      </Button>
                    )}
                    {action?.kind === 'link' && (
                      <LinkButton to={action.to} icon={<ExternalLinkIcon className="size-3.5" aria-hidden />}>
                        {action.label}
                      </LinkButton>
                    )}
                    {canAct && (
                      <span className="ml-auto flex gap-1.5">
                        {a.status === 'open' && (
                          <Button
                            size="xs"
                            variant="secondary"
                            icon={<CheckIcon className="size-3.5" aria-hidden />}
                            loading={busy && ack.isPending}
                            disabled={busy}
                            onClick={() => ack.mutate(a.id, { onSuccess: () => toast.success(t('ct.alerts.acked')) })}
                          >
                            {t('ct.alerts.ack')}
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="secondary"
                          icon={<CheckCheckIcon className="size-3.5" aria-hidden />}
                          loading={busy && resolve.isPending}
                          disabled={busy}
                          onClick={() => resolve.mutate(a.id, { onSuccess: () => toast.success(t('ct.alerts.resolved')) })}
                        >
                          {t('ct.alerts.resolve')}
                        </Button>
                      </span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {query.data && query.data.total > PAGE_SIZE && (
        <div className="sticky bottom-0 mt-auto">
          <Pagination page={page} pageSize={PAGE_SIZE} total={query.data.total} onPageChange={setPage} />
        </div>
      )}
    </div>
  );
}
