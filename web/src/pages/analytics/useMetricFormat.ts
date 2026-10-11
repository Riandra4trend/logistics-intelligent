import { useMemo } from 'react';
import { useI18n } from '@/i18n/I18nProvider';
import { EMPTY } from '@/lib/format';
import { useFormat } from '@/lib/useFormat';
import type { MetricKind } from './weekly';

/** Value + delta formatters per metric kind (ratios compare in percentage points). */
export function useMetricFormat() {
  const { t } = useI18n();
  const f = useFormat();
  return useMemo(() => {
    const value = (kind: MetricKind, v: number | null | undefined): string => {
      if (v === null || v === undefined || Number.isNaN(v)) return EMPTY;
      switch (kind) {
        case 'count':
          return f.number(v);
        case 'ratio':
          return f.percent(v, 1);
        case 'minutes':
          return t('an.eta.minutes', { value: f.number(v, 1) });
        case 'km':
          return f.km(v);
        case 'km2':
          return f.km(v, 2);
        case 'money':
          return f.money(v);
        case 'decimal':
          return f.number(v, 2);
        case 'meters':
          return f.distance(v);
        case 'seconds':
          return f.duration(v);
        case 'hours':
          return f.duration(v * 3600);
      }
    };
    const deltaAbs =
      (kind: MetricKind) =>
      (abs: number): string => {
        switch (kind) {
          case 'count':
            return f.number(abs);
          case 'ratio':
            return t('an.weekly.points', { value: f.number(abs * 100, 1) });
          case 'minutes':
            return t('an.eta.minutes', { value: f.number(abs, 1) });
          case 'km':
            return f.km(abs);
          case 'km2':
            return f.km(abs, 2);
          case 'money':
            return f.money(abs);
          case 'decimal':
            return f.number(abs, 2);
          case 'meters':
            return f.distance(abs);
          case 'seconds':
            return f.duration(abs);
          case 'hours':
            return f.duration(abs * 3600);
        }
      };
    return { value, deltaAbs };
  }, [f, t]);
}
