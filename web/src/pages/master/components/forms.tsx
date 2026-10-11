// Small building blocks shared by the master-data editors: error lookups that merge client
// validation (i18n keys) with server 422 field errors, form sections, read-only marker, badges.
import type { ReactNode } from 'react';
import { EyeIcon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Badge } from '@/components/ui/Badge';
import { Notice } from '@/components/ui/misc';
import { cn } from '@/components/ui/cn';

/** Resolves an error message for a (relative) field key; null when the field is valid. */
export type ErrLookup = (key: string) => string | null;

/** 422 `details.fields` of a mutation error as a dotted-key map ({} for any other error). */
export function serverFieldErrors(error: unknown): Record<string, string> {
  return isApiRequestError(error) && error.status === 422 ? error.fieldErrors : {};
}

/**
 * Error lookup for a form: client errors (i18n keys) win, then the server message for the same
 * key under `prefix` (e.g. prefix "waves" + key "0.cutoff" → server key "waves.0.cutoff").
 * With `nested`, a server error on a child key (e.g. "location.lat" for "location") also counts.
 */
export function useErrLookup(client: Record<string, TKey>, error: unknown, prefix?: string, nested = true): ErrLookup {
  const { t } = useI18n();
  const server = serverFieldErrors(error);
  return (key: string) => {
    const c = client[key];
    if (c) return t(c);
    const full = prefix ? (key ? `${prefix}.${key}` : prefix) : key;
    if (server[full]) return server[full];
    if (nested) {
      const child = Object.keys(server).find((k) => k.startsWith(`${full}.`));
      if (child) return server[child];
    }
    return null;
  };
}

/**
 * Lists server 422 errors that no visible field claims (keys not equal to / under `known`), so a
 * rejected save never fails silently. Renders nothing when everything is mapped.
 */
export function UnmappedServerErrors({ error, known }: { error: unknown; known: string[] }) {
  const { t } = useI18n();
  const server = serverFieldErrors(error);
  const rest = Object.entries(server).filter(([k]) => !known.some((p) => k === p || k.startsWith(`${p}.`)));
  if (rest.length === 0) return null;
  return (
    <Notice tone="danger" title={t('errors.validation')}>
      <ul className="list-disc pl-4">
        {rest.map(([k, msg]) => (
          <li key={k}>
            <span className="font-mono text-xs">{k}</span>: {msg}
          </li>
        ))}
      </ul>
    </Notice>
  );
}

/**
 * Titled group of fields inside a drawer form. `disabled` disables every native control inside
 * (read-only roles) through a <fieldset>; sections holding a map pass `disabled` to the picker
 * instead so the map itself stays zoomable.
 */
export function FormSection({
  title,
  description,
  actions,
  children,
  className,
  disabled,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <section className={cn('flex flex-col gap-3 border-t border-slate-200 pt-4 first:border-t-0 first:pt-0', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
        </div>
        {actions && !disabled && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </div>
      {disabled ? (
        <fieldset disabled className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
          {children}
        </fieldset>
      ) : (
        children
      )}
    </section>
  );
}

/** "Hanya baca" marker for roles that may view but not change master data. */
export function ReadOnlyNote() {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1.5" title={t('common.readOnlyHint')}>
      <Badge tone="neutral" icon={<EyeIcon className="size-3" aria-hidden />}>
        {t('common.readOnly')}
      </Badge>
      <span className="sr-only">{t('common.readOnlyHint')}</span>
    </span>
  );
}

export function ActiveBadge({ active }: { active: boolean }) {
  const { t } = useI18n();
  return <Badge tone={active ? 'success' : 'neutral'}>{active ? t('common.active') : t('common.inactive')}</Badge>;
}

/** Inline row/field error line (used inside composite editors). */
export function InlineError({ children, id }: { children: ReactNode; id?: string }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="mt-0.5 text-xs text-red-700">
      {children}
    </p>
  );
}

/** Small "unsaved changes" marker. */
export function DirtyMarker({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-800" title={label}>
      <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
      {label}
    </span>
  );
}
