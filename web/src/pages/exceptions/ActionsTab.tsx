// (d) Fleet disruptions (LG-FR-32): mark a driver unavailable (POST /drivers/{id}/unavailable) or report
// a vehicle breakdown (POST /vehicles/{id}/breakdown). The server re-plans the remaining stops of today's
// route and returns a ReoptEvent (always needs approval) shown here with approve / reject.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ClipboardListIcon, InfoIcon, LocateFixedIcon, MapPinOffIcon, SendIcon, UserRoundXIcon, WrenchIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useDrivers, useMarkDriverUnavailable, useReportBreakdown, useVehicles } from '@/api/hooks/master';
import { useLiveVehicles } from '@/api/hooks/monitor';
import type { LatLng } from '@/api/types';
import type { BreakdownRequest, UnavailableRequest } from '@/api/payloads';
import { DriverSelect, VehicleSelect } from '@/components/domain/pickers';
import { BaseMap, DraggableMarker, FlyTo } from '@/components/map';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { Field, Input, Segmented, Switch, Textarea } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { EmptyState } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { DEFAULT_CENTER, isValidLatLng } from '@/lib/geo';
import { dateTimeLocalInputToIso, isoToLocalDate } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { addProposalResult, type ProposalResult } from './excUtils';
import { LatLngInputs } from './LatLngInputs';
import { ProposalCard } from './ProposalCard';
import { announceReoptResult } from './reoptFeedback';
import type { ReoptDecision } from './useReoptDecision';

type Incident = 'driver' | 'vehicle';

/** Server limit for `reason` (ReasonIn.reason max_length). */
const MAX_REASON = 500;

export function ActionsTab({ decision, onOpenApprovals }: { decision: ReoptDecision; onOpenApprovals: () => void }) {
  const { t } = useI18n();
  const f = useFormat();
  const { today } = useDepot();
  const [kind, setKind] = useState<Incident>('driver');
  const [results, setResults] = useState<ProposalResult[]>([]);
  const resultsRef = useRef<HTMLElement>(null);
  const latestId = results[0]?.event.id;

  // Bring a new proposal into view (on narrow screens it renders below the form).
  useEffect(() => {
    if (latestId) resultsRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [latestId]);

  const addResult = (r: ProposalResult) => setResults((prev) => addProposalResult(prev, r));

  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <Card title={t('exc.actions.formTitle')} subtitle={t('exc.actions.formSubtitle', { date: f.date(today) })}>
        <div className="flex flex-col gap-4">
          <Segmented<Incident>
            label={t('exc.actions.kind')}
            value={kind}
            onChange={setKind}
            options={[
              {
                value: 'driver',
                label: (
                  <>
                    <UserRoundXIcon className="size-3.5" aria-hidden />
                    {t('exc.actions.kindDriver')}
                  </>
                ),
              },
              {
                value: 'vehicle',
                label: (
                  <>
                    <WrenchIcon className="size-3.5" aria-hidden />
                    {t('exc.actions.kindVehicle')}
                  </>
                ),
              },
            ]}
          />
          {/* Both forms stay mounted so a pending request still reports its proposal after switching. */}
          <DriverUnavailableForm hidden={kind !== 'driver'} onResult={addResult} onOpenApprovals={onOpenApprovals} />
          <BreakdownForm hidden={kind !== 'vehicle'} onResult={addResult} onOpenApprovals={onOpenApprovals} />
        </div>
      </Card>

      <section ref={resultsRef} aria-labelledby="exc-actions-results" className="flex min-w-0 flex-col gap-2">
        <h2 id="exc-actions-results" className="text-sm font-semibold text-slate-900">
          {t('exc.actions.resultsTitle')}
        </h2>
        {results.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <EmptyState
              compact
              icon={<ClipboardListIcon className="size-6" aria-hidden />}
              title={t('exc.actions.resultsEmpty')}
              description={t('exc.actions.resultsEmptyBody')}
            />
          </div>
        ) : (
          results.map((r) => (
            <ProposalCard
              key={r.event.id}
              event={r.event}
              title={r.title}
              subtitle={r.subtitle}
              decision={decision}
              onOpenApprovals={onOpenApprovals}
              onDismiss={() => setResults((prev) => prev.filter((x) => x.event.id !== r.event.id))}
            />
          ))
        )}
      </section>
    </div>
  );
}

