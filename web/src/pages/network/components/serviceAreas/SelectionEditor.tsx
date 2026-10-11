// Side panel for the selected service-area cell(s): primary / backup site assignment and delete.
import { useState } from 'react';
import { CrosshairIcon, Trash2Icon, XIcon } from 'lucide-react';
import type { ID, Site } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Field, Select } from '@/components/ui/form';
import { DescriptionList } from '@/components/ui/layout';
import { CopyButton, Notice } from '@/components/ui/misc';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { cellResolution, commonValue, type CellRow } from './model';

const NO_BACKUP = '__none__';

export function CellStatusBadge({ row }: { row: CellRow }) {
  const { t } = useI18n();
  if (row.isNew) return <Badge tone="accent">{t('net.sa.statusNew')}</Badge>;
  if (row.isDirty) return <Badge tone="warning">{t('net.sa.statusChanged')}</Badge>;
  return <Badge tone="neutral">{t('net.sa.statusSaved')}</Badge>;
}

function siteLabel(site: Site | undefined, id: ID | null, unknown: string): string {
  if (!id) return EMPTY;
  return site ? `${site.code} · ${site.name}` : unknown;
}

export function SelectionEditor({
  rows,
  sitesById,
  options,
  editable,
  deleting,
  onPrimary,
  onBackup,
  onDelete,
  onClear,
  onFocus,
}: {
  rows: CellRow[];
  sitesById: ReadonlyMap<ID, Site>;
  /** Candidate sites for this layer (active, same area kind), sorted by code. */
  options: Site[];
  editable: boolean;
  deleting: boolean;
  /** Returns how many backups were cleared because they equalled the new primary. */
  onPrimary: (siteId: ID) => number;
  /** Returns how many cells would end up with backup = primary (0 = applied). */
  onBackup: (siteId: ID | null) => number;
  onDelete: () => void;
  onClear: () => void;
  onFocus: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const [message, setMessage] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);
  const single = rows.length === 1 ? rows[0] : null;
  const primary = commonValue(rows.map((r) => r.cell.primary_site_id));
  const backup = commonValue(rows.map((r) => r.cell.backup_site_id));
  const demand = rows.reduce((sum, r) => sum + (r.cell.demand_weight ?? 0), 0);
  const unknown = t('net.common.unknownSite');

  // Current values stay selectable even when the site is inactive or of another kind.
  const withCurrent = (ids: (ID | null)[]) => {
    const list = [...options];
    for (const id of ids) {
      if (id && !list.some((s) => s.id === id)) {
        const s = sitesById.get(id);
        if (s) list.push(s);
      }
    }
    return list;
  };
  const primaryOptions = withCurrent(primary && !primary.mixed ? [primary.value] : []).map((s) => ({
    value: s.id,
    label: `${s.code} · ${s.name}${s.is_active ? '' : ` (${t('common.inactive')})`}`,
  }));
  const backupOptions = withCurrent(backup && !backup.mixed ? [backup.value] : [])
    .filter((s) => !(primary && !primary.mixed && s.id === primary.value))
    .map((s) => ({ value: s.id, label: `${s.code} · ${s.name}${s.is_active ? '' : ` (${t('common.inactive')})`}` }));

  const primaryValue = primary && !primary.mixed ? primary.value : '';
  const backupValue = backup && !backup.mixed ? (backup.value ?? NO_BACKUP) : '';

  const changePrimary = (id: string) => {
    if (!id) return;
    const cleared = onPrimary(id);
    setMessage(cleared > 0 ? { tone: 'info', text: t('net.sa.backupCleared', { count: cleared }) } : null);
  };
  const changeBackup = (v: string) => {
    if (!v) return;
    const conflicts = onBackup(v === NO_BACKUP ? null : v);
    setMessage(conflicts > 0 ? { tone: 'danger', text: t('net.sa.backupConflict', { count: conflicts }) } : null);
  };

  return (
    <section aria-label={t('net.sa.selectionTitle')} className="flex flex-col gap-3 border-b border-slate-200 bg-white p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">
            {single ? t('net.sa.oneSelected') : t('net.sa.manySelected', { count: rows.length })}
          </h2>
          {!single && <p className="text-xs text-slate-500">{t('net.sa.demandSum', { value: f.number(demand, 2) })}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton size="sm" label={t('net.sa.zoomToSelection')} icon={<CrosshairIcon className="size-4" />} onClick={onFocus} />
          <IconButton size="sm" label={t('net.sa.clearSelection')} icon={<XIcon className="size-4" />} onClick={onClear} />
        </div>
      </div>

      {single && (
        <DescriptionList
          columns={2}
          items={[
            {
              label: t('net.sa.h3Index'),
              value: (
                <span className="inline-flex items-center gap-1">
                  <span className="font-mono text-xs break-all">{single.cell.h3}</span>
                  <CopyButton text={single.cell.h3} size="xs" iconOnly label={t('net.sa.copyH3')} />
                </span>
              ),
              full: true,
            },
            { label: t('net.sa.resolution'), value: f.number(cellResolution(single.cell.h3)) },
            { label: t('net.sa.demandWeight'), value: f.number(single.cell.demand_weight, 2) },
            { label: t('common.status'), value: <CellStatusBadge row={single} /> },
          ]}
        />
      )}

      {editable ? (
        <div className="flex flex-col gap-2.5">
          <Field label={t('net.sa.primarySite')} hint={primary?.mixed ? t('net.sa.mixedHint') : undefined}>
            <Select
              value={primaryValue}
              onChange={(e) => changePrimary(e.target.value)}
              placeholder={primary?.mixed ? t('net.sa.mixed') : undefined}
              options={primaryOptions}
            />
          </Field>
          <Field label={t('net.sa.backupSite')} hint={t('net.sa.backupHint')}>
            <Select value={backupValue} onChange={(e) => changeBackup(e.target.value)} placeholder={backup?.mixed ? t('net.sa.mixed') : undefined}>
              <option value={NO_BACKUP}>{t('net.sa.noBackup')}</option>
              {backupOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" className="text-red-700 hover:bg-red-50" icon={<Trash2Icon className="size-3.5" />} loading={deleting} onClick={onDelete}>
              {single ? t('net.sa.deleteOne') : t('net.sa.deleteMany', { count: rows.length })}
            </Button>
          </div>
        </div>
      ) : (
        <DescriptionList
          columns={1}
          items={[
            {
              label: t('net.sa.primarySite'),
              value: primary ? (primary.mixed ? t('net.sa.mixed') : siteLabel(sitesById.get(primary.value), primary.value, unknown)) : EMPTY,
            },
            {
              label: t('net.sa.backupSite'),
              value: backup
                ? backup.mixed
                  ? t('net.sa.mixed')
                  : backup.value
                    ? siteLabel(sitesById.get(backup.value), backup.value, unknown)
                    : t('net.sa.noBackup')
                : EMPTY,
            },
          ]}
        />
      )}
    </section>
  );
}
