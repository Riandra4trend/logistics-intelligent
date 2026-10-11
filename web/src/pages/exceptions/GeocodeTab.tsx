// (c) Geocode review (LG-FR-05): orders whose address could not be geocoded confidently
// (GET /geocode/review). Pick a geocoder candidate, click / drag the pin, or type coordinates, then
// save the manual pin (POST /orders/{id}/location) and move on to the next order.
import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import { CrosshairIcon, MapPinCheckIcon, MapPinIcon, SearchIcon, SkipForwardIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useGeocodeSearch, useSetOrderLocation } from '@/api/hooks/orders';
import type { AddressType, LatLng, Order } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { ServiceTypeLabel } from '@/components/domain/pickers';
import { OrderStatusBadge } from '@/components/domain/statusBadges';
import { BaseMap, DraggableMarker, FlyTo, MapLegend, MapOverlay, PointsLayer, type MapPoint } from '@/components/map';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Field, SearchInput, Select } from '@/components/ui/form';
import { Card, DescriptionList } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock, Spinner } from '@/components/ui/states';
import { toast } from '@/components/ui/toast';
import { cn } from '@/components/ui/cn';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { DEFAULT_CENTER, haversineMeters } from '@/lib/geo';
import { useFormat } from '@/lib/useFormat';
import { LOW_GEOCODE_CONFIDENCE, nextOrderId, sameLatLng, skipOrderId } from './excUtils';
import { LatLngInputs } from './LatLngInputs';

const ADDRESS_TYPES: AddressType[] = ['house', 'apartment', 'mall', 'office', 'shop', 'warehouse', 'other'];

// Marker colours of this picker (facility / reference markers, not statuses).
const DEPOT_COLOR = '#0f172a';
const ORIGINAL_COLOR = '#64748b';
const CANDIDATE_COLOR = '#2563eb';
const PIN_COLOR = '#dc2626';

export function GeocodeTab({ query }: { query: UseQueryResult<Order[]> }) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Orders saved here disappear immediately (the list refetches in the background).
  const [resolved, setResolved] = useState<ReadonlySet<string>>(() => new Set());
  const orders = useMemo(() => (query.data ?? []).filter((o) => !resolved.has(o.id)), [query.data, resolved]);
  const selected = orders.find((o) => o.id === selectedId) ?? orders[0] ?? null;

  if (query.isPending) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white">
        <SkeletonBlock lines={6} className="p-4" />
      </div>
    );
  }
  if (query.isError && !query.data) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white">
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!selected) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white">
        <EmptyState
          icon={<MapPinCheckIcon className="size-8" aria-hidden />}
          title={t('exc.geo.emptyTitle')}
          description={t('exc.geo.emptyBody', { pct: Math.round(LOW_GEOCODE_CONFIDENCE * 100) })}
        />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(260px,340px)_minmax(0,1fr)]">
      <ReviewList orders={orders} selectedId={selected.id} onSelect={setSelectedId} />
      <GeocodeEditor
        order={selected}
        orders={orders}
        onSaved={(id) => setResolved((prev) => new Set(prev).add(id))}
        onNext={(id) => setSelectedId(id)}
      />
    </div>
  );
}

