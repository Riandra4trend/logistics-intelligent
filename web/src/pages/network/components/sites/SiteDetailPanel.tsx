import type { ReactNode } from 'react';
import { PencilIcon, Trash2Icon, XIcon } from 'lucide-react';
import type { Site } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { DescriptionList } from '@/components/ui/layout';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { WEEKDAYS } from '@/lib/time';
import { ActiveBadge, SiteKindBadge, TempZoneBadge } from '../badges';
import { isFacility } from './siteForm';

/** Read view of one site (used by every role); edit / delete actions for network editors. */
export function SiteDetailPanel({
  site,
  canEdit,
  deleting,
  onEdit,
  onDelete,
  onClose,
}: {
  site: Site;
  canEdit: boolean;
  deleting: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat(site.timezone);
  const items: { label: ReactNode; value: ReactNode; full?: boolean }[] = [
    { label: t('common.region'), value: site.region ?? EMPTY },
    { label: t('net.sites.timezone'), value: site.timezone },
    { label: t('common.address'), value: site.address || EMPTY, full: true },
    {
      label: t('common.coordinates'),
      value: <span className="num">{`${f.number(site.location.lat, 5)}, ${f.number(site.location.lng, 5)}`}</span>,
      full: true,
    },
  ];
  if (site.kind === 'store') {
    items.push(
      {
        label: t('net.sites.receivingWindows'),
        value: site.receiving_windows.length ? site.receiving_windows.map((w) => `${w.start}–${w.end}`).join(', ') : EMPTY,
      },
      { label: t('net.sites.maxVehicleType'), value: site.max_vehicle_type ? t(`enum.vehicleType.${site.max_vehicle_type}`) : t('net.sites.noVehicleLimit') },
    );
  }
  if (site.kind === 'dark_store') {
    items.push(
      { label: t('net.sites.pickers'), value: f.number(site.pickers) },
      { label: t('net.sites.avgPickMinutes'), value: f.number(site.avg_pick_minutes, 1) },
      { label: t('net.sites.promiseMinutes'), value: site.promise_minutes === null ? EMPTY : `${f.number(site.promise_minutes)} ${t('net.common.minutes')}` },
    );
  }
  if (isFacility(site.kind)) {
    items.push(
      {
        label: t('net.sites.temperatureZones'),
        value: site.temperature_zones.length ? (
          <span className="flex flex-wrap gap-1">
            {site.temperature_zones.map((z) => (
              <TempZoneBadge key={z} zone={z} />
            ))}
          </span>
        ) : (
          EMPTY
        ),
        full: true,
      },
      { label: t('net.sites.dockCount'), value: f.number(site.dock_count) },
      { label: t('net.sites.storageCapacity'), value: f.volume(site.storage_capacity_m3) },
      {
        label: t('net.sites.throughput'),
        value: site.throughput_cases_per_day === null ? EMPTY : `${f.number(site.throughput_cases_per_day)} ${t('net.common.cases')}`,
      },
    );
  }
  items.push(
    { label: t('net.sites.fixedCostPerDay'), value: f.money(site.fixed_cost_per_day) },
    { label: t('common.updatedAt'), value: f.dateTime(site.updated_at) },
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="text-base font-semibold text-slate-900">{site.code}</h2>
            <SiteKindBadge kind={site.kind} />
            <ActiveBadge active={site.is_active} />
          </div>
          <p className="truncate text-sm text-slate-600">{site.name}</p>
        </div>
        <IconButton size="sm" label={t('common.close')} icon={<XIcon className="size-4" />} onClick={onClose} />
      </div>
      {canEdit && (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" icon={<PencilIcon className="size-3.5" />} onClick={onEdit}>
            {t('common.edit')}
          </Button>
          <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50" icon={<Trash2Icon className="size-3.5" />} loading={deleting} onClick={onDelete}>
            {t('common.delete')}
          </Button>
        </div>
      )}
      <DescriptionList items={items} columns={2} />
      <div>
        <p className="text-xs text-slate-500">{t('net.sites.sectionHours')}</p>
        <ul className="mt-1 grid grid-cols-1 gap-x-4 gap-y-0.5 text-sm sm:grid-cols-2">
          {WEEKDAYS.map((d) => {
            const list = site.opening_hours?.[d] ?? [];
            return (
              <li key={d} className="flex justify-between gap-2">
                <span className="text-slate-600">{t(`enum.weekdayShort.${d}`)}</span>
                <span className="num text-right text-slate-900">
                  {list.length ? list.map((iv) => `${iv.open}–${iv.close}`).join(', ') : <span className="text-slate-500">{t('net.sites.closed')}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
