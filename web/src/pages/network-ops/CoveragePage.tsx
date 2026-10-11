import { useMemo } from 'react';
import { cellToLatLng, isValidCell } from 'h3-js';
import { RotateCcwIcon } from 'lucide-react';
import { useCoverage } from '@/api/hooks/networkCore';
import type { ID, Site } from '@/api/types';
import { H3Layer, type H3CellStyle } from '@/components/map/H3Layer';
import {
  BaseMap,
  FitBounds,
  FlyTo,
  MapLegend,
  MapOverlay,
  PointsLayer,
  PolygonsLayer,
  type LegendItem,
  type MapPoint,
  type PolygonShape,
} from '@/components/map';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { cn } from '@/components/ui/cn';
import { Checkbox } from '@/components/ui/form';
import { PageHeader, Toolbar } from '@/components/ui/layout';
import { KpiCard } from '@/components/ui/metrics';
import { Notice } from '@/components/ui/misc';
import { MultiSelect } from '@/components/ui/Popover';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { boundsOfCoords, type LngLat } from '@/lib/geo';
import { withAlpha } from '@/lib/status';
import { useFormat } from '@/lib/useFormat';
import { coverageSiteColor, heatScale, isochroneOpacity } from './components/colors';
import { computeCoverageShares } from './components/coverage';
import type { Pt } from './components/geo';
import { useSiteIndex } from './components/sites';
import { parseList, useUrlParams } from './components/urlParams';

/** Isochrone bands requested from GET /network/coverage (LG-FR-112). */
const BANDS = [10, 20, 30];
const BAND_SWATCH = '#475569';

const cellCenter = (h3: string): Pt | null => {
  if (!isValidCell(h3)) return null;
  const [lat, lng] = cellToLatLng(h3);
  return [lng, lat];
};

