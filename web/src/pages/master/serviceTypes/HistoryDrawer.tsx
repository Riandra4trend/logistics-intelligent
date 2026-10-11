import { ArrowRightIcon, HistoryIcon } from 'lucide-react';
import { useServiceTypeHistory } from '@/api/hooks/master';
import type { ServiceType, VehicleType } from '@/api/types';
import type { ServiceTypeHistoryEntry } from '@/api/payloads';
import type { TKey } from '@/i18n/core';
import { useI18n } from '@/i18n/I18nProvider';
import { Drawer } from '@/components/ui/Dialog';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, QueryState } from '@/components/ui/states';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';
import { useSkillLabel, useVehicleTypesText } from '../components/fields';
import { VEHICLE_TYPES } from '../components/validation';
import { useDeadlineText } from './cells';
import { asDeadlineRule, asRecord, changedKeys, createdKeys } from './model';

const FIELD_LABELS: Record<string, TKey> = {
  code: 'master.sla.code',
  name_id: 'master.sla.nameId',
  name_en: 'master.sla.nameEn',
  cutoff_time: 'master.sla.cutoff',
  deadline_rule: 'master.sla.deadline',
  lateness_penalty_per_min: 'master.sla.latenessPenalty',
  unserved_penalty: 'master.sla.unservedPenalty',
  hard_deadline: 'master.sla.hardDeadline',
  required_skills: 'master.sla.requiredSkills',
  allowed_vehicle_types: 'master.sla.allowedTypes',
  dynamic_insertion: 'master.sla.dynamicInsertion',
  priority: 'master.sla.priority',
  color: 'master.sla.color',
  is_active: 'master.sla.activeField',
};

const isVehicleType = (v: unknown): v is VehicleType => typeof v === 'string' && (VEHICLE_TYPES as string[]).includes(v);

/** Formats one snapshot value of the SLA matrix for the diff table. */
function HistoryValue({ field, value }: { field: string; value: unknown }) {
  const { t } = useI18n();
  const f = useFormat();
  const deadlineText = useDeadlineText();
  const skillLabel = useSkillLabel();
  const typesText = useVehicleTypesText();
  if (value === null || value === undefined) return <span className="text-slate-500">{EMPTY}</span>;
  switch (field) {
    case 'lateness_penalty_per_min':
      return <span className="num">{typeof value === 'number' ? t('master.sla.perMinute', { amount: f.money(value) }) : String(value)}</span>;
    case 'unserved_penalty':
      return <span className="num">{typeof value === 'number' ? f.money(value) : String(value)}</span>;
    case 'deadline_rule': {
      const rule = asDeadlineRule(value);
      return <span>{rule ? deadlineText(rule) : JSON.stringify(value)}</span>;
    }
    case 'required_skills':
      if (!Array.isArray(value)) break;
      return <span>{value.length === 0 ? EMPTY : value.map((s) => skillLabel(String(s))).join(', ')}</span>;
    case 'allowed_vehicle_types':
      if (!Array.isArray(value)) break;
      return <span>{typesText(value.filter(isVehicleType), t('master.sla.anyVehicle'))}</span>;
    case 'color':
      if (typeof value !== 'string') break;
      return (
        <span className="inline-flex items-center gap-1.5">
          <span className="size-3 shrink-0 rounded-sm ring-1 ring-black/10" style={{ backgroundColor: value }} aria-hidden />
          <span className="font-mono text-xs">{value}</span>
        </span>
      );
    case 'is_active':
      if (typeof value !== 'boolean') break;
      return <span>{value ? t('common.active') : t('common.inactive')}</span>;
    default:
      break;
  }
  if (typeof value === 'boolean') return <span>{value ? t('common.yes') : t('common.no')}</span>;
  if (typeof value === 'number') return <span className="num">{f.number(value, 2)}</span>;
  if (typeof value === 'string') return <span className={field === 'cutoff_time' ? 'num' : undefined}>{value || EMPTY}</span>;
  return <span className="font-mono text-xs break-all">{JSON.stringify(value)}</span>;
}

