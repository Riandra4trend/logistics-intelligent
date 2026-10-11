import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDownIcon, ArrowUpIcon, ChevronLeftIcon, ChevronRightIcon, ChevronsUpDownIcon } from 'lucide-react';
import { cn } from './cn';
import { EmptyState, ErrorState, Skeleton } from './states';
import { IconButton } from './Button';
import { translate } from '@/i18n/core';

export interface Column<T> {
  /** Stable key (also used for sorting state). */
  key: string;
  header: ReactNode;
  cell: (row: T, index: number) => ReactNode;
  align?: 'left' | 'right' | 'center';
  /** Tailwind width / class for <th>/<td>. */
  className?: string;
  headerClassName?: string;
  /** Enables client-side sorting when the table has all rows (non-paginated endpoints). */
  sortValue?: (row: T) => string | number | null | undefined;
}

export interface PaginationState {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
}

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  isLoading?: boolean;
  /** Error from the query (rendered with retry when there is no data). */
  error?: unknown;
  onRetry?: () => void;
  emptyTitle?: ReactNode;
  emptyDescription?: ReactNode;
  emptyAction?: ReactNode;
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  rowClassName?: (row: T) => string | undefined;
  pagination?: PaginationState;
  /** Shows a thin progress bar while refetching with existing rows. */
  isFetching?: boolean;
  className?: string;
  caption?: string;
  stickyHeader?: boolean;
  dense?: boolean;
  skeletonRows?: number;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
}

/**
 * Dense operations table with loading skeleton, empty state, error state + retry,
 * optional client-side sorting and server pagination.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  isLoading,
  error,
  onRetry,
  emptyTitle,
  emptyDescription,
  emptyAction,
  onRowClick,
  selectedKey,
  rowClassName,
  pagination,
  isFetching,
  className,
  caption,
  stickyHeader = true,
  dense = false,
  skeletonRows = 6,
  initialSort,
}: DataTableProps<T>) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null);

  const sorted = useMemo(() => {
    if (!rows || !sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const get = col.sortValue;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === vb) return 0;
      if (va === null || va === undefined) return 1;
      if (vb === null || vb === undefined) return -1;
      const r = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      return sort.dir === 'asc' ? r : -r;
    });
  }, [rows, sort, columns]);

  const cellPad = dense ? 'px-2.5 py-1.5' : 'px-3 py-2';
  const alignCls = (a?: Column<T>['align']) => (a === 'right' ? 'text-right' : a === 'center' ? 'text-center' : 'text-left');
  const showSkeleton = isLoading && !rows;
  const showError = !!error && !rows;

  return (
    <div className={cn('relative flex min-h-0 flex-col overflow-hidden rounded-lg border border-slate-200 bg-white', className)}>
      {isFetching && rows && (
        <div className="absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100" aria-hidden>
          <div className="h-full w-1/3 animate-[pulse_1s_ease-in-out_infinite] bg-blue-600" />
        </div>
      )}
      <div className="scrollbar-thin min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className={cn('bg-slate-50', stickyHeader && 'sticky top-0 z-10')}>
            <tr>
              {columns.map((c) => {
                const sortable = !!c.sortValue;
                const active = sort?.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (sort?.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                    className={cn(
                      'border-b border-slate-200 text-xs font-medium whitespace-nowrap text-slate-500',
                      cellPad,
                      alignCls(c.align),
                      c.className,
                      c.headerClassName,
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        className={cn('inline-flex items-center gap-1 hover:text-slate-800', active && 'text-slate-800')}
                        onClick={() =>
                          setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' }))
                        }
                        title={active && sort?.dir === 'asc' ? translate('common.sortDesc') : translate('common.sortAsc')}
                      >
                        {c.header}
                        {active ? (
                          sort?.dir === 'asc' ? (
                            <ArrowUpIcon className="size-3" aria-hidden />
                          ) : (
                            <ArrowDownIcon className="size-3" aria-hidden />
                          )
                        ) : (
                          <ChevronsUpDownIcon className="size-3 opacity-40" aria-hidden />
                        )}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {showSkeleton &&
              Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={`sk-${i}`} className="border-b border-slate-100 last:border-0">
                  {columns.map((c) => (
                    <td key={c.key} className={cn(cellPad, c.className)}>
                      <Skeleton className="h-3.5 w-[70%]" />
                    </td>
                  ))}
                </tr>
              ))}
            {sorted?.map((row, i) => {
              const key = rowKey(row);
              const selected = selectedKey === key;
              return (
                <tr
                  key={key}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  onKeyDown={
                    onRowClick
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onRowClick(row);
                          }
                        }
                      : undefined
                  }
                  tabIndex={onRowClick ? 0 : undefined}
                  aria-current={selected ? 'true' : undefined}
                  className={cn(
                    'border-b border-slate-100 last:border-0',
                    onRowClick && 'cursor-pointer hover:bg-slate-50 focus-visible:bg-blue-50 focus-visible:outline-none',
                    selected && 'bg-blue-50/70 hover:bg-blue-50',
                    rowClassName?.(row),
                  )}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={cn('align-middle text-slate-800', cellPad, alignCls(c.align), c.align === 'right' && 'num', c.className)}>
                      {c.cell(row, i)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {showError && <ErrorState error={error} onRetry={onRetry} compact />}
        {!showSkeleton && !showError && sorted && sorted.length === 0 && (
          <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} compact />
        )}
      </div>
      {pagination && <Pagination {...pagination} />}
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPageChange, onPageSizeChange, pageSizeOptions = [25, 50, 100, 200] }: PaginationState) {
  const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <nav aria-label={translate('common.pageOf', { page, pages })} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/60 px-3 py-1.5 text-xs text-slate-600">
      <span className="num">{translate('common.showingRange', { from, to, total })}</span>
      <div className="flex items-center gap-2">
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5">
            <span>{translate('common.rowsPerPage')}</span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              className="h-6 rounded border border-slate-300 bg-white px-1 text-xs"
            >
              {pageSizeOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="num">{translate('common.pageOf', { page, pages })}</span>
        <IconButton
          size="xs"
          variant="ghost"
          label={translate('common.prevPage')}
          icon={<ChevronLeftIcon className="size-3.5" />}
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        />
        <IconButton
          size="xs"
          variant="ghost"
          label={translate('common.nextPage')}
          icon={<ChevronRightIcon className="size-3.5" />}
          disabled={page >= pages}
          onClick={() => onPageChange(page + 1)}
        />
      </div>
    </nav>
  );
}
