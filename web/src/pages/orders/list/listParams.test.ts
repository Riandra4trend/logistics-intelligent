import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_SIZE, applyParamPatch, hasActiveFilters, parseOrderListParams } from './listParams';

const sp = (s: string) => new URLSearchParams(s);

describe('order list URL params', () => {
  it('parses known values and drops invalid ones', () => {
    const p = parseOrderListParams(sp('status=failed,bogus,failed&at_risk=1&page=3&page_size=77&date=2026-10-05&wave_id=w1'));
    expect(p.statuses).toEqual(['failed']);
    expect(p.atRisk).toBe(true);
    expect(p.page).toBe(3);
    expect(p.pageSize).toBe(DEFAULT_PAGE_SIZE);
    expect(p.date).toBe('2026-10-05');
    expect(p.waveId).toBe('w1');
    expect(parseOrderListParams(sp('page=0&date=05-10-2026')).page).toBe(1);
    expect(parseOrderListParams(sp('date=05-10-2026')).date).toBeNull();
  });

  it('resets the page when a filter changes unless asked to keep it', () => {
    expect(applyParamPatch(sp('page=4&q=abc'), { q: 'xyz' }).toString()).toBe('q=xyz');
    expect(applyParamPatch(sp('page=4&q=abc'), { q: 'xyz' }, true).toString()).toBe('page=4&q=xyz');
    expect(applyParamPatch(sp('page=4'), { page: '5' }).toString()).toBe('page=5');
  });

  it('removes empty values and defaults', () => {
    expect(applyParamPatch(sp('q=abc&status=failed'), { q: '', status: null }).toString()).toBe('');
    expect(applyParamPatch(sp(''), { page: '1', page_size: String(DEFAULT_PAGE_SIZE) }).toString()).toBe('');
  });

  it('knows when filters are active', () => {
    expect(hasActiveFilters(parseOrderListParams(sp('page=2&date=2026-10-05')))).toBe(false);
    expect(hasActiveFilters(parseOrderListParams(sp('all_dates=1')))).toBe(true);
  });
});