/** LG-FR-112: 10/20/30-minute motorbike isochrones per dark store over the H3 demand heatmap. */
export default function CoveragePage() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const index = useSiteIndex();
  const { get, patch } = useUrlParams();

  const darkStores = useMemo(
    () => index.list.filter((s) => s.kind === 'dark_store' && s.is_active).sort((a, b) => a.code.localeCompare(b.code)),
    [index.list],
  );
  // One colour per dark store, stable for the whole network (not re-assigned by the filter).
  const colorOf = useMemo(() => {
    const m = new Map(darkStores.map((s, i) => [s.id, coverageSiteColor(i)]));
    return (id: ID) => m.get(id) ?? coverageSiteColor(0);
  }, [darkStores]);

  const siteFilter = parseList(get('sites'));
  const hideKey = get('hide') ?? '';
  const hiddenBands = useMemo(() => parseList(hideKey).map(Number), [hideKey]);
  const visibleBands = useMemo(() => BANDS.filter((m) => !hiddenBands.includes(m)), [hiddenBands]);
  const showHeat = get('heat') !== '0';
  const focus = get('focus');

  const coverage = useCoverage({ site_ids: siteFilter.length ? siteFilter : undefined, minutes: BANDS });
  const data = coverage.data;

  const heat = useMemo(() => heatScale((data?.demand ?? []).map((d) => d.weight)), [data]);
  const heatCells = useMemo<H3CellStyle[]>(
    () => (data?.demand ?? []).filter((d) => d.weight > 0).map((d) => ({ h3: d.h3, color: heat.colorOf(d.weight), opacity: 0.55 })),
    [data, heat],
  );

  const polygons = useMemo<PolygonShape[]>(() => {
    const out: PolygonShape[] = [];
    // Widest band first so the 10-minute area is drawn on top.
    const bands = [...visibleBands].sort((a, b) => b - a);
    for (const m of bands) {
      for (const s of data?.sites ?? []) {
        const iso = s.isochrones.find((i) => i.minutes === m);
        if (!iso || iso.geometry?.type !== 'MultiPolygon' || iso.geometry.coordinates.length === 0) continue;
        const dim = !!focus && focus !== s.site_id;
        out.push({
          id: `${s.site_id}|${m}`,
          geometry: iso.geometry,
          color: colorOf(s.site_id),
          fillOpacity: dim ? 0.02 : isochroneOpacity(m, BANDS),
          dashed: m === Math.max(...BANDS),
        });
      }
    }
    return out;
  }, [data, visibleBands, focus, colorOf]);

  const sitesById = index.byId;
  const points = useMemo<MapPoint[]>(
    () =>
      (data?.sites ?? []).flatMap((s) => {
        const site = sitesById.get(s.site_id);
        return site ? [{ id: s.site_id, location: site.location, color: colorOf(s.site_id), label: s.site_code, emphasis: true }] : [];
      }),
    [data, sitesById, colorOf],
  );

  // Share of demand inside each band, from the API's demand cells and isochrones (all bands, so the
  // figures do not change when a band is hidden on the map).
  const shares = useMemo(() => (data ? computeCoverageShares(data.sites, data.demand, BANDS, cellCenter) : null), [data]);

  const bounds = useMemo(() => {
    const coords: LngLat[] = [];
    for (const p of polygons) for (const poly of p.geometry.type === 'MultiPolygon' ? p.geometry.coordinates : [p.geometry.coordinates]) for (const c of poly[0] ?? []) coords.push([c[0], c[1]]);
    for (const p of points) coords.push([p.location.lng, p.location.lat]);
    return boundsOfCoords(coords);
  }, [polygons, points]);

  const focusSite = focus ? sitesById.get(focus) : undefined;
  const setBand = (m: number, on: boolean) => {
    const next = on ? hiddenBands.filter((x) => x !== m) : [...new Set([...hiddenBands, m])];
    patch({ hide: next.length ? next.join(',') : null });
  };
  const filtered = siteFilter.length > 0 || hiddenBands.length > 0 || !showHeat;

  const legendGroups: { title?: string; items: LegendItem[] }[] = [];
  if (visibleBands.length) {
    legendGroups.push({
      title: t('netops.cov.legendBands'),
      items: visibleBands.map((m) => ({
        label: m === Math.max(...BANDS) ? t('netops.cov.bandDashed', { min: m }) : t('netops.cov.band', { min: m }),
        color: withAlpha(BAND_SWATCH, Math.min(1, isochroneOpacity(m, BANDS) * 2.4)),
        shape: 'square' as const,
      })),
    });
  }
  if (showHeat && heat.max > 0) {
    // Precision follows the scale: whole numbers for order counts, decimals for small weights.
    const digits = heat.max >= 20 ? 0 : heat.max >= 2 ? 1 : 2;
    legendGroups.push({
      title: t('netops.cov.legendDemand'),
      items: heat.bins.map((b) => ({
        label: t('netops.cov.weightRange', { from: f.number(b.from, digits), to: f.number(b.to, digits) }),
        color: b.color,
        shape: 'square' as const,
      })),
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-3 border-b border-slate-200 bg-white px-4 py-3">
        <PageHeader
          title={t('nav.coverage')}
          subtitle={t('netops.cov.subtitle')}
          actions={
            data ? (
              <Badge tone={data.source === 'valhalla' ? 'success' : 'warning'} title={tOr(`netops.cov.sourceHint.${data.source}`, data.source)}>
                {tOr(`netops.cov.source.${data.source}`, data.source)}
              </Badge>
            ) : undefined
          }
        />
        <Toolbar className="items-center">
          <MultiSelect
            className="w-72"
            label={t('netops.cov.sitesFilter')}
            options={darkStores.map((s) => ({ value: s.id, label: `${s.code} · ${s.name}`, color: colorOf(s.id) }))}
            value={siteFilter}
            onChange={(v) => {
              const keepFocus = !focus || v.length === 0 || v.includes(focus);
              patch({ sites: v.length ? v.join(',') : null, focus: keepFocus ? focus : null });
            }}
            allLabel={t('netops.cov.allDarkStores')}
            clearLabel={t('common.clearSelection')}
          />
          <fieldset className="flex items-center gap-3">
            <legend className="sr-only">{t('netops.cov.bandsLabel')}</legend>
            {BANDS.map((m) => (
              <Checkbox key={m} checked={visibleBands.includes(m)} onChange={(e) => setBand(m, e.target.checked)} label={t('netops.cov.band', { min: m })} />
            ))}
          </fieldset>
          <Checkbox checked={showHeat} onChange={(e) => patch({ heat: e.target.checked ? null : '0' })} label={t('netops.cov.showHeat')} />
          {filtered && (
            <Button variant="ghost" size="sm" icon={<RotateCcwIcon className="size-3.5" aria-hidden />} onClick={() => patch({ sites: null, hide: null, heat: null, focus: null })}>
              {t('common.reset')}
            </Button>
          )}
        </Toolbar>
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section aria-label={t('common.map')} className="relative min-h-[420px] flex-1">
          <BaseMap ariaLabel={t('netops.cov.mapAria')}>
            {/* Re-enabled heatmap goes back under the isochrones (beforeId), not on top of them. */}
            {showHeat && <H3Layer idPrefix="cov-demand" cells={heatCells} beforeId="cov-iso-fill" />}
            <PolygonsLayer idPrefix="cov-iso" polygons={polygons} onPolygonClick={(id) => patch({ focus: id.split('|')[0] })} />
            <PointsLayer idPrefix="cov-sites" points={points} selectedId={focus} onPointClick={(id) => patch({ focus: id === focus ? null : id })} />
            <FitBounds bounds={bounds} fitKey={`cov-${siteFilter.join(',')}-${data ? data.sites.length : 'x'}`} />
            <FlyTo target={focusSite?.location} zoom={12.5} />
          </BaseMap>
          {coverage.isFetching && data && (
            <MapOverlay position="top-left">
              <span className="rounded-md border border-slate-200 bg-white/95 px-2 py-1 text-xs text-slate-600 shadow-sm">{t('netops.cov.updating')}</span>
            </MapOverlay>
          )}
          {legendGroups.length > 0 && (
            <MapOverlay position="bottom-right">
              <MapLegend groups={legendGroups} className="max-w-60" />
            </MapOverlay>
          )}
        </section>

        <aside
          aria-label={t('netops.cov.panelLabel')}
          className="scrollbar-thin flex max-h-[50vh] flex-col gap-4 overflow-y-auto border-t border-slate-200 bg-white p-4 lg:max-h-none lg:w-[380px] lg:border-t-0 lg:border-l"
        >
          {coverage.isPending ? (
            <SkeletonBlock lines={6} />
          ) : coverage.isError && !data ? (
            <ErrorState error={coverage.error} onRetry={() => void coverage.refetch()} compact />
          ) : !data || data.sites.length === 0 ? (
            <EmptyState compact title={t('netops.cov.empty')} description={t('netops.cov.emptyHint')} />
          ) : (
            <>
              <section className="flex flex-col gap-2" aria-labelledby="cov-reach">
                <h2 id="cov-reach" className="text-sm font-semibold text-slate-900">
                  {t('netops.cov.reachTitle')}
                </h2>
                {shares ? (
                  <div className="grid grid-cols-3 gap-2">
                    {BANDS.map((m) => (
                      <KpiCard key={m} label={t('netops.cov.withinBand', { min: m })} value={shares.union.has(m) ? f.percent(shares.union.get(m), 0) : EMPTY} />
                    ))}
                  </div>
                ) : (
                  <Notice tone="neutral">{t('netops.cov.noDemand')}</Notice>
                )}
                {shares && (
                  <p className="text-xs text-slate-500">
                    {t('netops.cov.reachHint', { cells: f.number(data.demand.length), weight: f.number(shares.totalWeight, 1) })}
                  </p>
                )}
              </section>

              <section className="flex flex-col gap-2" aria-labelledby="cov-sites">
                <div className="flex items-center justify-between gap-2">
                  <h2 id="cov-sites" className="text-sm font-semibold text-slate-900">
                    {t('netops.cov.sitesTitle', { count: data.sites.length })}
                  </h2>
                  {focus && (
                    <Button size="xs" variant="ghost" onClick={() => patch({ focus: null })}>
                      {t('netops.cov.showAll')}
                    </Button>
                  )}
                </div>
                <ul className="flex flex-col gap-1">
                  {[...data.sites]
                    .sort((a, b) => a.site_code.localeCompare(b.site_code))
                    .map((s) => (
                      <li key={s.site_id}>
                        <SiteRow
                          site={sitesById.get(s.site_id)}
                          code={s.site_code}
                          color={colorOf(s.site_id)}
                          bands={BANDS.filter((m) => s.isochrones.some((i) => i.minutes === m))}
                          share={(m) => shares?.bySite.get(s.site_id)?.get(m)}
                          active={focus === s.site_id}
                          onClick={() => patch({ focus: focus === s.site_id ? null : s.site_id })}
                        />
                      </li>
                    ))}
                </ul>
                <p className="text-xs text-slate-500">{t('netops.cov.shareNote')}</p>
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}

function SiteRow({
  site,
  code,
  color,
  bands,
  share,
  active,
  onClick,
}: {
  site: Site | undefined;
  code: string;
  color: string;
  bands: number[];
  share: (minutes: number) => number | undefined;
  active: boolean;
  onClick: () => void;
}) {
  const { t } = useI18n();
  const f = useFormat();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors',
        active ? 'border-blue-600 bg-blue-50/60' : 'border-slate-200 hover:bg-slate-50',
      )}
    >
      <span className="flex items-center gap-2">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        <span className="text-sm font-medium text-slate-900">{code}</span>
        {site && <span className="truncate text-xs text-slate-500">{site.name}</span>}
      </span>
      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
        {bands.length === 0 ? (
          <span>{t('netops.cov.noIsochrones')}</span>
        ) : (
          bands.map((m) => {
            const v = share(m);
            return (
              <span key={m} className="num">
                {t('netops.cov.siteShare', { min: m, pct: v === undefined ? EMPTY : f.percent(v, 0) })}
              </span>
            );
          })
        )}
      </span>
    </button>
  );
}
