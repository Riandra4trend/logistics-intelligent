// React binding for the WebSocket manager: one connection per signed-in staff session,
// subscribed to the selected depot. Frames patch the TanStack Query cache (wsHandlers.ts).
import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { WsManager, type WsStatus } from './ws';
import { applyWsFrame, refetchSnapshots } from './wsHandlers';
import { refreshAccessToken, handleAuthFailure } from './client';
import { session } from './session';
import { useDepot } from '@/context/DepotContext';
import { useAuth } from '@/auth/AuthProvider';
import { canWrite } from '@/auth/permissions';
import { toast } from '@/components/ui/toast';
import { translate } from '@/i18n/core';

interface WsContextValue {
  status: WsStatus;
  manager: WsManager;
}

const WsContext = createContext<WsContextValue | null>(null);

export function WsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { depotId } = useDepot();
  const { user } = useAuth();
  const role = user?.role ?? null;
  const roleRef = useRef(role);
  roleRef.current = role;
  const depotRef = useRef(depotId);
  depotRef.current = depotId;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  const manager = useMemo(
    () =>
      new WsManager({
        getToken: () => session.getAccessToken(),
        refreshToken: refreshAccessToken,
        onAuthFailure: handleAuthFailure,
        isTokenExpired: () => {
          const exp = session.getAccessExpiresAt();
          return exp !== null && exp - Date.now() < 15_000;
        },
      }),
    [],
  );

  // connect / switch depot
  useEffect(() => {
    if (depotId) manager.start(depotId);
  }, [manager, depotId]);

  useEffect(() => () => manager.stop(), [manager]);

  // re-authenticate after every token refresh
  useEffect(() => session.subscribe(() => manager.onTokenChanged()), [manager]);

  // browser back online → reconnect immediately instead of waiting for the backoff timer
  useEffect(() => {
    const onOnline = () => manager.reconnectNow();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [manager]);

  // frames → cache (+ a few operator notifications)
  useEffect(
    () =>
      manager.onFrame((frame) => {
        applyWsFrame(qc, frame);
        if (frame.type === 'alert.created' && frame.data.severity === 'critical') {
          toast.warning(translate('shell.newCriticalAlert', { title: frame.data.title }), {
            description: frame.data.message,
            action: { label: translate('common.view'), onClick: () => navigateRef.current('/control-tower') },
          });
        }
        if (frame.type === 'reopt.created' && frame.data.status === 'pending_approval' && canWrite(roleRef.current, 'planning')) {
          toast.info(translate('shell.newProposal'), {
            description: frame.data.explanation ?? undefined,
            action: { label: translate('shell.viewProposal'), onClick: () => navigateRef.current('/exceptions?tab=approvals') },
          });
        }
      }),
    [manager, qc],
  );

  // reconnect → refetch snapshots (frames may have been missed while offline)
  useEffect(
    () =>
      manager.onReconnect(() => {
        refetchSnapshots(qc, depotRef.current);
      }),
    [manager, qc],
  );

  const status = useSyncExternalStore(
    (cb) => manager.onStatus(() => cb()),
    () => manager.getStatus(),
    () => manager.getStatus(),
  );

  const value = useMemo(() => ({ status, manager }), [status, manager]);
  return <WsContext.Provider value={value}>{children}</WsContext.Provider>;
}

export function useWsStatus(): WsContextValue {
  const ctx = useContext(WsContext);
  if (!ctx) throw new Error('useWsStatus must be used inside <WsProvider>');
  return ctx;
}
