// Reusable entity pickers / labels shared by several pages.
import type { SelectHTMLAttributes } from 'react';
import { useDrivers, useServiceTypeLookup, useServiceTypes, useVehicles } from '@/api/hooks/master';
import { useSites } from '@/api/hooks/networkCore';
import type { SiteKind } from '@/api/types';
import { Select } from '@/components/ui/form';
import { ServiceTypeChip } from '@/components/ui/Badge';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';

type SelectBase = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size' | 'value' | 'onChange'> & {
  value: string;
  onChange: (value: string) => void;
  size?: 'sm' | 'md';
  invalid?: boolean;
  /** Label for the empty option; omit to force a choice. */
  placeholder?: string;
};

/** Drivers of a depot (GET /drivers?depot_id=). */
export function DriverSelect({ depotId, value, onChange, placeholder, ...rest }: SelectBase & { depotId: string | null | undefined }) {
  const { t } = useI18n();
  const q = useDrivers({ depot_id: depotId ?? undefined, status: 'active' }, !!depotId);
  return (
    <Select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={rest.disabled || q.isPending}
      placeholder={q.isPending ? t('common.loading') : placeholder}
      options={(q.data ?? []).map((d) => ({ value: d.id, label: d.employee_code ? `${d.name} (${d.employee_code})` : d.name }))}
    />
  );
}

/** Vehicles of a depot (GET /vehicles?depot_id=). */
export function VehicleSelect({ depotId, value, onChange, placeholder, ...rest }: SelectBase & { depotId: string | null | undefined }) {
  const { t } = useI18n();
  const q = useVehicles({ depot_id: depotId ?? undefined }, !!depotId);
  return (
    <Select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={rest.disabled || q.isPending}
      placeholder={q.isPending ? t('common.loading') : placeholder}
      options={(q.data ?? []).map((v) => ({ value: v.id, label: `${v.plate_number} · ${t(`enum.vehicleType.${v.type}`)}` }))}
    />
  );
}

/** Network sites, optionally filtered by kind(s). */
export function SiteSelect({ kinds, value, onChange, placeholder, ...rest }: SelectBase & { kinds?: SiteKind[] }) {
  const { t } = useI18n();
  const q = useSites({});
  const sites = (q.data ?? []).filter((s) => !kinds || kinds.includes(s.kind));
  return (
    <Select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={rest.disabled || q.isPending}
      placeholder={q.isPending ? t('common.loading') : placeholder}
      options={sites.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
    />
  );
}

/** Active service types (SLA matrix). */
export function ServiceTypeSelect({ value, onChange, placeholder, ...rest }: SelectBase) {
  const { t } = useI18n();
  const q = useServiceTypes();
  return (
    <Select
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={rest.disabled || q.isPending}
      placeholder={q.isPending ? t('common.loading') : placeholder}
      options={(q.data ?? []).filter((s) => s.is_active).map((s) => ({ value: s.code, label: s.name }))}
    />
  );
}

/** Service-type chip resolved from the cached SLA matrix (localized name + colour). */
export function ServiceTypeLabel({ code }: { code: string | null | undefined }) {
  const { tOr } = useI18n();
  const lookup = useServiceTypeLookup();
  if (!code) return <span className="text-slate-500">{EMPTY}</span>;
  const st = lookup(code);
  return <ServiceTypeChip code={code} name={st?.name ?? tOr(`enum.serviceType.${code}`, code)} color={st?.color} />;
}
