// /cs: customer service (LG-FR-43/44, CS persona). One search box → GET /orders/lookup (tracking code,
// exact order number or customer phone; max 20) → a card per order with the live ETA window, status,
// stops before the customer, driver progress, copy tracking link and "send ETA update".
// The committed search lives in the URL (?q=) so a lookup can be reloaded or shared with a colleague.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { HashIcon, LoaderCircleIcon, PhoneIcon, RefreshCwIcon, SearchIcon, SearchXIcon, TicketIcon, XIcon } from 'lucide-react';
import { useOrderLookup } from '@/api/hooks/orders';
import { PageContainer, PageHeader } from '@/components/ui/layout';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/misc';
import { EmptyState, ErrorState, SkeletonBlock } from '@/components/ui/states';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { useDebouncedValue, useSearchParamState } from '@/lib/hooks';
import { CsOrderCard } from './CsOrderCard';

const MIN_CHARS = 3;
/** GET /orders/lookup returns at most 20 orders. */
const LOOKUP_LIMIT = 20;

function SearchHints() {
  const { t } = useI18n();
  const hints = [
    { icon: <TicketIcon className="size-4" aria-hidden />, title: t('cs.hint.trackingTitle'), body: t('cs.hint.tracking') },
    { icon: <HashIcon className="size-4" aria-hidden />, title: t('cs.hint.refTitle'), body: t('cs.hint.ref') },
    { icon: <PhoneIcon className="size-4" aria-hidden />, title: t('cs.hint.phoneTitle'), body: t('cs.hint.phone') },
  ];
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {hints.map((h) => (
        <li key={h.title} className="flex gap-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
          <span className="mt-0.5 shrink-0 text-slate-400">{h.icon}</span>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-900">{h.title}</span>
            <span className="block text-xs text-slate-600">{h.body}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function CsPage() {
  const { t } = useI18n();
  const f = useFormat();
  const inputId = useId();
  const hintId = useId();
  const [q, setQ] = useSearchParamState<string>('q', '');
  const [text, setText] = useState(q);
  const [submittedShort, setSubmittedShort] = useState(false);
  const debounced = useDebouncedValue(text.trim(), 400);
  const lookup = useOrderLookup(q);

  // Typing searches after a short pause; fewer than 3 characters clears the results.
  useEffect(() => {
    const next = debounced.length >= MIN_CHARS ? debounced : '';
    if (next !== q) setQ(next);
    // Only react to typing: the URL stays the source of truth otherwise.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const v = text.trim();
    if (v.length < MIN_CHARS) {
      setSubmittedShort(true);
      return;
    }
    setSubmittedShort(false);
    if (v !== q) setQ(v);
    else void lookup.refetch();
  };

  const clear = () => {
    setText('');
    setSubmittedShort(false);
    setQ('');
  };

  const typed = text.trim();
  const tooShort = typed.length > 0 && typed.length < MIN_CHARS;
  const results = lookup.data;
  const searching = !!q && lookup.isFetching;

  let body;
  if (!q) {
    body = (
      <div className="flex flex-col gap-4">
        <EmptyState icon={<SearchIcon className="size-8" aria-hidden />} title={t('cs.hint.title')} description={t('cs.hint.body')} />
        <SearchHints />
      </div>
    );
  } else if (lookup.isPending) {
    body = (
      <div className="grid gap-3 lg:grid-cols-2" aria-busy="true">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-lg border border-slate-200 bg-white p-4">
            <SkeletonBlock lines={5} />
          </div>
        ))}
      </div>
    );
  } else if (lookup.isError && !results) {
    body = (
      <div className="rounded-lg border border-slate-200 bg-white">
        <ErrorState error={lookup.error} onRetry={() => void lookup.refetch()} />
      </div>
    );
  } else if (!results || results.length === 0) {
    body = (
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-slate-200 bg-white">
          <EmptyState icon={<SearchXIcon className="size-8" aria-hidden />} title={t('cs.noResults', { q })} description={t('cs.noResultsHint')} />
        </div>
        <SearchHints />
      </div>
    );
  } else {
    body = (
      <section className="flex flex-col gap-3" aria-label={t('cs.resultsLabel')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-slate-700" role="status">
            {results.length === 1 ? t('cs.resultCountOne') : t('cs.resultCount', { count: f.number(results.length) })}
            <span className="text-slate-500"> · {t('cs.autoRefresh')}</span>
          </p>
          <Button size="sm" variant="ghost" icon={<RefreshCwIcon className="size-3.5" aria-hidden />} onClick={() => void lookup.refetch()} disabled={lookup.isFetching}>
            {t('common.refresh')}
          </Button>
        </div>
        {lookup.isError && (
          <Notice tone="warning" title={t('cs.refreshFailed')} />
        )}
        {results.length >= LOOKUP_LIMIT && <Notice tone="info">{t('cs.resultLimit', { count: LOOKUP_LIMIT })}</Notice>}
        <div className="grid items-start gap-3 lg:grid-cols-2">
          {results.map((o) => (
            <CsOrderCard key={o.id} order={o} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <PageContainer>
      <PageHeader title={t('cs.title')} subtitle={t('cs.subtitle')} />
      <form role="search" onSubmit={submit} className="flex flex-col gap-1.5" aria-label={t('cs.searchLabel')}>
        <label htmlFor={inputId} className="text-sm font-medium text-slate-800">
          {t('cs.searchLabel')}
        </label>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              id={inputId}
              type="search"
              inputMode="search"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setSubmittedShort(false);
              }}
              placeholder={t('cs.searchPlaceholder')}
              aria-describedby={hintId}
              aria-invalid={submittedShort && tooShort ? true : undefined}
              className={cn(
                'block h-12 w-full rounded-md border bg-white pr-11 pl-11 text-base text-slate-900 shadow-xs placeholder:text-slate-500',
                'focus:border-blue-600 focus:ring-2 focus:ring-blue-600/30 focus:outline-none',
                submittedShort && tooShort ? 'border-red-500' : 'border-slate-300',
              )}
            />
            {text && (
              <button
                type="button"
                onClick={clear}
                aria-label={t('common.clear')}
                title={t('common.clear')}
                className="absolute top-1/2 right-2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <XIcon className="size-4" aria-hidden />
              </button>
            )}
          </div>
          {/* Same look as <Button variant="primary">, sized to the big search field. */}
          <button
            type="submit"
            aria-busy={searching || undefined}
            className="inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-md bg-blue-700 px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-800 active:bg-blue-900"
          >
            {searching ? <LoaderCircleIcon className="size-4 animate-spin" aria-hidden /> : <SearchIcon className="size-4" aria-hidden />}
            {t('cs.searchButton')}
          </button>
        </div>
        <p id={hintId} className={cn('text-xs', submittedShort && tooShort ? 'text-red-700' : 'text-slate-500')} role={submittedShort && tooShort ? 'alert' : undefined}>
          {tooShort ? t('cs.minChars', { min: MIN_CHARS }) : t('cs.searchHint')}
        </p>
      </form>
      {body}
    </PageContainer>
  );
}
