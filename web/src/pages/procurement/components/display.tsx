// Small display components shared by the procurement pages.
import type { ReactNode } from 'react';
import type { AbcClass, RiskSeverity, WeightPart } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { RISK_SEVERITY_COLORS } from '@/lib/status';
import { formatMultiplier, weightPartLabel, weightTone } from './procModel';

/** P(stock-out) as a percentage with a coloured bar. */
export function ProbabilityBar({ p, severity, className }: { p: number; severity?: RiskSeverity; className?: string }) {
  const { locale } = useI18n();
  const pct = Math.max(0, Math.min(1, p));
  const color = RISK_SEVERITY_COLORS[severity ?? (pct >= 0.5 ? 'critical' : pct >= 0.2 ? 'warning' : 'ok')];
  return (
    <span className={cn('inline-flex min-w-24 items-center gap-2', className)}>
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-slate-200" aria-hidden>
        <span className="block h-full rounded-full" style={{ width: `${pct * 100}%`, backgroundColor: color }} />
      </span>
      <span className="num text-xs font-medium text-slate-800">
        {new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-US', { style: 'percent', maximumFractionDigits: 0 }).format(pct)}
      </span>
    </span>
  );
}

export function AbcBadge({ cls }: { cls: AbcClass | null | undefined }) {
  const { t } = useI18n();
  if (!cls) return <span className="text-slate-500">{EMPTY}</span>;
  const tone = cls === 'A' ? 'danger' : cls === 'B' ? 'warning' : 'neutral';
  return (
    <Badge tone={tone} title={t('proc.common.abcTitle', { cls })}>
      {cls}
    </Badge>
  );
}

/** "Sabtu ×1,30 · Desember ×1,15 · pra-Natal ×1,20" as chips (only factors that move demand ≥ 3 %). */
export function WeightChips({ parts, max, className }: { parts: WeightPart[]; max?: number; className?: string }) {
  const { t, tOr, locale } = useI18n();
  const shown = parts.filter((p) => Math.abs(p.weight - 1) >= 0.03).slice(0, max ?? parts.length);
  if (shown.length === 0) return <span className="text-xs text-slate-500">{t('proc.common.noEffect')}</span>;
  return (
    <span className={cn('flex flex-wrap gap-1', className)}>
      {shown.map((p) => (
        <span
          key={`${p.factor}:${p.key}`}
          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] leading-4"
          title={tOr(`enum.weightSource.${p.source}`, p.source)}
        >
          <span className="text-slate-700">{weightPartLabel(p, t, tOr)}</span>
          <span className={cn('num font-semibold', weightTone(p.weight))}>{formatMultiplier(p.weight, locale)}</span>
        </span>
      ))}
    </span>
  );
}

/** Horizontal bar around 1.0 for a weight (0.5 … 1.5+ maps onto the track). */
export function WeightBar({ weight, label, sub, onClick }: { weight: number; label: ReactNode; sub?: ReactNode; onClick?: () => void }) {
  const { locale } = useI18n();
  const span = 0.6;
  const delta = Math.max(-span, Math.min(span, weight - 1));
  const left = delta >= 0 ? 50 : 50 + (delta / span) * 50;
  const width = (Math.abs(delta) / span) * 50;
  const body = (
    <>
      <span className="w-24 shrink-0 truncate text-left text-xs text-slate-700">{label}</span>
      <span className="relative h-2.5 flex-1 rounded bg-slate-100" aria-hidden>
        <span className="absolute inset-y-0 left-1/2 w-px bg-slate-400" />
        <span
          className={cn('absolute inset-y-0 rounded', weight >= 1 ? 'bg-green-500/80' : 'bg-red-500/80')}
          style={{ left: `${left}%`, width: `${Math.max(width, 0.5)}%` }}
        />
      </span>
      <span className={cn('num w-14 shrink-0 text-right text-xs font-semibold', weightTone(weight))}>{formatMultiplier(weight, locale)}</span>
      {sub && <span className="w-24 shrink-0 truncate text-right text-[11px] text-slate-500">{sub}</span>}
    </>
  );
  return onClick ? (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded px-1 py-0.5 hover:bg-slate-50">
      {body}
    </button>
  ) : (
    <div className="flex w-full items-center gap-2 px-1 py-0.5">{body}</div>
  );
}

/** Label/value pair for detail drawers. */
export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="num text-sm font-medium text-slate-900">{value}</dd>
      {hint && <dd className="text-[11px] text-slate-500">{hint}</dd>}
    </div>
  );
}
