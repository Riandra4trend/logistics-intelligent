// Fleet-loan request (LG-FR-83): lend a vehicle from its home site to another site for a period.
// POST /network/fleet-loans { vehicle_id, to_site_id, start_date, end_date, reason? }.
import { useMemo, useState, type FormEvent } from 'react';
import { SendIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useRequestFleetLoan } from '@/api/hooks/networkPlanning';
import type { SiteKind, Vehicle } from '@/api/types';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { diffDays, todayInTz } from '@/lib/time';
import { useFormat } from '@/lib/useFormat';
import { siteCode, type SiteIndex } from '../sites';

const KIND_ORDER: SiteKind[] = ['dc', 'central_warehouse', 'cross_dock', 'dark_store', 'store', 'supplier'];
const FORM_ID = 'netops-fleet-loan-form';

export function RequestLoanDialog({
  open,
  onClose,
  vehicles,
  vehiclesPending,
  index,
}: {
  open: boolean;
  onClose: () => void;
  vehicles: Vehicle[];
  vehiclesPending: boolean;
  index: SiteIndex;
}) {
  const { t } = useI18n();
  const request = useRequestFleetLoan();
  // Remount the form on every opening so it starts clean.
  const [round, setRound] = useState(0);
  const close = () => {
    onClose();
    request.reset();
    setRound((n) => n + 1);
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      size="md"
      dismissible={!request.isPending}
      title={t('netops.fl.requestTitle')}
      description={t('netops.fl.requestDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={request.isPending}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" icon={<SendIcon className="size-4" aria-hidden />} loading={request.isPending}>
            {t('netops.fl.submitRequest')}
          </Button>
        </>
      }
    >
      {open && <RequestForm key={round} request={request} vehicles={vehicles} vehiclesPending={vehiclesPending} index={index} onDone={close} />}
    </Dialog>
  );
}

function RequestForm({
  request,
  vehicles,
  vehiclesPending,
  index,
  onDone,
}: {
  request: ReturnType<typeof useRequestFleetLoan>;
  vehicles: Vehicle[];
  vehiclesPending: boolean;
  index: SiteIndex;
  onDone: () => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const today = todayInTz();
  const [vehicleId, setVehicleId] = useState('');
  const [toSite, setToSite] = useState('');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const server = isApiRequestError(request.error) ? request.error.fieldErrors : {};

  // Only vehicles with a home site can be lent (the loan goes from that site).
  const lendable = useMemo(
    () => vehicles.filter((v) => v.home_site_id && v.status !== 'inactive').sort((a, b) => a.plate_number.localeCompare(b.plate_number)),
    [vehicles],
  );
  const withoutHome = vehicles.filter((v) => !v.home_site_id && v.status !== 'inactive').length;
  const vehicle = lendable.find((v) => v.id === vehicleId);

  const siteGroups = useMemo(
    () =>
      KIND_ORDER.map((kind) => ({
        kind,
        sites: index.list
          .filter((s) => s.kind === kind && s.is_active && s.id !== vehicle?.home_site_id)
          .sort((a, b) => a.code.localeCompare(b.code)),
      })).filter((g) => g.sites.length > 0),
    [index.list, vehicle?.home_site_id],
  );

  const required = t('common.required');
  const errors = {
    vehicle: touched && !vehicleId ? required : (server.vehicle_id ?? null),
    toSite: touched && !toSite ? required : toSite && toSite === vehicle?.home_site_id ? t('netops.fl.sameSite') : (server.to_site_id ?? null),
    start: touched && !start ? required : (server.start_date ?? null),
    end: touched && !end ? required : start && end && end < start ? t('netops.fl.endBeforeStart') : (server.end_date ?? null),
    reason: server.reason ?? null,
  };
  const days = start && end && end >= start ? diffDays(start, end) + 1 : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!vehicleId || !toSite || !start || !end || end < start || toSite === vehicle?.home_site_id) return;
    request.mutate(
      { vehicle_id: vehicleId, to_site_id: toSite, start_date: start, end_date: end, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      {
        onSuccess: (loan) => {
          toast.success(t('netops.fl.requestedToast', { plate: loan.vehicle_plate, site: siteCode(index, loan.to_site_id) }));
          onDone();
        },
      },
    );
  };

  return (
    <form id={FORM_ID} onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field label={t('netops.fl.vehicle')} required error={errors.vehicle} hint={withoutHome > 0 ? t('netops.fl.vehicleHint', { count: withoutHome }) : undefined}>
        <Select
          value={vehicleId}
          disabled={vehiclesPending || request.isPending}
          onChange={(e) => {
            setVehicleId(e.target.value);
            const next = lendable.find((v) => v.id === e.target.value);
            if (next && next.home_site_id === toSite) setToSite('');
          }}
          placeholder={vehiclesPending ? t('common.loading') : t('netops.fl.pickVehicle')}
          options={lendable.map((v) => ({
            value: v.id,
            label: `${v.plate_number} · ${tOr(`enum.vehicleType.${v.type}`, v.type)} · ${siteCode(index, v.home_site_id)}${
              v.status === 'maintenance' ? ` (${tOr('enum.vehicleRecordStatus.maintenance', v.status)})` : ''
            }`,
          }))}
        />
      </Field>
      {vehicle && (
        <p className="-mt-2 text-xs text-slate-500">
          {t('netops.fl.homeSite', { site: siteCode(index, vehicle.home_site_id) })}
        </p>
      )}
      <Field label={t('netops.fl.toSite')} required error={errors.toSite}>
        <Select value={toSite} disabled={request.isPending} onChange={(e) => setToSite(e.target.value)} placeholder={t('netops.fl.pickSite')}>
          {siteGroups.map((g) => (
            <optgroup key={g.kind} label={tOr(`enum.siteKind.${g.kind}`, g.kind)}>
              {g.sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {`${s.code} · ${s.name}`}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('netops.fl.startDate')} required error={errors.start}>
          <Input type="date" value={start} disabled={request.isPending} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={t('netops.fl.endDate')} required error={errors.end}>
          <Input type="date" value={end} min={start || undefined} disabled={request.isPending} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      </div>
      {days !== null && <p className="-mt-2 text-xs text-slate-500">{t('netops.fl.durationDays', { count: f.number(days) })}</p>}
      <Field label={t('common.reason')} optionalLabel={t('common.optional')} error={errors.reason}>
        <Textarea value={reason} disabled={request.isPending} onChange={(e) => setReason(e.target.value)} placeholder={t('netops.fl.reasonPlaceholder')} rows={3} />
      </Field>
    </form>
  );
}
