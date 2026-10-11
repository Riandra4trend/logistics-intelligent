// WebSocket connection manager for GET /api/v1/ws?token=…&depot_id=…
//  - ws/wss derived from the API base (absolute) or the page location (relative base)
//  - exponential backoff with jitter on every unexpected close
//  - {"type":"ping"} every 25 s; a connection silent for > 2.5 intervals is considered dead
//  - {"type":"subscribe","depot_id"} when the selected depot changes
//  - re-authenticates (reconnects with the fresh token) after a token refresh; an auth close
//    code triggers a refresh first
import { API_BASE } from './client';
import type { ID } from './types';
import type { WsClientMessage, WsFrame } from './payloads';
import { parseWsFrame } from './wsHandlers';

export type WsStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed';

export const PING_INTERVAL_MS = 25_000;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_CAP_MS = 30_000;
/**
 * Contract close codes (the server accepts the socket, then closes it): 4401 = token missing / invalid / expired
 * (refresh, then reconnect); 4403 = role not allowed / depot out of scope (do not retry).
 */
export const WS_CLOSE_TOKEN_INVALID = 4401;
export const WS_CLOSE_FORBIDDEN = 4403;
/** 4401 plus generic policy-violation codes some proxies use for auth failures. */
const AUTH_CLOSE_CODES = new Set([WS_CLOSE_TOKEN_INVALID, 1008]);

/** What to do after the socket closed with `code` (pure; unit-tested). */
export function closeAction(code: number): 'refresh' | 'stop' | 'reconnect' {
  if (AUTH_CLOSE_CODES.has(code)) return 'refresh';
  if (code === WS_CLOSE_FORBIDDEN) return 'stop';
  return 'reconnect';
}

/** Consecutive failed handshakes after which the token is refreshed even if it looks valid. */
export const PRE_OPEN_FAILURES_BEFORE_REFRESH = 3;

/**
 * Close decision including handshake failures. 4401 / 4403 are the normal path; as a fallback (e.g. a proxy
 * rejecting the upgrade) a socket that closes before ever opening (1006) refreshes the token when it is expired
 * or when the failure repeats, before reconnecting.
 */
export function decideClose(
  code: number,
  opened: boolean,
  preOpenFailures: number,
  tokenExpired: boolean,
): 'refresh' | 'stop' | 'reconnect' {
  const action = closeAction(code);
  if (action !== 'reconnect' || opened) return action;
  if (tokenExpired || preOpenFailures >= PRE_OPEN_FAILURES_BEFORE_REFRESH) return 'refresh';
  return 'reconnect';
}

/** Exponential backoff with "equal jitter": half deterministic, half random. attempt 0 → 0.5–1 s. */
export function computeBackoff(attempt: number, random: () => number = Math.random): number {
  const exp = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  return Math.round(exp / 2 + random() * (exp / 2));
}

/** Builds the socket URL. Relative API bases use the current origin; http→ws, https→wss. */
export function buildWsUrl(
  token: string,
  depotId: ID,
  apiBase: string = API_BASE,
  origin: string = typeof window !== 'undefined' ? window.location.origin : 'http://localhost',
): string {
  const base = /^https?:\/\//i.test(apiBase) ? new URL(apiBase) : new URL(apiBase, origin);
  const protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const path = base.pathname.replace(/\/+$/, '');
  const qs = new URLSearchParams({ token, depot_id: depotId });
  return `${protocol}//${base.host}${path}/ws?${qs.toString()}`;
}

export interface WsManagerDeps {
  getToken: () => string | null;
  refreshToken: () => Promise<boolean>;
  onAuthFailure: () => void;
  /** True when the current access token is expired (or about to be). */
  isTokenExpired?: () => boolean;
  createSocket?: (url: string) => WebSocket;
  random?: () => number;
  pingIntervalMs?: number;
}

type Listener<T> = (value: T) => void;

export class WsManager {
  private socket: WebSocket | null = null;
  private status: WsStatus = 'idle';
  private depotId: ID | null = null;
  private attempt = 0;
  /** Consecutive sockets that closed before ever opening (handshake rejected / unreachable). */
  private preOpenFailures = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private lastMessageAt = 0;
  private hasConnected = false;
  private running = false;
  private tokenUsed: string | null = null;
  private readonly frameListeners = new Set<Listener<WsFrame>>();
  private readonly statusListeners = new Set<Listener<WsStatus>>();
  private readonly reconnectListeners = new Set<Listener<void>>();

  constructor(private readonly deps: WsManagerDeps) {}

  getStatus(): WsStatus {
    return this.status;
  }

  getLastMessageAt(): number {
    return this.lastMessageAt;
  }

  /** Start (or keep) a connection for the depot. Safe to call repeatedly. */
  start(depotId: ID) {
    this.running = true;
    if (this.depotId !== depotId) this.setDepot(depotId);
    if (!this.socket && this.reconnectTimer === null) this.connect();
  }

