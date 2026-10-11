// Session token storage.
//
// Trade-off (documented on purpose): the short-lived ACCESS token lives only in memory, so it
// disappears on reload and is never written to storage. The long-lived REFRESH token is kept in
// localStorage so a reload / new tab can resume the session without re-entering the password.
// localStorage is readable by any script running on this origin, so an XSS bug could steal the
// refresh token; an httpOnly, SameSite cookie set by the backend would be safer, but the v1
// contract returns tokens in the JSON body (POST /auth/login, /auth/refresh). Mitigations here:
// no third-party scripts, no HTML injection (no dangerouslySetInnerHTML / Popup.setHTML), and the
// refresh token is revoked server-side on logout (POST /auth/logout).
import type { TokenPair, User } from './types';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const REFRESH_KEY = 'lg.refresh_token';

function createMemoryStorage(): KeyValueStorage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

/** localStorage when usable (private mode / tests may throw), otherwise an in-memory fallback. */
export function safeLocalStorage(): KeyValueStorage {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const probe = '__lg_probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return window.localStorage;
    }
  } catch {
    // fall through
  }
  return createMemoryStorage();
}

type Listener = () => void;

class SessionStore {
  private storage: KeyValueStorage = safeLocalStorage();
  private accessToken: string | null = null;
  private accessExpiresAt: number | null = null;
  private user: User | null = null;
  private listeners = new Set<Listener>();

  constructor() {
    // Signing out in another tab removes the refresh token: end this tab's session too.
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (e) => {
        if (e.key === REFRESH_KEY && e.newValue === null && (this.accessToken !== null || this.user !== null)) {
          this.accessToken = null;
          this.accessExpiresAt = null;
          this.user = null;
          this.emit();
        }
      });
    }
  }

  /** Tests inject an in-memory storage. */
  useStorage(storage: KeyValueStorage) {
    this.storage = storage;
  }

  getAccessToken(): string | null {
    return this.accessToken;
  }

  /** Epoch ms when the access token expires (null when unknown). */
  getAccessExpiresAt(): number | null {
    return this.accessExpiresAt;
  }

  getRefreshToken(): string | null {
    try {
      return this.storage.getItem(REFRESH_KEY);
    } catch {
      return null;
    }
  }

  getUser(): User | null {
    return this.user;
  }

  setTokens(pair: TokenPair) {
    this.accessToken = pair.access_token;
    this.accessExpiresAt = Date.now() + Math.max(0, pair.expires_in) * 1000;
    this.user = pair.user ?? this.user;
    try {
      this.storage.setItem(REFRESH_KEY, pair.refresh_token);
    } catch {
      // storage full / blocked: session will simply not survive a reload
    }
    this.emit();
  }

  setUser(user: User) {
    this.user = user;
    this.emit();
  }

  clear() {
    const had = this.accessToken !== null || this.user !== null || this.getRefreshToken() !== null;
    this.accessToken = null;
    this.accessExpiresAt = null;
    this.user = null;
    try {
      this.storage.removeItem(REFRESH_KEY);
    } catch {
      // ignore
    }
    if (had) this.emit();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit() {
    for (const l of [...this.listeners]) l();
  }
}

export const session = new SessionStore();
