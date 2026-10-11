// "Map & promise" tab: dark-store areas on a map, the promise checker (map click → POST
// /network/qc/promise, coordinates as keyboard alternative), the test-order creator and the
// operating conditions. The draft (pin, items, last result) lives in the page so it survives tab switches.
import { useState } from 'react';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import { useQcPromise } from '@/api/hooks/networkQc';
import type { QcConditions, QcPromise, QcPromiseRequest } from '@/api/payloads';
import type { DarkStoreStatus, ID, LatLng, QcOrder } from '@/api/types';
import { parseNumberInput } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { useI18n } from '@/i18n/I18nProvider';
import type { Formatters } from '@/lib/format';
import { isValidLatLng } from '@/lib/geo';
import type { SiteIndex, SkuIndex } from '../sites';
import { ConditionsPanel } from './ConditionsPanel';
import { newItemRow, validItems, type ItemRow } from './ItemRowsEditor';
import { PromiseChecker } from './PromiseChecker';
import { QcMap } from './QcMap';
import { TestOrderForm } from './TestOrderForm';

export interface PromiseDraft {
  lat: string;
  lng: string;
  setLat: (v: string) => void;
  setLng: (v: string) => void;
  items: ItemRow[];
  setItems: (rows: ItemRow[]) => void;
  withItems: boolean;
  setWithItems: (v: boolean) => void;
  created: QcOrder | null;
  setCreated: (o: QcOrder | null) => void;
  promise: UseMutationResult<QcPromise, Error, QcPromiseRequest>;
}

export function usePromiseDraft(): PromiseDraft {
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [items, setItems] = useState<ItemRow[]>(() => [newItemRow()]);
  const [withItems, setWithItems] = useState(false);
  const [created, setCreated] = useState<QcOrder | null>(null);
  const promise = useQcPromise();
  return { lat, lng, setLat, setLng, items, setItems, withItems, setWithItems, created, setCreated, promise };
}

/** Both inputs parsed into a valid WGS84 point, or null. */
export function parsePoint(lat: string, lng: string): LatLng | null {
  const la = parseNumberInput(lat);
  const ln = parseNumberInput(lng);
  if (la === null || ln === null) return null;
  const p = { lat: la, lng: ln };
  return isValidLatLng(p) ? p : null;
}

export function PromiseWorkspace({
  draft,
  stores,
  colors,
  selectedId,
  onSelectStore,
  conditions,
  editable,
  index,
  skus,
  formatFor,
  onOpenOrder,
}: {
  draft: PromiseDraft;
  stores: DarkStoreStatus[];
  colors: Map<ID, string>;
  selectedId: ID | undefined;
  onSelectStore: (id: ID) => void;
  conditions: UseQueryResult<QcConditions>;
  /** QC operations (test orders, conditions). The promise check itself is open to every reader. */
  editable: boolean;
  index: SiteIndex;
  skus: SkuIndex;
  formatFor: (siteId: ID | null | undefined) => Formatters;
  onOpenOrder: (o: QcOrder) => void;
}) {
  const { t } = useI18n();
  const { lat, lng, setLat, setLng, items, setItems, withItems, setWithItems, created, setCreated, promise } = draft;
  const [tried, setTried] = useState(false);
  const point = parsePoint(lat, lng);
  const blank = lat.trim() === '' && lng.trim() === '';
  const coordError = point ? null : blank ? (tried ? t('netops.qc.pointRequired') : null) : t('netops.qc.invalidCoords');
  const lines = validItems(items);

  const check = (p: LatLng) => promise.mutate({ location: p, ...(withItems && lines.length > 0 ? { items: lines } : {}) });

  const onPick = (p: LatLng) => {
    setLat(p.lat.toFixed(6));
    setLng(p.lng.toFixed(6));
    check(p);
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="min-w-0">
        <QcMap stores={stores} colors={colors} selectedId={selectedId} onSelectStore={onSelectStore} pin={point} onPick={onPick} created={created} />
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <PromiseChecker
          lat={lat}
          lng={lng}
          onLatChange={setLat}
          onLngChange={setLng}
          coordError={coordError}
          withItems={withItems && lines.length > 0}
          onWithItemsChange={setWithItems}
          itemCount={lines.length}
          onSubmit={() => {
            setTried(true);
            if (point) check(point);
          }}
          promise={promise}
          index={index}
          showItemsOption={editable}
        />
        {editable ? (
          <TestOrderForm
            point={point}
            items={items}
            onItemsChange={setItems}
            skus={skus}
            index={index}
            formatFor={formatFor}
            onOpenOrder={onOpenOrder}
            onCreated={setCreated}
          />
        ) : (
          <Card title={t('netops.qc.testOrderTitle')}>
            <p className="text-xs text-slate-500">{t('netops.qc.testOrderReadOnly')}</p>
          </Card>
        )}
        <ConditionsPanel query={conditions} editable={editable} />
      </div>
    </div>
  );
}
