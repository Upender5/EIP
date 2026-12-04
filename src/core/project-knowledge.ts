import { createHash } from 'node:crypto';
import { mkdir, open, opendir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import {
  assessLifecycle,
  catalog,
  dimensions,
  scoreRecord,
  scoringModel,
  type CatalogRecord,
} from './engineering-catalog.js';
import {
  inspectUnlinkedPath,
  isSameFilesystemEntry,
  resolveRepositoryDirectory,
} from './repository-path.js';

function boundedText(value: unknown, name: string, max: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    Buffer.byteLength(value) > max ||
    value.includes('\0')
  )
    throw new Error(`Invalid ${name} (maximum ${max} bytes).`);
  return value.trim();
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Open a bounded regular file and verify its identity before reading any bytes. */
export async function readLocalJson(
  file: string,
  maxBytes = 32_768,
): Promise<unknown> {
  const before = await inspectUnlinkedPath(file);
  if (!before.isFile() || before.nlink !== 1 || before.size > maxBytes)
    throw new Error('Expected a bounded, unlinked regular file.');
  const handle = await open(file, 'r');
  try {
    const actual = await handle.stat();
    if (
      !isSameFilesystemEntry(before, actual) ||
      actual.nlink !== 1 ||
      !actual.isFile()
    )
      throw new Error('File changed while opening.');
    const bytes = Buffer.alloc(maxBytes + 1);
    let used = 0;
    while (used < bytes.length) {
      const part = await handle.read(bytes, used, bytes.length - used, used);
      if (!part.bytesRead) break;
      used += part.bytesRead;
    }
    if (used > maxBytes) throw new Error('File is too large.');
    try {
      return JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(
          bytes.subarray(0, used),
        ),
      ) as unknown;
    } catch {
      throw new Error('Expected valid UTF-8 JSON.');
    }
  } finally {
    await handle.close();
  }
}

function missing(err: unknown): boolean {
  return object(err) && err.code === 'ENOENT';
}

function contains(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith('..' + path.sep) &&
      !path.isAbsolute(relative))
  );
}

async function memoryDirectory(
  repo: string,
  create: boolean,
  stateDir?: string,
) {
  const root = await resolveRepositoryDirectory(repo);
  const state =
    stateDir ??
    (process.platform === 'win32'
      ? (process.env.LOCALAPPDATA ?? path.join(homedir(), 'AppData', 'Local'))
      : (process.env.XDG_STATE_HOME ??
        path.join(homedir(), '.local', 'state')));
  if (!path.isAbsolute(state))
    throw new Error('Project memory needs an absolute state directory.');
  const storage = path.resolve(state, 'eip', 'project-memory');
  if (contains(root, storage) || contains(storage, root))
    throw new Error('Project and memory storage must be separate directories.');
  const stats = await inspectUnlinkedPath(root);
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        process.platform === 'win32' ? root.toLowerCase() : root,
        stats.dev,
        stats.ino,
      ]),
    )
    .digest('hex');
  const target = path.join(storage, key);
  let dir = path.parse(target).root;
  for (const name of path.relative(dir, target).split(path.sep)) {
    dir = path.join(dir, name);
    try {
      if (!(await inspectUnlinkedPath(dir)).isDirectory())
        throw new Error('Invalid project memory directory.');
      continue;
    } catch (err) {
      if (!missing(err)) throw err;
    }
    if (create) {
      try {
        await mkdir(dir, { mode: 0o700 });
      } catch (err) {
        if (!object(err) || err.code !== 'EEXIST') throw err;
      }
    }
    try {
      if (!(await inspectUnlinkedPath(dir)).isDirectory())
        throw new Error('Invalid project memory directory.');
    } catch (err) {
      if (!create && missing(err)) return undefined;
      throw err;
    }
  }
  return dir;
}

function memoryRecord(text: unknown, source: unknown) {
  const record = {
    text: boundedText(text, 'note', 4096),
    source: boundedText(source, 'source', 512),
  };
  const id = createHash('sha256').update(JSON.stringify(record)).digest('hex');
  return { id, ...record };
}

