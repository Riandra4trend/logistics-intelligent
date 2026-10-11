import { HammerIcon } from 'lucide-react';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/states';

/** Temporary page body used while a page is being implemented. */
export function PagePlaceholder({ titleKey, fr }: { titleKey: TKey; fr?: string }) {
  const { t } = useI18n();
  return (
    <PageContainer>
      <PageHeader title={t(titleKey)} subtitle={fr} />
      <div className="rounded-lg border border-slate-200 bg-white">
        <EmptyState icon={<HammerIcon className="size-8" />} title={t('system.placeholder')} />
      </div>
    </PageContainer>
  );
}
