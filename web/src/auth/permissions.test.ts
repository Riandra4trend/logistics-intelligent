import { describe, expect, it } from 'vitest';
import { accessOf, canRead, canWrite, landingPath, safeNextPath } from './permissions';

describe('role matrix (docs/API.md roles table)', () => {
  it('matches key cells of the table', () => {
    expect(accessOf('admin', 'users')).toBe('write');
    expect(accessOf('ops_manager', 'users')).toBe('read');
    expect(accessOf('dispatcher', 'users')).toBe('none');
    expect(accessOf('fleet_admin', 'masterData')).toBe('write');
    expect(accessOf('dispatcher', 'masterData')).toBe('read');
    expect(accessOf('cs', 'masterData')).toBe('none');
    expect(accessOf('ops_manager', 'serviceTypes')).toBe('write');
    expect(accessOf('cs', 'orders')).toBe('read');
    expect(canWrite('cs', 'ordersNotify')).toBe(true);
    expect(canRead('cs', 'planning')).toBe(false);
    expect(canRead('cs', 'monitoring')).toBe(true);
    expect(canWrite('cs', 'monitoring')).toBe(false);
    expect(canRead('cs', 'analytics')).toBe(false);
    expect(canRead('dispatcher', 'analyticsNamed')).toBe(false);
    expect(canRead('fleet_admin', 'askOps')).toBe(false);
    expect(accessOf('dispatcher', 'network')).toBe('read');
    expect(canWrite('dispatcher', 'networkQcOps')).toBe(true);
    expect(canRead('driver', 'monitoring')).toBe(false);
    // server-aligned write rules
    expect(canWrite('fleet_admin', 'depotEdit')).toBe(true);
    expect(canWrite('fleet_admin', 'depotLifecycle')).toBe(false);
    expect(canWrite('admin', 'depotLifecycle')).toBe(true);
    expect(canWrite('dispatcher', 'shifts')).toBe(true);
    expect(canWrite('ops_manager', 'shifts')).toBe(false);
    expect(canRead('ops_manager', 'shifts')).toBe(true);
    expect(canWrite('dispatcher', 'whatIf')).toBe(true);
    expect(canWrite('fleet_admin', 'whatIf')).toBe(false);
    expect(canWrite('ops_manager', 'etaTrain')).toBe(true);
    expect(canWrite('dispatcher', 'etaTrain')).toBe(false);
    expect(canWrite('fleet_admin', 'fleetLoanRequest')).toBe(true);
    expect(canWrite('fleet_admin', 'fleetLoanDecide')).toBe(false);
    expect(canWrite('ops_manager', 'fleetLoanDecide')).toBe(true);
    expect(canRead(null, 'orders')).toBe(false);
  });

  it('lands each role on a page it can open', () => {
    expect(landingPath('dispatcher')).toBe('/control-tower');
    expect(landingPath('cs')).toBe('/cs');
    expect(landingPath('fleet_admin')).toBe('/master/vehicles');
    expect(landingPath('driver')).toBe('/driver');
  });
});

describe('safeNextPath (post-login redirect)', () => {
  it('allows same-origin paths with query strings', () => {
    expect(safeNextPath('/orders?status=failed')).toBe('/orders?status=failed');
    expect(safeNextPath(encodeURIComponent('/planning?tab=shadow'))).toBe('/planning?tab=shadow');
  });

  it('rejects open-redirect tricks', () => {
    expect(safeNextPath('https://evil.example')).toBeNull();
    expect(safeNextPath('//evil.example')).toBeNull();
    expect(safeNextPath('/\\evil.example')).toBeNull();
    expect(safeNextPath(encodeURIComponent('//evil.example'))).toBeNull();
    expect(safeNextPath('javascript:alert(1)')).toBeNull();
    expect(safeNextPath('/login?next=/x')).toBeNull();
    expect(safeNextPath('%E0%A4%A')).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});