export async function remember(
  repo: string,
  text: string,
  source: string,
  stateDir?: string,
) {
  const record = memoryRecord(text, source);
  const dir = await memoryDirectory(repo, true, stateDir);
  if (!dir) throw new Error('Project memory directory unavailable.');
  const temp = path.join(dir, 'pending.tmp');
  const handle = await open(temp, 'wx', 0o600).catch((err) => {
    if (object(err) && err.code === 'EEXIST')
      throw new Error(
        'A project memory write is pending. Retry after it finishes. If interrupted, remove the pending.tmp file after confirming no writer is running: ' +
          temp,
      );
    throw err;
  });
  let published = false;
  try {
    try {
      let count = 0;
      let duplicate = false;
      for await (const entry of await opendir(dir)) {
        if (entry.name === 'pending.tmp') continue;
        if (entry.name === record.id + '.json') duplicate = true;
        if (++count > 1000)
          throw new Error('Project memory exceeds the 1000-entry limit.');
      }
      if (!duplicate && count >= 1000)
        throw new Error('Project memory is full (1000 entries).');
      await handle.writeFile(JSON.stringify(record));
    } finally {
      await handle.close();
    }
    await rename(temp, path.join(dir, record.id + '.json'));
    published = true;
  } finally {
    if (!published)
      await unlink(temp).catch((err) => {
        if (!missing(err)) throw err;
      });
  }
  return record;
}

function tokens(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

export async function recall(
  repo: string,
  query: string,
  limit = 5,
  signal?: AbortSignal,
  stateDir?: string,
) {
  const terms = tokens(boundedText(query, 'query', 512));
  if (!terms.size || !Number.isInteger(limit) || limit < 1 || limit > 20)
    throw new Error(
      'Use a query with words and a result limit between 1 and 20.',
    );
  const hits: (ReturnType<typeof memoryRecord> & { matchedTerms: number })[] =
    [];
  const dir = await memoryDirectory(repo, false, stateDir);
  if (!dir) return hits;
  let count = 0;
  for await (const entry of await opendir(dir)) {
    signal?.throwIfAborted();
    if (entry.name === 'pending.tmp') continue;
    if (++count > 1000)
      throw new Error('Project memory exceeds the 1000-entry scan limit.');
    if (!/^[a-f0-9]{64}\.json$/.test(entry.name))
      throw new Error('Unrecognized project memory entry.');
    const raw = await readLocalJson(path.join(dir, entry.name));
    if (!object(raw)) throw new Error('Invalid project memory record.');
    const record = memoryRecord(raw.text, raw.source);
    if (record.id !== raw.id || entry.name !== record.id + '.json')
      throw new Error('Project memory record failed integrity check.');
    const words = tokens(record.source + ' ' + record.text);
    const matchedTerms = [...terms].filter((term) => words.has(term)).length;
    if (matchedTerms) hits.push({ ...record, matchedTerms });
  }
  return hits
    .sort((a, b) => b.matchedTerms - a.matchedTerms || (a.id < b.id ? -1 : 1))
    .slice(0, limit);
}

export const questionnaire = {
  objective: '',
  category: '',
  kind: 'technology',
  candidates: [] as string[],
  asOf: '',
  versions: {},
  requireSupported: true,
  exclude: [] as string[],
  preference: '',
  weights: Object.fromEntries(dimensions.map((d) => [d, 10])),
  constraints: [] as string[],
  memoryQuery: '',
};

function strings(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length > 32)
    throw new Error(`Invalid ${name} list (maximum 32 entries).`);
  return [...new Set(value.map((item) => boundedText(item, name, 512)))];
}

