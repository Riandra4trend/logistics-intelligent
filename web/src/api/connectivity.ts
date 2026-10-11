// Tracks whether the API is reachable. Set by the fetch client (network failures, gateway errors)
// and by the browser's online/offline events; read by the offline banner via useSyncExternalStore.

export type ConnectivityState = 'online' | 'offline' | 'server_unreachable';

type Listener = () => void;

let state: ConnectivityState = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online';
const listeners = new Set<Listener>();

function emit() {
  for (const l of [...listeners]) l();
}

export const connectivity = {
  get(): ConnectivityState {
    return state;
  },
  set(next: ConnectivityState) {
    if (next !== state) {
      state = next;
      emit();
    }
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

if (typeof window !== 'undefined') {
  window.addEventListener('offline', () => connectivity.set('offline'));
  window.addEventListener('online', () => connectivity.set('online'));
}
