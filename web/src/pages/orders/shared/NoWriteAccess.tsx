// Shown when a read-only role (e.g. CS) opens a write-only orders page by URL.
import { Link } from 'react-router-dom';
import { ShieldAlertIcon } from 'lucide-react';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { ButtonLink } from './ButtonLink';

export function OrdersBreadcrumb() {
  const { t } = useI18n();
  return (
    <Link to="/orders" className="hover:text-slate-800 hover:underline">
      {t('orders.title')}
    </Link>
  );
}

export function NoWriteAccess({ title, message }: { title: string; message: string }) {
  const { t } = useI18n();
  return (
    <PageContainer>
      <PageHeader title={title} breadcrumb={<OrdersBreadcrumb />} />
      <div className="rounded-lg border border-slate-200 bg-white">
        <EmptyState
          icon={<ShieldAlertIcon className="size-8 text-amber-500" aria-hidden />}
          title={message}
          description={t('common.readOnlyHint')}
          action={<ButtonLink to="/orders">{t('orders.backToList')}</ButtonLink>}
        />
      </div>
    </PageContainer>
  );
}