export function compareChoices(
  input: unknown,
  records: readonly CatalogRecord[] = catalog,
) {
  if (!object(input)) throw new Error('Expected a questionnaire object.');
  for (const key of Object.keys(input))
    if (!Object.hasOwn(questionnaire, key))
      throw new Error(`Unknown questionnaire field: ${key}`);
  const missingFields = [
    'objective',
    'category',
    'kind',
    'asOf',
    'candidates',
    'requireSupported',
  ].filter(
    (key) =>
      input[key] === undefined ||
      input[key] === '' ||
      (Array.isArray(input[key]) && !input[key].length),
  );
  if (missingFields.length)
    throw new Error(
      'Complete questionnaire fields: ' + missingFields.join(', '),
    );
  const objective = boundedText(input.objective, 'objective', 1024);
  const category = boundedText(input.category, 'category', 128);
  const asOf = boundedText(input.asOf, 'asOf', 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
    !Number.isFinite(Date.parse(asOf)) ||
    new Date(asOf).toISOString().slice(0, 10) !== asOf
  )
    throw new Error('Use a valid YYYY-MM-DD assessment date.');
  const { kind, requireSupported } = input;
  if (
    (kind !== 'technology' && kind !== 'pattern') ||
    typeof requireSupported !== 'boolean'
  )
    throw new Error('Invalid kind or lifecycle requirement.');
  const candidates = strings(input.candidates, 'candidates').sort();
  const exclude = strings(input.exclude ?? [], 'exclude');
  const constraints = strings(input.constraints ?? [], 'constraints');
  const preference = input.preference
    ? boundedText(input.preference, 'preference', 128)
    : '';
  const memoryQuery = input.memoryQuery
    ? boundedText(input.memoryQuery, 'memoryQuery', 512)
    : '';
  const versions = input.versions ?? {};
  if (!object(versions)) throw new Error('Expected candidate version mapping.');
  for (const [id, v] of Object.entries(versions)) {
    if (!candidates.includes(id))
      throw new Error('Version for unknown candidate: ' + id);
    boundedText(v, 'version', 128);
  }
  if (
    [...exclude, ...(preference ? [preference] : [])].some(
      (id) => !candidates.includes(id),
    )
  )
    throw new Error('Preference and exclusions must identify candidates.');
  const supplied = input.weights ?? questionnaire.weights;
  if (!object(supplied) || Object.keys(supplied).length !== dimensions.length)
    throw new Error('Specify one weight per score dimension.');
  const weights = {} as Record<(typeof dimensions)[number], number>;
  for (const d of dimensions) {
    const w = supplied[d];
    if (typeof w !== 'number' || !Number.isFinite(w) || w < 0 || w > 100)
      throw new Error('Invalid weight: ' + d);
    weights[d] = w;
  }
  if (!Object.values(weights).some((w) => w > 0))
    throw new Error('At least one weight must be positive.');
  const alternatives = candidates
    .map((id) => {
      const record = records.find((r) => r.id === id);
      if (!record) throw new Error('Unknown catalog candidate: ' + id);
      const version = Object.hasOwn(versions, id) ? String(versions[id]) : '';
      const lifecycle = assessLifecycle(record, version, asOf);
      const reasons = [];
      if (record.category !== category || record.kind !== kind)
        reasons.push('Outside requested category or kind.');
      if (exclude.includes(id))
        reasons.push('Excluded by project requirement.');
      if (requireSupported && lifecycle.status === 'unsupported')
        reasons.push('Version is unsupported.');
      const eligibility = reasons.length
        ? 'excluded'
        : requireSupported && lifecycle.status !== 'supported'
          ? 'insufficient-evidence'
          : 'eligible';
      return {
        id,
        name: record.name,
        version,
        eligibility,
        constraintsAwaitingConfirmation: constraints,
        reasons,
        lifecycle,
        score: scoreRecord(record, weights),
        scores: record.scores,
        reviewStatus: record.reviewStatus,
        confidence:
          record.reviewStatus === 'baseline' || lifecycle.status !== 'supported'
            ? 'limited'
            : 'reviewed research and current lifecycle evidence',
        verifiedOn: record.verifiedOn,
        profileSource: record.profileSource,
        provenance: record.provenance,
        officialSource: record.officialSource,
        strengths: record.strengths,
        limitations: record.limitations,
      };
    })
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const eligible = alternatives.filter((a) => a.eligibility === 'eligible');
  const leaders = eligible
    .filter((a) => a.score === eligible[0]?.score)
    .map((a) => a.id);
  return {
    objective,
    category,
    kind,
    asOf,
    requireSupported,
    weights,
    scoringModel,
    exclude,
    constraints,
    preference,
    memoryQuery,
    alternatives,
    leaders,
    decision:
      'Human review required before selection. Verify project constraints, lifecycle evidence and research status.',
  };
}

