import { useAnalyticsSummary } from '@/api/hooks/analytics';
import { Card } from '@/components/ui/layout';
import { ErrorState, SkeletonBlock } from '@/components/ui/states';
import { useDepot } from '@/context/DepotContext';
import { DeliveriesChart } from './DeliveriesChart';
import { DistanceCostChart } from './DistanceCostChart';
import { EtaAccuracySummary } from './EtaTab';
import { FailureReasonsChart } from './FailureReasonsChart';
import { KpiSection } from './KpiSection';
import type { DateRangeState } from './useDateRange';
import { useStickyData } from './useStickyData';

/** KPI strip + per-day charts + failure reasons + ETA accuracy headline (LG-FR-70). */
export function OverviewTab({ range, onOpenEta }: { range: DateRangeState; onOpenEta: () => void }) {
  const { depotId } = useDepot();
  const query = useAnalyticsSummary(range.query ?? {}, !!range.query);
  const sticky = useStickyData(query.data, depotId ?? '');
  const s = sticky.data;

  if (query.isError && !query.data) {
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <KpiSection summary={s} loading={!s} stale={sticky.stale} />
      {s ? (
        <div className="grid gap-3 xl:grid-cols-2">
          <DeliveriesChart series={s.series} stale={sticky.stale} from={s.from} to={s.to} />
          <DistanceCostChart series={s.series} stale={sticky.stale} from={s.from} to={s.to} />
          <FailureReasonsChart reasons={s.failure_reasons} stale={sticky.stale} />
          <EtaAccuracySummary range={range} onOpenDetail={onOpenEta} />
        </div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <Card key={i}>
              <SkeletonBlock lines={6} />
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
