import { useMemo, useState } from 'react';
import { PlusIcon, RotateCcwIcon } from 'lucide-react';
import { useSkus } from '@/api/hooks/networkCore';
import type { Sku, TempZone } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { SearchInput, Select } from '@/components/ui/form';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { useI18n } from '@/i18n/I18nProvider';
import { useDebouncedValue } from '@/lib/hooks';
import { useFormat } from '@/lib/useFormat';
import { ActiveBadge, TempZoneBadge } from './components/badges';
import { useSkuIndex, useUrlParams } from './components/hooks';
import { TEMP_ZONES, uniqSorted } from './components/networkUtils';
import { SkuEditorDrawer } from './components/skus/SkuEditorDrawer';

type EditorState = { sku: Sku | null } | null;

/** LG-FR-80: SKU master (temperature zone, case pack, price/cost, substitutes for quick commerce). */
export default function SkusPage() {
  const { t } = useI18n();
  const f = useFormat();
  const { canEdit } = usePermissions();
  const editable = canEdit('network');
  const [params, update] = useUrlParams();
  const q = params.get('q') ?? '';
  const category = params.get('category') ?? '';
  const zone = (TEMP_ZONES as readonly string[]).includes(params.get('zone') ?? '') ? (params.get('zone') as TempZone) : '';
  const qDebounced = useDebouncedValue(q.trim(), 300);

  const list = useSkus({ q: qDebounced || undefined, category: category || undefined });
  const all = useSkuIndex();
  const categories = useMemo(() => uniqSorted(all.skus.map((s) => s.category)), [all.skus]);
  // temperature zone is filtered client-side (not a query param of GET /network/skus)
  const rows = useMemo(() => (list.data ? list.data.filter((s) => !zone || s.temp_zone === zone) : undefined), [list.data, zone]);
  const [editor, setEditor] = useState<EditorState>(null);
  const filtered = !!q || !!category || !!zone;

  const columns = useMemo<Column<Sku>[]>(
    () => [
      { key: 'code', header: t('common.code'), cell: (s) => <span className="font-medium text-slate-900">{s.code}</span>, sortValue: (s) => s.code },
      { key: 'name', header: t('common.name'), cell: (s) => <span className="line-clamp-1">{s.name}</span>, sortValue: (s) => s.name },
      { key: 'category', header: t('net.skus.category'), cell: (s) => s.category, sortValue: (s) => s.category },
      { key: 'zone', header: t('net.skus.tempZoneShort'), cell: (s) => <TempZoneBadge zone={s.temp_zone} />, sortValue: (s) => TEMP_ZONES.indexOf(s.temp_zone) },
      { key: 'weight', header: t('net.skus.unitWeightShort'), align: 'right', cell: (s) => f.weight(s.unit_weight_kg), sortValue: (s) => s.unit_weight_kg },
      { key: 'volume', header: t('net.skus.unitVolumeShort'), align: 'right', cell: (s) => f.volume(s.unit_volume_m3), sortValue: (s) => s.unit_volume_m3 },
      { key: 'pack', header: t('net.skus.casePackShort'), align: 'right', cell: (s) => f.number(s.case_pack), sortValue: (s) => s.case_pack },
      { key: 'price', header: t('net.skus.price'), align: 'right', cell: (s) => f.money(s.price), sortValue: (s) => s.price },
      { key: 'cost', header: t('net.skus.unitCost'), align: 'right', cell: (s) => f.money(s.unit_cost), sortValue: (s) => s.unit_cost },
      {
        key: 'subs',
        header: t('net.skus.substitutes'),
        cell: (s) =>
          s.substitutes.length === 0 ? (
            <span className="text-slate-500">{t('common.none')}</span>
          ) : (
            <span className="text-xs text-slate-700" title={s.substitutes.join(', ')}>
              {s.substitutes.slice(0, 2).join(', ')}
              {s.substitutes.length > 2 && <span className="text-slate-500"> {t('net.skus.moreCount', { count: s.substitutes.length - 2 })}</span>}
            </span>
          ),
        sortValue: (s) => s.substitutes.length,
      },
      { key: 'active', header: t('common.status'), cell: (s) => <ActiveBadge active={s.is_active} />, sortValue: (s) => (s.is_active ? 0 : 1) },
    ],
    [t, f],
  );

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.skus')}
        subtitle={t('net.skus.subtitle')}
        actions={
          editable && (
            <Button variant="primary" icon={<PlusIcon className="size-4" />} onClick={() => setEditor({ sku: null })}>
              {t('net.skus.newAction')}
            </Button>
          )
        }
      />
      <Toolbar>
        <SearchInput
          value={q}
          onChange={(v) => update({ q: v })}
          className="w-64"
          placeholder={t('net.skus.searchPlaceholder')}
          aria-label={t('net.skus.searchPlaceholder')}
          clearLabel={t('common.clear')}
        />
        <Select
          className="w-52"
          aria-label={t('net.skus.category')}
          value={category}
          onChange={(e) => update({ category: e.target.value })}
          placeholder={t('net.skus.allCategories')}
          options={categories.map((c) => ({ value: c, label: c }))}
        />
        <Select
          className="w-40"
          aria-label={t('net.skus.tempZone')}
          value={zone}
          onChange={(e) => update({ zone: e.target.value })}
          placeholder={t('net.skus.allZones')}
          options={TEMP_ZONES.map((z) => ({ value: z, label: t(`enum.tempZone.${z}`) }))}
        />
        {filtered && (
          <Button variant="ghost" icon={<RotateCcwIcon className="size-3.5" />} onClick={() => update({ q: null, category: null, zone: null })}>
            {t('common.reset')}
          </Button>
        )}
        {rows && <span className="ml-auto self-center text-xs text-slate-500">{t('net.skus.count', { count: rows.length })}</span>}
      </Toolbar>
      {!editable && <p className="-mt-2 text-xs text-slate-500">{t('net.common.readOnly')}</p>}

      <DataTable
        dense
        columns={columns}
        rows={rows}
        rowKey={(s) => s.id}
        isLoading={list.isPending}
        isFetching={list.isFetching}
        error={list.error}
        onRetry={() => void list.refetch()}
        onRowClick={(s) => setEditor({ sku: s })}
        caption={t('nav.skus')}
        emptyTitle={filtered ? t('common.emptyFiltered') : t('net.skus.empty')}
        emptyDescription={!filtered && editable ? t('net.skus.emptyHint') : undefined}
        initialSort={{ key: 'code', dir: 'asc' }}
        className="max-h-[calc(100vh-15rem)]"
      />

      {editor && (
        <SkuEditorDrawer sku={editor.sku} skus={all.skus} categories={categories} readOnly={!editable} onClose={() => setEditor(null)} />
      )}
    </PageContainer>
  );
}
