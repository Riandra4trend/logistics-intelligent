// Typed fetch wrapper for the v1 REST contract.
//  - Sends Authorization + Accept-Language on every request.
//  - Parses the contract's ApiError envelope into ApiRequestError (message is already localized by the server).
//  - On 401: ONE shared in-flight POST /auth/refresh for all concurrent callers, then retries once.
//    If the refresh is rejected the session is cleared and the auth-failure handler redirects to /login?next=…
//  - Network failures / gateway errors flip the connectivity store (offline banner).
import type { ApiError as ApiErrorBody, TokenPair } from './types';
import { session } from './session';
import { connectivity } from './connectivity';
import { translate } from '@/i18n/core';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type QueryValue = string | number | boolean | null | undefined | readonly (string | number)[];
export type QueryParams = Record<string, QueryValue>;

function normalizeBase(base: string): string {
  return base.replace(/\/+$/, '');
}

export const API_BASE: string = normalizeBase(import.meta.env.VITE_API_BASE || '/api/v1');

/** Contract-level error codes the UI reacts to specifically. */
export const ERROR_CODES = {
  network: 'network_error',
  serverUnreachable: 'server_unreachable',
  unauthorized: 'unauthorized',
  validation: 'validation_error',
  versionConflict: 'version_conflict',
  staleProposal: 'stale_proposal',
  stopFrozen: 'stop_frozen',
  notFound: 'not_found',
  expired: 'expired',
  forbidden: 'forbidden',
} as const;

export class ApiRequestError extends Error {
  /** HTTP status; 0 when the request never reached the server. */
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** 422 validation_error → { "dropoff.address": "field required", … } */
  get fieldErrors(): Record<string, string> {
    return fieldErrorsFromDetails(this.details);
  }

  get isNetworkError(): boolean {
    return this.status === 0 || this.code === ERROR_CODES.serverUnreachable;
  }
}

export function isApiRequestError(e: unknown): e is ApiRequestError {
  return e instanceof ApiRequestError;
}

/** Human message for any thrown value (server message when available). */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiRequestError) return e.message;
  if (e instanceof Error && e.message) return e.message;
  return translate('errors.unknown');
}

const LOC_PREFIXES = new Set(['body', 'query', 'path', 'header', 'form', 'cookie']);

/**
 * validation_error details → field map. `loc` follows FastAPI conventions, e.g.
 * ["body","dropoff","address"] → "dropoff.address"; ["body","items",0,"qty"] → "items.0.qty".
 */
export function fieldErrorsFromDetails(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!details || typeof details !== 'object') return out;
  const fields = (details as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return out;
  for (const f of fields) {
    if (!f || typeof f !== 'object') continue;
    const { loc, msg } = f as { loc?: unknown; msg?: unknown };
    if (!Array.isArray(loc) || typeof msg !== 'string') continue;
    const parts = loc.map(String);
    if (parts.length > 1 && LOC_PREFIXES.has(parts[0])) parts.shift();
    const key = parts.join('.') || '_';
    out[key] = out[key] ? `${out[key]}; ${msg}` : msg;
  }
  return out;
}

// ---- locale --------------------------------------------------------------------------------------

let apiLocale: 'id' | 'en' = 'id';
export function setApiLocale(locale: 'id' | 'en') {
  apiLocale = locale;
}
export function getApiLocale(): 'id' | 'en' {
  return apiLocale;
}

// ---- auth failure --------------------------------------------------------------------------------

type AuthFailureHandler = () => void;

function defaultAuthFailureHandler() {
  if (typeof window === 'undefined') return;
  if (window.location.pathname.startsWith('/login')) return;
  const next = window.location.pathname + window.location.search;
  window.location.assign(`/login?next=${encodeURIComponent(next)}`);
}

let authFailureHandler: AuthFailureHandler = defaultAuthFailureHandler;
let authFailureNotified = false;

/** The router registers a handler that clears app state and navigates to /login?next=… */
export function setAuthFailureHandler(handler: AuthFailureHandler | null) {
  authFailureHandler = handler ?? defaultAuthFailureHandler;
}

session.subscribe(() => {
  if (session.getAccessToken()) authFailureNotified = false;
});

function notifyAuthFailure() {
  session.clear();
  if (authFailureNotified) return;
  authFailureNotified = true;
  authFailureHandler();
}

