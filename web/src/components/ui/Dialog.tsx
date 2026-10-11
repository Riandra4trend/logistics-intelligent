import { useEffect, useId, useRef, type ReactNode } from 'react';
import { XIcon } from 'lucide-react';
import { cn } from './cn';
import { translate } from '@/i18n/core';

const sizes = {
  sm: 'w-[min(420px,calc(100vw-2rem))]',
  md: 'w-[min(560px,calc(100vw-2rem))]',
  lg: 'w-[min(760px,calc(100vw-2rem))]',
  xl: 'w-[min(1040px,calc(100vw-2rem))]',
  full: 'w-[calc(100vw-2rem)] h-[calc(100vh-2rem)]',
};

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof sizes;
  /** Prevent closing via Esc / backdrop (e.g. while a mutation is pending). */
  dismissible?: boolean;
  className?: string;
  bodyClassName?: string;
}

/**
 * Modal dialog on the native <dialog> element: focus trap, Esc to close, inert background
 * and correct semantics come from the browser.
 */
export function Dialog({ open, onClose, title, description, children, footer, size = 'md', dismissible = true, className, bodyClassName }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose();
      }}
      onMouseDown={(e) => {
        // backdrop click: the dialog element itself is the target
        if (e.target === ref.current && dismissible) onClose();
      }}
      aria-labelledby={titleId}
      className={cn(
        'm-auto max-h-[calc(100vh-2rem)] rounded-lg border border-slate-200 bg-white p-0 text-slate-900 shadow-xl',
        sizes[size],
        className,
      )}
    >
      {open && (
        <div className={cn('flex max-h-[calc(100vh-2rem)] flex-col', size === 'full' && 'h-full')}>
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-semibold">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
            </div>
            {dismissible && (
              <button
                type="button"
                onClick={onClose}
                aria-label={translate('common.close')}
                className="-mr-1 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <XIcon className="size-4" />
              </button>
            )}
          </div>
          <div className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-4', bodyClassName)}>{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/** Right-hand modal sheet for forms and detail views. */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'md',
  dismissible = true,
}: Omit<DialogProps, 'size' | 'className' | 'bodyClassName'> & { width?: 'md' | 'lg' | 'xl' }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
  }, [open]);
  const w = width === 'xl' ? 'w-[min(960px,100vw)]' : width === 'lg' ? 'w-[min(720px,100vw)]' : 'w-[min(480px,100vw)]';
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (dismissible) onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current && dismissible) onClose();
      }}
      aria-labelledby={titleId}
      className={cn('m-0 ml-auto h-full max-h-none border-l border-slate-200 bg-white p-0 text-slate-900 shadow-2xl', w)}
    >
      {open && (
        <div className="flex h-full flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <div className="min-w-0">
              <h2 id={titleId} className="truncate text-base font-semibold">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
            </div>
            {dismissible && (
              <button
                type="button"
                onClick={onClose}
                aria-label={translate('common.close')}
                className="-mr-1 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <XIcon className="size-4" />
              </button>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
          {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-2.5">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
