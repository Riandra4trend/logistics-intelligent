// Network-design scenario builder (LG-FR-111): pick existing sites to close or merge, add new
// candidate sites (map click in "add" mode or typed coordinates), set the reach in minutes and
// whether the optimizer may decide which new sites to open → POST /network/scenarios.
import { useMemo, useState, type FormEvent } from 'react';
import { MapPinPlusIcon, MousePointerClickIcon, PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { isApiRequestError } from '@/api/client';
import { useCreateScenario } from '@/api/hooks/networkPlanning';
import type { ID, LatLng, NetworkScenario, Site } from '@/api/types';
import { Button, IconButton } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Checkbox, Field, Input, Segmented, Select } from '@/components/ui/form';
import { Card } from '@/components/ui/layout';
import { Notice } from '@/components/ui/misc';
import { toast } from '@/components/ui/toast';
import {
  BaseMap,
  FitBounds,
  MapLegend,
  MapOverlay,
  PointsLayer,
  RoutesLayer,
  type MapPoint,
  type RouteLine,
} from '@/components/map';
import { useI18n } from '@/i18n/I18nProvider';
import { boundsOfPoints, isValidLatLng } from '@/lib/geo';
import { useFormat } from '@/lib/useFormat';
import { SCENARIO_SITE_COLORS } from '../colors';
import type { SiteIndex } from '../sites';
import {
  DEFAULT_REACH,
  REACH_MAX,
  REACH_MIN,
  SCENARIO_KINDS,
  actionOf,
  draftPoint,
  emptyDraft,
  setAction,
  toCreateBody,
  validateDraft,
  type ErrorCode,
  type NewSiteDraft,
  type ScenarioDraft,
  type ScenarioKind,
  type SiteAction,
} from './scenarioModel';

let newSiteSeq = 1;

const actionValue = (a: SiteAction) => (a.kind === 'merge' ? `merge:${a.into}` : a.kind);
function parseAction(v: string): SiteAction {
  if (v === 'close') return { kind: 'close' };
  if (v.startsWith('merge:')) return { kind: 'merge', into: v.slice('merge:'.length) };
  return { kind: 'keep' };
}

function actionColor(a: SiteAction) {
  return a.kind === 'close' ? SCENARIO_SITE_COLORS.closed : a.kind === 'merge' ? SCENARIO_SITE_COLORS.merged : SCENARIO_SITE_COLORS.open;
}

