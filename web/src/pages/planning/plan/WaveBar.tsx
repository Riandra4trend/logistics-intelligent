// Wave picker (GET /waves): one card per wave with start time, status and pending order count.
import type { Wave } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { cn } from '@/components/ui/cn';
import { StatusBadge } from '@/components/ui/Badge';
import { WAVE_STATUS_COLORS } from '../logic/waves';

export function WaveBar({ waves, selectedId, onSelect }: { waves: Wave[]; selectedId: string | null; onSelect: (id: string) => void }) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <div role="radiogroup" aria-label={t('plan.wave.pickerLabel')} className="scrollbar-thin flex min-w-0 gap-2 overflow-x-auto pb-0.5">
      {waves.map((w) => {
        const active = w.id === selectedId;
        return (
          <button
            key={w.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(w.id)}
            className={cn(
              'flex min-w-44 shrink-0 flex-col gap-0.5 rounded-md border px-3 py-1.5 text-left transition-colors',
              active ? 'border-blue-600 bg-blue-50/60 ring-1 ring-blue-600' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50',
            )}
          >
            <span className="flex w-full items-center gap-2">
              <span className="truncate text-sm font-semibold text-slate-900">{w.name}</span>
              <span className="num text-xs text-slate-600">{f.time(w.start_at)}</span>
              <StatusBadge className="ml-auto" color={WAVE_STATUS_COLORS[w.status]} label={t(`enum.waveStatus.${w.status}`)} />
            </span>
            <span className="num text-xs text-slate-600">
              <span className={cn(w.orders_count > 0 && 'font-medium text-slate-800')}>{t('plan.wave.pending', { count: f.number(w.orders_count) })}</span>
              {' · '}
              {t('plan.wave.cutoff', { time: f.time(w.cutoff_at) })}
            </span>
          </button>
        );
      })}
    </div>
  );
}
