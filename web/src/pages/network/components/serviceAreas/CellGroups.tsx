// Keyboard-accessible list of service-area cells grouped by primary site (alternative to map clicks).
import { ChevronRightIcon } from 'lucide-react';
import type { ID, Site } from '@/api/types';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/form';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import type { SiteGroup } from './model';
import { CellStatusBadge } from './SelectionEditor';

export function CellGroups({
  groups,
  sitesById,
  colorOf,
  selected,
  expanded,
  onToggleGroup,
  onSelectGroup,
  onToggleCell,
  onSelectOnly,
}: {
  groups: SiteGroup[];
  sitesById: ReadonlyMap<ID, Site>;
  colorOf: (siteId: ID) => string;
  selected: ReadonlySet<string>;
  expanded: ReadonlySet<ID>;
  onToggleGroup: (siteId: ID) => void;
  /** Selects every cell of the group, or deselects them when all are already selected. */
  onSelectGroup: (siteId: ID) => void;
  onToggleCell: (key: string) => void;
  /** Selects only this cell and shows it on the map. */
  onSelectOnly: (key: string) => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  const unknown = t('net.common.unknownSite');
  return (
    <ul className="divide-y divide-slate-100" aria-label={t('net.sa.listTitle')}>
      {groups.map((g) => {
        const site = sitesById.get(g.siteId);
        const open = expanded.has(g.siteId);
        const selCount = g.rows.reduce((n, r) => n + (selected.has(r.key) ? 1 : 0), 0);
        const allSelected = selCount === g.rows.length && g.rows.length > 0;
        const name = site ? `${site.code} · ${site.name}` : unknown;
        const panelId = `sa-group-${g.siteId}`;
        return (
          <li key={g.siteId}>
            <div className="flex items-center gap-2 px-3 py-2">
              <button
                type="button"
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                onClick={() => onToggleGroup(g.siteId)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded text-left"
              >
                <ChevronRightIcon className={cn('size-4 shrink-0 text-slate-500 transition-transform', open && 'rotate-90')} aria-hidden />
                <span className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: colorOf(g.siteId) }} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900">{name}</span>
                  <span className="num block text-xs text-slate-500">
                    {t('net.sa.groupMeta', { cells: f.number(g.rows.length), demand: f.number(g.demand, 1) })}
                    {selCount > 0 && ` · ${t('common.selected', { count: selCount })}`}
                  </span>
                </span>
              </button>
              {g.dirty > 0 && <Badge tone="warning">{t('net.sa.groupDirty', { count: g.dirty })}</Badge>}
              <Button size="xs" variant="ghost" aria-pressed={allSelected} onClick={() => onSelectGroup(g.siteId)}>
                {allSelected ? t('net.sa.deselectGroup') : t('net.sa.selectGroup')}
              </Button>
            </div>
            {open && (
              <div id={panelId} className="border-t border-slate-100 bg-slate-50/50">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('net.sa.groupCaption', { site: name })}</caption>
                  <thead>
                    <tr className="text-xs text-slate-500">
                      <th scope="col" className="w-8 px-3 py-1.5 text-left font-medium">
                        <span className="sr-only">{t('net.sa.colSelect')}</span>
                      </th>
                      <th scope="col" className="px-2 py-1.5 text-left font-medium">
                        {t('net.sa.colCell')}
                      </th>
                      <th scope="col" className="px-2 py-1.5 text-left font-medium">
                        {t('net.sa.colBackup')}
                      </th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">
                        {t('net.sa.colDemand')}
                      </th>
                      <th scope="col" className="px-3 py-1.5 text-left font-medium">
                        {t('common.status')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => {
                      const isSel = selected.has(r.key);
                      const backup = r.cell.backup_site_id ? sitesById.get(r.cell.backup_site_id) : undefined;
                      return (
                        <tr key={r.key} className={cn('border-t border-slate-100', isSel && 'bg-blue-50/70')}>
                          <td className="px-3 py-1">
                            <Checkbox
                              checked={isSel}
                              onChange={() => onToggleCell(r.key)}
                              aria-label={t('net.sa.selectCell', { h3: r.cell.h3 })}
                            />
                          </td>
                          <td className="px-2 py-1">
                            <button
                              type="button"
                              onClick={() => onSelectOnly(r.key)}
                              title={t('net.sa.showOnMap')}
                              className="font-mono text-xs text-blue-700 hover:underline"
                            >
                              {r.cell.h3}
                            </button>
                          </td>
                          <td className="px-2 py-1 text-xs text-slate-700">
                            {r.cell.backup_site_id ? (backup?.code ?? unknown) : <span className="text-slate-500">{EMPTY}</span>}
                          </td>
                          <td className="num px-2 py-1 text-right text-xs">{f.number(r.cell.demand_weight, 2)}</td>
                          <td className="px-3 py-1">
                            <CellStatusBadge row={r} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
