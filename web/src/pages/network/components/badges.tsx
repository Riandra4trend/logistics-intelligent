// Small display components shared by the network pages.
import type { ReactNode } from 'react';
import type { SiteKind, TempZone } from '@/api/types';
import { Badge, StatusBadge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/cn';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { FRESHNESS_COLORS } from '@/lib/status';
import { siteKindColor } from './networkUtils';

export function SiteKindBadge({ kind }: { kind: SiteKind }) {
  const { tOr } = useI18n();
  return <StatusBadge color={siteKindColor(kind)} label={tOr(`enum.siteKind.${kind}`, kind)} />;
}

const ZONE_TONE: Record<TempZone, 'neutral' | 'info' | 'accent'> = { dry: 'neutral', chilled: 'info', frozen: 'accent' };

export function TempZoneBadge({ zone }: { zone: TempZone }) {
  const { tOr } = useI18n();
  return <Badge tone={ZONE_TONE[zone] ?? 'neutral'}>{tOr(`enum.tempZone.${zone}`, zone)}</Badge>;
}

/** Inventory freshness (LG-FR-81): fresh / stale / unknown, colours from FRESHNESS_COLORS. */
export function FreshnessBadge({ stale, unknown }: { stale: boolean; unknown?: boolean }) {
  const { t } = useI18n();
  const state = unknown ? 'unknown' : stale ? 'stale' : 'fresh';
  return <StatusBadge color={FRESHNESS_COLORS[state]} label={t(`net.fresh.${state}`)} />;
}

export function ActiveBadge({ active }: { active: boolean }) {
  const { t } = useI18n();
  return <Badge tone={active ? 'success' : 'neutral'}>{active ? t('common.active') : t('common.inactive')}</Badge>;
}

/** "CODE" + muted name on the same line (tables). */
export function CodeName({ code, name, className }: { code: string | null | undefined; name?: string | null; className?: string }) {
  if (!code) return <span className="text-slate-500">{EMPTY}</span>;
  return (
    <span className={cn('inline-flex min-w-0 items-baseline gap-1.5', className)}>
      <span className="font-medium whitespace-nowrap text-slate-900">{code}</span>
      {name && <span className="truncate text-xs text-slate-500">{name}</span>}
    </span>
  );
}

/** Numeric value with a unit suffix, or EMPTY. */
export function WithUnit({ value, unit }: { value: string; unit: ReactNode }) {
  if (value === EMPTY) return <span className="text-slate-500">{EMPTY}</span>;
  return (
    <span className="whitespace-nowrap">
      {value} <span className="text-xs text-slate-500">{unit}</span>
    </span>
  );
}
