// "Shadow planning" tab: upload a dispatcher's manual plan and compare it with the optimizer's plan.
import { useMemo, useState } from 'react';
import { GitCompareArrowsIcon } from 'lucide-react';
import { usePlans, useWaves } from '@/api/hooks/planning';
import type { Plan } from '@/api/types';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Card } from '@/components/ui/layout';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { comparablePlans, defaultComparePair, pickCompareB, sortWaves } from '../logic/waves';
import { ManualPlanUpload } from './ManualPlanUpload';
import { PlanComparison } from './PlanComparison';

interface Pair {
  a: string | null;
  b: string | null;
}

export function ShadowTab() {
  const { t } = useI18n();
  const f = useFormat();
  const { depotId, date } = useDepot();
  const plansQ = usePlans(depotId ?? undefined, date);
  const wavesQ = useWaves(depotId ?? undefined, date);
  const plans = useMemo(() => comparablePlans(plansQ.data), [plansQ.data]);
  const waves = useMemo(() => sortWaves(wavesQ.data), [wavesQ.data]);
  const [picked, setPicked] = useState<Pair>({ a: null, b: null });

  // Explicit picks win while they still exist; otherwise optimizer (A) vs newest manual plan (B).
  const pair = useMemo<Pair>(() => {
    const exists = (id: string | null) => !!id && plans.some((p) => p.id === id);
    const a = exists(picked.a) ? picked.a : defaultComparePair(plans).a;
    return { a, b: exists(picked.b) ? picked.b : pickCompareB(plans, a) };
  }, [plans, picked]);

  const onImported = (plan: Plan) => setPicked((prev) => ({ a: prev.a, b: plan.id }));

  let comparison;
  if (plansQ.isPending) {
    comparison = (
      <Card title={t('plan.shadow.compareTitle')}>
        <SkeletonBlock lines={6} />
      </Card>
    );
  } else if (plansQ.isError && !plansQ.data) {
    comparison = (
      <Card title={t('plan.shadow.compareTitle')}>
        <ErrorState error={plansQ.error} onRetry={() => void plansQ.refetch()} compact />
      </Card>
    );
  } else if (plans.length < 2) {
    comparison = (
      <Card title={t('plan.shadow.compareTitle')}>
        <EmptyState
          icon={<GitCompareArrowsIcon className="size-8" aria-hidden />}
          title={plans.length === 0 ? t('plan.shadow.noPlansTitle') : t('plan.shadow.onePlanTitle')}
          description={t('plan.shadow.needTwo', { date: f.date(date, 'long') })}
        />
      </Card>
    );
  } else {
    comparison = <PlanComparison plans={plans} waves={waves} a={pair.a} b={pair.b} onChange={setPicked} />;
  }

  return (
    <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-[1600px] grid-cols-1 items-start gap-4 p-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:p-5">
        <ManualPlanUpload waves={waves} onImported={onImported} />
        {comparison}
      </div>
    </div>
  );
}
