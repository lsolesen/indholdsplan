import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAGCAFE_ENABLED_GROUPS,
  isOfferingInFagcafeGroups,
  normalizeFagcafeShareConfig
} from '../src/domain/fagcafe-engine.js';

describe('Fagcafe DB-styrede faggrupper', () => {
  it('bruger Inspirationsfag som standard når enabledGroups ikke er sat', () => {
    const cfg = normalizeFagcafeShareConfig({}, { periods: [{ id: 'P1' }] });
    expect(cfg.enabledGroups).toEqual(DEFAULT_FAGCAFE_ENABLED_GROUPS);
    expect(isOfferingInFagcafeGroups({ group: 'inspiration' }, cfg.enabledGroups)).toBe(true);
    expect(isOfferingInFagcafeGroups({ group: 'dgl' }, cfg.enabledGroups)).toBe(false);
    expect(isOfferingInFagcafeGroups({ group: 'faelles' }, cfg.enabledGroups)).toBe(false);
    expect(isOfferingInFagcafeGroups({ group: 'kompetence' }, cfg.enabledGroups)).toBe(false);
  });

  it('respekterer eksplicit enabledGroups fra sem.fagcafeShare', () => {
    const cfg = normalizeFagcafeShareConfig({ enabled: true, enabledGroups: ['inspiration', 'idraet_b1'] });
    expect(isOfferingInFagcafeGroups({ group: 'idraet_b1' }, cfg.enabledGroups)).toBe(true);
    expect(isOfferingInFagcafeGroups({ group: 'dgl' }, cfg.enabledGroups)).toBe(false);
  });
});
