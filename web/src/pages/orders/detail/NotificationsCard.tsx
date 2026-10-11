// Customer notifications of an order (LG-FR-44): WhatsApp / SMS messages with their delivery status.
import type { ReactNode } from 'react';
import type { Notification } from '@/api/types';
import { Card } from '@/components/ui/layout';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { NotificationStatusBadge } from '@/components/domain/statusBadges';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { EMPTY } from '@/lib/format';

export function NotificationsCard({ notifications, f, actions }: { notifications: Notification[]; f: Formatters; actions?: ReactNode }) {
  const { t, tOr } = useI18n();
  // Newest first: the latest message is what CS asks about.
  const rows = [...notifications].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const columns: Column<Notification>[] = [
    {
      key: 'time',
      header: t('orders.detail.notif.sentAt'),
      className: 'whitespace-nowrap',
      cell: (n) =>
        n.sent_at ? (
          <span className="num">{f.dateTime(n.sent_at)}</span>
        ) : (
          <span className="num text-slate-500">{t('orders.detail.notif.createdAt', { time: f.dateTime(n.created_at) })}</span>
        ),
    },
    { key: 'status', header: t('common.status'), cell: (n) => <NotificationStatusBadge status={n.status} /> },
    { key: 'channel', header: t('orders.detail.notif.channel'), cell: (n) => tOr(`enum.notificationChannel.${n.channel}`, n.channel) },
    { key: 'template', header: t('orders.detail.notif.template'), cell: (n) => tOr(`enum.notificationTemplate.${n.template}`, n.template) },
    { key: 'to', header: t('orders.detail.notif.to'), className: 'whitespace-nowrap', cell: (n) => <span className="num">{n.to_masked || EMPTY}</span> },
    {
      key: 'body',
      header: t('orders.detail.notif.body'),
      cell: (n) => (
        <div className="max-w-md min-w-48">
          <p className="break-words whitespace-pre-line">{n.body}</p>
          {n.error && <p className="mt-0.5 text-xs break-words text-red-700">{t('orders.detail.notif.error', { error: n.error })}</p>}
        </div>
      ),
    },
  ];

  return (
    <Card title={t('orders.detail.notif.title')} actions={actions}>
      <DataTable
        dense
        stickyHeader={false}
        columns={columns}
        rows={rows}
        rowKey={(n) => n.id}
        caption={t('orders.detail.notif.title')}
        emptyTitle={t('orders.detail.notif.empty')}
      />
    </Card>
  );
}