function HistoryEntryCard({ entry }: { entry: ServiceTypeHistoryEntry }) {
  const { t } = useI18n();
  const f = useFormat();
  const before = asRecord(entry.before);
  const after = asRecord(entry.after);
  const created = !before;
  const keys = created ? createdKeys(after) : changedKeys(before, after);
  const label = (k: string) => (FIELD_LABELS[k] ? t(FIELD_LABELS[k]) : k);

  return (
    <li className="overflow-hidden rounded-md border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
        <div className="flex items-center gap-2">
          <Badge tone="accent">{t('master.sla.versionValue', { version: entry.version })}</Badge>
          <span className="text-sm font-medium text-slate-900">
            {created ? t('master.sla.historyCreated') : t('master.sla.historyChanged', { count: keys.length })}
          </span>
        </div>
        <span className="num text-xs text-slate-600">
          {f.dateTime(entry.changed_at)} · {entry.changed_by ?? t('master.sla.historySystem')}
        </span>
      </div>
      {keys.length === 0 ? (
        <p className="px-3 py-2 text-xs text-slate-500">{t('master.sla.historyNoFieldChanges')}</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">{t('master.sla.historyTableCaption', { version: entry.version })}</caption>
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th scope="col" className="w-44 px-3 py-1.5 font-medium">
                {t('master.sla.historyField')}
              </th>
              {created ? (
                <th scope="col" className="px-3 py-1.5 font-medium">
                  {t('master.sla.historyInitial')}
                </th>
              ) : (
                <>
                  <th scope="col" className="px-3 py-1.5 font-medium">
                    {t('common.before')}
                  </th>
                  <th scope="col" className="w-6 px-0 py-1.5">
                    <span className="sr-only">{t('common.change')}</span>
                  </th>
                  <th scope="col" className="px-3 py-1.5 font-medium">
                    {t('common.after')}
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k} className="border-t border-slate-100 align-top">
                <th scope="row" className="px-3 py-1.5 text-left text-xs font-medium text-slate-700">
                  {label(k)}
                </th>
                {created ? (
                  <td className="px-3 py-1.5 text-slate-900">
                    <HistoryValue field={k} value={after?.[k]} />
                  </td>
                ) : (
                  <>
                    <td className="px-3 py-1.5 text-slate-600">
                      <HistoryValue field={k} value={before?.[k]} />
                    </td>
                    <td className="px-0 py-1.5 text-slate-400">
                      <ArrowRightIcon className="mt-0.5 size-3.5" aria-hidden />
                    </td>
                    <td className="px-3 py-1.5 font-medium text-slate-900">
                      <HistoryValue field={k} value={after?.[k]} />
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </li>
  );
}

/** Audit trail of one service type (GET /service-types/{code}/history), newest version first. */
export function ServiceTypeHistoryDrawer({ st, onClose }: { st: ServiceType; onClose: () => void }) {
  const { t } = useI18n();
  const q = useServiceTypeHistory(st.code);
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={t('master.sla.historyTitle', { name: st.name })}
      description={t('master.sla.historyHint', { code: st.code, version: st.version })}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}
    >
      <QueryState
        query={q}
        empty={
          <EmptyState icon={<HistoryIcon className="size-8" aria-hidden />} title={t('master.sla.historyEmpty')} description={t('master.sla.historyEmptyHint')} />
        }
      >
        {(entries) => (
          <ol className="flex flex-col gap-3" aria-label={t('master.sla.historyListLabel')}>
            {[...entries]
              .sort((a, b) => b.version - a.version)
              .map((e, i) => (
                <HistoryEntryCard key={`${e.version}-${e.changed_at}-${i}`} entry={e} />
              ))}
          </ol>
        )}
      </QueryState>
    </Drawer>
  );
}
