// @vitest-environment jsdom
//
// Render checks the shared smoke test cannot reach (it never opens drawers): the staff message log shown in the
// emergency-request and purchase-order drawers. SSR render with fixture data in the query cache, failing on React
// console errors and leaked "undefined/NaN/null".
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { qk } from '@/api/keys';
import * as fx from '@/test/fixtures';
import { StaffMessages } from './components/StaffMessages';

const NOW_MS = Date.parse(fx.NOW);

async function render(qc: QueryClient, query: { site_id?: string; ref_id?: string; limit?: number }) {
  const { I18nProvider } = await import('@/i18n/I18nProvider');
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <StaffMessages idBase="msgs" query={query} title="Pesan" />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

function client(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } } });
}

let consoleErrors: string[] = [];
beforeEach(() => {
  consoleErrors = [];
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const msg = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    if (msg.includes('useLayoutEffect does nothing on the server')) return;
    consoleErrors.push(msg.slice(0, 400));
  });
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const LEAK = />[^<]*\b(undefined|NaN|null)\b[^<]*</;

describe('staff message log', () => {
  it('lists WhatsApp and e-mail messages with recipient, status and failure reason', async () => {
    const qc = client();
    qc.setQueryData(qk.network.staffNotifications({ site_id: 's-dc1', limit: 5 }), fx.staffNotifications, { updatedAt: NOW_MS });
    const html = await render(qc, { site_id: 's-dc1', limit: 5 });
    expect(html).toContain('Budi (PIC gudang) · +62 812-0000-0101');
    expect(html).toContain('gudang.bdg@example.com');
    expect(html).toContain('WhatsApp');
    expect(html).toContain('E-mail');
    expect(html).toContain('2 permintaan kirim darurat untuk DC-BDG');
    expect(html).toContain('Gagal: SMTP timeout');
    expect(html.match(/Hanya dicatat/g)).toHaveLength(1); // the log-provider message only
    expect(html).not.toMatch(LEAK);
    expect(consoleErrors).toEqual([]);
  });

  it('explains when nothing was sent yet (default limit of 10)', async () => {
    const qc = client();
    qc.setQueryData(qk.network.staffNotifications({ ref_id: 'po1', limit: 10 }), [], { updatedAt: NOW_MS });
    const html = await render(qc, { ref_id: 'po1' });
    expect(html).toContain('Belum ada pesan terkirim.');
    expect(html).not.toMatch(LEAK);
    expect(consoleErrors).toEqual([]);
  });
});
