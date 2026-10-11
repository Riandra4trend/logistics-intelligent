import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { setApiLocale } from '@/api/client';
import {
  getI18nSnapshot,
  setLocale as setCoreLocale,
  subscribeLocale,
  translate,
  translateOr,
  type Locale,
  type TFunction,
  type TKey,
  type TParams,
} from './core';

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: TFunction;
  /** For keys assembled from server values that may be outside the known enum set. */
  tOr: (key: string, fallback: string, params?: TParams) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children, onLocaleChange }: { children: ReactNode; onLocaleChange?: (l: Locale) => void }) {
  // The snapshot also changes when the (lazily loaded) English dictionary arrives, so `t` re-renders.
  const snapshot = useSyncExternalStore(subscribeLocale, getI18nSnapshot, getI18nSnapshot);
  const locale = snapshot.split(':')[0] as Locale;

  useEffect(() => {
    setApiLocale(locale);
    document.documentElement.lang = locale;
  }, [locale]);

  const setLocale = useCallback(
    (l: Locale) => {
      setApiLocale(l);
      setCoreLocale(l);
      onLocaleChange?.(l);
    },
    [onLocaleChange],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      setLocale,
      t: (key: TKey, params?: TParams) => translate(key, params, locale),
      tOr: (key: string, fallback: string, params?: TParams) => translateOr(key, fallback, params, locale),
    }),
    // `snapshot` (not only `locale`) so components re-translate once English has loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snapshot, setLocale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}

/** Shorthand: const t = useT(); */
export function useT(): TFunction {
  return useI18n().t;
}
