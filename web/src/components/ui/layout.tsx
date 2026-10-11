import type { ReactNode } from 'react';
import { cn } from './cn';

/** Standard padded, scrollable page body. Map pages render full-bleed instead. */
export function PageContainer({ children, className, wide }: { children: ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn('mx-auto flex w-full flex-col gap-4 p-4 lg:p-5', wide ? 'max-w-none' : 'max-w-[1600px]', className)}>{children}</div>;
}

export function PageHeader({
  title,
  subtitle,
  actions,
  breadcrumb,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  breadcrumb?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-3', className)}>
      <div className="min-w-0">
        {breadcrumb && <div className="mb-0.5 text-xs text-slate-500">{breadcrumb}</div>}
        <h1 className="truncate text-lg leading-7 font-semibold text-slate-900">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
  padded = true,
  id,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  padded?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className={cn('rounded-lg border border-slate-200 bg-white', className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-2.5">
          <div className="min-w-0">
            {title && <h2 className="truncate text-sm font-semibold text-slate-900">{title}</h2>}
            {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </div>
      )}
      <div className={cn(padded && 'p-4', bodyClassName)}>{children}</div>
    </section>
  );
}

/** Key/value grid for detail panels. */
export function DescriptionList({
  items,
  columns = 2,
  className,
}: {
  items: { label: ReactNode; value: ReactNode; full?: boolean }[];
  columns?: 1 | 2 | 3;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        'grid gap-x-4 gap-y-2.5',
        columns === 1 ? 'grid-cols-1' : columns === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-3',
        className,
      )}
    >
      {items.map((it, i) => (
        <div key={i} className={cn('min-w-0', it.full && 'sm:col-span-full')}>
          <dt className="text-xs text-slate-500">{it.label}</dt>
          <dd className="mt-0.5 text-sm break-words text-slate-900">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Horizontal toolbar for filters above a table. */
export function Toolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap items-end gap-2', className)}>{children}</div>;
}

/** Thin vertical divider for toolbars. */
export function ToolbarDivider() {
  return <span aria-hidden className="mx-1 h-6 w-px self-center bg-slate-200" />;
}
