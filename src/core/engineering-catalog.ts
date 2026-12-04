import rows from './catalog-data.json' with { type: 'json' };

export const dimensions = [
  'maturity',
  'ecosystem',
  'developer_experience',
  'performance_efficiency',
  'scalability',
  'operability',
  'security_governance',
  'portability_lockin',
  'cost_efficiency',
  'future_outlook',
] as const;
export type Dimension = (typeof dimensions)[number];
type Scores = Record<Dimension, number>;
export interface LifecycleEvidence {
  version: string;
  status: 'supported' | 'unsupported';
  observedOn: string;
  validThrough: string;
  source: string;
  basis: string;
}

export interface CatalogRecord {
  id: string;
  name: string;
  kind: 'technology' | 'pattern';
  recordType: string;
  category: string;
  subcategory: string;
  summary: string;
  bestFor: string[];
  avoidWhen: string[];
  strengths: string[];
  limitations: string[];
  alternatives: string[];
  scores: Scores;
  reviewStatus: 'baseline' | 'reviewed';
  verifiedOn: string;
  provenance: string;
  profileSource: string;
  officialSource: string;
  sourceTitle: string;
  lifecycle: LifecycleEvidence[];
}

const research =
  'https://github.com/Upender5/engineering-knowledge-base/blob/d1d16fa86595a25e8f49999b2167eae93ef98441/';
export const scoringModel = research + 'methodology/SCORING_MODEL.md';
const schedule =
  'https://github.com/nodejs/Release/blob/6065a837c0c151577f449c666fec019069ffba77/schedule.json';
// Recheck maintained release lines every 90 days, even when their scheduled EOL is later.
const nodeLifecycle: LifecycleEvidence[] = [
  {
    version: '24',
    status: 'supported',
    observedOn: '2026-12-04',
    validThrough: '2027-03-04',
    source: schedule,
    basis:
      'Node.js 24 entered maintenance LTS on 2026-10-20 and has scheduled end of life on 2028-04-30. Applies to the release line.',
  },
  {
    version: '20',
    status: 'unsupported',
    observedOn: '2026-12-04',
    validThrough: '2027-03-04',
    source: schedule,
    basis:
      'Node.js 20 reached scheduled end of life on 2026-04-30. Applies to the release line.',
  },
];

function checkDate(value: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new Error('Expected a valid ISO calendar date.');
}
function validUrl(value: string) {
  return URL.canParse(value) && new URL(value).protocol === 'https:';
}
function checkDimensions(values: Scores, min: number, max: number) {
  if (
    Object.keys(values).length !== dimensions.length ||
    dimensions.some(
      (key) =>
        !Number.isFinite(values[key]) || values[key] < min || values[key] > max,
    )
  )
    throw new Error('Invalid scoring dimensions.');
}
export function scoreRecord(record: CatalogRecord, weights?: Scores): number {
  checkDimensions(record.scores, 1, 5);
  if (dimensions.some((d) => !Number.isInteger(record.scores[d])))
    throw new Error('Expected integer research scores.');
  if (weights) {
    checkDimensions(weights, 0, 100);
    if (
      Math.abs(dimensions.reduce((s, d) => s + weights[d], 0) - 100) > 0.000001
    )
      throw new Error('Weights must total 100.');
  }
  return Math.round(
    dimensions.reduce(
      (s, d) => s + record.scores[d] * (weights?.[d] ?? 10),
      0,
    ) / 5,
  );
}
export function validateRecord(record: CatalogRecord): void {
  const types = ['technology', 'platform', 'service', 'standard', 'pattern'];
  if (
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(record.id) ||
    !types.includes(record.recordType) ||
    record.kind !==
      (record.recordType === 'pattern' ? 'pattern' : 'technology') ||
    (record.category === 'architecture-pattern') !==
      (record.kind === 'pattern') ||
    !['baseline', 'reviewed'].includes(record.reviewStatus) ||
    [
      record.name,
      record.category,
      record.subcategory,
      record.summary,
      record.sourceTitle,
    ].some((s) => !s.trim()) ||
    [
      record.bestFor,
      record.avoidWhen,
      record.strengths,
      record.limitations,
      record.alternatives,
    ].some((list) => !list.length || list.some((s) => !s.trim())) ||
    ![record.provenance, record.profileSource, record.officialSource].every(
      validUrl,
    )
  )
    throw new Error('Invalid catalog record: ' + record.id);
  checkDate(record.verifiedOn);
  scoreRecord(record);
  for (const item of record.lifecycle) {
    checkDate(item.observedOn);
    checkDate(item.validThrough);
    if (
      !validUrl(item.source) ||
      !item.version.trim() ||
      !item.basis.trim() ||
      !['supported', 'unsupported'].includes(item.status) ||
      item.validThrough < item.observedOn
    )
      throw new Error('Invalid lifecycle evidence.');
  }
}
export const catalog: CatalogRecord[] = rows.map((row, i) => {
  if (row.reviewStatus !== 'baseline' && row.reviewStatus !== 'reviewed')
    throw new Error('Unknown review status.');
  const record: CatalogRecord = {
    id: row.id,
    name: row.name,
    kind: row.record_type === 'pattern' ? 'pattern' : 'technology',
    recordType: row.record_type,
    category: row.category,
    subcategory: row.subcategory,
    summary: row.summary,
    bestFor: row.best_for.split(';'),
    avoidWhen: row.avoid_when.split(';'),
    strengths: row.strengths.split(';'),
    limitations: row.limitations.split(';'),
    alternatives: row.alternatives.split(';'),
    scores: Object.fromEntries(
      dimensions.map((d) => [d, Number(row[d])]),
    ) as Scores,
    reviewStatus: row.reviewStatus,
    verifiedOn: row.verifiedOn,
    provenance: research + 'data/core-technologies.csv#L' + (i + 2),
    profileSource:
      research + 'technologies/' + row.category + '/' + row.id + '.md',
    officialSource: row.official_source,
    sourceTitle: row.source_title,
    lifecycle: row.id === 'nodejs' ? nodeLifecycle : [],
  };
  validateRecord(record);
  return record;
});
if (new Set(catalog.map((record) => record.id)).size !== catalog.length)
  throw new Error('Duplicate catalog IDs.');

type LifecycleStatus =
  LifecycleEvidence['status'] | 'stale' | 'conflicting' | 'unknown';
export function assessLifecycle(
  record: CatalogRecord,
  version: string,
  asOf: string,
): { status: LifecycleStatus; evidence: LifecycleEvidence[] } {
  checkDate(asOf);
  const evidence = record.lifecycle.filter(
    (item) => item.version === version && item.observedOn <= asOf,
  );
  const current = evidence.filter((item) => item.validThrough >= asOf);
  const statuses = new Set(current.map((item) => item.status));
  if (statuses.size > 1) return { status: 'conflicting', evidence };
  return {
    status: current[0]?.status ?? (evidence.length ? 'stale' : 'unknown'),
    evidence,
  };
}
