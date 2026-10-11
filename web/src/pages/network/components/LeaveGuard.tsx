// Asks before leaving a page with unsaved local edits: in-app navigation (react-router blocker) and
// closing / reloading the browser tab (beforeunload).
import { useContext, useEffect } from 'react';
import { UNSAFE_DataRouterContext, useBlocker } from 'react-router-dom';
import { useConfirm } from '@/components/ui/ConfirmDialog';

interface LeaveGuardProps {
  when: boolean;
  title: string;
  message: string;
  confirmLabel: string;
}

function RouterBlocker({ when, title, message, confirmLabel }: LeaveGuardProps) {
  const confirm = useConfirm();
  // Query-string changes (filters, layers) stay on the page and are never blocked.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => when && currentLocation.pathname !== nextLocation.pathname);
  const blocked = blocker.state === 'blocked';
  useEffect(() => {
    if (!blocked) return;
    let active = true;
    void confirm({ title, message, tone: 'danger', confirmLabel }).then((r) => {
      if (!active) return;
      if (r) blocker.proceed?.();
      else blocker.reset?.();
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked]);
  return null;
}

export function LeaveGuard(props: LeaveGuardProps) {
  // useBlocker only works inside a data router (the app's createBrowserRouter), not a plain <MemoryRouter>.
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  const { when } = props;
  useEffect(() => {
    if (!when) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ''; // Safari still needs returnValue to show the leave prompt
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [when]);
  return dataRouter ? <RouterBlocker {...props} /> : null;
}
