// "N drivers on shift" button with the list of drivers available for planning (GET /shifts).
import { Link } from 'react-router-dom';
import { UsersIcon } from 'lucide-react';
import type { Shift } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { Button } from '@/components/ui/Button';
import { Popover } from '@/components/ui/Popover';
import { ShiftStatusBadge } from '@/components/domain/statusBadges';

export function DriversOnShift({ drivers, loading, error }: { drivers: Shift[]; loading: boolean; error: boolean }) {
  const { t } = useI18n();
  const f = useFormat();
  const label = loading ? t('common.loading') : error ? t('plan.drivers.error') : t('plan.drivers.count', { count: drivers.length });
  return (
    <Popover
      align="right"
      label={t('plan.drivers.title')}
      trigger={(p) => (
        <Button {...p} size="sm" variant="secondary" icon={<UsersIcon className="size-3.5" aria-hidden />} disabled={loading}>
          <span className="num">{label}</span>
        </Button>
      )}
    >
      <div className="w-80 max-w-[calc(100vw-2rem)]">
        <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-slate-700">{t('plan.drivers.title')}</p>
        {drivers.length === 0 ? (
          <div className="px-2 pb-2 text-xs text-slate-600">
            <p>{t('plan.drivers.none')}</p>
            <Link to="/master/shifts" className="mt-1 inline-block font-medium text-blue-700 hover:underline">
              {t('plan.drivers.manageShifts')}
            </Link>
          </div>
        ) : (
          <ul className="scrollbar-thin max-h-80 overflow-y-auto">
            {drivers.map((s) => (
              <li key={s.id} className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-slate-900">{s.driver_name}</p>
                  <p className="num truncate text-xs text-slate-600">
                    {f.timeRange(s.start_at, s.end_at)} · {s.vehicle_plate ?? t('plan.drivers.noVehicle')}
                  </p>
                </div>
                <ShiftStatusBadge status={s.status} />
              </li>
            ))}
          </ul>
        )}
        {drivers.length > 0 && <p className="border-t border-slate-100 px-2 pt-1.5 pb-1 text-2xs text-slate-500">{t('plan.drivers.hint')}</p>}
      </div>
    </Popover>
  );
}
