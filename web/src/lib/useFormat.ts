import { useMemo } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import { useOptionalDepot } from '@/context/DepotContext';
import { createFormatters, type Formatters } from './format';
import { DEFAULT_TZ } from './time';

/**
 * Formatters bound to the UI language and the selected depot's time zone.
 * Pass `tz` for entities in another zone (e.g. a network site's timezone).
 *   const f = useFormat(); f.time(stop.eta); f.money(plan.metrics.total_cost)
 */
export function useFormat(tz?: string | null): Formatters {
  const { locale } = useI18n();
  const depot = useOptionalDepot();
  const zone = tz || depot?.timezone || DEFAULT_TZ;
  return useMemo(() => createFormatters(locale, zone), [locale, zone]);
}
