// Scope of a re-optimisation: every candidate route, or a picked subset (route_ids).
import { useId } from 'react';
import type { Route } from '@/api/types';
import { useI18n } from '@/i18n/I18nProvider';
import { Button } from '@/components/ui/Button';
import { StatusDot } from '@/components/ui/Badge';
import { orderStopCount } from '../logic/stops';

export interface RouteScope {
  mode: 'all' | 'pick';
  picked: string[];
}

export function RouteScopePicker({
  routes,
  value,
  onChange,
  allLabel,
  error,
}: {
  /** Candidate routes (editable, not locked). */
  routes: Route[];
  value: RouteScope;
  onChange: (v: RouteScope) => void;
  allLabel: string;
  error?: string | null;
}) {
  const { t } = useI18n();
  const name = useId();
  const toggle = (id: string) =>
    onChange({ ...value, picked: value.picked.includes(id) ? value.picked.filter((x) => x !== id) : [...value.picked, id] });
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-medium text-slate-700">{t('plan.scope.legend')}</legend>
      <label className="flex items-center gap-2 text-sm text-slate-800">
        <input type="radio" name={name} className="size-4 accent-blue-700" checked={value.mode === 'all'} onChange={() => onChange({ ...value, mode: 'all' })} />
        {allLabel}
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-800">
        <input
          type="radio"
          name={name}
          className="size-4 accent-blue-700"
          checked={value.mode === 'pick'}
          disabled={routes.length === 0}
          onChange={() => onChange({ ...value, mode: 'pick' })}
        />
        {t('plan.scope.pick')}
      </label>
      {value.mode === 'pick' && (
        <div className="ml-6 rounded-md border border-slate-200">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-2.5 py-1.5 text-xs text-slate-600">
            <span className="num">{t('common.selected', { count: value.picked.length })}</span>
            <span className="flex gap-2">
              <Button size="xs" variant="link" onClick={() => onChange({ ...value, picked: routes.map((r) => r.id) })}>
                {t('common.selectAll')}
              </Button>
              <Button size="xs" variant="link" onClick={() => onChange({ ...value, picked: [] })}>
                {t('common.clearSelection')}
              </Button>
            </span>
          </div>
          <ul className="scrollbar-thin max-h-56 overflow-y-auto px-2.5 py-1">
            {routes.map((r) => (
              <li key={r.id}>
                <label className="flex cursor-pointer items-center gap-2 rounded py-1 text-sm hover:bg-slate-50">
                  <input type="checkbox" className="size-4 accent-blue-700" checked={value.picked.includes(r.id)} onChange={() => toggle(r.id)} />
                  <StatusDot color={r.color} />
                  <span className="min-w-0 flex-1 truncate text-slate-900">{r.driver_name}</span>
                  <span className="num shrink-0 text-xs text-slate-600">
                    {r.vehicle_plate} · {t('plan.board.stopCount', { count: orderStopCount(r) })}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </fieldset>
  );
}
