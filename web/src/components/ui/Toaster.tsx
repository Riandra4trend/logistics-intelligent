import { useSyncExternalStore, type ReactNode } from 'react';
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { toast, type ToastTone } from './toast';
import { cn } from './cn';
import { translate } from '@/i18n/core';

const toneStyles: Record<ToastTone, { box: string; icon: ReactNode }> = {
  success: { box: 'border-green-200', icon: <CircleCheckIcon className="size-4 text-green-600" aria-hidden /> },
  error: { box: 'border-red-200', icon: <CircleAlertIcon className="size-4 text-red-600" aria-hidden /> },
  warning: { box: 'border-amber-200', icon: <TriangleAlertIcon className="size-4 text-amber-600" aria-hidden /> },
  info: { box: 'border-sky-200', icon: <InfoIcon className="size-4 text-sky-600" aria-hidden /> },
};

export function Toaster() {
  const items = useSyncExternalStore(toast.subscribe, toast.getAll, toast.getAll);
  return (
    <div
      aria-live="polite"
      aria-relevant="additions"
      className="pointer-events-none fixed right-4 bottom-4 z-[1000] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'error' ? 'alert' : 'status'}
          className={cn('pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-white px-3 py-2.5 shadow-lg', toneStyles[item.tone].box)}
        >
          <span className="mt-0.5">{toneStyles[item.tone].icon}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-slate-900">{item.message}</p>
            {item.description && <p className="mt-0.5 text-xs break-words text-slate-600">{item.description}</p>}
            {item.action && (
              <button
                type="button"
                className="mt-1 text-xs font-semibold text-blue-700 hover:underline"
                onClick={() => {
                  item.action?.onClick();
                  toast.dismiss(item.id);
                }}
              >
                {item.action.label}
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => toast.dismiss(item.id)}
            aria-label={translate('common.close')}
            className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <XIcon className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
