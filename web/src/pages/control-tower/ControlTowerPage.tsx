// Control tower (LG-FR-60/61/62): KPI strip, full-height live map, right rail with vehicles,
// open alerts and driver workload, plus vehicle / stop detail panels.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InfoIcon } from 'lucide-react';
import { useOpenAlertsPreview } from '@/api/hooks/monitor';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useSearchParamState } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { useMapFilters } from './filters';
import { KpiStrip } from './KpiStrip';
import { LiveMap, type FlyRequest } from './LiveMap';
import { RAIL_PANELS, RightRail, type RailPanel } from './RightRail';
import { useControlTowerData, type Selection } from './useControlTowerData';

/** LG-FR-60/61/62 */
export default function ControlTowerPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { depotId, date, isToday } = useDepot();
  const data = useControlTowerData();
  const [filters, setFilters] = useMapFilters();
  const [panel, setPanel] = useSearchParamState<RailPanel>('panel', 'vehicles', RAIL_PANELS);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [flyRequest, setFlyRequest] = useState<FlyRequest | null>(null);
  // Open-alert count for the tab (same query as the top-bar bell: no extra request).
  const openAlerts = useOpenAlertsPreview(depotId ?? undefined);

  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const locateRef = useRef(data.locate);
  locateRef.current = data.locate;
  /** Element that had focus when the detail panel opened (focus returns there on close). */
  const returnFocus = useRef<HTMLElement | null>(null);

  // A new depot means new vehicles / routes: drop the selection and any pending camera move.
  useEffect(() => {
    setSelection(null);
    setFlyRequest(null);
    returnFocus.current = null;
  }, [depotId]);

  const visibleVehicles = useMemo(
    () => (data.vehicles ?? []).filter((v) => !filters.hiddenStatuses.includes(v.status)),
    [data.vehicles, filters.hiddenStatuses],
  );

  /** Selection from the map itself: no camera move (the entity is already in view). */
  const selectOnMap = useCallback((sel: Selection | null) => {
    if (sel && !selectionRef.current && document.activeElement instanceof HTMLElement) {
      returnFocus.current = document.activeElement;
    }
    if (!sel) returnFocus.current = null;
    setSelection(sel);
  }, []);

  const flyTo = useCallback((sel: Selection) => {
    const target = locateRef.current(sel);
    if (target) setFlyRequest({ target, nonce: Date.now() });
  }, []);

  /** Selection from a list, an alert or a detail link: also brings the entity into view. */
  const selectFromList = useCallback(
    (sel: Selection) => {
      selectOnMap(sel);
      flyTo(sel);
    },
    [selectOnMap, flyTo],
  );

  const selectVehicleId = useCallback((id: string) => selectFromList({ kind: 'vehicle', id }), [selectFromList]);

  const closeDetail = useCallback(() => {
    const el = returnFocus.current;
    returnFocus.current = null;
    setSelection(null);
    if (el) {
      window.requestAnimationFrame(() => {
        if (el.isConnected) el.focus({ preventScroll: true });
      });
    }
  }, []);

  return (
    <div className="flex flex-col lg:h-full lg:min-h-0">
      <KpiStrip query={data.kpisQuery} />
      {!isToday && (
        <div role="note" className="flex shrink-0 items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900">
          <InfoIcon className="size-3.5 shrink-0" aria-hidden />
          {t('ct.notToday', { date: f.date(date) })}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="h-[60vh] min-h-[360px] lg:h-full lg:min-h-0 lg:min-w-0 lg:flex-1">
          <LiveMap
            data={data}
            filters={filters}
            onFiltersChange={setFilters}
            visibleVehicles={visibleVehicles}
            selection={selection}
            onSelect={selectOnMap}
            flyRequest={flyRequest}
          />
        </div>
        <aside
          aria-label={t('ct.rail.label')}
          className="flex h-[70vh] min-h-[420px] flex-col border-t border-slate-200 bg-white lg:h-full lg:min-h-0 lg:w-[380px] lg:shrink-0 lg:border-t-0 lg:border-l xl:w-[420px]"
        >
          <RightRail
            panel={panel}
            onPanelChange={setPanel}
            selection={selection}
            onSelect={selectFromList}
            onSelectVehicleId={selectVehicleId}
            onClose={closeDetail}
            onLocate={() => selection && flyTo(selection)}
            data={data}
            visibleVehicles={visibleVehicles}
            onResetStatusFilter={() => setFilters((prev) => ({ ...prev, hiddenStatuses: [] }))}
            depotId={depotId ?? undefined}
            openAlerts={openAlerts.data?.total}
          />
        </aside>
      </div>
    </div>
  );
}