/** Force the "session is gone" path (used by the WebSocket when a refresh is rejected). */
export function handleAuthFailure() {
  notifyAuthFailure();
}

// ---- url -----------------------------------------------------------------------------------------

/** Builds `${API_BASE}${path}?query`; skips null/undefined/'' values and joins arrays with commas. */
export function buildUrl(path: string, query?: QueryParams): string {
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      params.set(key, value.join(','));
    } else {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

// ---- transport -----------------------------------------------------------------------------------

function isAbortError(e: unknown): boolean {
  return e instanceof DOMException ? e.name === 'AbortError' : (e as { name?: string })?.name === 'AbortError';
}

async function fetchTracked(doFetch: () => Promise<Response>): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch();
  } catch (e) {
    if (isAbortError(e)) throw e;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    connectivity.set(offline ? 'offline' : 'server_unreachable');
    throw new ApiRequestError(0, ERROR_CODES.network, translate('errors.network'));
  }
  const contentType = res.headers.get('content-type') ?? '';
  // A 5xx without the JSON error envelope means the API itself is unreachable and a proxy / load balancer
  // answered (the Vite dev proxy replies `500 text/plain` with an empty body when the backend is down).
  if ([500, 502, 503, 504].includes(res.status) && !contentType.includes('application/json')) {
    connectivity.set('server_unreachable');
    throw new ApiRequestError(res.status, ERROR_CODES.serverUnreachable, translate('errors.serverUnreachable'));
  }
  connectivity.set('online');
  return res;
}

function genericMessageForStatus(status: number): string {
  switch (status) {
    case 400:
      return translate('errors.badRequest');
    case 401:
      return translate('errors.sessionExpired');
    case 403:
      return translate('errors.forbidden');
    case 404:
      return translate('errors.notFound');
    case 409:
      return translate('errors.conflict');
    case 413:
      return translate('errors.payloadTooLarge');
    case 422:
      return translate('errors.validation');
    case 429:
      return translate('errors.rateLimited');
    default:
      return status >= 500 ? translate('errors.server') : translate('errors.unknown');
  }
}

async function toApiError(res: Response): Promise<ApiRequestError> {
  let body: unknown = null;
  try {
    const text = await res.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const envelope = (body as Partial<ApiErrorBody> | null)?.error;
  if (envelope && typeof envelope === 'object' && typeof envelope.code === 'string') {
    return new ApiRequestError(
      res.status,
      envelope.code,
      typeof envelope.message === 'string' && envelope.message ? envelope.message : genericMessageForStatus(res.status),
      envelope.details,
    );
  }
  return new ApiRequestError(res.status, `http_${res.status}`, genericMessageForStatus(res.status));
}

// ---- token refresh (single flight) ---------------------------------------------------------------

let refreshInFlight: Promise<boolean> | null = null;

/**
 * Runs `fn` under a cross-tab Web Lock so two tabs never spend the same (rotating) refresh token.
 * The stored token is re-read inside the lock: a tab that waited uses the token the other tab stored.
 * Falls back to running directly where the Web Locks API is unavailable.
 */
function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Partial<Navigator>).locks : undefined;
  if (!locks || typeof locks.request !== 'function') return fn();
  return locks.request('lg-auth-refresh', () => fn()) as Promise<T>;
}

/**
 * Exchanges the stored refresh token for a new pair. Concurrent callers share ONE request.
 * Resolves false when the server rejects the token (→ caller logs out); rejects on network /
 * server errors so a flaky connection does not log the user out.
 */
export function refreshAccessToken(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  if (!session.getRefreshToken()) return Promise.resolve(false);
  refreshInFlight = withRefreshLock(async () => {
    const refreshToken = session.getRefreshToken();
    if (!refreshToken) return false; // another tab logged out meanwhile
    const res = await fetchTracked(() =>
      fetch(buildUrl('/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Language': apiLocale },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }),
    );
    if (res.ok) {
      const pair = (await res.json()) as TokenPair;
      session.setTokens(pair);
      return true;
    }
    // Contract: 401 invalid_token for any unusable token (422 only when the field is missing; 400/403 defensive).
    if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 422) return false;
    throw await toApiError(res);
  }).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

// ---- request -------------------------------------------------------------------------------------

