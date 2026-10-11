// Filter toolbar above the order table. Every control writes to the URL (see listParams.ts).
import { useMemo } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { RotateCcwIcon } from 'lucide-react';
import type { Wave } from '@/api/types';
import { Toolbar, ToolbarDivider } from '@/components/ui/layout';
import { SearchInput, Select, Switch } from '@/components/ui/form';
import { MultiSelect } from '@/components/ui/Popover';
import { Button } from '@/components/ui/Button';
import { ServiceTypeSelect } from '@/components/domain/pickers';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { ORDER_STATUS_COLORS } from '@/lib/status';
import { ORDER_STATUSES } from '../shared/orderUtils';
import { hasActiveFilters, type OrderListParams, type ParamPatch } from './listParams';

export function OrderFilters({
  params,
  update,
  searchText,
  onSearchTextChange,
  waves,
  onReset,
}: {
  params: OrderListParams;
  update: (patch: ParamPatch, keepPage?: boolean) => void;
  searchText: string;
  onSearchTextChange: (v: string) => void;
  waves: Pick<UseQueryResult<Wave[]>, 'data' | 'isPending' | 'isError'>;
  onReset: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();

  const statusOptions = useMemo(
    () => ORDER_STATUSES.map((s) => ({ value: s, label: t(`enum.orderStatus.${s}`), color: ORDER_STATUS_COLORS[s] })),
    [t],
  );
  const waveOptions = useMemo(
    () => (waves.data ?? []).map((w) => ({ value: w.id, label: t('orders.filter.waveOption', { name: w.name, cutoff: f.time(w.cutoff_at) }) })),
    [waves.data, t, f],
  );
  const waveDisabled = params.allDates || (waves.isPending && !params.waveId);

  return (
    <Toolbar className="items-center">
      <SearchInput
        value={searchText}
        onChange={onSearchTextChange}
        placeholder={t('orders.filter.searchPlaceholder')}
        aria-label={t('orders.filter.search')}
        clearLabel={t('common.clear')}
        className="w-full sm:w-72"
      />
      <MultiSelect
        label={t('common.status')}
        options={statusOptions}
        value={params.statuses}
        onChange={(v) => update({ status: v.join(',') })}
        allLabel={t('orders.filter.allStatuses')}
        clearLabel={t('orders.filter.clearStatuses')}
        className="w-48"
      />
      <div className="w-44">
        <ServiceTypeSelect
          value={params.serviceType}
          onChange={(v) => update({ service_type: v })}
          placeholder={t('orders.filter.allServiceTypes')}
          aria-label={t('orders.filter.serviceType')}
        />
      </div>
      <div className="w-48">
        <Select
          value={params.waveId}
          onChange={(e) => update({ wave_id: e.target.value })}
          placeholder={waves.isPending && !params.allDates ? t('common.loading') : t('orders.filter.allWaves')}
          options={waveOptions}
          disabled={waveDisabled}
          aria-label={t('orders.filter.wave')}
          title={params.allDates ? t('orders.filter.waveNeedsDate') : t('orders.filter.wave')}
        />
      </div>
      <ToolbarDivider />
      <Switch checked={params.atRisk} onChange={(v) => update({ at_risk: v ? '1' : null })} label={t('orders.filter.atRisk')} />
      <Switch
        checked={params.allDates}
        onChange={(v) => update({ all_dates: v ? '1' : null, wave_id: null })}
        label={t('orders.filter.allDates')}
      />
      {hasActiveFilters(params) && (
        <Button variant="ghost" size="sm" icon={<RotateCcwIcon className="size-3.5" aria-hidden />} onClick={onReset}>
          {t('orders.filter.reset')}
        </Button>
      )}
    </Toolbar>
  );
}
