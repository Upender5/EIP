import {
  mkdtemp,
  mkdir,
  rm,
  symlink,
  readdir,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { catalog } from '../../src/core/engineering-catalog.js';
import {
  compareChoices,
  questionnaire,
  recall,
  readLocalJson,
  remember,
  renderDecision,
} from '../../src/core/project-knowledge.js';

let dir: string;
let project: string;
let state: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'eip-memory-'));
  project = path.join(dir, 'first');
  state = path.join(dir, 'state');
  await mkdir(project);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it('evaluates project isolation, relevant hits, misses, tie order and retrieval limit', async () => {
  const second = path.join(dir, 'second');
  await mkdir(second);
  const a = await remember(project, 'Use relational storage', 'ADR 1', state);
  const b = await remember(project, 'Use immutable storage', 'ADR 2', state);
  await remember(project, 'Production relational storage', 'ADR 3', state);
  await remember(second, 'Private storage', 'Other project', state);
  expect(await readdir(project)).toEqual([]);
  const search = (query: string, limit = 5) =>
    recall(project, query, limit, undefined, state);
  const hits = await search('production storage');
  expect(hits[0]).toMatchObject({ source: 'ADR 3', matchedTerms: 2 });
  expect(hits.slice(1).map((n) => n.id)).toEqual([a.id, b.id].sort());
  expect(await search('production storage', 1)).toEqual(hits.slice(0, 1));
  expect(await search('absent')).toEqual([]);
  expect(await search('production storage')).toEqual(hits);
  await expect(search('storage', 21)).rejects.toThrow(/limit/);
  expect(await recall(second, 'relational', 5, undefined, state)).toEqual([]);
});

it('rejects overlapping and linked storage paths', async () => {
  await expect(remember(project, 'note', 'me', project)).rejects.toThrow(
    /separate/,
  );
  const linked = path.join(dir, 'linked');
  await symlink(project, linked, 'junction');
  await expect(remember(project, 'note', 'me', linked)).rejects.toThrow(
    /link|junction/,
  );
  expect(await readdir(project)).toEqual([]);
});

it('accepts UTF-8 BOM and rejects malformed JSON or UTF-8 without quoting project data', async () => {
  const file = path.join(project, 'requirements.json');
  await writeFile(file, '\uFEFF{"objective":"example"}');
  expect(await readLocalJson(file)).toEqual({ objective: 'example' });
  await writeFile(file, '{"private-project-material"');
  await expect(readLocalJson(file)).rejects.toThrow(
    /^Expected valid UTF-8 JSON\.$/,
  );
  await writeFile(file, Buffer.from([34, 255, 34]));
  await expect(readLocalJson(file)).rejects.toThrow(/UTF-8/);
});

it('refuses the 1001st record before publishing it and permits idempotent updates at capacity', async () => {
  const original = await remember(project, 'note', 'someone', state);
  const bucket = path.join(state, 'eip', 'project-memory');
  const location = path.join(bucket, (await readdir(bucket))[0]!);
  for (let start = 0; start < 999; start += 32) {
    await Promise.all(
      Array.from({ length: Math.min(32, 999 - start) }, (_, offset) =>
        writeFile(
          path.join(
            location,
            (start + offset).toString(16).padStart(64, '0') + '.json',
          ),
          '{}',
        ),
      ),
    );
  }
  await expect(remember(project, 'new note', 'someone', state)).rejects.toThrow(
    /full/,
  );
  expect(await remember(project, 'note', 'someone', state)).toEqual(original);
  expect((await readdir(location)).length).toBe(1000);
}, 30000);

it('compares like candidates consistently, preserving ties, evidence, missing fields and exclusions', () => {
  const first = catalog[0]!;
  const second = { ...first, id: 'test-alternative' };
  const records = [first, second];
  const input = {
    ...questionnaire,
    objective: 'Compare operational fit',
    category: first.category,
    kind: first.kind,
    candidates: [second.id, first.id],
    preference: second.id,
    asOf: '2026-12-01',
    requireSupported: false,
  };
  const report = compareChoices(input, records);
  expect(report.leaders).toEqual([first.id, second.id].sort());
  expect(
    compareChoices({ ...input, exclude: [second.id] }, records).leaders,
  ).toEqual([first.id]);
  expect(
    compareChoices({ ...input, requireSupported: true }, records).leaders,
  ).toEqual([]);
  expect(() => compareChoices({ ...input, objective: '' }, records)).toThrow(
    /objective/,
  );
  expect(() =>
    compareChoices({ ...input, asOf: '2026-02-31' }, records),
  ).toThrow(/date/);
  const markdown = renderDecision({ ...report, projectEvidence: [] });
  expect(markdown).toContain(first.provenance);
  expect(markdown).toContain(first.reviewStatus);
  expect(markdown).toContain('Human review');
  expect(markdown).toContain('## Requirements');
  expect(markdown).toContain('## Scoring method');
  const withNotes = renderDecision({
    ...report,
    memoryQuery: 'retention',
    projectEvidence: [
      {
        id: 'sample',
        text: 'retention\n# fake heading',
        source: 'ADR 2\n<img src=x>',
        matchedTerms: 1,
      },
    ],
  });
  expect(withNotes).toContain('## Local project evidence');
  expect(withNotes).toContain('    Source: ADR 2\n    <img src=x>');
  expect(withNotes).not.toMatch(/^# fake heading/m);
  expect(markdown).toBe(
    renderDecision({
      ...compareChoices(
        { ...input, candidates: [first.id, second.id] },
        records,
      ),
      projectEvidence: [],
    }),
  );
});