export async function engineeringReport(
  repo: string,
  input: unknown,
  signal?: AbortSignal,
) {
  await resolveRepositoryDirectory(repo);
  const comparison = compareChoices(input);
  const projectEvidence = comparison.memoryQuery
    ? await recall(repo, comparison.memoryQuery, 5, signal)
    : [];
  return { ...comparison, projectEvidence };
}

export function renderDecision(
  report: Awaited<ReturnType<typeof engineeringReport>>,
) {
  // Keep user and catalog text literal, including embedded Markdown and HTML.
  const literal = (text: string) =>
    text
      .split(/\r\n|[\n\r\u2028\u2029]/u)
      .map((line) => '    ' + line)
      .join('\n');
  const { alternatives, projectEvidence, decision } = report;
  const lines = [
    '# Engineering decision record',
    '',
    '## Objective',
    '',
    literal(report.objective),
    '',
    '## Requirements',
    '',
    literal(
      [
        'Category: ' + report.category + ' (' + report.kind + ')',
        'Require current version support: ' +
          (report.requireSupported ? 'yes' : 'no'),
        'Explicit exclusions: ' + (report.exclude.join(', ') || 'none'),
        'User preference: ' + (report.preference || 'unspecified'),
        ...report.constraints.map(
          (c) => 'Constraint awaiting confirmation: ' + c,
        ),
      ].join('\n'),
    ),
    '',
    '## Comparative result',
    '',
    report.leaders.length
      ? 'Highest scoring eligible candidates'
      : 'No candidate meets the assessed eligibility requirements.',
    '',
    ...report.leaders.map(literal),
    '',
    '## Alternatives',
    '',
  ];
  for (const candidate of alternatives) {
    lines.push(
      literal(
        [
          candidate.name + ' (' + candidate.id + ')',
          'Eligibility: ' + candidate.eligibility,
          'Weighted baseline: ' + candidate.score + '/100',
          'Confidence: ' + candidate.confidence,
          'Version: ' + (candidate.version || 'unspecified'),
          'Lifecycle: ' + candidate.lifecycle.status + ' as of ' + report.asOf,
          'Research: ' +
            candidate.reviewStatus +
            ', verified ' +
            candidate.verifiedOn,
          ...candidate.reasons,
          ...candidate.strengths.map((s) => 'Strength: ' + s),
          ...candidate.limitations.map((s) => 'Limitation: ' + s),
          'Catalog record: ' + candidate.provenance,
          'Research profile: ' + candidate.profileSource,
          'Official reference: ' + candidate.officialSource,
          ...candidate.lifecycle.evidence.map(
            (item) =>
              'Lifecycle evidence (' +
              item.observedOn +
              ' through ' +
              item.validThrough +
              '): ' +
              item.basis +
              ' [' +
              item.status +
              '] ' +
              item.source,
          ),
          'Dimension scores: ' +
            dimensions.map((d) => d + '=' + candidate.scores[d]).join(', '),
        ].join('\n'),
      ),
      '',
    );
  }
  lines.push(
    '## Scoring method',
    '',
    literal(
      'Weighted baseline = round(sum(dimension score × percentage weight) / 5).\n' +
        dimensions.map((d) => d + ': ' + report.weights[d] + '%').join('\n') +
        '\nMethodology: ' +
        report.scoringModel,
    ),
    '',
    '## Local project evidence',
    '',
    report.memoryQuery
      ? literal('Search: ' + report.memoryQuery)
      : 'No project memory search requested.',
    '',
    ...(report.memoryQuery && !projectEvidence.length
      ? ['No matching project notes.', '']
      : []),
    ...projectEvidence.flatMap((note) => [
      literal(note.text + '\nSource: ' + note.source + '\nNote ID: ' + note.id),
      '',
    ]),
    '## Pending human decision',
    '',
    decision,
    '',
  );
  return lines.join('\n');
}