  stop() {
    this.running = false;
    this.clearTimers();
    this.attempt = 0;
    this.hasConnected = false;
    const s = this.socket;
    this.socket = null;
    if (s) {
      try {
        s.close(1000, 'client stop');
      } catch {
        // ignore
      }
    }
    this.setStatus('idle');
  }

  /** Switch depot: on an open socket send `subscribe`; otherwise the next connect uses it. */
  setDepot(depotId: ID) {
    if (this.depotId === depotId) return;
    this.depotId = depotId;
    if (this.socket && this.status === 'open') this.send({ type: 'subscribe', depot_id: depotId });
  }

  /** Called whenever the session's access token changes. Reconnects so the server sees the fresh token. */
  onTokenChanged() {
    if (!this.running) return;
    const token = this.deps.getToken();
    if (!token) return;
    if (token === this.tokenUsed && this.socket) return;
    this.reconnectNow();
  }

  /** Reconnect immediately (e.g. browser came back online). */
  reconnectNow() {
    if (!this.running) return;
    this.clearTimers();
    const s = this.socket;
    this.socket = null;
    if (s) {
      try {
        s.close(1000, 'reconnect');
      } catch {
        // ignore
      }
    }
    this.connect();
  }

  onFrame(listener: Listener<WsFrame>): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onStatus(listener: Listener<WsStatus>): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Fires after a successful RE-connect (not the first connect): refetch snapshots. */
  onReconnect(listener: Listener<void>): () => void {
    this.reconnectListeners.add(listener);
    return () => this.reconnectListeners.delete(listener);
  }

  send(msg: WsClientMessage): boolean {
    if (!this.socket || this.socket.readyState !== 1 /* OPEN */) return false;
    try {
      this.socket.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private setStatus(s: WsStatus) {
    if (s === this.status) return;
    this.status = s;
    for (const l of [...this.statusListeners]) l(s);
  }

  private clearTimers() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private connect() {
    if (!this.running) return;
    const token = this.deps.getToken();
    const depotId = this.depotId;
    if (!token || !depotId) {
      // nothing to connect with yet; start() / onTokenChanged() will call again
      this.setStatus('idle');
      return;
    }
    this.setStatus(this.hasConnected ? 'reconnecting' : 'connecting');
    let socket: WebSocket;
    try {
      const url = buildWsUrl(token, depotId);
      socket = this.deps.createSocket ? this.deps.createSocket(url) : new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    this.tokenUsed = token;

    let opened = false;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      opened = true;
      this.preOpenFailures = 0;
      const isReconnect = this.hasConnected;
      this.hasConnected = true;
      this.attempt = 0;
      this.lastMessageAt = Date.now();
      this.setStatus('open');
      // the depot may have changed while connecting
      if (this.depotId && this.depotId !== depotId) this.send({ type: 'subscribe', depot_id: this.depotId });
      this.startPing();
      if (isReconnect) for (const l of [...this.reconnectListeners]) l();
    };

    socket.onmessage = (ev: MessageEvent) => {
      if (this.socket !== socket) return;
      this.lastMessageAt = Date.now();
      const frame = parseWsFrame(typeof ev.data === 'string' ? ev.data : null);
      if (!frame) return;
      for (const l of [...this.frameListeners]) l(frame);
    };

    socket.onerror = () => {
      // onclose always follows; reconnect handled there
    };

    socket.onclose = (ev: CloseEvent) => {
      if (this.socket !== socket) return; // superseded by a newer socket
      this.socket = null;
      if (this.pingTimer !== null) {
        window.clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (!this.running) {
        this.setStatus('idle');
        return;
      }
      if (!opened) this.preOpenFailures += 1;
      const action = decideClose(ev.code, opened, this.preOpenFailures, this.deps.isTokenExpired?.() ?? false);
      if (action === 'refresh') this.preOpenFailures = 0;
      if (action === 'refresh') {
        this.setStatus('reconnecting');
        this.deps
          .refreshToken()
          .then((ok) => {
            if (ok) this.scheduleReconnect(0);
            else {
              this.setStatus('closed');
              this.deps.onAuthFailure();
            }
          })
          .catch(() => this.scheduleReconnect());
        return;
      }
      if (action === 'stop') {
        // Forbidden depot/role: retrying would loop. start() with another depot or a new token tries again.
        this.setStatus('closed');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private startPing() {
    const interval = this.deps.pingIntervalMs ?? PING_INTERVAL_MS;
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (!this.socket) return;
      if (Date.now() - this.lastMessageAt > interval * 2.5) {
        // half-open connection: no pong / traffic for too long → force a reconnect
        try {
          this.socket.close(4000, 'ping timeout');
        } catch {
          // ignore
        }
        return;
      }
      this.send({ type: 'ping' });
    }, interval);
  }

  private scheduleReconnect(delayOverride?: number) {
    if (!this.running) return;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    const delay = delayOverride ?? computeBackoff(this.attempt, this.deps.random);
    this.attempt += 1;
    this.setStatus(this.hasConnected ? 'reconnecting' : 'closed');
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }
}
