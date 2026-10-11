import { describe, expect, it } from 'vitest';
import { namespaces as idNs, id } from './locales/id';
import { namespaces as enNs, en } from './locales/en';
import { interpolate, loadLocale, translate } from './core';

/** Key prefixes owned by each namespace file (prevents silent overrides when dictionaries are merged). */
const PREFIXES: Record<keyof typeof idNs, string[]> = {
  common: ['common.'],
  enums: ['enum.'],
  shell: ['nav.', 'shell.', 'profile.', 'auth.', 'driver.', 'system.', 'errors.'],
  ops: ['ct.', 'exc.'],
  planning: ['plan.'],
  orders: ['orders.', 'cs.', 'track.'],
  master: ['master.'],
  analytics: ['an.', 'replay.', 'ask.'],
  network: ['net.'],
  networkOps: ['netops.'],
  procurement: ['proc.'],
};

describe('i18n dictionaries', () => {
  it('every key uses a prefix owned by its namespace', () => {
    for (const [ns, dict] of Object.entries(idNs)) {
      const allowed = PREFIXES[ns as keyof typeof idNs];
      for (const key of Object.keys(dict)) {
        expect(allowed.some((p) => key.startsWith(p)), `${ns}: ${key}`).toBe(true);
      }
    }
  });

  it('has no duplicate keys across namespaces', () => {
    const seen = new Map<string, string>();
    for (const [ns, dict] of Object.entries(idNs)) {
      for (const key of Object.keys(dict)) {
        expect(seen.has(key), `${key} in ${ns} and ${seen.get(key)}`).toBe(false);
        seen.set(key, ns);
      }
    }
  });

  it('English has exactly the same keys as Indonesian, per namespace', () => {
    for (const ns of Object.keys(idNs) as (keyof typeof idNs)[]) {
      expect(Object.keys(enNs[ns]).sort(), ns).toEqual(Object.keys(idNs[ns]).sort());
    }
    expect(Object.keys(en).sort()).toEqual(Object.keys(id).sort());
  });

  it('has no empty translations and keeps placeholders consistent', () => {
    for (const key of Object.keys(id) as (keyof typeof id)[]) {
      expect(id[key].trim(), `id ${key}`).not.toBe('');
      expect(en[key].trim(), `en ${key}`).not.toBe('');
      const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
      expect(ph(en[key]), `placeholders of ${key}`).toBe(ph(id[key]));
    }
  });

  it('interpolates parameters and leaves unknown placeholders intact', async () => {
    expect(interpolate('Halo {name}, {n} stop', { name: 'Budi', n: 3 })).toBe('Halo Budi, 3 stop');
    expect(interpolate('Halo {name}', {})).toBe('Halo {name}');
    // English is lazily loaded: Indonesian is used until it arrives
    await loadLocale('en');
    expect(translate('common.selected', { count: 4 }, 'en')).toBe('4 selected');
    expect(translate('common.selected', { count: 4 }, 'id')).toBe('4 dipilih');
  });
});