function ReviewList({ orders, selectedId, onSelect }: { orders: Order[]; selectedId: string; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <Card
      title={t('exc.geo.listTitle')}
      subtitle={t('exc.geo.listSubtitle', { count: f.number(orders.length) })}
      padded={false}
      bodyClassName="scrollbar-thin max-h-[640px] overflow-y-auto"
    >
      <ul aria-label={t('exc.geo.listTitle')} className="divide-y divide-slate-100">
        {orders.map((o) => {
          const selected = o.id === selectedId;
          const low = o.dropoff.geocode_confidence < LOW_GEOCODE_CONFIDENCE;
          return (
            <li key={o.id}>
              <button
                type="button"
                onClick={() => onSelect(o.id)}
                aria-current={selected || undefined}
                className={cn(
                  'flex w-full flex-col gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-slate-50 focus-visible:bg-blue-50 focus-visible:outline-none',
                  selected && 'bg-blue-50/80 hover:bg-blue-50',
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium text-slate-900">{o.external_ref}</span>
                  <Badge tone={low ? 'warning' : 'neutral'}>{t('exc.geo.confidence', { pct: f.percent(o.dropoff.geocode_confidence) })}</Badge>
                </span>
                <span className="truncate text-xs text-slate-700">{o.customer_name}</span>
                <span className="truncate text-xs text-slate-500" title={o.dropoff.address}>
                  {o.dropoff.address}
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs text-slate-500">
                  <ServiceTypeLabel code={o.service_type} />
                  {o.dropoff.area_name && <span>{o.dropoff.area_name}</span>}
                  {!o.dropoff.location && <span className="text-amber-800">{t('exc.geo.noPoint')}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

interface EditorState {
  orderId: string;
  pin: LatLng | null;
  addressType: AddressType;
  /** Address search box (draft) and the submitted search term. */
  draft: string;
  term: string;
  fly: { target: LatLng; nonce: number } | null;
}

function initialState(order: Order, nonce: number): EditorState {
  const loc = order.dropoff.location;
  return {
    orderId: order.id,
    pin: loc,
    addressType: order.dropoff.address_type,
    draft: order.dropoff.address,
    term: order.dropoff.address,
    fly: loc ? { target: loc, nonce } : null,
  };
}

function GeocodeEditor({
  order,
  orders,
  onSaved,
  onNext,
}: {
  order: Order;
  orders: Order[];
  onSaved: (id: string) => void;
  onNext: (id: string | null) => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const { depotId, depot } = useDepot();
  const { can, canEdit } = usePermissions();
  const canFix = canEdit('orders');
  const save = useSetOrderLocation();
  const flySeq = useRef(0);

  // Per-order state, reset when another order is selected (the map itself stays mounted).
  const [st, setSt] = useState<EditorState>(() => initialState(order, 0));
  if (st.orderId !== order.id) {
    flySeq.current += 1;
    const next = initialState(order, flySeq.current);
    // Orders without a point: bring the depot area back into view.
    if (!next.fly && depot) next.fly = { target: depot.location, nonce: flySeq.current };
    setSt(next);
  }
  const initialView = useRef({ center: order.dropoff.location ?? depot?.location ?? DEFAULT_CENTER, zoom: order.dropoff.location ? 15 : 12 });

  const search = useGeocodeSearch(st.term, depotId ?? undefined);
  const candidates = useMemo(() => search.data?.candidates ?? [], [search.data]);
  const original = order.dropoff.location;
  const ref = order.external_ref;
  const fieldErrors = isApiRequestError(save.error) && save.variables?.id === order.id ? save.error.fieldErrors : {};
  const moved = original && st.pin && !sameLatLng(original, st.pin) ? haversineMeters(original, st.pin) : null;
  const nextId = nextOrderId(orders, order.id);
  const skipId = skipOrderId(orders, order.id);

  const setPin = (p: LatLng, fly = false) => {
    if (!canFix) return;
    setSt((s) => {
      flySeq.current += 1;
      return { ...s, pin: p, fly: fly ? { target: p, nonce: flySeq.current } : s.fly };
    });
  };

  const centerOnPin = () => {
    if (!st.pin) return;
    setPin(st.pin, true);
  };

  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    setSt((s) => ({ ...s, term: s.draft.trim() }));
    if (st.draft.trim() === st.term) void search.refetch();
  };

  const onSave = () => {
    if (!st.pin) return;
    const body = { lat: st.pin.lat, lng: st.pin.lng, address_type: st.addressType };
    save.mutate(
      { id: order.id, body },
      {
        onSuccess: () => {
          toast.success(t('exc.geo.saved', { ref }));
          onSaved(order.id);
          onNext(nextId);
        },
      },
    );
  };

  const points = useMemo(() => {
    const depotPts: MapPoint[] = depot ? [{ id: 'depot', location: depot.location, color: DEPOT_COLOR, emphasis: true, label: t('exc.geo.depot') }] : [];
    const originalPts: MapPoint[] = original ? [{ id: 'original', location: original, color: ORIGINAL_COLOR, label: t('exc.geo.original') }] : [];
    const candidatePts: MapPoint[] = candidates.map((c, i) => ({ id: String(i), location: c.location, color: CANDIDATE_COLOR, label: String(i + 1) }));
    return { depotPts, originalPts, candidatePts };
  }, [depot, original, candidates, t]);

  const title = can('orders') ? (
    <Link to={`/orders/${encodeURIComponent(order.id)}`} className="text-blue-700 hover:underline">
      {ref}
    </Link>
  ) : (
    ref
  );

  return (
    <Card title={title} subtitle={order.customer_name} actions={<OrderStatusBadge status={order.status} />}>
      <div className="flex flex-col gap-4">
        <DescriptionList
          columns={3}
          items={[
            { label: t('common.address'), value: order.dropoff.address || EMPTY, full: true },
            { label: t('ct.stop.area'), value: order.dropoff.area_name ?? EMPTY },
            { label: t('ct.stop.serviceType'), value: <ServiceTypeLabel code={order.service_type} /> },
            { label: t('common.deadline'), value: <span className="num">{f.dateTime(order.deadline)}</span> },
            {
              label: t('exc.geo.currentConfidence'),
              value: (
                <Badge tone={order.dropoff.geocode_confidence < LOW_GEOCODE_CONFIDENCE ? 'warning' : 'neutral'}>
                  {f.percent(order.dropoff.geocode_confidence)}
                </Badge>
              ),
            },
            {
              label: t('exc.geo.currentSource'),
              value: order.dropoff.location_source
                ? tOr(`enum.locationSource.${order.dropoff.location_source}`, order.dropoff.location_source)
                : t('exc.geo.noPoint'),
            },
          ]}
        />

        {!canFix && <Notice tone="neutral">{t('common.readOnlyHint')}</Notice>}

        <div>
          <div className="relative h-[340px] overflow-hidden rounded-md border border-slate-200">
            <BaseMap
              center={initialView.current.center}
              zoom={initialView.current.zoom}
              onClick={canFix ? (p) => setPin(p) : undefined}
              cursor={canFix ? 'crosshair' : undefined}
              ariaLabel={t('exc.geo.mapAria', { ref })}
            >
              <PointsLayer idPrefix="exc-geo-depot" points={points.depotPts} showLabels={false} />
              <PointsLayer idPrefix="exc-geo-original" points={points.originalPts} showLabels={false} />
              <PointsLayer
                idPrefix="exc-geo-candidates"
                points={points.candidatePts}
                onPointClick={canFix ? (id) => candidates[Number(id)] && setPin(candidates[Number(id)].location, true) : undefined}
              />
              <DraggableMarker position={st.pin} onChange={canFix ? (p) => setPin(p) : undefined} draggable={canFix} color={PIN_COLOR} />
              {st.fly && <FlyTo key={st.fly.nonce} target={st.fly.target} />}
            </BaseMap>
            <MapOverlay position="top-left">
              <MapLegend
                groups={[
                  {
                    items: [
                      { label: t('exc.geo.legendPin'), color: PIN_COLOR },
                      { label: t('exc.geo.legendCandidate'), color: CANDIDATE_COLOR },
                      { label: t('exc.geo.original'), color: ORIGINAL_COLOR },
                      { label: t('exc.geo.depot'), color: DEPOT_COLOR },
                    ],
                  },
                ]}
              />
            </MapOverlay>
          </div>
          <p className="mt-1 text-xs text-slate-500">{canFix ? t('common.dragPinHint') : t('exc.geo.mapReadOnly')}</p>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <section aria-labelledby="exc-geo-candidates" className="flex min-w-0 flex-col gap-2">
            <h3 id="exc-geo-candidates" className="text-xs font-semibold text-slate-700">
              {t('exc.geo.candidatesTitle')}
            </h3>
            <form role="search" onSubmit={submitSearch} className="flex items-center gap-2">
              <SearchInput
                size="sm"
                className="min-w-0 flex-1"
                value={st.draft}
                onChange={(v) => setSt((s) => ({ ...s, draft: v }))}
                placeholder={t('exc.geo.searchPlaceholder')}
                aria-label={t('exc.geo.searchLabel')}
                clearLabel={t('common.clear')}
              />
              <Button type="submit" size="sm" icon={<SearchIcon className="size-3.5" aria-hidden />} disabled={st.draft.trim().length < 3}>
                {t('common.search')}
              </Button>
            </form>
            {st.term.length < 3 ? (
              <p className="text-xs text-slate-500">{t('exc.geo.searchMin')}</p>
            ) : search.isPending ? (
              <div className="py-2">
                <Spinner label={t('exc.geo.searching')} />
              </div>
            ) : search.isError && !search.data ? (
              <ErrorState compact error={search.error} onRetry={() => void search.refetch()} />
            ) : candidates.length === 0 ? (
              <p className="rounded-md border border-dashed border-slate-300 px-3 py-3 text-xs text-slate-600">{t('exc.geo.noCandidates')}</p>
            ) : (
              <ol className="divide-y divide-slate-100 rounded-md border border-slate-200" aria-label={t('exc.geo.candidatesTitle')}>
                {candidates.map((c, i) => {
                  const chosen = sameLatLng(st.pin, c.location);
                  const low = c.confidence < LOW_GEOCODE_CONFIDENCE;
                  return (
                    <li key={`${c.location.lat},${c.location.lng},${i}`} className={cn('flex items-start gap-2 px-3 py-2', chosen && 'bg-blue-50/70')}>
                      <span
                        aria-hidden
                        className="num mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold text-white"
                        style={{ backgroundColor: CANDIDATE_COLOR }}
                      >
                        {i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm break-words text-slate-800">{c.address}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                          {c.area_name && <span>{c.area_name}</span>}
                          <Badge tone={low ? 'warning' : 'neutral'}>{t('exc.geo.confidence', { pct: f.percent(c.confidence) })}</Badge>
                          <span>{tOr(`enum.locationSource.${c.source}`, c.source)}</span>
                        </p>
                      </div>
                      {canFix && (
                        <Button
                          size="xs"
                          variant={chosen ? 'subtle' : 'secondary'}
                          icon={<MapPinIcon className="size-3" aria-hidden />}
                          aria-label={t('exc.geo.useCandidateFor', { address: c.address })}
                          onClick={() => setPin(c.location, true)}
                        >
                          {chosen ? t('exc.geo.candidateChosen') : t('exc.geo.useCandidate')}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section aria-labelledby="exc-geo-new" className="flex min-w-0 flex-col gap-3">
            <h3 id="exc-geo-new" className="text-xs font-semibold text-slate-700">
              {t('exc.geo.newLocation')}
            </h3>
            <LatLngInputs
              value={st.pin}
              onChange={(p) => setPin(p)}
              disabled={!canFix || save.isPending}
              errors={{ lat: fieldErrors.lat ?? null, lng: fieldErrors.lng ?? null }}
            />
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <Button size="xs" variant="secondary" icon={<CrosshairIcon className="size-3" aria-hidden />} disabled={!st.pin} onClick={centerOnPin}>
                {t('exc.geo.centerOnPin')}
              </Button>
              {st.pin ? (
                moved !== null ? (
                  <span className="num">{t('exc.geo.moved', { distance: f.distance(moved) })}</span>
                ) : original && sameLatLng(original, st.pin) ? (
                  <span>{t('exc.geo.unchanged')}</span>
                ) : null
              ) : (
                <span className="text-amber-800">{t('exc.geo.noPinYet')}</span>
              )}
            </div>
            <Field label={t('exc.geo.addressType')} error={fieldErrors.address_type ?? null}>
              <Select
                size="sm"
                value={st.addressType}
                disabled={!canFix || save.isPending}
                onChange={(e) => setSt((s) => ({ ...s, addressType: e.target.value as AddressType }))}
                options={ADDRESS_TYPES.map((v) => ({ value: v, label: t(`enum.addressType.${v}`) }))}
              />
            </Field>
            {canFix && (
              <div className="mt-1 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                <Button
                  variant="ghost"
                  icon={<SkipForwardIcon className="size-3.5" aria-hidden />}
                  disabled={!skipId || save.isPending}
                  onClick={() => onNext(skipId)}
                >
                  {t('exc.geo.skip')}
                </Button>
                <Button variant="primary" icon={<MapPinCheckIcon className="size-3.5" aria-hidden />} loading={save.isPending} disabled={!st.pin} onClick={onSave}>
                  {t('exc.geo.save')}
                </Button>
              </div>
            )}
          </section>
        </div>
      </div>
    </Card>
  );
}