export function ScenarioBuilder({
  index,
  onCreated,
  onCancel,
}: {
  index: SiteIndex;
  onCreated: (s: NetworkScenario) => void;
  onCancel: () => void;
}) {
  const { t, tOr } = useI18n();
  const f = useFormat();
  const create = useCreateScenario();
  const [draft, setDraft] = useState<ScenarioDraft>(() => emptyDraft());
  const [mode, setMode] = useState<'select' | 'add'>('select');
  const [touched, setTouched] = useState(false);
  const validation = validateDraft(draft);
  const server = isApiRequestError(create.error) ? create.error.fieldErrors : {};

  const existing = useMemo(
    () => index.list.filter((s) => s.kind === draft.siteKind && s.is_active).sort((a, b) => a.code.localeCompare(b.code)),
    [index.list, draft.siteKind],
  );
  const byId = useMemo(() => new Map(existing.map((s) => [s.id, s])), [existing]);

  const msg = (code: ErrorCode | undefined): string | null => {
    switch (code) {
      case 'required':
        return t('common.required');
      case 'tooLong':
        return t('netops.sc.tooLong');
      case 'reachRange':
        return t('netops.sc.reachRange', { min: REACH_MIN, max: REACH_MAX });
      case 'noChanges':
        return t('netops.sc.noChanges');
      case 'location':
        return t('netops.sc.invalidLocation');
      case 'nonNegative':
        return t('netops.sc.nonNegative');
      case 'integer':
        return t('netops.sc.wholeNumber');
      default:
        return null;
    }
  };
  const shown = (code: ErrorCode | undefined) => (touched ? msg(code) : null);

  const update = (patch: Partial<ScenarioDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setKind = (kind: ScenarioKind) =>
    setDraft((d) => ({
      ...d,
      siteKind: kind,
      // Close / merge choices refer to sites of the previous kind.
      actions: {},
      reach: d.reach === String(DEFAULT_REACH[d.siteKind]) ? String(DEFAULT_REACH[kind]) : d.reach,
    }));
  const addSite = (p: LatLng | null) => {
    const n = draft.newSites.length + 1;
    const prefix = draft.siteKind === 'dc' ? 'DC' : 'DS';
    const site: NewSiteDraft = {
      key: newSiteSeq++,
      name: t('netops.sc.newSiteDefaultName', { prefix, n }),
      lat: p ? p.lat.toFixed(6) : '',
      lng: p ? p.lng.toFixed(6) : '',
      capacity: '',
      fixedCost: '',
    };
    setDraft((d) => ({ ...d, newSites: [...d.newSites, site] }));
  };
  const patchSite = (key: number, patch: Partial<NewSiteDraft>) =>
    setDraft((d) => ({ ...d, newSites: d.newSites.map((s) => (s.key === key ? { ...s, ...patch } : s)) }));
  const removeSite = (key: number) => setDraft((d) => ({ ...d, newSites: d.newSites.filter((s) => s.key !== key) }));
  const toggleClose = (id: ID) => {
    if (!byId.has(id)) return;
    setDraft((d) => setAction(d, id, actionOf(d, id).kind === 'keep' ? { kind: 'close' } : { kind: 'keep' }));
  };

  const counts = useMemo(() => {
    let closed = 0;
    let merged = 0;
    for (const a of Object.values(draft.actions)) {
      if (a.kind === 'close') closed += 1;
      else if (a.kind === 'merge') merged += 1;
    }
    return { closed, merged, added: draft.newSites.length };
  }, [draft]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!validation.ok) return;
    create.mutate(toCreateBody(draft), {
      onSuccess: (s) => {
        toast.success(t('netops.sc.createdToast', { name: s.name }));
        onCreated(s);
      },
    });
  };

  const siteColumns: Column<Site>[] = [
    {
      key: 'site',
      header: t('netops.sc.site'),
      cell: (s) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium text-slate-900">{s.code}</span>
          <span className="truncate text-xs text-slate-500">{s.name}</span>
        </span>
      ),
    },
    {
      key: 'action',
      header: t('netops.sc.siteAction'),
      cell: (s) => {
        const a = actionOf(draft, s.id);
        const targets = existing.filter((o) => o.id !== s.id && actionOf(draft, o.id).kind === 'keep');
        return (
          <Select
            size="sm"
            className="w-48"
            value={actionValue(a)}
            disabled={create.isPending}
            aria-label={t('netops.sc.siteActionAria', { site: s.code })}
            onChange={(e) => setDraft((d) => setAction(d, s.id, parseAction(e.target.value)))}
            options={[
              { value: 'keep', label: t('netops.sc.actionKeep') },
              { value: 'close', label: t('netops.sc.actionClose') },
              ...targets.map((o) => ({ value: `merge:${o.id}`, label: t('netops.sc.actionMerge', { site: o.code }) })),
            ]}
          />
        );
      },
    },
  ];

  const nameError = shown(validation.errors.name) ?? server.name ?? null;
  const reachError = shown(validation.errors.reach) ?? server['params.reach_minutes'] ?? null;

  return (
    <Card
      title={t('netops.sc.builderTitle')}
      subtitle={t('netops.sc.builderSubtitle')}
      actions={
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={create.isPending}>
          {t('common.cancel')}
        </Button>
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_160px]">
          <Field label={t('netops.sc.name')} required error={nameError}>
            <Input value={draft.name} maxLength={200} disabled={create.isPending} onChange={(e) => update({ name: e.target.value })} placeholder={t('netops.sc.namePlaceholder')} />
          </Field>
          <div className="flex flex-col gap-1">
            <span className="text-xs font-medium text-slate-700" aria-hidden>
              {t('netops.sc.siteKind')}
            </span>
            <Segmented
              label={t('netops.sc.siteKind')}
              value={draft.siteKind}
              onChange={setKind}
              options={SCENARIO_KINDS.map((k) => ({ value: k, label: tOr(`enum.siteKind.${k}`, k) }))}
            />
          </div>
          <Field label={t('netops.sc.reachMinutes')} required error={reachError} hint={t('netops.sc.reachHint')}>
            <Input
              type="number"
              inputMode="numeric"
              min={REACH_MIN}
              max={REACH_MAX}
              step={1}
              value={draft.reach}
              disabled={create.isPending}
              onChange={(e) => update({ reach: e.target.value })}
              className="text-right"
            />
          </Field>
        </div>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented
                label={t('netops.sc.mapMode')}
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'select', label: (<><MousePointerClickIcon className="size-3.5" aria-hidden />{t('netops.sc.modeSelect')}</>) },
                  { value: 'add', label: (<><MapPinPlusIcon className="size-3.5" aria-hidden />{t('netops.sc.modeAdd')}</>) },
                ]}
              />
              <span className="text-xs text-slate-500">{mode === 'add' ? t('netops.sc.modeAddHint') : t('netops.sc.modeSelectHint')}</span>
            </div>
            <BuilderMap draft={draft} existing={existing} byId={byId} mode={mode} onToggle={toggleClose} onAdd={(p) => addSite(p)} />
          </div>
          <section className="flex min-w-0 flex-col gap-2" aria-labelledby="sc-builder-sites">
            <h3 id="sc-builder-sites" className="text-sm font-semibold text-slate-900">
              {t('netops.sc.existingSites', { kind: tOr(`enum.siteKind.${draft.siteKind}`, draft.siteKind) })}
            </h3>
            <DataTable
              columns={siteColumns}
              rows={index.isPending ? undefined : existing}
              rowKey={(s) => s.id}
              isLoading={index.isPending}
              dense
              stickyHeader={false}
              caption={t('netops.sc.existingSites', { kind: tOr(`enum.siteKind.${draft.siteKind}`, draft.siteKind) })}
              className="max-h-[440px]"
              emptyTitle={t('netops.sc.noExistingSites')}
            />
          </section>
        </div>

        <section className="flex flex-col gap-2" aria-labelledby="sc-builder-new">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="sc-builder-new" className="text-sm font-semibold text-slate-900">
              {t('netops.sc.newSites')}
            </h3>
            <Button size="sm" icon={<PlusIcon className="size-3.5" aria-hidden />} disabled={create.isPending} onClick={() => addSite(null)}>
              {t('netops.sc.addSiteByCoords')}
            </Button>
          </div>
          {draft.newSites.length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-300 px-3 py-3 text-sm text-slate-500">{t('netops.sc.noNewSites')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {draft.newSites.map((s, i) => {
                const e = touched ? validation.sites[s.key] : undefined;
                const se = (field: string) => server[`params.open_sites.${i}.${field}`];
                return (
                  <li key={s.key} className="rounded-md border border-slate-200 p-3">
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-start">
                      <Field label={t('netops.sc.newSiteName')} required error={msg(e?.name) ?? se('name') ?? null}>
                        <Input size="sm" value={s.name} maxLength={120} disabled={create.isPending} onChange={(ev) => patchSite(s.key, { name: ev.target.value })} />
                      </Field>
                      <Field label={t('common.lat')} required error={msg(e?.location) ?? se('location') ?? null}>
                        <Input size="sm" inputMode="decimal" value={s.lat} disabled={create.isPending} onChange={(ev) => patchSite(s.key, { lat: ev.target.value })} placeholder="-6.9175" />
                      </Field>
                      <Field label={t('common.lng')} required>
                        <Input size="sm" inputMode="decimal" value={s.lng} disabled={create.isPending} onChange={(ev) => patchSite(s.key, { lng: ev.target.value })} placeholder="107.6191" />
                      </Field>
                      <Field label={t('netops.sc.capacity')} optionalLabel={t('common.optional')} error={msg(e?.capacity) ?? se('capacity') ?? null}>
                        <Input size="sm" type="number" min={0} inputMode="decimal" value={s.capacity} disabled={create.isPending} onChange={(ev) => patchSite(s.key, { capacity: ev.target.value })} className="text-right" />
                      </Field>
                      <Field label={t('netops.sc.fixedCost')} optionalLabel={t('common.optional')} error={msg(e?.fixedCost) ?? se('fixed_cost_per_day') ?? null}>
                        <Input size="sm" type="number" min={0} step={1000} inputMode="numeric" value={s.fixedCost} disabled={create.isPending} onChange={(ev) => patchSite(s.key, { fixedCost: ev.target.value })} className="text-right" />
                      </Field>
                      <div className="flex items-end lg:h-full lg:pt-5">
                        <IconButton
                          size="sm"
                          label={t('netops.sc.removeNewSite', { name: s.name || String(i + 1) })}
                          icon={<Trash2Icon className="size-3.5" aria-hidden />}
                          disabled={create.isPending}
                          onClick={() => removeSite(s.key)}
                        />
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-slate-500">{t('netops.sc.capacityHint')}</p>
        </section>

        <Checkbox
          checked={draft.chooseNew && draft.newSites.length > 0}
          disabled={draft.newSites.length === 0 || create.isPending}
          onChange={(e) => update({ chooseNew: e.target.checked })}
          label={t('netops.sc.letOptimizerChoose')}
          description={t('netops.sc.letOptimizerChooseHint')}
        />

        {touched && validation.errors.changes && <Notice tone="warning">{msg(validation.errors.changes)}</Notice>}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <span className="text-xs text-slate-600">
            {t('netops.sc.changeSummary', { closed: f.number(counts.closed), merged: f.number(counts.merged), added: f.number(counts.added) })}
          </span>
          <Button type="submit" variant="primary" icon={<PlayIcon className="size-4" aria-hidden />} loading={create.isPending}>
            {t('netops.sc.run')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

function BuilderMap({
  draft,
  existing,
  byId,
  mode,
  onToggle,
  onAdd,
}: {
  draft: ScenarioDraft;
  existing: Site[];
  byId: Map<ID, Site>;
  mode: 'select' | 'add';
  onToggle: (id: ID) => void;
  onAdd: (p: LatLng) => void;
}) {
  const { t } = useI18n();
  const sitePoints = useMemo<MapPoint[]>(
    () => existing.map((s) => ({ id: s.id, location: s.location, color: actionColor(actionOf(draft, s.id)), label: s.code, emphasis: true })),
    [existing, draft],
  );
  const newPoints = useMemo<MapPoint[]>(
    () =>
      draft.newSites.flatMap((s) => {
        const p = draftPoint(s);
        return p ? [{ id: `new-${s.key}`, location: p, color: SCENARIO_SITE_COLORS.new, label: s.name, radius: 8 }] : [];
      }),
    [draft.newSites],
  );
  const mergeLines = useMemo<RouteLine[]>(() => {
    const out: RouteLine[] = [];
    for (const [id, a] of Object.entries(draft.actions)) {
      if (a.kind !== 'merge') continue;
      const from = byId.get(id);
      const into = byId.get(a.into);
      if (from && into && isValidLatLng(from.location) && isValidLatLng(into.location)) {
        out.push({ id, color: SCENARIO_SITE_COLORS.merged, geometry: null, points: [from.location, into.location], dashed: true });
      }
    }
    return out;
  }, [draft.actions, byId]);
  const bounds = useMemo(() => boundsOfPoints(existing.map((s) => s.location)), [existing]);

  return (
    <div className="relative h-[440px] overflow-hidden rounded-lg border border-slate-200">
      <BaseMap onClick={mode === 'add' ? onAdd : undefined} cursor={mode === 'add' ? 'crosshair' : undefined} ariaLabel={t('netops.sc.builderMapAria')}>
        <RoutesLayer idPrefix="sc-merge" routes={mergeLines} width={3} dimOthers={false} />
        <PointsLayer idPrefix="sc-existing" points={sitePoints} onPointClick={onToggle} />
        <PointsLayer idPrefix="sc-new" points={newPoints} />
        <FitBounds bounds={bounds} fitKey={`builder-${draft.siteKind}-${existing.length}`} />
      </BaseMap>
      <MapOverlay position="bottom-right">
        <MapLegend
          groups={[
            {
              items: [
                { label: t('netops.sc.legendKeep'), color: SCENARIO_SITE_COLORS.open },
                { label: t('netops.sc.legendClose'), color: SCENARIO_SITE_COLORS.closed },
                { label: t('netops.sc.legendMerge'), color: SCENARIO_SITE_COLORS.merged },
                { label: t('netops.sc.legendNew'), color: SCENARIO_SITE_COLORS.new },
              ],
            },
          ]}
        />
      </MapOverlay>
    </div>
  );
}
