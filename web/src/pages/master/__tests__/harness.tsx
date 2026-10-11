// Test harness for the master-data editors: a QueryClient pre-filled with contract-typed fixtures
// (same data as the page smoke test) and the providers the components need.
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as fx from '@/test/fixtures';
import { I18nProvider } from '@/i18n/I18nProvider';
import { ConfirmProvider } from '@/components/ui/ConfirmDialog';

export type Mode = 'full' | 'empty' | 'pending';

export function resolveFixture(key: readonly unknown[], mode: Mode): unknown {
  if (mode === 'pending') return undefined;
  const empty = mode === 'empty';
  const list = <T,>(x: T[]): T[] => (empty ? [] : x);
  const [a, b, c] = key as [string, unknown, unknown];
  switch (a) {
    case 'users':
      return fx.page(empty ? [] : Object.values(fx.users));
    case 'depots':
      return b === 'list' ? [fx.depot] : fx.depot;
    case 'vehicles':
      return b === 'list' ? list(fx.vehicles) : fx.vehicles[0];
    case 'drivers':
      return b === 'list' ? list(fx.drivers) : fx.drivers[0];
    case 'shifts':
      return list(fx.shifts);
    case 'service-types':
      return b === 'history' ? list(fx.serviceTypeHistory) : fx.serviceTypes;
    case 'restriction-zones':
      return list(fx.zones);
    case 'network':
      return b === 'sites' && c === 'list' ? list(fx.sites) : undefined;
    default:
      return undefined;
  }
}

/** QueryClient whose queries start with fixture data; nothing is fetched (staleTime ∞, retry off). */
export function fixtureClient(mode: Mode): QueryClient {
  const cache = new QueryCache();
  const build = cache.build.bind(cache);
  cache.build = ((client, options, queryState) => {
    const data = queryState ? undefined : resolveFixture(options.queryKey, mode);
    const opts = data === undefined ? options : { ...options, initialData: data, initialDataUpdatedAt: Date.parse(fx.NOW) };
    return build(client, opts as typeof options, queryState);
  }) as typeof cache.build;
  return new QueryClient({ queryCache: cache, defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
}

export function Providers({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <I18nProvider>
      <QueryClientProvider client={client}>
        <ConfirmProvider>
          <MemoryRouter>{children}</MemoryRouter>
        </ConfirmProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
}

/** "undefined" / "NaN" / "null" leaking into text content. */
export const LEAK = />[^<]*\b(undefined|NaN|null)\b[^<]*</;
