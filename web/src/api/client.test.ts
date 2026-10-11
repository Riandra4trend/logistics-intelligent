import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetClientStateForTests, api, ApiRequestError, buildUrl, fieldErrorsFromDetails, setAuthFailureHandler } from './client';
import { session, type KeyValueStorage } from './session';
import type { TokenPair, User } from './types';

const user: User = {
  id: 'u1',
  email: 'dispatcher@demo.local',
  name: 'Dispatcher',
  role: 'dispatcher',
  depot_ids: ['d1'],
  driver_id: null,
  locale: 'id',
  is_active: true,
  created_at: '2026-10-01T00:00:00Z',
};

function pair(access: string, refresh = 'refresh-2'): TokenPair {
  return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: 900, user };
}

function memoryStorage(): KeyValueStorage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const unauthorized = () => json(401, { error: { code: 'unauthorized', message: 'Token kedaluwarsa' } });

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const h = (init?.headers ?? {}) as Record<string, string>;
  return h[name];
}

describe('api client — 401 handling with single-flight refresh', () => {
  let refreshCalls = 0;
  let authFailures = 0;

  beforeEach(() => {
    __resetClientStateForTests();
    session.useStorage(memoryStorage());
    session.setTokens(pair('expired-token', 'refresh-1'));
    refreshCalls = 0;
    authFailures = 0;
    setAuthFailureHandler(() => {
      authFailures += 1;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    session.clear();
  });

  it('shares ONE refresh between concurrent 401s, then retries each request with the new token', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        expect(JSON.parse(String(init?.body))).toEqual({ refresh_token: 'refresh-1' });
        await new Promise((r) => setTimeout(r, 20)); // keep it in flight while others arrive
        return json(200, pair('fresh-token'));
      }
      const auth = headerOf(init, 'Authorization');
      if (auth === 'Bearer fresh-token') return json(200, { url });
      return unauthorized();
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = await Promise.all([api.get<{ url: string }>('/orders'), api.get<{ url: string }>('/routes'), api.get<{ url: string }>('/alerts')]);

    expect(refreshCalls).toBe(1);
    expect(results.map((r) => r.url)).toEqual(['/api/v1/orders', '/api/v1/routes', '/api/v1/alerts']);
    expect(session.getAccessToken()).toBe('fresh-token');
    expect(session.getRefreshToken()).toBe('refresh-2');
    // 3 failed originals + 1 refresh + 3 retries
    expect(fetchMock).toHaveBeenCalledTimes(7);
    expect(authFailures).toBe(0);
  });

  it('does not refresh again when another request already rotated the token', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return json(200, pair('fresh-token'));
      }
      const auth = headerOf(init, 'Authorization');
      if (url.endsWith('/slow') && auth === 'Bearer expired-token') {
        // Simulate the token being rotated by someone else while this request was in flight.
        session.setTokens(pair('rotated-token'));
        return unauthorized();
      }
      if (auth === 'Bearer rotated-token') return json(200, { ok: true });
      return unauthorized();
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.get('/slow')).resolves.toEqual({ ok: true });
    expect(refreshCalls).toBe(0);
  });

  it('clears the session and calls the auth-failure handler once when the refresh is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/auth/refresh')) {
          refreshCalls += 1;
          return json(401, { error: { code: 'invalid_token', message: 'Sesi tidak valid' } });
        }
        return unauthorized();
      }),
    );

    const results = await Promise.allSettled([api.get('/orders'), api.get('/routes')]);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    const err = (results[0] as PromiseRejectedResult).reason as ApiRequestError;
    expect(err).toBeInstanceOf(ApiRequestError);
    expect(err.status).toBe(401);
    expect(refreshCalls).toBe(1);
    expect(authFailures).toBe(1);
    expect(session.getAccessToken()).toBeNull();
    expect(session.getRefreshToken()).toBeNull();
  });

  it('keeps the session when the refresh fails because of the network (no forced logout)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/auth/refresh')) throw new TypeError('Failed to fetch');
        return unauthorized();
      }),
    );
    await expect(api.get('/orders')).rejects.toMatchObject({ code: 'network_error', status: 0 });
    expect(authFailures).toBe(0);
    expect(session.getRefreshToken()).toBe('refresh-1');
  });

  it('resumes a session after reload: no access token yet → refresh first, then the request', async () => {
    session.clear();
    session.useStorage(memoryStorage());
    // only a stored refresh token (what survives a page reload)
    (session as unknown as { storage: KeyValueStorage }).storage.setItem('lg.refresh_token', 'refresh-1');
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return json(200, pair('fresh-token'));
      }
      return headerOf(init, 'Authorization') === 'Bearer fresh-token' ? json(200, { ok: 1 }) : unauthorized();
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.get('/auth/me')).resolves.toEqual({ ok: 1 });
    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('ends the session after ONE refresh attempt when resuming with a rejected refresh token', async () => {
    session.clear();
    session.useStorage(memoryStorage());
    (session as unknown as { storage: KeyValueStorage }).storage.setItem('lg.refresh_token', 'revoked');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/auth/refresh')) {
        refreshCalls += 1;
        return json(401, { error: { code: 'invalid_token', message: 'Sesi tidak valid' } });
      }
      return json(200, { should: 'not be called' });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(refreshCalls).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(authFailures).toBe(1);
  });

  it('treats a non-JSON 5xx from the dev proxy as "server unreachable"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500, headers: { 'content-type': 'text/plain' } })));
    session.setTokens(pair('fresh-token'));
    await expect(api.get('/orders')).rejects.toMatchObject({ status: 500, code: 'server_unreachable' });
    const { connectivity } = await import('./connectivity');
    expect(connectivity.get()).toBe('server_unreachable');
    vi.stubGlobal('fetch', vi.fn(async () => json(500, { error: { code: 'internal_error', message: 'Kesalahan server' } })));
    await expect(api.get('/orders')).rejects.toMatchObject({ status: 500, code: 'internal_error', message: 'Kesalahan server' });
    expect(connectivity.get()).toBe('online');
  });

  it('sends Accept-Language and parses the ApiError envelope', async () => {
    let seenLang: string | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenLang = headerOf(init, 'Accept-Language');
        return json(422, {
          error: {
            code: 'validation_error',
            message: 'Data tidak valid',
            details: { fields: [{ loc: ['body', 'dropoff', 'address'], msg: 'wajib diisi' }] },
          },
        });
      }),
    );
    session.setTokens(pair('fresh-token'));
    const err = (await api.post('/orders', {}).catch((e: unknown) => e)) as ApiRequestError;
    expect(seenLang).toBe('id');
    expect(err.code).toBe('validation_error');
    expect(err.message).toBe('Data tidak valid');
    expect(err.fieldErrors).toEqual({ 'dropoff.address': 'wajib diisi' });
  });

  it('maps 409 codes through unchanged so the UI can react (version_conflict, stop_frozen)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(409, { error: { code: 'stop_frozen', message: 'Stop dibekukan' } })));
    session.setTokens(pair('fresh-token'));
    await expect(api.post('/routes/move-stop', {})).rejects.toMatchObject({ status: 409, code: 'stop_frozen' });
  });
});

describe('url + validation helpers', () => {
  it('builds query strings: skips empty values and joins arrays with commas', () => {
    expect(buildUrl('/orders', { depot_id: 'd1', status: ['pending', 'failed'], q: '', at_risk: undefined, page: 2 })).toBe(
      '/api/v1/orders?depot_id=d1&status=pending%2Cfailed&page=2',
    );
    expect(buildUrl('orders')).toBe('/api/v1/orders');
  });

  it('maps validation details to field keys', () => {
    expect(
      fieldErrorsFromDetails({
        fields: [
          { loc: ['body', 'items', 0, 'qty'], msg: 'must be > 0' },
          { loc: ['query', 'page'], msg: 'invalid' },
          { loc: ['body', 'items', 0, 'qty'], msg: 'integer' },
        ],
      }),
    ).toEqual({ 'items.0.qty': 'must be > 0; integer', page: 'invalid' });
    expect(fieldErrorsFromDetails(null)).toEqual({});
    expect(fieldErrorsFromDetails({ fields: 'nope' })).toEqual({});
  });
});
