import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { loginRequest, logoutRequest, refreshAccessToken, setAuthFailureHandler } from '@/api/client';
import { session } from '@/api/session';
import type { User } from '@/api/types';
import { hasStoredLocale, setLocale } from '@/i18n/core';
import { setApiLocale } from '@/api/client';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'unreachable';

interface AuthContextValue {
  status: AuthStatus;
  user: User | null;
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  /** Retry restoring the session after the server was unreachable. */
  retry: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function adoptUserLocale(user: User) {
  // The user's server-side default language applies unless they picked one on this browser.
  if (!hasStoredLocale() && (user.locale === 'id' || user.locale === 'en')) {
    setLocale(user.locale, false);
    setApiLocale(user.locale);
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [status, setStatus] = useState<AuthStatus>(() => (session.getRefreshToken() ? 'loading' : 'anonymous'));
  const [user, setUser] = useState<User | null>(session.getUser());
  const locationRef = useRef(location);
  locationRef.current = location;
  const [attempt, setAttempt] = useState(0);

  // Restore the session from the stored refresh token (access token is memory-only).
  useEffect(() => {
    if (!session.getRefreshToken()) {
      setStatus('anonymous');
      return;
    }
    if (session.getAccessToken() && session.getUser()) {
      setStatus('authenticated');
      return;
    }
    let cancelled = false;
    setStatus('loading');
    refreshAccessToken()
      .then((ok) => {
        if (cancelled) return;
        if (ok && session.getUser()) {
          adoptUserLocale(session.getUser()!);
          setUser(session.getUser());
          setStatus('authenticated');
        } else {
          session.clear();
          setStatus('anonymous');
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('unreachable');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Keep React state in sync with the session store (refresh, profile edits, forced logout).
  useEffect(
    () =>
      session.subscribe(() => {
        const u = session.getUser();
        setUser(u);
        if (!session.getAccessToken() && !session.getRefreshToken()) setStatus('anonymous');
        else if (session.getAccessToken() && u) setStatus('authenticated');
      }),
    [],
  );

  // A rejected refresh anywhere → drop cached data and go to /login?next=<current path>.
  useEffect(() => {
    setAuthFailureHandler(() => {
      qc.clear();
      const loc = locationRef.current;
      if (loc.pathname.startsWith('/login') || loc.pathname.startsWith('/track/')) return;
      const next = encodeURIComponent(loc.pathname + loc.search);
      navigate(`/login?next=${next}&expired=1`, { replace: true });
    });
    return () => setAuthFailureHandler(null);
  }, [qc, navigate]);

  // Proactive refresh shortly before the access token expires (keeps the WebSocket token fresh).
  useEffect(() => {
    if (status !== 'authenticated') return;
    let timer: number | undefined;
    const schedule = () => {
      const exp = session.getAccessExpiresAt();
      if (!exp) return;
      const delay = Math.max(5_000, exp - Date.now() - 60_000);
      timer = window.setTimeout(() => {
        refreshAccessToken().catch(() => undefined);
      }, delay);
    };
    schedule();
    const unsub = session.subscribe(() => {
      if (timer !== undefined) window.clearTimeout(timer);
      schedule();
    });
    return () => {
      unsub();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [status]);

  const login = useCallback(
    async (email: string, password: string) => {
      const pair = await loginRequest(email, password);
      qc.clear();
      adoptUserLocale(pair.user);
      setUser(pair.user);
      setStatus('authenticated');
      return pair.user;
    },
    [qc],
  );

  const logout = useCallback(async () => {
    await logoutRequest();
    qc.clear();
    setUser(null);
    setStatus('anonymous');
    navigate('/login', { replace: true });
  }, [qc, navigate]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, login, logout, retry: () => setAttempt((a) => a + 1) }),
    [status, user, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** The signed-in user; only call inside authenticated routes. */
export function useCurrentUser(): User {
  const { user } = useAuth();
  if (!user) throw new Error('useCurrentUser called without an authenticated user');
  return user;
}
