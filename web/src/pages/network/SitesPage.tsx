import { useMemo, useState } from 'react';
import { PlusIcon, RotateCcwIcon } from 'lucide-react';
import { useDeleteSite, useSites } from '@/api/hooks/networkCore';
import type { LatLng, Site, SiteKind } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { BaseMap, FitBounds, FlyTo, MapLegend, MapOverlay, PointsLayer, type MapPoint } from '@/components/map';
import { Button } from '@/components/ui/Button';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput, Select } from '@/components/ui/form';
import { PageHeader, Toolbar } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import { useI18n } from '@/i18n/I18nProvider';
import { boundsOfPoints } from '@/lib/geo';
import { useDebouncedValue } from '@/lib/hooks';
import { ActiveBadge, CodeName, SiteKindBadge } from './components/badges';
import { useSiteIndex, useUrlParams } from './components/hooks';
import { SITE_KINDS, siteKindColor, uniqSorted } from './components/networkUtils';
import { SiteDetailPanel } from './components/sites/SiteDetailPanel';
import { SiteEditorDrawer } from './components/sites/SiteEditorDrawer';

type EditorState = { site: Site | null } | null;

/** LG-FR-80: sites list + map + editor. Selection lives in `?site=<id>`. */
export default function SitesPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const confirm = useConfirm();
  const [params, update] = useUrlParams();
  const kind = (SITE_KINDS as readonly string[]).includes(params.get('kind') ?? '') ? (params.get('kind') as SiteKind) : '';
  const region = params.get('region') ?? '';
  const q = params.get('q') ?? '';
  const selectedId = params.get('site');
  const qDebounced = useDebouncedValue(q.trim(), 300);

  const list = useSites({ kind: kind || undefined, region: region || undefined, q: qDebounced || undefined });
  const all = useSiteIndex();
  const regions = useMemo(() => uniqSorted(all.sites.map((s) => s.region)), [all.sites]);
  const rows = useMemo(() => (list.data ? [...list.data].sort((a, b) => a.code.localeCompare(b.code)) : undefined), [list.data]);
  const selected = selectedId ? (all.byId.get(selectedId) ?? list.data?.find((s) => s.id === selectedId) ?? null) : null;
  const selectedMissing = !!selectedId && !selected && all.query.isSuccess;

  const [editor, setEditor] = useState<EditorState>(null);
  const [flyTarget, setFlyTarget] = useState<LatLng | null>(null);
  const del = useDeleteSite();

  const select = (site: Site | null, fly = false) => {
    update({ site: site?.id ?? null });
    if (fly && site) setFlyTarget({ ...site.location });
  };

  const onDelete = async (site: Site) => {
    const ok = await confirm({
      title: t('net.sites.deleteTitle', { code: site.code }),
      message: t('net.sites.deleteMessage'),
      tone: 'danger',
      confirmLabel: t('net.sites.deleteAction'),
    });
    if (!ok) return;
    del.mutate(site.id, {
      onSuccess: () => {
        toast.success(t('net.sites.deletedToast', { code: site.code }));
        update({ site: null });
      },
    });
  };

  const columns = useMemo<Column<Site>[]>(
    () => [
      { key: 'code', header: t('net.sites.colSite'), cell: (s) => <CodeName code={s.code} name={s.name} />, sortValue: (s) => s.code },
      { key: 'kind', header: t('net.common.kind'), cell: (s) => <SiteKindBadge kind={s.kind} />, sortValue: (s) => s.kind },
      { key: 'region', header: t('common.region'), cell: (s) => s.region ?? <span className="text-slate-500">{t('net.common.noRegion')}</span>, sortValue: (s) => s.region },
      { key: 'active', header: t('common.status'), cell: (s) => <ActiveBadge active={s.is_active} />, sortValue: (s) => (s.is_active ? 0 : 1) },
    ],
    [t],
  );

  const points = useMemo<MapPoint[]>(
    () =>
      (rows ?? []).map((s) => ({
        id: s.id,
        location: s.location,
        color: siteKindColor(s.kind),
        label: s.code,
        emphasis: s.kind !== 'store',
      })),
    [rows],
  );
  const bounds = useMemo(() => boundsOfPoints((rows ?? []).map((s) => s.location)), [rows]);
  const legend = useMemo(() => {
    const counts = new Map<SiteKind, number>();
    for (const s of rows ?? []) counts.set(s.kind, (counts.get(s.kind) ?? 0) + 1);
    return SITE_KINDS.filter((k) => counts.has(k)).map((k) => ({
      label: `${t(`enum.siteKind.${k}`)} (${counts.get(k)})`,
      color: siteKindColor(k),
    }));
  }, [rows, t]);
  const filtered = !!kind || !!region || !!q;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <PageHeader
          title={t('nav.sites')}
          subtitle={t('net.sites.subtitle')}
          actions={
            editable && (
              <Button variant="primary" icon={<PlusIcon className="size-4" />} onClick={() => setEditor({ site: null })}>
                {t('net.sites.newAction')}
              </Button>
            )
          }
        />
        <Toolbar>
          <SearchInput
            value={q}
            onChange={(v) => update({ q: v })}
            className="w-64"
            placeholder={t('net.sites.searchPlaceholder')}
            aria-label={t('net.sites.searchPlaceholder')}
            clearLabel={t('common.clear')}
          />
          <Select
            className="w-52"
            aria-label={t('net.common.kind')}
            value={kind}
            onChange={(e) => update({ kind: e.target.value })}
            placeholder={t('net.common.allKinds')}
            options={SITE_KINDS.map((k) => ({ value: k, label: t(`enum.siteKind.${k}`) }))}
          />
          <Select
            className="w-48"
            aria-label={t('common.region')}
            value={region}
            onChange={(e) => update({ region: e.target.value })}
            placeholder={t('net.common.allRegions')}
            options={regions.map((r) => ({ value: r, label: r }))}
          />
          {filtered && (
            <Button variant="ghost" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ q: null, kind: null, region: null })}>
              {t('common.reset')}
            </Button>
          )}
          {rows && (
            <span className="ml-auto self-center text-xs text-slate-500">{t('net.sites.count', { count: rows.length })}</span>
          )}
        </Toolbar>
        {!editable && <p className="text-xs text-slate-500">{t('net.common.readOnly')}</p>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section aria-label={t('common.list')} className="flex min-h-[280px] flex-col border-slate-200 lg:w-[42%] lg:max-w-[620px] lg:min-w-[360px] lg:border-r">
          <DataTable
            dense
            columns={columns}
            rows={rows}
            rowKey={(s) => s.id}
            isLoading={list.isPending}
            isFetching={list.isFetching}
            error={list.error}
            onRetry={() => void list.refetch()}
            onRowClick={(s) => select(s, true)}
            selectedKey={selectedId}
            caption={t('nav.sites')}
            emptyTitle={filtered ? t('common.emptyFiltered') : t('net.sites.empty')}
            emptyDescription={!filtered && editable ? t('net.sites.emptyHint') : undefined}
            className="min-h-0 flex-1 rounded-none border-0"
          />
        </section>

        <section aria-label={t('common.map')} className="relative min-h-[420px] flex-1">
          <BaseMap ariaLabel={t('net.sites.mapAria')}>
            <PointsLayer points={points} selectedId={selectedId} onPointClick={(id) => update({ site: id })} idPrefix="sites" />
            <FitBounds bounds={bounds} fitKey={`${kind}|${region}|${qDebounced}|${rows ? rows.length > 0 : 'x'}`} />
            <FlyTo target={flyTarget} zoom={14} />
          </BaseMap>
          {legend.length > 0 && (
            <MapOverlay position="bottom-right">
              <MapLegend title={t('net.common.kind')} groups={[{ items: legend }]} />
            </MapOverlay>
          )}
          {(selected || selectedMissing) && (
            <div className="absolute inset-x-2 top-2 z-10 max-h-[calc(100%-1rem)] overflow-y-auto rounded-lg border border-slate-200 bg-white p-3 shadow-lg sm:right-auto sm:w-[360px]">
              {selected ? (
                <SiteDetailPanel
                  site={selected}
                  canEdit={editable}
                  deleting={del.isPending}
                  onEdit={() => setEditor({ site: selected })}
                  onDelete={() => void onDelete(selected)}
                  onClose={() => select(null)}
                />
              ) : (
                <Notice
                  tone="warning"
                  action={
                    <Button size="xs" variant="ghost" onClick={() => select(null)}>
                      {t('common.close')}
                    </Button>
                  }
                >
                  {t('net.sites.notFound')}
                </Notice>
              )}
            </div>
          )}
        </section>
      </div>

      {editor && (
        <SiteEditorDrawer
          site={editor.site}
          regions={regions}
          defaultKind={kind || undefined}
          onClose={() => setEditor(null)}
          onSaved={(s) => {
            setEditor(null);
            select(s, true);
          }}
        />
      )}
    </div>
  );
}
