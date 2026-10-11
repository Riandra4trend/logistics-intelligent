// Row/column errors of a CSV import, filterable by column, paginated client-side.
import { useMemo, useState } from 'react';
import type { ImportResult } from '@/api/types';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Select } from '@/components/ui/form';
import { useI18n } from '@/i18n/I18nProvider';
import { useFormat } from '@/lib/useFormat';
import { EMPTY } from '@/lib/format';

type ImportError = ImportResult['errors'][number];
interface Row extends ImportError {
  idx: number;
}

/** Filter value for errors that concern the whole row (column = null). */
const ROW_LEVEL = '__row__';
const PAGE_SIZE = 50;

export function ImportErrorsTable({ errors }: { errors: ImportResult['errors'] }) {
  const { t } = useI18n();
  const f = useFormat();
  const [column, setColumn] = useState('');
  const [page, setPage] = useState(1);

  const columnOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of errors) {
      const key = e.column ?? ROW_LEVEL;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort(([a], [b]) => (a === ROW_LEVEL ? -1 : b === ROW_LEVEL ? 1 : a.localeCompare(b)))
      .map(([key, count]) => ({
        value: key,
        label: `${key === ROW_LEVEL ? t('orders.import.rowLevel') : key} (${f.number(count)})`,
      }));
  }, [errors, t, f]);

  const rows = useMemo<Row[]>(() => {
    const list = errors
      .map((e, idx) => ({ ...e, idx }))
      .filter((e) => !column || (e.column ?? ROW_LEVEL) === column);
    return list.sort((a, b) => a.row - b.row || a.idx - b.idx);
  }, [errors, column]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const columns: Column<Row>[] = [
    { key: 'row', header: t('orders.import.col.row'), align: 'right', className: 'w-20', cell: (e) => f.number(e.row) },
    {
      key: 'column',
      header: t('orders.import.col.column'),
      className: 'w-44',
      cell: (e) => (e.column ? <span className="font-mono text-xs">{e.column}</span> : <span className="text-slate-500">{EMPTY}</span>),
    },
    { key: 'message', header: t('orders.import.col.message'), cell: (e) => <span className="break-words">{e.message}</span> },
  ];

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <span>{t('orders.import.filterColumn')}</span>
          <span className="block w-56">
            <Select
              size="sm"
              value={column}
              onChange={(e) => {
                setColumn(e.target.value);
                setPage(1);
              }}
              placeholder={t('orders.import.allColumns')}
              options={columnOptions}
            />
          </span>
        </label>
      </div>
      <DataTable
        dense
        stickyHeader={false}
        columns={columns}
        rows={visible}
        rowKey={(e) => String(e.idx)}
        caption={t('orders.import.errorsTitle')}
        emptyTitle={t('orders.import.errorsNone')}
        pagination={rows.length > PAGE_SIZE ? { page: current, pageSize: PAGE_SIZE, total: rows.length, onPageChange: setPage } : undefined}
      />
    </div>
  );
}
