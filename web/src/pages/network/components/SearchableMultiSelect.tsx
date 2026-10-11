import { useMemo, useState } from 'react';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { Popover } from '@/components/ui/Popover';
import { SearchInput } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';

export interface PickOption {
  value: string;
  label: string;
  /** Secondary text (also searched), e.g. the site name next to its code. */
  hint?: string;
  color?: string;
}

/**
 * Checkbox dropdown with a search box for long lists (sites, SKUs). An empty selection means
 * "all" (`allLabel`), matching the API where omitted id lists mean every entity.
 */
export function SearchableMultiSelect({
  id,
  label,
  options,
  value,
  onChange,
  allLabel,
  disabled,
  loading,
  invalid,
  className,
}: {
  id?: string;
  label: string;
  options: PickOption[];
  value: string[];
  onChange: (v: string[]) => void;
  allLabel: string;
  disabled?: boolean;
  loading?: boolean;
  invalid?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return options;
    return options.filter((o) => o.label.toLowerCase().includes(s) || (o.hint ?? '').toLowerCase().includes(s));
  }, [q, options]);
  const selected = useMemo(() => new Set(value), [value]);
  const summary = loading
    ? t('common.loading')
    : value.length === 0
      ? allLabel
      : value.length <= 2
        ? options
            .filter((o) => selected.has(o.value))
            .map((o) => o.label)
            .join(', ') || t('common.selected', { count: value.length })
        : t('common.selected', { count: value.length });

  const toggle = (v: string) => onChange(selected.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  const selectFiltered = () => {
    const next = new Set(value);
    for (const o of filtered) next.add(o.value);
    onChange([...next]);
  };

  return (
    <Popover
      label={label}
      className={cn('w-full', className)}
      panelClassName="w-80 max-w-[calc(100vw-2rem)]"
      trigger={(p) => (
        <button
          type="button"
          id={id}
          {...p}
          disabled={disabled || loading}
          aria-label={`${label}: ${summary}`}
          aria-invalid={invalid || undefined}
          className={cn(
            'inline-flex h-8 w-full items-center justify-between gap-2 rounded-md border bg-white px-2.5 text-left text-sm shadow-xs hover:border-slate-400 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500',
            invalid ? 'border-red-500' : 'border-slate-300',
          )}
        >
          <span className={cn('truncate', value.length === 0 && 'text-slate-500')}>{summary}</span>
          <ChevronDownIcon className="size-3.5 shrink-0 text-slate-500" aria-hidden />
        </button>
      )}
    >
      <div className="p-1">
        <SearchInput value={q} onChange={setQ} size="sm" placeholder={t('common.searchPlaceholder')} clearLabel={t('common.clear')} autoFocus />
      </div>
      <div className="max-h-64 overflow-y-auto py-0.5" role="group" aria-label={label}>
        {filtered.map((o) => {
          const checked = selected.has(o.value);
          return (
            <label key={o.value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-slate-100">
              <input type="checkbox" className="size-4 accent-blue-700" checked={checked} onChange={() => toggle(o.value)} />
              {o.color && <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: o.color }} aria-hidden />}
              <span className="min-w-0 flex-1 truncate text-sm text-slate-800">
                {o.label}
                {o.hint && <span className="ml-1.5 text-xs text-slate-500">{o.hint}</span>}
              </span>
              {checked && <CheckIcon className="size-3.5 shrink-0 text-blue-700" aria-hidden />}
            </label>
          );
        })}
        {filtered.length === 0 && <p className="px-2 py-3 text-xs text-slate-500">{t('common.emptyFiltered')}</p>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 p-1">
        <button
          type="button"
          onClick={selectFiltered}
          disabled={filtered.length === 0}
          className="rounded-md px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        >
          {t('common.selectAll')}
        </button>
        <button
          type="button"
          onClick={() => onChange([])}
          disabled={value.length === 0}
          className="rounded-md px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        >
          {t('common.clearSelection')}
        </button>
      </div>
    </Popover>
  );
}