function DriverUnavailableForm({
  hidden,
  onResult,
  onOpenApprovals,
}: {
  hidden: boolean;
  onResult: (r: ProposalResult) => void;
  onOpenApprovals: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { depotId, timezone, today } = useDepot();
  const confirm = useConfirm();
  // Same query as <DriverSelect> (shared cache): resolves the name for messages.
  const drivers = useDrivers({ depot_id: depotId ?? undefined, status: 'active' }, !!depotId);
  const mark = useMarkDriverUnavailable();
  const [driverId, setDriverId] = useState('');
  const [reason, setReason] = useState('');
  const [from, setFrom] = useState('');
  const [touched, setTouched] = useState(false);

  const server = isApiRequestError(mark.error) ? mark.error.fieldErrors : {};
  const driverError = touched && !driverId ? t('exc.actions.driverRequired') : null;
  const reasonError = touched && !reason.trim() ? t('common.reasonRequired') : (server.reason ?? null);
  // The server only accepts a `from` later today (depot time zone); another day → 422 on `from`.
  const fromIso = dateTimeLocalInputToIso(from, timezone);
  const fromOtherDay = !!fromIso && isoToLocalDate(fromIso, timezone) !== today;
  const fromError = (touched && fromOtherDay ? t('exc.actions.fromOtherDay') : null) ?? server.from ?? null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const why = reason.trim();
    if (!driverId || !why || fromOtherDay) return;
    const name = drivers.data?.find((d) => d.id === driverId)?.name ?? t('common.driver');
    const ok = await confirm({
      title: t('exc.actions.driverConfirmTitle', { name }),
      message: t('exc.actions.driverConfirmMessage'),
      confirmLabel: t('exc.actions.driverSubmit'),
      tone: 'danger',
    });
    if (!ok) return;
    const body: UnavailableRequest = fromIso ? { reason: why, from: fromIso } : { reason: why };
    mark.mutate(
      { id: driverId, body },
      {
        onSuccess: (ev) => {
          announceReoptResult(ev, i18n, { subject: name, onOpenApprovals });
          onResult({ event: ev, title: t('exc.actions.driverResultTitle', { name }), subtitle: why });
          setDriverId('');
          setReason('');
          setFrom('');
          setTouched(false);
        },
      },
    );
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className={cn('flex flex-col gap-3', hidden && 'hidden')} aria-label={t('exc.actions.kindDriver')}>
      <p className="text-xs text-slate-600">{t('exc.actions.driverHelp')}</p>
      <Field label={t('common.driver')} required error={driverError}>
        <DriverSelect
          depotId={depotId}
          value={driverId}
          onChange={setDriverId}
          placeholder={t('exc.actions.selectDriver')}
          disabled={mark.isPending}
        />
      </Field>
      <Field label={t('common.reason')} required error={reasonError}>
        <Textarea
          rows={2}
          maxLength={MAX_REASON}
          value={reason}
          disabled={mark.isPending}
          placeholder={t('exc.actions.driverReasonPlaceholder')}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Field label={t('exc.actions.from')} optionalLabel={t('common.optional')} hint={t('exc.actions.fromHint', { tz: timezone })} error={fromError}>
        <Input type="datetime-local" value={from} disabled={mark.isPending} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <div className="flex justify-end border-t border-slate-100 pt-3">
        <Button type="submit" variant="primary" icon={<SendIcon className="size-3.5" aria-hidden />} loading={mark.isPending}>
          {t('exc.actions.driverSubmit')}
        </Button>
      </div>
    </form>
  );
}

