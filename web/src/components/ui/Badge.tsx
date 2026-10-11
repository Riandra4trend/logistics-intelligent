import type { ReactNode } from 'react';
import { cn } from './cn';
import { riskColor, riskLevel, withAlpha } from '@/lib/status';
import { EMPTY, formatPercent, type AppLocale } from '@/lib/format';

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'violet' | 'accent';

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  info: 'bg-sky-50 text-sky-800 ring-sky-200',
  success: 'bg-green-50 text-green-800 ring-green-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-red-800 ring-red-200',
  violet: 'bg-violet-50 text-violet-800 ring-violet-200',
  accent: 'bg-blue-50 text-blue-800 ring-blue-200',
};

export function Badge({
  tone = 'neutral',
  children,
  className,
  title,
  icon,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  className?: string;
  title?: string;
  icon?: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        'inline-flex h-5 max-w-full items-center gap-1 rounded px-1.5 text-2xs font-medium whitespace-nowrap ring-1 ring-inset',
        tones[tone],
        className,
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}

/**
 * Status chip using the exact hex colour from src/lib/status.ts (same colour as on the map):
 * coloured dot + label on a lightly tinted background.
 */
export function StatusBadge({ color, label, className, title }: { color: string; label: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={cn('inline-flex h-5 max-w-full items-center gap-1.5 rounded px-1.5 text-2xs font-medium whitespace-nowrap text-slate-800', className)}
      style={{ backgroundColor: withAlpha(color, 0.12), boxShadow: `inset 0 0 0 1px ${withAlpha(color, 0.35)}` }}
    >
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      <span className="truncate">{label}</span>
    </span>
  );
}

/** Dot only (legends, dense tables). */
export function StatusDot({ color, className, ring }: { color: string; className?: string; ring?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2.5 shrink-0 rounded-full', className)}
      style={{ backgroundColor: color, boxShadow: ring ? `0 0 0 2px #fff, 0 0 0 4px ${ring}` : undefined }}
    />
  );
}

/** SLA-risk chip: "72%" coloured by level; EMPTY marker when there is no score. */
export function RiskBadge({ risk, locale, labels }: { risk: number | null | undefined; locale: AppLocale; labels?: { low: string; medium: string; high: string; none: string } }) {
  const level = riskLevel(risk);
  const color = riskColor(risk);
  const title = labels ? (level ? labels[level] : labels.none) : undefined;
  if (level === null) {
    return (
      <span className="text-xs text-slate-500" title={title}>
        {EMPTY}
      </span>
    );
  }
  return (
    <span
      title={title}
      className="num inline-flex h-5 items-center gap-1 rounded px-1.5 text-2xs font-semibold"
      style={{ backgroundColor: withAlpha(color, 0.14), color: level === 'medium' ? '#92400e' : color }}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />
      {formatPercent(risk, locale)}
    </span>
  );
}

/** Small coloured chip for a service type (colour comes from the SLA matrix). */
export function ServiceTypeChip({ code, name, color }: { code: string; name?: string; color?: string }) {
  const c = color ?? '#64748b';
  return (
    <span
      className="inline-flex h-5 items-center rounded px-1.5 text-2xs font-semibold whitespace-nowrap"
      style={{ backgroundColor: withAlpha(c, 0.14), color: c, boxShadow: `inset 0 0 0 1px ${withAlpha(c, 0.3)}` }}
      title={name ?? code}
    >
      {name ?? code}
    </span>
  );
}

/** "Gemini" / "Template" / "Fallback" provenance label for AI-generated text. */
export function SourceBadge({ source, label }: { source: 'gemini' | 'template' | 'fallback' | null | undefined; label: string }) {
  if (!source) return null;
  return (
    <Badge tone={source === 'gemini' ? 'violet' : 'neutral'} title={label}>
      {label}
    </Badge>
  );
}
