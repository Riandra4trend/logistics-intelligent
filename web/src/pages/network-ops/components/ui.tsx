// Small presentational pieces shared by the network-ops pages.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CircleCheckIcon, CircleXIcon, EyeIcon } from 'lucide-react';
import type { Weekday } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import type { PaginationState } from '@/components/ui/DataTable';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { RISK_COLORS } from '@/lib/status';
import { WEEKDAYS } from '@/lib/time';

/** Shown in the page header for roles that can only read this page. */
export function ReadOnlyBadge() {
  const { t } = useI18n();
  return (
    <Badge tone="neutral" title={t('common.readOnlyHint')} icon={<EyeIcon className="size-3" aria-hidden />}>
      {t('common.readOnly')}
    </Badge>
  );
}

/** Heading row for a table section (title, muted subtitle, right-aligned actions). */
export function SectionHeader({
  title,
  subtitle,
  actions,
  className,
  id,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-2', className)}>
      <div className="min-w-0">
        <h2 id={id} className="text-sm font-semibold text-slate-900">
          {title}
        </h2>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Seven weekday cells (Mon..Sun); delivery days filled. */
export function WeekdayChips({ days, className }: { days: readonly Weekday[]; className?: string }) {
  const { t } = useI18n();
  const set = new Set(days);
  const label = WEEKDAYS.filter((d) => set.has(d))
    .map((d) => t(`enum.weekday.${d}`))
    .join(', ');
  return (
    <span className={cn('inline-flex gap-0.5', className)} role="img" aria-label={label || EMPTY} title={label || EMPTY}>
      {WEEKDAYS.map((d) => (
        <span
          key={d}
          aria-hidden
          className={cn(
            'inline-flex h-5 w-7 items-center justify-center rounded text-2xs font-medium',
            set.has(d) ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-500',
          )}
        >
          {t(`enum.weekdayShort.${d}`)}
        </span>
      ))}
    </span>
  );
}

/** Yes / no with an icon (never colour alone). */
export function YesNo({ value, yes, no }: { value: boolean | null | undefined; yes?: string; no?: string }) {
  const { t } = useI18n();
  if (value === null || value === undefined) return <span className="text-slate-500">{EMPTY}</span>;
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">
      {value ? (
        <CircleCheckIcon className="size-3.5 shrink-0" style={{ color: RISK_COLORS.low }} aria-hidden />
      ) : (
        <CircleXIcon className="size-3.5 shrink-0" style={{ color: RISK_COLORS.high }} aria-hidden />
      )}
      <span>{value ? (yes ?? t('common.yes')) : (no ?? t('common.no'))}</span>
    </span>
  );
}

/** First 8 characters of a UUID, monospaced (batches, parents). */
export function ShortId({ id }: { id: string | null | undefined }) {
  if (!id) return <span className="text-slate-500">{EMPTY}</span>;
  return (
    <span className="font-mono text-xs text-slate-700" title={id}>
      {id.slice(0, 8)}
    </span>
  );
}

/**
 * Client-side pagination for long non-paginated lists (thousands of stores). Rows should already
 * be filtered and sorted; resets to page 1 when `resetKey` changes.
 */
export function useClientPagination<T>(rows: T[] | undefined, resetKey: string, initialPageSize = 50) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);
  useEffect(() => setPage(1), [resetKey]);
  const total = rows?.length ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const pageRows = useMemo(
    () => (rows ? rows.slice((current - 1) * pageSize, current * pageSize) : undefined),
    [rows, current, pageSize],
  );
  const pagination: PaginationState | undefined =
    total > 25
      ? {
          page: current,
          pageSize,
          total,
          onPageChange: setPage,
          onPageSizeChange: (n) => {
            setPageSize(n);
            setPage(1);
          },
          pageSizeOptions: [25, 50, 100, 200],
        }
      : undefined;
  return { pageRows, pagination };
}