function BreakdownForm({
  hidden,
  onResult,
  onOpenApprovals,
}: {
  hidden: boolean;
  onResult: (r: ProposalResult) => void;
  onOpenApprovals: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { depotId, depot, timezone } = useDepot();
  const confirm = useConfirm();
  // Same queries as <VehicleSelect> and the control tower (shared cache).
  const vehicles = useVehicles({ depot_id: depotId ?? undefined }, !!depotId);
  const live = useLiveVehicles(depotId ?? undefined);
  const report = useReportBreakdown();
  const [vehicleId, setVehicleId] = useState('');
  const [reason, setReason] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [withPin, setWithPin] = useState(false);
  const [pin, setPin] = useState<LatLng | null>(null);
  const [fly, setFly] = useState<{ target: LatLng; nonce: number } | null>(null);
  const [touched, setTouched] = useState(false);

  const lastGps = live.data?.find((v) => v.vehicle_id === vehicleId)?.location;
  const gps = isValidLatLng(lastGps) ? lastGps : null;
  const server = isApiRequestError(report.error) ? report.error.fieldErrors : {};
  const vehicleError = touched && !vehicleId ? t('exc.actions.vehicleRequired') : null;
  const reasonError = touched && !reason.trim() ? t('common.reasonRequired') : (server.reason ?? null);
  const occurredError = server.occurred_at ?? null;
  const pinErrors = { lat: server['location.lat'] ?? server.location ?? null, lng: server['location.lng'] ?? null };

  const placePin = (p: LatLng, flyTo: boolean) => {
    setPin(p);
    if (flyTo) setFly({ target: p, nonce: Date.now() });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    const why = reason.trim();
    if (!vehicleId || !why) return;
    const plate = vehicles.data?.find((v) => v.id === vehicleId)?.plate_number ?? t('common.vehicle');
    const occurredIso = dateTimeLocalInputToIso(occurredAt, timezone);
    const ok = await confirm({
      title: t('exc.actions.vehicleConfirmTitle', { plate }),
      message: t('exc.actions.vehicleConfirmMessage'),
      confirmLabel: t('exc.actions.vehicleSubmit'),
      tone: 'danger',
    });
    if (!ok) return;
    const body: BreakdownRequest = { reason: why };
    if (withPin && pin) body.location = pin;
    if (occurredIso) body.occurred_at = occurredIso;
    report.mutate(
      { id: vehicleId, body },
      {
        onSuccess: (ev) => {
          announceReoptResult(ev, i18n, { subject: plate, onOpenApprovals });
          onResult({ event: ev, title: t('exc.actions.vehicleResultTitle', { plate }), subtitle: why });
          setVehicleId('');
          setReason('');
          setOccurredAt('');
          setWithPin(false);
          setPin(null);
          setTouched(false);
        },
      },
    );
  };

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className={cn('flex flex-col gap-3', hidden && 'hidden')} aria-label={t('exc.actions.kindVehicle')}>
      <p className="text-xs text-slate-600">{t('exc.actions.vehicleHelp')}</p>
      <Field label={t('common.vehicle')} required error={vehicleError}>
        <VehicleSelect
          depotId={depotId}
          value={vehicleId}
          onChange={setVehicleId}
          placeholder={t('exc.actions.selectVehicle')}
          disabled={report.isPending}
        />
      </Field>
      <Field label={t('common.reason')} required error={reasonError}>
        <Textarea
          rows={2}
          maxLength={MAX_REASON}
          value={reason}
          disabled={report.isPending}
          placeholder={t('exc.actions.vehicleReasonPlaceholder')}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Field label={t('exc.actions.occurredAt')} optionalLabel={t('common.optional')} hint={t('exc.actions.occurredHint', { tz: timezone })} error={occurredError}>
        <Input type="datetime-local" value={occurredAt} disabled={report.isPending} onChange={(e) => setOccurredAt(e.target.value)} />
      </Field>

      <div className="flex flex-col gap-2 rounded-md border border-slate-200 px-3 py-2.5">
        <Switch size="sm" checked={withPin} disabled={report.isPending} onChange={setWithPin} label={<span className="text-sm">{t('exc.actions.pinToggle')}</span>} />
        {!withPin ? (
          <p className="text-xs text-slate-500">{t('exc.actions.pinHint')}</p>
        ) : (
          <>
            <div className="h-56 overflow-hidden rounded-md border border-slate-200">
              <BaseMap
                center={pin ?? gps ?? depot?.location ?? DEFAULT_CENTER}
                zoom={pin || gps ? 14 : 12}
                onClick={(p) => placePin(p, false)}
                cursor="crosshair"
                ariaLabel={t('exc.actions.pinMapAria')}
              >
                <DraggableMarker position={pin} onChange={(p) => placePin(p, false)} />
                {fly && <FlyTo key={fly.nonce} target={fly.target} />}
              </BaseMap>
            </div>
            <LatLngInputs value={pin} onChange={(p) => placePin(p, false)} errors={pinErrors} disabled={report.isPending} />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="xs"
                variant="secondary"
                icon={<LocateFixedIcon className="size-3" aria-hidden />}
                disabled={!gps || report.isPending}
                title={gps ? undefined : t('exc.actions.noGps')}
                onClick={() => gps && placePin(gps, true)}
              >
                {t('exc.actions.useGps')}
              </Button>
              <Button
                size="xs"
                variant="ghost"
                icon={<MapPinOffIcon className="size-3" aria-hidden />}
                disabled={!pin || report.isPending}
                onClick={() => setPin(null)}
              >
                {t('exc.actions.clearPin')}
              </Button>
              <span className="text-xs text-slate-500">{pin ? t('common.dragPinHint') : t('common.pickOnMap')}</span>
            </div>
          </>
        )}
      </div>

      <Notice tone="warning" icon={<InfoIcon className="size-4" aria-hidden />}>
        {t('exc.actions.vehicleSideEffect')}
      </Notice>
      <div className="flex justify-end border-t border-slate-100 pt-3">
        <Button type="submit" variant="primary" icon={<SendIcon className="size-3.5" aria-hidden />} loading={report.isPending}>
          {t('exc.actions.vehicleSubmit')}
        </Button>
      </div>
    </form>
  );
}
