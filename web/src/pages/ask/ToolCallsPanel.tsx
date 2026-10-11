// "Data used" section under an answer: every analytics tool the assistant called, with its arguments
// (pretty JSON) and its result (a table for arrays of plain objects, key/value rows for an object).
import { useId, useState, type ReactNode } from 'react';
import { ChevronRightIcon, DatabaseIcon } from 'lucide-react';
import type { AskOpsToolCall } from '@/api/payloads';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import { cellKind, compactJson, isPlainObject, isRecordArray, prettyJson, tableColumns } from './chat';

function useCellRenderer() {
  const { t, tOr } = useI18n();
  const f = useFormat();
  return (key: string, value: unknown): ReactNode => {
    switch (cellKind(key, value)) {
      case 'empty':
        return EMPTY;
      case 'ratio':
        return f.percent(value as number, 1);
      case 'money':
        return f.money(value as number);
      case 'number':
        return f.number(value as number, 2);
      case 'boolean':
        return value ? t('common.yes') : t('common.no');
      case 'text': {
        const s = value as string;
        // Failure reasons come back as contract codes (customer_absent…).
        return key === 'reason' ? tOr(`enum.failureReason.${s}`, s) : s;
      }
      case 'json':
        return <code className="text-2xs break-all text-slate-600">{compactJson(value)}</code>;
    }
  };
}

function fieldLabel(tOr: (key: string, fallback: string) => string, key: string) {
  return tOr(`ask.field.${key}`, key);
}

function ResultView({ value, caption }: { value: unknown; caption: string }) {
  const { t, tOr } = useI18n();
  const renderCell = useCellRenderer();
  const numericAlign = (v: unknown) => (typeof v === 'number' ? ('right' as const) : undefined);

  if (isRecordArray(value)) {
    const keys = tableColumns(value);
    const rows = value.map((r, i) => ({ r, i }));
    const columns: Column<(typeof rows)[number]>[] = keys.map((k) => ({
      key: k,
      header: <span title={k}>{fieldLabel(tOr, k)}</span>,
      align: numericAlign(value.find((r) => r[k] !== null && r[k] !== undefined)?.[k]),
      cell: ({ r }) => renderCell(k, r[k]),
    }));
    return <DataTable columns={columns} rows={rows} rowKey={(x) => String(x.i)} dense caption={caption} className="max-h-72" />;
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value).map(([k, v]) => ({ k, v }));
    if (entries.length === 0) return <p className="text-xs text-slate-500">{t('ask.resultEmpty')}</p>;
    const columns: Column<(typeof entries)[number]>[] = [
      { key: 'k', header: t('ask.resultKey'), cell: ({ k }) => <span title={k}>{fieldLabel(tOr, k)}</span> },
      { key: 'v', header: t('ask.resultValue'), align: 'right', cell: ({ k, v }) => renderCell(k, v) },
    ];
    return <DataTable columns={columns} rows={entries} rowKey={(x) => x.k} dense caption={caption} className="max-h-72" />;
  }
  if (value === null || value === undefined || (Array.isArray(value) && value.length === 0)) {
    return <p className="text-xs text-slate-500">{t('ask.resultEmpty')}</p>;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return <p className="text-sm text-slate-800">{renderCell('', value)}</p>;
  }
  const json = prettyJson(value);
  return json ? <JsonBlock text={json} /> : <p className="text-xs text-slate-500">{EMPTY}</p>;
}

/** Arguments worth showing: anything but null / undefined / an empty object. */
function hasArgs(args: unknown): boolean {
  if (args === null || args === undefined) return false;
  return !(isPlainObject(args) && Object.keys(args).length === 0);
}

function JsonBlock({ text }: { text: string }) {
  return (
    <pre className="scrollbar-thin max-h-60 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-2 font-mono text-2xs leading-4 whitespace-pre text-slate-800">
      {text}
    </pre>
  );
}

function ToolCallView({ call }: { call: AskOpsToolCall }) {
  const { t, tOr } = useI18n();
  const label = tOr(`ask.tool.${call.name}`, call.name);
  const args = hasArgs(call.args) ? prettyJson(call.args) : '';
  return (
    <section className="overflow-hidden rounded-md border border-slate-200">
      <header className="flex flex-wrap items-baseline gap-x-2 border-b border-slate-200 bg-slate-50 px-2.5 py-1.5">
        <h4 className="text-xs font-semibold text-slate-800">{label}</h4>
        <code className="text-2xs text-slate-500">{call.name}</code>
      </header>
      <div className="flex flex-col gap-2 p-2.5">
        <div>
          <p className="mb-1 text-xs font-medium text-slate-600">{t('ask.args')}</p>
          {args ? <JsonBlock text={args} /> : <p className="text-xs text-slate-500">{t('ask.noArgs')}</p>}
        </div>
        <div>
          <p className="mb-1 text-xs font-medium text-slate-600">{t('ask.result')}</p>
          <ResultView value={call.result} caption={t('ask.resultCaption', { tool: label })} />
        </div>
      </div>
    </section>
  );
}

/** Collapsible list of the tool calls behind an answer (collapsed by default). */
export function ToolCallsPanel({ calls, defaultOpen = false }: { calls: AskOpsToolCall[]; defaultOpen?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(defaultOpen);
  const regionId = useId();
  if (calls.length === 0) {
    return <p className="border-t border-slate-100 px-3 py-2 text-xs text-slate-500">{t('ask.noDataUsed')}</p>;
  }
  return (
    <div className="border-t border-slate-100">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        <ChevronRightIcon className={cn('size-3.5 text-slate-500 transition-transform', open && 'rotate-90')} aria-hidden />
        <DatabaseIcon className="size-3.5 text-slate-500" aria-hidden />
        {t('ask.dataUsed', { count: calls.length })}
      </button>
      <div id={regionId} hidden={!open} className="flex flex-col gap-2 px-3 pb-3">
        {open && calls.map((c, i) => <ToolCallView key={`${c.name}-${i}`} call={c} />)}
      </div>
    </div>
  );
}
