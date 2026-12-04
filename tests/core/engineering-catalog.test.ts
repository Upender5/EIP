import { describe, expect, it } from 'vitest';
import {
  assessLifecycle,
  catalog,
  scoreRecord,
  validateRecord,
  dimensions,
} from '../../src/core/engineering-catalog.js';
const node = catalog.find((r) => r.id === 'nodejs')!;
describe('engineering catalog', () => {
  it('retains attributable baseline observations and separates patterns', () => {
    expect(catalog).toHaveLength(71);
    expect(node).toMatchObject({
      reviewStatus: 'baseline',
      verifiedOn: '2026-07-11',
      provenance: expect.stringMatching(
        /\/blob\/[a-f0-9]{40}\/data\/core-technologies.csv#L2$/,
      ),
    });
    expect(catalog.filter((r) => r.kind === 'pattern')).toHaveLength(6);
    expect(() => validateRecord({ ...node, kind: 'pattern' })).toThrow();
    expect(() =>
      validateRecord({ ...node, officialSource: 'invalid' }),
    ).toThrow();
  });
  it('reproduces scores and rejects missing or invalid inputs', () => {
    expect(scoreRecord(node)).toBe(92);
    const weights = Object.fromEntries(
      dimensions.map((d) => [d, d === 'operability' ? 100 : 0]),
    ) as typeof node.scores;
    expect(scoreRecord(node, weights)).toBe(80);
    expect(() => scoreRecord(node, { ...weights, maturity: 1 })).toThrow();
    expect(() =>
      scoreRecord({ ...node, scores: { ...node.scores, maturity: NaN } }),
    ).toThrow();
  });
  it('shows dated, release-specific lifecycle evidence and failures', () => {
    const asOf = '2026-12-04';
    expect(assessLifecycle(node, '24', asOf).status).toBe('supported');
    expect(assessLifecycle(node, '20', asOf).status).toBe('unsupported');
    expect(assessLifecycle(node, '24', '2026-12-03').status).toBe('unknown');
    expect(assessLifecycle(node, '24', '2027-03-05').status).toBe('stale');
    expect(assessLifecycle(node, '25', asOf).status).toBe('unknown');
    const conflicting = {
      ...node,
      lifecycle: [
        ...node.lifecycle,
        { ...node.lifecycle[0]!, status: 'unsupported' as const },
      ],
    };
    expect(assessLifecycle(conflicting, '24', asOf)).toMatchObject({
      status: 'conflicting',
      evidence: expect.arrayContaining([node.lifecycle[0]]),
    });
    expect(() => assessLifecycle(node, '24', '2026-02-30')).toThrow();
  });
});
