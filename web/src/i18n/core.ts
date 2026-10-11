// Small typed i18n core (no React). Keys are flat, dot-namespaced strings; `TKey` is the union of
// every key in the Indonesian dictionary, and the English dictionary is type-checked to have
// exactly the same keys. Interpolation: "Halo {name}" + { name: 'Budi' }.
//
// Indonesian (the default) is bundled; English is loaded on demand (its own chunk) so the entry bundle
// does not ship both dictionaries. Until English has loaded, Indonesian text is used.
import { id } from './locales/id';

export type Locale = 'id' | 'en';
export type TKey = keyof typeof id;
export type TParams = Record<string, string | number | null | undefined>;
export type TFunction = (key: TKey, params?: TParams) => string;

export const LOCALES: Locale[] = ['id', 'en'];
export const DEFAULT_LOCALE: Locale = 'id';
const STORAGE_KEY = 'lg.locale';

const dictionaries: { id: Record<TKey, string>; en?: Record<TKey, string> } = { id };
let enLoading: Promise<void> | null = null;

function readStoredLocale(): Locale | null {
  try {
    const v = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    return v === 'id' || v === 'en' ? v : null;
  } catch {
    return null;
  }
}

let current: Locale = readStoredLocale() ?? DEFAULT_LOCALE;
const listeners = new Set<() => void>();

function emit() {
  for (const l of [...listeners]) l();
}

export function getLocale(): Locale {
  return current;
}

/** Changes whenever the language or the set of loaded dictionaries changes (React subscription snapshot). */
export function getI18nSnapshot(): string {
  return `${current}:${dictionaries.en ? 'en' : ''}`;
}

export function isLocaleLoaded(locale: Locale): boolean {
  return locale === 'id' || !!dictionaries.en;
}

/** Loads a dictionary (English is a separate chunk). Resolves immediately when already loaded. */
export function loadLocale(locale: Locale): Promise<void> {
  if (isLocaleLoaded(locale)) return Promise.resolve();
  enLoading ??= import('./locales/en')
    .then((m) => {
      dictionaries.en = m.en;
      emit();
    })
    .catch(() => {
      enLoading = null; // allow a retry later; Indonesian keeps working meanwhile
    });
  return enLoading;
}

/** True when the user explicitly picked a language on this browser. */
export function hasStoredLocale(): boolean {
  return readStoredLocale() !== null;
}

export function setLocale(locale: Locale, persist = true) {
  if (persist) {
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // ignore (private mode)
    }
  }
  void loadLocale(locale);
  if (locale === current) return;
  current = locale;
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  emit();
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function interpolate(template: string, params?: TParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const v = params[name];
    return v === undefined || v === null ? match : String(v);
  });
}

export function translate(key: TKey, params?: TParams, locale: Locale = current): string {
  const dict = (locale === 'en' ? dictionaries.en : undefined) ?? dictionaries.id;
  const template = dict[key] ?? dictionaries.id[key] ?? key;
  return interpolate(template, params);
}

/** Runtime guard for keys built from server data (e.g. enum values the contract may extend). */
export function isTKey(key: string): key is TKey {
  return Object.prototype.hasOwnProperty.call(dictionaries.id, key);
}

/** Translate a dynamic key, falling back to `fallback` (or the raw value) when the key is unknown. */
export function translateOr(key: string, fallback: string, params?: TParams, locale: Locale = current): string {
  return isTKey(key) ? translate(key, params, locale) : fallback;
}
