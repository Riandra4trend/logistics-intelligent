// Messages sent to warehouse, store and supplier staff (WhatsApp / e-mail to the site contacts): emergency request
// digests, escalations, stock-count requests and purchase orders.
import { useStaffNotifications } from '@/api/hooks/networkProcurement';
import type { StaffNotificationQuery } from '@/api/payloads';
import { NotificationStatusBadge } from '@/components/domain/statusBadges';
import { Badge } from '@/components/ui/Badge';
import { QueryState, SkeletonBlock } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';

export function StaffMessages({ query, title, idBase, tz }: { query: StaffNotificationQuery; title: string; idBase: string; tz?: string | null }) {
  const { t, tOr } = useI18n();
  const f = useFormat(tz);
  const list = useStaffNotifications({ limit: 10, ...query });
  return (
    <section aria-labelledby={`${idBase}-title`} className="flex flex-col gap-1">
      <h3 id={`${idBase}-title`} className="text-sm font-semibold text-slate-900">
        {title}
      </h3>
      <QueryState
        query={list}
        compact
        loading={<SkeletonBlock lines={2} />}
        empty={<p className="text-xs text-slate-500">{t('proc.msg.empty')}</p>}
      >
        {(items) => (
          <ul className="flex flex-col divide-y divide-slate-100 rounded-md border border-slate-200">
            {items.map((n) => (
              <li key={n.id} className="flex flex-col gap-0.5 px-2 py-1.5 text-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={n.channel === 'whatsapp' ? 'success' : 'info'}>{tOr(`enum.notificationChannel.${n.channel}`, n.channel)}</Badge>
                  <NotificationStatusBadge status={n.status} />
                  {n.provider === 'log' && (
                    <Badge tone="neutral" title={t('proc.msg.logOnlyTitle')}>
                      {t('proc.msg.logOnly')}
                    </Badge>
                  )}
                  <span className="min-w-0 truncate text-slate-700">{n.contact_name ? `${n.contact_name} · ${n.recipient}` : n.recipient}</span>
                  <span className="num ml-auto text-xs text-slate-500">{f.dateTime(n.sent_at ?? n.created_at)}</span>
                </div>
                <details className="text-xs">
                  <summary className="cursor-pointer text-slate-700">{n.subject}</summary>
                  <p className="mt-1 break-words whitespace-pre-line text-slate-600">{n.body}</p>
                </details>
                {n.error && <p className="text-xs break-words text-red-700">{t('proc.msg.error', { error: n.error })}</p>}
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <p className="text-[11px] text-slate-500">{t('proc.msg.hint')}</p>
    </section>
  );
}
