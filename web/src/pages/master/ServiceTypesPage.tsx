import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { GaugeIcon, PlusIcon } from 'lucide-react';
import { useServiceTypes } from '@/api/hooks/master';
import type { ServiceType } from '@/api/types';
import { usePermissions } from '@/auth/usePermissions';
import { useI18n } from '@/i18n/I18nProvider';
import { PageContainer, PageHeader, Toolbar } from '@/components/ui/layout';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/form';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { DirtyMarker, ReadOnlyNote } from './components/forms';
import { isKnownSkill, uniqueStrings } from './components/validation';
import { ServiceTypeHistoryDrawer } from './serviceTypes/HistoryDrawer';
import { NEW_ROW, draftFrom, isDraftDirty, newDraft, type RowEdit } from './serviceTypes/model';
import { ServiceTypeRow, SlaTableHead } from './serviceTypes/ServiceTypeRow';

/**
 * LG-FR-10/11/12: the SLA matrix. Every service type is a row (cut-off, deadline rule, penalties,
 * handling constraints, priority, colour) edited inline: each row has its own Save / Cancel and
 * every save bumps the version (audited, see the history drawer).
 */
export default function ServiceTypesPage() {
  const { t } = useI18n();
  const { canEdit } = usePermissions();
  const writable = canEdit('serviceTypes');
  const q = useServiceTypes();
  const [showInactive, setShowInactive] = useState(true);
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  const [historyFor, setHistoryFor] = useState<ServiceType | null>(null);

  const list = useMemo(() => q.data ?? [], [q.data]);
  const byCode = useMemo(() => new Map(list.map((s) => [s.code, s])), [list]);
  const rows = list.filter((s) => showInactive || s.is_active || !!edits[s.code]);
  const existingCodes = useMemo(() => list.map((s) => s.code), [list]);
  const skillSuggestions = useMemo(() => uniqueStrings(list.flatMap((s) => s.required_skills)).filter((s) => !isKnownSkill(s)), [list]);
  const inactiveCount = list.filter((s) => !s.is_active).length;
  const unsaved = Object.entries(edits).filter(([code, e]) =>
    code === NEW_ROW ? !!(e.draft.code.trim() || e.draft.name_id.trim() || e.draft.name_en.trim()) : isDraftDirty(byCode.get(code), e.draft),
  ).length;

  const startEdit = (st: ServiceType) => setEdits((prev) => ({ ...prev, [st.code]: { draft: draftFrom(st), baseVersion: st.version, submitted: false } }));
  const startCreate = () =>
    setEdits((prev) => (prev[NEW_ROW] ? prev : { ...prev, [NEW_ROW]: { draft: newDraft(list.length), baseVersion: 0, submitted: false } }));
  const changeEdit = (key: string, e: RowEdit) => setEdits((prev) => ({ ...prev, [key]: e }));
  const endEdit = (key: string) =>
    setEdits((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const newEdit = edits[NEW_ROW] ?? null;

  // Closing / reloading the tab with unsaved rows asks the browser for confirmation.
  useEffect(() => {
    if (unsaved === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsaved]);

  let body: ReactNode;
  if (q.isPending) {
    body = <SkeletonBlock lines={6} className="rounded-lg border border-slate-200 bg-white p-4" />;
  } else if (q.error && !q.data) {
    body = (
      <div className="rounded-lg border border-slate-200 bg-white">
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  } else if (list.length === 0 && !newEdit) {
    body = (
      <div className="rounded-lg border border-slate-200 bg-white">
        <EmptyState
          icon={<GaugeIcon className="size-8" aria-hidden />}
          title={t('master.sla.empty')}
          description={writable ? t('master.sla.emptyHint') : undefined}
          action={
            writable ? (
              <Button size="sm" variant="primary" icon={<PlusIcon className="size-3.5" aria-hidden />} onClick={startCreate}>
                {t('master.sla.create')}
              </Button>
            ) : undefined
          }
        />
      </div>
    );
  } else {
    body = (
      <div className="relative overflow-hidden rounded-lg border border-slate-200 bg-white">
        {q.isFetching && (
          <div className="absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-blue-100" aria-hidden>
            <div className="h-full w-1/3 animate-[pulse_1s_ease-in-out_infinite] bg-blue-600" />
          </div>
        )}
        <div className="scrollbar-thin overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{t('master.sla.caption')}</caption>
            <SlaTableHead />
            <tbody>
              {newEdit && (
                <ServiceTypeRow
                  key={NEW_ROW}
                  st={null}
                  edit={newEdit}
                  writable={writable}
                  existingCodes={existingCodes}
                  skillSuggestions={skillSuggestions}
                  onStartEdit={startCreate}
                  onChange={(e) => changeEdit(NEW_ROW, e)}
                  onEndEdit={() => endEdit(NEW_ROW)}
                  onHistory={() => undefined}
                />
              )}
              {rows.map((st) => (
                <ServiceTypeRow
                  key={st.code}
                  st={st}
                  edit={edits[st.code] ?? null}
                  writable={writable}
                  existingCodes={existingCodes}
                  skillSuggestions={skillSuggestions}
                  onStartEdit={() => startEdit(st)}
                  onChange={(e) => changeEdit(st.code, e)}
                  onEndEdit={() => endEdit(st.code)}
                  onHistory={() => setHistoryFor(st)}
                />
              ))}
            </tbody>
          </table>
          {rows.length === 0 && !newEdit && <EmptyState compact title={t('common.emptyFiltered')} />}
        </div>
      </div>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title={t('nav.serviceTypes')}
        subtitle={t('master.sla.subtitle')}
        actions={
          writable ? (
            <Button variant="primary" icon={<PlusIcon className="size-4" aria-hidden />} onClick={startCreate} disabled={!!newEdit || q.isPending}>
              {t('master.sla.create')}
            </Button>
          ) : (
            <ReadOnlyNote />
          )
        }
      />
      <Toolbar className="items-center">
        <Switch
          checked={showInactive}
          onChange={setShowInactive}
          label={t('master.sla.showInactive', { count: inactiveCount })}
          size="sm"
        />
        {unsaved > 0 && <DirtyMarker label={t('master.sla.unsavedRows', { count: unsaved })} />}
        {q.data && (
          <p className="num ml-auto text-xs text-slate-500" aria-live="polite">
            {t('master.sla.count', { count: list.length })}
          </p>
        )}
      </Toolbar>
      {writable && <p className="text-xs text-slate-500">{t('master.sla.editHint')}</p>}
      {body}
      {historyFor && <ServiceTypeHistoryDrawer st={byCode.get(historyFor.code) ?? historyFor} onClose={() => setHistoryFor(null)} />}
    </PageContainer>
  );
}
