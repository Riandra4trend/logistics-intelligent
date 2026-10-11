// Proof of delivery: photos / signatures with the automatic quality check (LG-FR-52).
import { useState } from 'react';
import { CameraIcon, ImageOffIcon } from 'lucide-react';
import type { OrderDetail, PodRecord } from '@/api/types';
import { Card } from '@/components/ui/layout';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { formatLatLng } from '../shared/orderUtils';

function PodItem({ pod, orderRef, f }: { pod: PodRecord; orderRef: string; f: Formatters }) {
  const { t, tOr } = useI18n();
  const [broken, setBroken] = useState(false);
  const kind = pod.kind === 'signature' ? t('orders.detail.pod.kind.signature') : t('orders.detail.pod.kind.photo');
  const alt = t('orders.detail.pod.alt', { kind, ref: orderRef, time: f.dateTime(pod.taken_at) });
  const q = pod.quality;
  return (
    <figure className="flex min-w-0 flex-col overflow-hidden rounded-md border border-slate-200">
      {broken ? (
        <div className="flex aspect-[4/3] flex-col items-center justify-center gap-1 bg-slate-50 px-3 text-center">
          <ImageOffIcon className="size-6 text-slate-400" aria-hidden />
          <p className="text-xs text-slate-600">{t('orders.detail.pod.loadFailed')}</p>
        </div>
      ) : (
        <a href={pod.url} target="_blank" rel="noopener noreferrer" title={t('orders.detail.pod.openFull')} className="block bg-slate-100">
          <img
            src={pod.url}
            alt={alt}
            loading="lazy"
            onError={() => setBroken(true)}
            className={pod.kind === 'signature' ? 'aspect-[4/3] w-full bg-white object-contain' : 'aspect-[4/3] w-full object-cover'}
          />
        </a>
      )}
      <figcaption className="flex flex-col gap-1.5 px-3 py-2 text-xs text-slate-600">
        <span className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="font-medium text-slate-800">{kind}</span>
          <span className="num">{t('orders.detail.pod.takenAt', { time: f.dateTime(pod.taken_at) })}</span>
        </span>
        <span className="num">{pod.location ? formatLatLng(pod.location) : t('orders.detail.pod.noLocation')}</span>
        <span className="flex flex-wrap items-center gap-1">
          {q.ok && q.issues.length === 0 ? (
            <Badge tone="success">{t('orders.detail.pod.qualityOk')}</Badge>
          ) : (
            q.issues.map((issue) => (
              <Badge key={issue} tone="warning">
                {tOr(`enum.podQualityIssue.${issue}`, issue)}
              </Badge>
            ))
          )}
          {!q.ok && q.issues.length === 0 && <Badge tone="warning">{t('orders.detail.pod.qualityCheck')}</Badge>}
          {q.duplicate_of && <Badge tone="warning">{t('orders.detail.pod.duplicate')}</Badge>}
        </span>
        {pod.kind === 'photo' && (
          <span className="num">
            {t('orders.detail.pod.sharpness', { value: f.number(q.blur_score, 1) })}
            <span aria-hidden> · </span>
            {t('orders.detail.pod.brightness', { value: f.number(q.brightness, 1) })}
          </span>
        )}
      </figcaption>
    </figure>
  );
}

export function PodCard({ order, f }: { order: OrderDetail; f: Formatters }) {
  const { t } = useI18n();
  return (
    <Card title={t('orders.detail.pod.title')}>
      {order.pods.length === 0 ? (
        <EmptyState compact icon={<CameraIcon className="size-6" aria-hidden />} title={t('orders.detail.pod.empty')} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
          {order.pods.map((p) => (
            <PodItem key={p.id} pod={p} orderRef={order.external_ref} f={f} />
          ))}
        </div>
      )}
    </Card>
  );
}
