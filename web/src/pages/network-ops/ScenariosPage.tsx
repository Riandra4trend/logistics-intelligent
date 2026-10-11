import { PlusIcon } from 'lucide-react';
import { useScenarios } from '@/api/hooks/networkPlanning';
import { usePermissions } from '@/auth/usePermissions';
import { Button } from '@/components/ui/Button';
import { Card, PageContainer, PageHeader } from '@/components/ui/layout';
import { EmptyState, SkeletonBlock } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { ScenarioBuilder } from './components/scenarios/ScenarioBuilder';
import { ScenarioDetail } from './components/scenarios/ScenarioDetail';
import { ScenarioList } from './components/scenarios/ScenarioList';
import { useSiteIndex } from './components/sites';
import { ReadOnlyBadge } from './components/ui';
import { useUrlParams } from './components/urlParams';

const NEW = 'new';

/** LG-FR-111/114: network-design what-if (close, merge, open sites) with baseline vs scenario. */
export default function ScenariosPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const { get, patch } = useUrlParams();
  const list = useScenarios();
  const index = useSiteIndex();

  const param = get('scenario');
  const building = param === NEW && editable;
  // Without a selection the newest scenario is shown.
  const selectedId = building ? null : param && param !== NEW ? param : (list.data?.[0]?.id ?? null);

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.scenarios')}
        subtitle={t('netops.sc.subtitle')}
        actions={
          editable ? (
            !building && (
              <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => patch({ scenario: NEW })}>
                {t('netops.sc.new')}
              </Button>
            )
          ) : (
            <ReadOnlyBadge />
          )
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        <Card title={t('netops.sc.listTitle')} padded={false} bodyClassName="max-h-[calc(100vh-220px)] overflow-y-auto scrollbar-thin">
          <ScenarioList query={list} selectedId={selectedId} onSelect={(id) => patch({ scenario: id })} />
        </Card>
        <div className="min-w-0">
          {building ? (
            <ScenarioBuilder index={index} onCreated={(s) => patch({ scenario: s.id })} onCancel={() => patch({ scenario: null })} />
          ) : selectedId ? (
            <ScenarioDetail id={selectedId} index={index} />
          ) : list.isPending ? (
            <Card>
              <SkeletonBlock lines={6} />
            </Card>
          ) : (
            <Card>
              <EmptyState
                title={t('netops.sc.nothingSelected')}
                description={editable ? t('netops.sc.nothingSelectedHint') : undefined}
                action={
                  editable ? (
                    <Button icon={<PlusIcon className="size-4" aria-hidden />} onClick={() => patch({ scenario: NEW })}>
                      {t('netops.sc.new')}
                    </Button>
                  ) : undefined
                }
              />
            </Card>
          )}
        </div>
      </div>
    </PageContainer>
  );
}
