// Performance analytics (LG-FR-70/72/73): KPIs and charts for a date range, drivers, routes (with replay
// links), ETA accuracy, the weekly narrative report and what-if simulations. Tab and range live in the URL.
import { CalendarX2Icon } from 'lucide-react';
import { Card, PageContainer, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/states';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useSearchParamState } from '@/lib/hooks';
import { DateRangeBar } from './DateRangeBar';
import { DriversTab } from './DriversTab';
import { EtaTab } from './EtaTab';
import { OverviewTab } from './OverviewTab';
import { RoutesTab } from './RoutesTab';
import { useDateRange } from './useDateRange';
import { WeeklyReportTab } from './WeeklyReportTab';
import { WhatIfTab } from './WhatIfTab';

const TABS = ['overview', 'drivers', 'routes', 'eta', 'weekly', 'whatif'] as const;
type AnalyticsTab = (typeof TABS)[number];
/** Tabs driven by the shared date range (the weekly report and what-if pick their own day / week). */
const RANGE_TABS: readonly AnalyticsTab[] = ['overview', 'drivers', 'routes', 'eta'];
const ID_BASE = 'analytics';

/** LG-FR-70/72/73 */
export default function AnalyticsPage() {
  const { t } = useI18n();
  const { depot } = useDepot();
  const range = useDateRange();
  const [tab, setTab] = useSearchParamState<AnalyticsTab>('tab', 'overview', TABS);
  const usesRange = RANGE_TABS.includes(tab);

  const content = () => {
    if (usesRange && range.error) {
      return (
        <Card>
          <EmptyState icon={<CalendarX2Icon className="size-8" aria-hidden />} title={t('an.range.fixTitle')} description={t('an.range.fixDesc')} />
        </Card>
      );
    }
    switch (tab) {
      case 'overview':
        return <OverviewTab range={range} onOpenEta={() => setTab('eta')} />;
      case 'drivers':
        return <DriversTab range={range} />;
      case 'routes':
        return <RoutesTab range={range} />;
      case 'eta':
        return <EtaTab range={range} />;
      case 'weekly':
        return <WeeklyReportTab />;
      case 'whatif':
        return <WhatIfTab />;
    }
  };

  return (
    <PageContainer>
      <PageHeader title={t('an.title')} subtitle={t('an.subtitle', { depot: depot?.name ?? EMPTY })} />
      <Tabs
        idBase={ID_BASE}
        label={t('an.tabs.label')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'overview', label: t('an.tab.overview') },
          { value: 'drivers', label: t('an.tab.drivers') },
          { value: 'routes', label: t('an.tab.routes') },
          { value: 'eta', label: t('an.tab.eta') },
          { value: 'weekly', label: t('an.tab.weekly') },
          { value: 'whatif', label: t('an.tab.whatif') },
        ]}
      />
      <TabPanel idBase={ID_BASE} value={tab} className="flex flex-col gap-3">
        {usesRange && <DateRangeBar range={range} />}
        {content()}
      </TabPanel>
    </PageContainer>
  );
}
