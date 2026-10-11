// Right rail: keyboard-accessible alternative to the map. Tabs (vehicles / alerts / workload), or the
// detail panel of the selected vehicle or stop (master → detail; the tab content stays mounted, hidden,
// so its scroll position survives).
import { useEffect, useRef, type KeyboardEvent } from 'react';
import { ArrowLeftIcon, LocateFixedIcon, SearchXIcon } from 'lucide-react';
import type { VehicleLive } from '@/api/types';
import { IconButton } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/states';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { AlertsPanel } from './AlertsPanel';
import { StopDetail } from './StopDetail';
import { VehicleDetail } from './VehicleDetail';
import { VehicleList } from './VehicleList';
import { WorkloadPanel } from './WorkloadPanel';
import type { ControlTowerData, Selection } from './useControlTowerData';

export const RAIL_PANELS = ['vehicles', 'alerts', 'workload'] as const;
export type RailPanel = (typeof RAIL_PANELS)[number];

const ID_BASE = 'ct-rail';

function DetailView({
  selection,
  data,
  onClose,
  onSelect,
  onLocate,
}: {
  selection: Selection;
  data: ControlTowerData;
  onClose: () => void;
  onSelect: (sel: Selection) => void;
  onLocate: () => void;
}) {
  const { t } = useI18n();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const vehicle = selection.kind === 'vehicle' ? data.vehicleById.get(selection.id) : undefined;
  const stopRef = selection.kind === 'stop' ? data.stopById.get(selection.id) : undefined;

  // Move focus into the panel so keyboard users land on the details they asked for.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
  }, [selection.kind, selection.id]);

  const kindLabel = selection.kind === 'vehicle' ? t('common.vehicle') : t('ct.stop.label');
  const title = vehicle
    ? vehicle.plate_number || EMPTY
    : stopRef
      ? t('ct.stop.titleRef', { sequence: stopRef.stop.sequence, ref: stopRef.stop.order_ref ?? stopRef.stop.customer_name ?? EMPTY })
      : kindLabel;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-200 px-2 py-1.5">
        <IconButton size="sm" label={t('ct.detail.back')} icon={<ArrowLeftIcon className="size-4" aria-hidden />} onClick={onClose} />
        <div className="min-w-0 flex-1">
          <p className="text-2xs text-slate-500">{kindLabel}</p>
          <h2 ref={headingRef} tabIndex={-1} className="truncate text-sm font-semibold text-slate-900 focus:outline-none">
            {title}
          </h2>
        </div>
        <IconButton
          size="sm"
          label={t('ct.detail.locate')}
          icon={<LocateFixedIcon className="size-4" aria-hidden />}
          disabled={!data.locate(selection)}
          onClick={onLocate}
        />
      </div>
      <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
        {vehicle ? (
          <VehicleDetail vehicle={vehicle} data={data} onSelect={onSelect} />
        ) : stopRef ? (
          <StopDetail stopRef={stopRef} data={data} onSelect={onSelect} />
        ) : (
          <EmptyState
            compact
            icon={<SearchXIcon className="size-6" aria-hidden />}
            title={selection.kind === 'vehicle' ? t('ct.detail.vehicleMissing') : t('ct.detail.stopMissing')}
            description={t('ct.detail.missingBody')}
          />
        )}
      </div>
    </div>
  );
}

export function RightRail({
  panel,
  onPanelChange,
  selection,
  onSelect,
  onSelectVehicleId,
  onClose,
  onLocate,
  data,
  visibleVehicles,
  onResetStatusFilter,
  depotId,
  openAlerts,
}: {
  panel: RailPanel;
  onPanelChange: (p: RailPanel) => void;
  selection: Selection | null;
  onSelect: (sel: Selection) => void;
  onSelectVehicleId: (id: string) => void;
  onClose: () => void;
  onLocate: () => void;
  data: ControlTowerData;
  visibleVehicles: VehicleLive[];
  onResetStatusFilter: () => void;
  depotId: string | undefined;
  openAlerts: number | undefined;
}) {
  const { t } = useI18n();
  const totalVehicles = data.vehicles?.length ?? 0;
  const selectedVehicleId = selection?.kind === 'vehicle' ? selection.id : null;

  return (
    <>
      <div className={cn('flex min-h-0 flex-1 flex-col', selection && 'hidden')}>
        <Tabs<RailPanel>
          idBase={ID_BASE}
          label={t('ct.rail.label')}
          value={panel}
          onChange={onPanelChange}
          className="shrink-0 px-2"
          items={[
            { value: 'vehicles', label: t('ct.rail.vehicles'), count: data.vehicles ? totalVehicles : null },
            { value: 'alerts', label: t('ct.rail.alerts'), count: openAlerts ?? null },
            { value: 'workload', label: t('ct.rail.workload'), count: data.kpisQuery.data?.driver_workload.length ?? null },
          ]}
        />
        <TabPanel idBase={ID_BASE} value={panel} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
          {panel === 'vehicles' && (
            <VehicleList
              query={data.vehiclesQuery}
              vehicles={visibleVehicles}
              totalCount={totalVehicles}
              onResetFilter={onResetStatusFilter}
              selectedId={selectedVehicleId}
              onSelect={onSelectVehicleId}
            />
          )}
          {panel === 'alerts' && <AlertsPanel key={depotId ?? 'none'} depotId={depotId} data={data} onSelect={onSelect} />}
          {panel === 'workload' && <WorkloadPanel query={data.kpisQuery} data={data} onSelect={onSelect} />}
        </TabPanel>
      </div>
      {selection && <DetailView selection={selection} data={data} onClose={onClose} onSelect={onSelect} onLocate={onLocate} />}
    </>
  );
}
