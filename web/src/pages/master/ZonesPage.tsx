import { useMemo, useState } from 'react';
import type { Polygon } from 'geojson';
import { MapPinnedIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useDeleteRestrictionZone, useRestrictionZones } from '@/api/hooks/master';
import type { RestrictionZone } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useDepot } from '@/context/DepotContext';
import { useI18n } from '@/i18n/I18nProvider';
import { BaseMap, FitBounds, MapLegend, MapOverlay, PolygonsLayer, type PolygonShape } from '@/components/map';
import { PageHeader, Toolbar } from '@/components/ui/layout';
import { StatusBadge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput, Select, Switch } from '@/components/ui/form';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { toast } from '@/components/ui/toast';
import { DEFAULT_CENTER, isValidLatLng, type Bounds } from '@/lib/geo';
import { useSearchParamState } from '@/lib/hooks';
import { useVehicleTypesText } from './components/fields';
import { ActiveBadge, ReadOnlyNote } from './components/forms';
import { DrawingLayers, useDrawing } from './components/PolygonDrawer';
import { useWeekdaySummary } from './components/WeekdayPicker';
import { ZONE_KINDS } from './components/validation';
import { ZoneEditor } from './zones/ZoneEditor';
import { DRAFT_COLOR, ZONE_KIND_COLORS, polygonBounds, unionBounds, vertexCount } from './zones/zoneUtils';

type EditorState = { zone: RestrictionZone | null } | null;

