import { usePermissions } from '@/auth/usePermissions';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { TabPanel, Tabs } from '@/components/ui/Tabs';
import { useI18n } from '@/i18n/I18nProvider';
import { useSearchParamState } from '@/lib/hooks';
import { PrebuildSection } from '@/pages/procurement/components/PrebuildSection';
import { SourcingSection } from '@/pages/procurement/components/SourcingSection';
import { AssignmentSection } from './components/planning/AssignmentSection';
import { DeliveryDaysSection } from './components/planning/DeliveryDaysSection';
import { ReadOnlyBadge } from './components/ui';

const TABS = ['assignment', 'days', 'sourcing', 'prebuild'] as const;
type PlanningTab = (typeof TABS)[number];

/** LG-FR-93/94: store-to-DC assignment and delivery-day planning; UC-04 warehouse selection; UC-06 peak pre-build. */
export default function NetworkPlanningPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [tab, setTab] = useSearchParamState<PlanningTab>('tab', 'assignment', TABS);

  return (
    <PageContainer>
      <PageHeader title={t('nav.networkPlanning')} subtitle={t('netops.plan.subtitle')} actions={!editable ? <ReadOnlyBadge /> : undefined} />
      <Tabs
        idBase="netplan"
        label={t('netops.plan.tabsLabel')}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'assignment', label: t('netops.plan.tabAssignment') },
          { value: 'days', label: t('netops.plan.tabDays') },
          { value: 'sourcing', label: t('proc.src.tab') },
          { value: 'prebuild', label: t('proc.pre.tab') },
        ]}
      />
      <TabPanel idBase="netplan" value={tab}>
        {tab === 'assignment' && <AssignmentSection editable={editable} />}
        {tab === 'days' && <DeliveryDaysSection editable={editable} />}
        {tab === 'sourcing' && <SourcingSection editable={editable} />}
        {tab === 'prebuild' && <PrebuildSection editable={editable} />}
      </TabPanel>
    </PageContainer>
  );
}
