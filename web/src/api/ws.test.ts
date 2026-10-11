import { describe, expect, it } from 'vitest';
import { buildWsUrl, closeAction, computeBackoff, decideClose, PRE_OPEN_FAILURES_BEFORE_REFRESH } from './ws';

describe('WebSocket close codes (contract: 4401 refresh + reconnect, 4403 forbidden)', () => {
  it('refreshes on 4401, stops on 4403, reconnects otherwise', () => {
    expect(closeAction(4401)).toBe('refresh');
    expect(closeAction(1008)).toBe('refresh');
    expect(closeAction(4403)).toBe('stop');
    expect(closeAction(1006)).toBe('reconnect');
    expect(closeAction(1011)).toBe('reconnect');
    expect(closeAction(4000)).toBe('reconnect'); // our own ping-timeout close
  });

  it('refreshes after a rejected handshake (1006 before open) when the token is expired or failures repeat', () => {
    expect(decideClose(1006, false, 1, true)).toBe('refresh');
    expect(decideClose(1006, false, 1, false)).toBe('reconnect');
    expect(decideClose(1006, false, PRE_OPEN_FAILURES_BEFORE_REFRESH, false)).toBe('refresh');
    expect(decideClose(1006, true, 5, true)).toBe('reconnect'); // was open: a normal drop, just reconnect
    expect(decideClose(4403, false, 5, true)).toBe('stop');
    expect(decideClose(4401, true, 0, false)).toBe('refresh');
  });
});

describe('WebSocket helpers', () => {
  it('derives ws/wss from the page origin for a relative API base', () => {
    expect(buildWsUrl('tok', 'd1', '/api/v1', 'http://localhost:5173')).toBe('ws://localhost:5173/api/v1/ws?token=tok&depot_id=d1');
    expect(buildWsUrl('a b', 'd/1', '/api/v1/', 'https://ops.example.com')).toBe(
      'wss://ops.example.com/api/v1/ws?token=a+b&depot_id=d%2F1',
    );
  });

  it('derives ws/wss from an absolute API base', () => {
    expect(buildWsUrl('t', 'd', 'https://api.example.com/api/v1', 'http://localhost:5173')).toBe(
      'wss://api.example.com/api/v1/ws?token=t&depot_id=d',
    );
  });

  it('backs off exponentially with jitter and a 30 s cap', () => {
    expect(computeBackoff(0, () => 0)).toBe(500);
    expect(computeBackoff(0, () => 1)).toBe(1000);
    expect(computeBackoff(3, () => 0)).toBe(4000);
    expect(computeBackoff(3, () => 1)).toBe(8000);
    expect(computeBackoff(20, () => 1)).toBe(30000);
    expect(computeBackoff(20, () => 0)).toBe(15000);
  });
});