/** LG-FR-26: restriction zones (odd-even plates, truck bans, no entry) on a map with schedules. */
export default function ZonesPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const writable = canEdit('masterData');
  const confirm = useConfirm();
  const { depot } = useDepot();
  const typesText = useVehicleTypesText();
  const daysText = useWeekdaySummary();

  const q = useRestrictionZones();
  const remove = useDeleteRestrictionZone();
  const [kindFilter, setKindFilter] = useSearchParamState<RestrictionZone['kind'] | ''>('kind', '', ['', ...ZONE_KINDS]);
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(true);
  const [editor, setEditor] = useState<EditorState>(null);
  const [draftPolygon, setDraftPolygon] = useState<Polygon | null>(null);
  const [fit, setFit] = useState<{ key: string; bounds: Bounds | null } | null>(null);
  const drawing = useDrawing(setDraftPolygon);

  const zones = useMemo(() => q.data ?? [], [q.data]);
  const byId = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const needle = search.trim().toLowerCase();
  const rows = q.data
    ? zones.filter(
        (z) =>
          (!kindFilter || z.kind === kindFilter) &&
          (showInactive || z.is_active) &&
          (!needle || z.name.toLowerCase().includes(needle) || (z.notes ?? '').toLowerCase().includes(needle)),
      )
    : undefined;
  const filtered = !!kindFilter || !showInactive || !!needle;

  const allBounds = useMemo(() => unionBounds(zones.map((z) => polygonBounds(z.polygon))), [zones]);
  const editingId = editor?.zone?.id ?? null;
  const polygons: PolygonShape[] = (rows ?? [])
    .filter((z) => z.id !== editingId && vertexCount(z.polygon) >= 3)
    .map((z): PolygonShape => ({
      id: z.id,
      geometry: { type: 'Polygon', coordinates: z.polygon.coordinates },
      color: ZONE_KIND_COLORS[z.kind],
      fillOpacity: z.is_active ? 0.2 : 0.06,
      dashed: !z.is_active,
    }));

  const scheduleText = (z: RestrictionZone) => {
    if (z.schedule.length === 0) return z.kind === 'no_entry' ? t('master.zones.always') : t('master.zones.noSchedule');
    return z.schedule.map((r) => `${daysText(r.weekdays, t('master.everyDay'))} ${r.start}–${r.end}`).join('; ');
  };

  const fitTo = (key: string, bounds: Bounds | null) => {
    if (bounds) setFit({ key: `${key}:${Date.now()}`, bounds });
  };

  const openZone = (z: RestrictionZone) => {
    drawing.cancel();
    setEditor({ zone: z });
    setDraftPolygon({ type: 'Polygon', coordinates: z.polygon.coordinates });
    fitTo(z.id, polygonBounds(z.polygon));
  };

  const openNew = () => {
    drawing.cancel();
    setEditor({ zone: null });
    setDraftPolygon(null);
  };

  const closeEditor = () => {
    drawing.cancel();
    setEditor(null);
    setDraftPolygon(null);
  };

  const onDelete = async (z: RestrictionZone) => {
    const ok = await confirm({
      title: t('master.zones.deleteTitle', { name: z.name }),
      message: t('master.zones.deleteMessage'),
      tone: 'danger',
      confirmLabel: t('common.delete'),
    });
    if (!ok) return;
    remove.mutate(z.id, { onSuccess: () => toast.success(t('master.zones.deleted', { name: z.name })) });
  };

  const columns: Column<RestrictionZone>[] = [
    {
      key: 'name',
      header: t('master.zones.name'),
      sortValue: (z) => z.name,
      cell: (z) => (
        <div className="min-w-36">
          <p className="font-medium text-slate-900">{z.name}</p>
          {z.notes && (
            <p className="max-w-60 truncate text-xs text-slate-500" title={z.notes}>
              {z.notes}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'kind',
      header: t('master.zones.kind'),
      sortValue: (z) => z.kind,
      cell: (z) => <StatusBadge color={ZONE_KIND_COLORS[z.kind]} label={t(`enum.zoneKind.${z.kind}`)} />,
    },
    {
      key: 'types',
      header: t('master.zones.vehicleTypesShort'),
      cell: (z) => <span className="text-xs">{typesText(z.vehicle_types, t('master.zones.allTypes'))}</span>,
    },
    {
      key: 'schedule',
      header: t('master.zones.schedule'),
      cell: (z) => <span className="num block max-w-56 text-xs">{scheduleText(z)}</span>,
    },
    {
      key: 'status',
      header: t('common.status'),
      sortValue: (z) => (z.is_active ? 0 : 1),
      cell: (z) => <ActiveBadge active={z.is_active} />,
    },
  ];
  if (writable) {
    columns.push({
      key: 'actions',
      header: <span className="sr-only">{t('common.actions')}</span>,
      align: 'right',
      className: 'w-12',
      cell: (z) => (
        <div className="flex justify-end" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <IconButton
            size="sm"
            label={t('master.zones.deleteAria', { name: z.name })}
            icon={<Trash2Icon className="size-3.5 text-red-600" />}
            disabled={remove.isPending}
            onClick={() => void onDelete(z)}
          />
        </div>
      ),
    });
  }

  const legendItems = [
    ...ZONE_KINDS.map((k) => ({ label: t(`enum.zoneKind.${k}`), color: ZONE_KIND_COLORS[k], shape: 'square' as const })),
    { label: t('master.zones.legendInactive'), color: '#64748b', shape: 'line' as const },
  ];
  const mapCenter = depot && isValidLatLng(depot.location) ? depot.location : DEFAULT_CENTER;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <PageHeader
          title={t('nav.zones')}
          subtitle={t('master.zones.subtitle')}
          actions={
            writable ? (
              <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={openNew} disabled={!!editor}>
                {t('master.zones.create')}
              </Button>
            ) : (
              <ReadOnlyNote />
            )
          }
        />
        {!editor && (
          <Toolbar>
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder={t('master.zones.searchPlaceholder')}
              aria-label={t('common.search')}
              clearLabel={t('common.clear')}
              className="w-full max-w-xs"
            />
            <Select
              className="w-48"
              aria-label={t('master.zones.kind')}
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as RestrictionZone['kind'] | '')}
              placeholder={t('master.allTypes')}
              options={ZONE_KINDS.map((k) => ({ value: k, label: t(`enum.zoneKind.${k}`) }))}
            />
            <Switch checked={showInactive} onChange={setShowInactive} label={t('master.showInactive')} size="sm" className="self-center" />
            {rows && (
              <span className="num ml-auto self-center text-xs text-slate-500" aria-live="polite">
                {t('master.zones.count', { count: rows.length })}
              </span>
            )}
          </Toolbar>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section
          aria-label={editor ? t('master.zones.editorRegion') : t('common.list')}
          className="flex min-h-[320px] flex-col border-slate-200 bg-white lg:w-[44%] lg:max-w-[620px] lg:min-w-[380px] lg:border-r"
        >
          {editor ? (
            <ZoneEditor
              key={editor.zone?.id ?? 'new'}
              zone={editor.zone}
              readOnly={!writable}
              polygon={draftPolygon}
              onPolygonChange={(p) => {
                setDraftPolygon(p);
                fitTo('draft', polygonBounds(p));
              }}
              drawing={drawing}
              onClose={closeEditor}
              onSaved={(z) => {
                closeEditor();
                fitTo(z.id, polygonBounds(z.polygon));
              }}
            />
          ) : (
            <DataTable
              dense
              columns={columns}
              rows={rows}
              rowKey={(z) => z.id}
              isLoading={q.isPending}
              isFetching={q.isFetching}
              error={q.error}
              onRetry={() => void q.refetch()}
              onRowClick={openZone}
              caption={t('nav.zones')}
              emptyTitle={filtered && zones.length > 0 ? t('common.emptyFiltered') : t('master.zones.empty')}
              emptyDescription={!filtered || zones.length === 0 ? (writable ? t('master.zones.emptyHint') : t('master.zones.emptyHintReadOnly')) : undefined}
              emptyAction={
                writable && zones.length === 0 ? (
                  <Button size="sm" variant="primary" icon={<MapPinnedIcon className="size-3.5" aria-hidden />} onClick={openNew}>
                    {t('master.zones.create')}
                  </Button>
                ) : undefined
              }
              className="min-h-0 flex-1 rounded-none border-0"
            />
          )}
        </section>

        <section aria-label={t('common.map')} className="relative min-h-[420px] flex-1">
          <BaseMap
            center={mapCenter}
            zoom={12}
            ariaLabel={t('master.zones.mapLabel')}
            onClick={drawing.state.active ? (p) => drawing.add(p) : undefined}
            cursor={drawing.state.active ? 'crosshair' : undefined}
          >
            <PolygonsLayer
              idPrefix="zones"
              polygons={polygons}
              onPolygonClick={
                editor
                  ? undefined
                  : (id) => {
                      const z = byId.get(id);
                      if (z) openZone(z);
                    }
              }
            />
            {editor && draftPolygon && !drawing.state.active && (
              <PolygonsLayer idPrefix="zone-draft" polygons={[{ id: 'draft', geometry: draftPolygon, color: DRAFT_COLOR, fillOpacity: 0.25 }]} />
            )}
            {drawing.state.active && <DrawingLayers drawing={drawing.state} color={DRAFT_COLOR} onFirstVertexClick={drawing.finish} />}
            <FitBounds bounds={fit?.bounds ?? allBounds} fitKey={fit?.key ?? `all:${allBounds ? 'ready' : 'none'}`} />
          </BaseMap>
          {drawing.state.active && (
            <MapOverlay position="top-center">
              <p className="num rounded-md border border-blue-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-blue-900 shadow-sm" role="status">
                {t('master.polygon.drawingStatus', { count: drawing.state.vertices.length })}
              </p>
            </MapOverlay>
          )}
          <MapOverlay position="bottom-right">
            <MapLegend title={t('master.zones.kind')} groups={[{ items: legendItems }]} />
          </MapOverlay>
        </section>
      </div>
    </div>
  );
}
