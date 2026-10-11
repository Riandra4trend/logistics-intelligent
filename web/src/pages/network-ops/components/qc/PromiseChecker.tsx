// Promise engine check (LG-FR-103): ETA promise for a delivery point, from a map click or typed
// coordinates (keyboard alternative).
import type { FormEvent } from 'react';
import { CircleCheckIcon, MapPinIcon, TriangleAlertIcon } from 'lucide-react';
import type { UseMutationResult } from '@tanstack/react-query';
import type { QcPromise, QcPromiseRequest } from '@/api/payloads';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input } from '@/components/ui/form';
import { Card, DescriptionList } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { SiteLabel, type SiteIndex } from '../sites';
import { useReasonLabel } from './qcShared';

export function PromiseChecker({
  lat,
  lng,
  onLatChange,
  onLngChange,
  coordError,
  withItems,
  onWithItemsChange,
  itemCount,
  onSubmit,
  promise,
  index,
  showItemsOption = true,
}: {
  lat: string;
  lng: string;
  onLatChange: (v: string) => void;
  onLngChange: (v: string) => void;
  coordError: string | null;
  withItems: boolean;
  onWithItemsChange: (v: boolean) => void;
  itemCount: number;
  onSubmit: () => void;
  promise: UseMutationResult<QcPromise, Error, QcPromiseRequest>;
  index: SiteIndex;
  /** The items come from the test-order form; hide the option when that form is not available. */
  showItemsOption?: boolean;
}) {
  const { t } = useI18n();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <Card title={t('netops.qc.promiseTitle')} subtitle={t('netops.qc.promiseSubtitle')}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('common.lat')} error={coordError}>
            <Input inputMode="decimal" value={lat} onChange={(e) => onLatChange(e.target.value)} placeholder="-6.9175" />
          </Field>
          <Field label={t('common.lng')}>
            <Input inputMode="decimal" value={lng} onChange={(e) => onLngChange(e.target.value)} placeholder="107.6191" />
          </Field>
        </div>
        {showItemsOption && (
          <Checkbox
            label={t('netops.qc.promiseWithItems')}
            description={t('netops.qc.promiseWithItemsHint', { count: itemCount })}
            checked={withItems}
            disabled={itemCount === 0}
            onChange={(e) => onWithItemsChange(e.target.checked)}
          />
        )}
        <div>
          <Button type="submit" icon={<MapPinIcon className="size-4" aria-hidden />} loading={promise.isPending}>
            {t('netops.qc.checkPromise')}
          </Button>
        </div>
      </form>
      <div aria-live="polite" className="mt-3">
        {promise.data && <PromiseResult result={promise.data} request={promise.variables} index={index} />}
      </div>
    </Card>
  );
}

function PromiseResult({ result: r, request, index }: { result: QcPromise; request: QcPromiseRequest | undefined; index: SiteIndex }) {
  const { t } = useI18n();
  const f = useFormat();
  const reasonLabel = useReasonLabel();
  return (
    <div className="flex flex-col gap-3">
      {r.serviceable ? (
        <Notice tone="success" icon={<CircleCheckIcon className="size-4" aria-hidden />} title={t('netops.qc.serviceable')} />
      ) : (
        <Notice tone="warning" icon={<TriangleAlertIcon className="size-4" aria-hidden />} title={t('netops.qc.notServiceable')} />
      )}
      <DescriptionList
        columns={2}
        items={[
          { label: t('netops.qc.darkStore'), value: <SiteLabel id={r.dark_store_id} code={r.dark_store_code} index={index} /> },
          { label: t('netops.qc.etaMinutes'), value: r.eta_minutes !== null ? f.minutes(r.eta_minutes) : EMPTY },
          {
            label: t('netops.qc.etaRange'),
            value: r.eta_range ? t('netops.qc.minutesRange', { from: f.number(r.eta_range[0]), to: f.number(r.eta_range[1]) }) : EMPTY,
          },
          { label: t('netops.qc.promise'), value: r.promise_minutes !== null ? f.minutes(r.promise_minutes) : EMPTY },
          {
            label: t('netops.qc.shrinkFactor'),
            value: (
              <span className="inline-flex items-center gap-1.5">
                <span className="num">×{f.number(r.shrink_factor, 2)}</span>
                {r.shrink_factor < 1 && <Badge tone="warning">{t('netops.qc.areaShrunk')}</Badge>}
              </span>
            ),
          },
          {
            label: t('common.coordinates'),
            value: request ? <span className="num">{`${request.location.lat.toFixed(5)}, ${request.location.lng.toFixed(5)}`}</span> : EMPTY,
          },
          { label: t('common.reason'), value: reasonLabel(r.reason) ?? EMPTY, full: true },
        ]}
      />
    </div>
  );
}
