import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { CircleAlertIcon, InboxIcon, LoaderCircleIcon, RefreshCwIcon, ShieldAlertIcon } from 'lucide-react';
import { Button } from './Button';
import { cn } from './cn';
import { errorMessage, isApiRequestError } from '@/api/client';
import { translate } from '@/i18n/core';

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-sm text-slate-500">
      <LoaderCircleIcon className={cn('size-4 animate-spin', className)} aria-hidden />
      {label ? <span>{label}</span> : <span className="sr-only">{translate('common.loading')}</span>}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded bg-slate-200/70', className)} />;
}

/** Block of skeleton lines (cards, panels). */
export function SkeletonBlock({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2', className)} role="status" aria-label={translate('common.loading')}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn('h-4', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
  compact,
}: {
  title?: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-1 py-6' : 'gap-2 py-12', className)}>
      <div className="text-slate-300">{icon ?? <InboxIcon className={compact ? 'size-6' : 'size-8'} aria-hidden />}</div>
      <p className="text-sm font-medium text-slate-700">{title ?? translate('common.emptyTitle')}</p>
      {description && <p className="max-w-md text-xs text-slate-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({
  error,
  onRetry,
  title,
  className,
  compact,
}: {
  error: unknown;
  onRetry?: () => void;
  title?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  const forbidden = isApiRequestError(error) && error.status === 403;
  return (
    <div
      role="alert"
      className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-1 py-5' : 'gap-2 py-10', className)}
    >
      {forbidden ? (
        <ShieldAlertIcon className="size-7 text-amber-500" aria-hidden />
      ) : (
        <CircleAlertIcon className="size-7 text-red-500" aria-hidden />
      )}
      <p className="text-sm font-medium text-slate-800">{title ?? translate('common.errorTitle')}</p>
      <p className="max-w-md text-xs text-slate-500">{errorMessage(error)}</p>
      {onRetry && !forbidden && (
        <Button size="sm" variant="secondary" className="mt-1" icon={<RefreshCwIcon className="size-3.5" />} onClick={onRetry}>
          {translate('common.retry')}
        </Button>
      )}
    </div>
  );
}

/**
 * Renders loading / error (with retry) / empty / content for a query.
 * `isEmpty` decides emptiness from data (default: empty array or Page with no items).
 */
export function QueryState<T>({
  query,
  children,
  loading,
  empty,
  isEmpty,
  compact,
}: {
  query: Pick<UseQueryResult<T>, 'data' | 'error' | 'isPending' | 'isError' | 'refetch'>;
  children: (data: T) => ReactNode;
  loading?: ReactNode;
  empty?: ReactNode;
  isEmpty?: (data: T) => boolean;
  compact?: boolean;
}) {
  if (query.isPending) return <>{loading ?? <SkeletonBlock lines={4} className="p-4" />}</>;
  if (query.isError && query.data === undefined) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} compact={compact} />;
  }
  const data = query.data as T;
  const emptyCheck =
    isEmpty ??
    ((d: T) => {
      if (Array.isArray(d)) return d.length === 0;
      if (d && typeof d === 'object' && 'items' in (d as object)) return ((d as unknown as { items?: unknown[] }).items ?? []).length === 0;
      return d === null || d === undefined;
    });
  if (emptyCheck(data)) return <>{empty ?? <EmptyState compact={compact} />}</>;
  return <>{children(data)}</>;
}

/** Small inline loading line for buttons/panels. */
export function InlineLoading({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-6">
      <Spinner label={label ?? translate('common.loading')} />
    </div>
  );
}
