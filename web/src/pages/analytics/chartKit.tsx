// Shared chart chrome for the analytics charts (Recharts): fixed-height accessible frame, HTML legend,
// tooltip card, axis styling and the chart/table view toggle. Colours come from src/lib/status.ts.
import type { ReactNode } from 'react';
import { ResponsiveContainer } from 'recharts';
import { ChartColumnIcon, TableIcon } from 'lucide-react';
import type { LocalDate } from '@/api/types';
import { cn } from '@/components/ui/cn';
import { Segmented } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { intlLocale, type AppLocale } from '@/lib/format';
import { RISK_COLORS, STOP_STATUS_COLORS, categoricalColor } from '@/lib/status';
import { parseLocalDate } from '@/lib/time';

/** Series colours (validated as a set: blue / red / amber are CVD-distinct; see final report). */
export const SERIES_COLORS = {
  /** Volume series and single-series charts (categorical slot 1). */
  primary: categoricalColor(0),
  failed: STOP_STATUS_COLORS.failed,
  late: RISK_COLORS.medium,
  /** Emphasis for values that miss a PRD target. */
  bad: RISK_COLORS.high,
} as const;

/** Neutral chrome (slate): hairline grid, axis ticks, reference lines, cursor wash. */
export const CHART_INK = {
  grid: '#e2e8f0',
  axis: '#cbd5e1',
  tick: '#475569',
  reference: '#475569',
  line: '#334155',
  cursor: 'rgba(148, 163, 184, 0.16)',
} as const;

export const AXIS_TICK = { fontSize: 11, fill: CHART_INK.tick } as const;

/** Fixed-height chart frame: role="img" + aria-label (the table view is the accessible twin). */
export function ChartBox({
  label,
  height,
  children,
  stale,
  className,
}: {
  label: string;
  height: number;
  children: ReactNode;
  stale?: boolean;
  className?: string;
}) {
  return (
    <div
      role="img"
      aria-label={label}
      aria-busy={stale || undefined}
      style={{ height }}
      className={cn('w-full min-w-0 transition-opacity', stale && 'opacity-60', className)}
    >
      <ResponsiveContainer width="100%" height="100%" debounce={50}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

export interface LegendEntry {
  label: string;
  color: string;
  shape?: 'square' | 'line' | 'dashed' | 'dot';
}

/** HTML legend (mirrors the mark: square for bars, line for lines, dashed for targets). */
export function ChartLegend({ items, className }: { items: LegendEntry[]; className?: string }) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600', className)}>
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          {it.shape === 'line' ? (
            <span aria-hidden className="inline-block h-0.5 w-4 rounded" style={{ backgroundColor: it.color }} />
          ) : it.shape === 'dashed' ? (
            <span aria-hidden className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: it.color }} />
          ) : it.shape === 'dot' ? (
            <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ backgroundColor: it.color }} />
          ) : (
            <span aria-hidden className="inline-block size-2.5 rounded-sm" style={{ backgroundColor: it.color }} />
          )}
          <span>{it.label}</span>
        </li>
      ))}
    </ul>
  );
}

export interface TooltipLine {
  key: string;
  label: string;
  value: string;
  color?: string;
  emphasis?: 'bad';
}

/** Tooltip body: the value leads (strong), the series name follows; short line keys for identity. */
export function TooltipCard({ title, lines }: { title: string; lines: TooltipLine[] }) {
  return (
    <div className="min-w-44 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs shadow-lg">
      <p className="mb-1 font-medium text-slate-700">{title}</p>
      <ul className="flex flex-col gap-0.5">
        {lines.map((l) => (
          <li key={l.key} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-600">
              {l.color && <span aria-hidden className="inline-block h-0.5 w-3 rounded" style={{ backgroundColor: l.color }} />}
              {l.label}
            </span>
            <span className={cn('num font-semibold', l.emphasis === 'bad' ? 'text-red-700' : 'text-slate-900')}>{l.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The data row behind the hovered position (Recharts types the payload as `any`). */
export function tooltipRow<T>(active: boolean | undefined, payload: ReadonlyArray<{ payload?: unknown }> | undefined): T | null {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  return row && typeof row === 'object' ? (row as T) : null;
}

const dayMonthCache = new Map<AppLocale, Intl.DateTimeFormat>();

/** Compact axis tick for a LocalDate ("5 Okt"); calendar date, no zone conversion. */
export function formatDayMonth(date: LocalDate, locale: AppLocale): string {
  const p = parseLocalDate(date);
  if (!p) return date;
  let fmt = dayMonthCache.get(locale);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(intlLocale(locale), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    dayMonthCache.set(locale, fmt);
  }
  return fmt.format(new Date(Date.UTC(p.year, p.month - 1, p.day, 12)));
}

export type ChartView = 'chart' | 'table';

/** Chart / table switch in a card header: every chart has a table twin. */
export function ViewToggle({ value, onChange, label }: { value: ChartView; onChange: (v: ChartView) => void; label: string }) {
  const { t } = useI18n();
  return (
    <Segmented<ChartView>
      size="sm"
      label={label}
      value={value}
      onChange={onChange}
      options={[
        {
          value: 'chart',
          label: (
            <>
              <ChartColumnIcon className="size-3.5" aria-hidden />
              {t('an.view.chart')}
            </>
          ),
        },
        {
          value: 'table',
          label: (
            <>
              <TableIcon className="size-3.5" aria-hidden />
              {t('an.view.table')}
            </>
          ),
        },
      ]}
    />
  );
}
