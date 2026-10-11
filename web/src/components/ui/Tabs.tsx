import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from './cn';

export interface TabItem<V extends string> {
  value: V;
  label: ReactNode;
  count?: number | null;
  disabled?: boolean;
}

/**
 * Accessible tab list (arrow keys / Home / End). Render the active panel yourself with
 * <div role="tabpanel" id={tabPanelId(idBase, value)} aria-labelledby={tabId(idBase, value)}>.
 */
export function Tabs<V extends string>({
  items,
  value,
  onChange,
  label,
  idBase,
  className,
  size = 'md',
}: {
  items: TabItem<V>[];
  value: V;
  onChange: (v: V) => void;
  label: string;
  idBase: string;
  className?: string;
  size?: 'sm' | 'md';
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabled = items.filter((i) => !i.disabled);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = enabled.findIndex((i) => i.value === value);
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % enabled.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + enabled.length) % enabled.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = enabled.length - 1;
    if (next >= 0) {
      e.preventDefault();
      const v = enabled[next].value;
      onChange(v);
      refs.current[items.findIndex((i) => i.value === v)]?.focus();
    }
  };

  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={cn('flex items-center gap-1 border-b border-slate-200', className)}>
      {items.map((item, i) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            id={tabId(idBase, item.value)}
            role="tab"
            type="button"
            aria-selected={active}
            aria-controls={tabPanelId(idBase, item.value)}
            tabIndex={active ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
            className={cn(
              '-mb-px inline-flex items-center gap-1.5 border-b-2 font-medium whitespace-nowrap transition-colors disabled:opacity-40',
              size === 'sm' ? 'h-8 px-2 text-xs' : 'h-9 px-3 text-sm',
              active ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900',
            )}
          >
            {item.label}
            {item.count !== undefined && item.count !== null && (
              <span
                className={cn(
                  'num min-w-5 rounded-full px-1.5 text-center text-2xs leading-4',
                  active ? 'bg-blue-100 text-blue-800' : 'bg-slate-100 text-slate-600',
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const tabId = (base: string, v: string) => `${base}-tab-${v}`;
export const tabPanelId = (base: string, v: string) => `${base}-panel-${v}`;

export function TabPanel({ idBase, value, children, className }: { idBase: string; value: string; children: ReactNode; className?: string }) {
  return (
    <div role="tabpanel" id={tabPanelId(idBase, value)} aria-labelledby={tabId(idBase, value)} className={className}>
      {children}
    </div>
  );
}
