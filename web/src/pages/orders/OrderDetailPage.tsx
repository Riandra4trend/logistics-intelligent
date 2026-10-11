// /orders/:orderId: one order with ETA, risk, route, history, proof of delivery, customer notifications
// and the order actions (LG-FR-04/05/40..45). Live orders refresh every minute (WebSocket order.updated
// frames refetch it immediately on status changes).
import { useParams } from 'react-router-dom';
import { SearchXIcon } from 'lucide-react';
import { useOrder } from '@/api/hooks/orders';
import { isApiRequestError } from '@/api/client';
import { Card, PageContainer, PageHeader } from '@/components/ui/layout';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useInterval } from '@/lib/hooks';
import { ButtonLink } from './shared/ButtonLink';
import { OrdersBreadcrumb } from './shared/NoWriteAccess';
import { isOrderLive } from './shared/orderUtils';
import { OrderDetailView } from './detail/OrderDetailView';

const LIVE_REFRESH_MS = 60_000;

export default function OrderDetailPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const { t } = useI18n();
  const query = useOrder(orderId);
  const live = !!query.data && isOrderLive(query.data.status);
  useInterval(() => void query.refetch(), live ? LIVE_REFRESH_MS : null);

  if (query.data) {
    return <OrderDetailView order={query.data} refreshError={query.isError} onRetry={() => void query.refetch()} />;
  }

  const header = <PageHeader breadcrumb={<OrdersBreadcrumb />} title={t('orders.detail.title')} />;

  if (query.isError) {
    const notFound = isApiRequestError(query.error) && query.error.status === 404;
    return (
      <PageContainer>
        {header}
        <Card>
          {notFound ? (
            <EmptyState
              icon={<SearchXIcon className="size-8" aria-hidden />}
              title={t('orders.detail.notFound')}
              description={t('orders.detail.notFoundHint')}
              action={<ButtonLink to="/orders">{t('orders.backToList')}</ButtonLink>}
            />
          ) : (
            <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          )}
        </Card>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      {header}
      <div className="grid items-start gap-4 xl:grid-cols-3" aria-busy="true">
        <div className="flex flex-col gap-4 xl:col-span-2">
          <Card>
            <SkeletonBlock lines={5} />
          </Card>
          <Card>
            <SkeletonBlock lines={6} />
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card>
            <SkeletonBlock lines={4} />
          </Card>
          <Card>
            <SkeletonBlock lines={5} />
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
