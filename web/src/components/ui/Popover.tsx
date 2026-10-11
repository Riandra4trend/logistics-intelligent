import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { cn } from './cn';

/**
 * Lightweight popover: trigger button + floating panel. Closes on outside click and Esc
 * (focus returns to the trigger).
 */
export function Popover({
  trigger,
  children,
  align = 'left',
  className,
  panelClassName,
  label,
  open: controlledOpen,
  onOpenChange,
}: {
  /** Render-prop trigger: spread the props on a <button>. */
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-controls': string; 'aria-haspopup': 'dialog' | 'menu' }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'left' | 'right';
  className?: string;
  panelClassName?: string;
  label?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [innerOpen, setInnerOpen] = useState(false);
  const open = controlledOpen ?? innerOpen;
  const setOpen = (v: boolean) => {
    if (controlledOpen === undefined) setInnerOpen(v);
    onOpenChange?.(v);
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        (rootRef.current?.querySelector('[aria-controls]') as HTMLElement | null)?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    // Move focus into the panel so keyboard users land on its first control.
    document
      .getElementById(panelId)
      ?.querySelector<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')
      ?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => setOpen(false);

  return (
    <div ref={rootRef} className={cn('relative inline-block', className)}>
      {trigger({ onClick: () => setOpen(!open), 'aria-expanded': open, 'aria-controls': panelId, 'aria-haspopup': 'dialog' })}
      {open && (
        <div
          id={panelId}
          role="dialog"
          aria-label={label}
          className={cn(
            'absolute top-full z-50 mt-1 min-w-48 rounded-lg border border-slate-200 bg-white p-1 text-sm shadow-lg',
            align === 'right' ? 'right-0' : 'left-0',
            panelClassName,
          )}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  icon,
  danger,
  disabled,
}: {
  children: ReactNode;
  onClick: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm disabled:opacity-40',
        danger ? 'text-red-700 hover:bg-red-50' : 'text-slate-800 hover:bg-slate-100',
      )}
    >
      {icon && <span className="text-slate-500">{icon}</span>}
      {children}
    </button>
  );
}

export interface MultiSelectOption<V extends string> {
  value: V;
  label: string;
  color?: string;
}

/** Checkbox dropdown for multi-value filters (e.g. order status). Empty selection = all. */
export function MultiSelect<V extends string>({
  label,
  options,
  value,
  onChange,
  allLabel,
  clearLabel,
  size = 'md',
  className,
}: {
  label: string;
  options: MultiSelectOption<V>[];
  value: V[];
  onChange: (v: V[]) => void;
  allLabel: string;
  clearLabel: string;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const summary =
    value.length === 0
      ? allLabel
      : value.length <= 2
        ? options
            .filter((o) => value.includes(o.value))
            .map((o) => o.label)
            .join(', ')
        : `${value.length} ✓`;
  return (
    <Popover
      label={label}
      className={className}
      trigger={(p) => (
        <button
          type="button"
          {...p}
          aria-label={`${label}: ${summary}`}
          className={cn(
            'inline-flex w-full items-center justify-between gap-2 rounded-md border border-slate-300 bg-white text-left shadow-xs hover:border-slate-400',
            size === 'sm' ? 'h-7 px-2 text-xs' : 'h-8 px-2.5 text-sm',
          )}
        >
          <span className={cn('truncate', value.length === 0 && 'text-slate-500')}>{summary}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-slate-500" aria-hidden />
        </button>
      )}
    >
      <div className="max-h-72 min-w-56 overflow-y-auto py-0.5" role="group" aria-label={label}>
        {options.map((o) => {
          const checked = value.includes(o.value);
          return (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-100">
              <input
                type="checkbox"
                className="size-4 accent-blue-700"
                checked={checked}
                onChange={() => onChange(checked ? value.filter((v) => v !== o.value) : [...value, o.value])}
              />
              {o.color && <span className="size-2 rounded-full" style={{ backgroundColor: o.color }} aria-hidden />}
              <span className="text-sm text-slate-800">{o.label}</span>
              {checked && <CheckIcon className="ml-auto size-3.5 text-blue-700" aria-hidden />}
            </label>
          );
        })}
      </div>
      {value.length > 0 && (
        <div className="border-t border-slate-100 p-1">
          <button type="button" onClick={() => onChange([])} className="w-full rounded-md px-2 py-1 text-left text-xs text-slate-600 hover:bg-slate-100">
            {clearLabel}
          </button>
        </div>
      )}
    </Popover>
  );
}
