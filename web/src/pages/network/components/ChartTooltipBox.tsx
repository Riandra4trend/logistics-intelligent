// Tooltip body for Recharts `content` render props (HTML, not SVG).
export interface ChartTooltipRow {
  key: string;
  label: string;
  value: string;
  color: string;
}

export function ChartTooltipBox({ title, rows }: { title: string; rows: ChartTooltipRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className="min-w-44 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-slate-900">{title}</p>
      <ul className="flex flex-col gap-0.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: r.color }} aria-hidden />
            <span className="text-slate-600">{r.label}</span>
            <span className="num ml-auto pl-3 font-medium text-slate-900">{r.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Narrows a Recharts tooltip payload entry's data row (typed `any` upstream) to our row type. */
export function tooltipRow<T>(payload: ReadonlyArray<{ payload?: unknown }> | undefined): T | null {
  const row = payload?.[0]?.payload;
  return row && typeof row === 'object' ? (row as T) : null;
}