export interface RequestOptions {
  method?: HttpMethod;
  query?: QueryParams;
  /** JSON body. */
  body?: unknown;
  /** multipart body (file uploads). */
  form?: FormData;
  signal?: AbortSignal;
  /** Send the bearer token (default true). Public endpoints pass false. */
  auth?: boolean;
  responseType?: 'json' | 'blob' | 'text';
  headers?: Record<string, string>;
}

async function parseSuccess<T>(res: Response, responseType: RequestOptions['responseType']): Promise<T> {
  if (res.status === 204) return undefined as T;
  if (responseType === 'blob') return (await res.blob()) as T;
  if (responseType === 'text') return (await res.text()) as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const auth = options.auth ?? true;
  const url = buildUrl(path, options.query);

  const send = (token: string | null) => {
    const headers: Record<string, string> = {
      Accept: options.responseType === 'blob' ? '*/*' : 'application/json',
      'Accept-Language': apiLocale,
      ...options.headers,
    };
    let body: BodyInit | undefined;
    if (options.form) {
      body = options.form; // browser sets the multipart boundary
    } else if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    if (auth && token) headers.Authorization = `Bearer ${token}`;
    return fetch(url, { method, headers, body, signal: options.signal });
  };

  let tokenUsed = auth ? session.getAccessToken() : null;
  if (auth && !tokenUsed && session.getRefreshToken()) {
    // e.g. right after a page reload: resume the session before the first authed call.
    // A rejected refresh token ends the session here (no second refresh attempt after a 401).
    if (!(await refreshAccessToken())) {
      notifyAuthFailure();
      throw new ApiRequestError(401, ERROR_CODES.unauthorized, translate('errors.sessionExpired'));
    }
    tokenUsed = session.getAccessToken();
  }

  let res = await fetchTracked(() => send(tokenUsed));

  if (res.status === 401 && auth) {
    const current = session.getAccessToken();
    // Another request may already have refreshed while this one was in flight → just retry.
    const refreshed = current !== null && current !== tokenUsed ? true : await refreshAccessToken();
    if (refreshed) res = await fetchTracked(() => send(session.getAccessToken()));
    if (!refreshed || res.status === 401) {
      const err = refreshed ? await toApiError(res) : new ApiRequestError(401, ERROR_CODES.unauthorized, translate('errors.sessionExpired'));
      notifyAuthFailure();
      throw err;
    }
  }

  if (!res.ok) throw await toApiError(res);
  return parseSuccess<T>(res, options.responseType);
}

export const api = {
  get: <T>(path: string, query?: QueryParams, opts?: Omit<RequestOptions, 'method' | 'query'>) =>
    apiRequest<T>(path, { ...opts, method: 'GET', query }),
  post: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...opts, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...opts, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T = void>(path: string, opts?: Omit<RequestOptions, 'method'>) => apiRequest<T>(path, { ...opts, method: 'DELETE' }),
  upload: <T>(path: string, form: FormData, opts?: Omit<RequestOptions, 'method' | 'form'>) =>
    apiRequest<T>(path, { ...opts, method: 'POST', form }),
};

/** encodeURIComponent shorthand for path segments. */
export const enc = encodeURIComponent;

/** Fetches a file with auth and triggers a browser download. */
export async function downloadFile(path: string, filename: string, query?: QueryParams): Promise<void> {
  const blob = await apiRequest<Blob>(path, { query, responseType: 'blob' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

// ---- auth endpoints used by the session layer ------------------------------------------------------

export async function loginRequest(email: string, password: string): Promise<TokenPair> {
  const pair = await apiRequest<TokenPair>('/auth/login', { method: 'POST', body: { email, password }, auth: false });
  session.setTokens(pair);
  return pair;
}

export async function logoutRequest(): Promise<void> {
  const refreshToken = session.getRefreshToken();
  try {
    if (refreshToken) await apiRequest<void>('/auth/logout', { method: 'POST', body: { refresh_token: refreshToken } });
  } catch {
    // Logging out must always succeed locally even if the server call fails.
  } finally {
    session.clear();
  }
}

/** Test helper: reset module state between tests. */
export function __resetClientStateForTests() {
  refreshInFlight = null;
  authFailureNotified = false;
  authFailureHandler = defaultAuthFailureHandler;
}
