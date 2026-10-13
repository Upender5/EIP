import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { searchRepository } from '../../src/core/repository-search.js';

describe('searchRepository', () => {
  let root: string;

  async function putFile(
    relativePath: string,
    contents: string,
  ): Promise<void> {
    const absolutePath = path.join(root, ...relativePath.split('/'));
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, contents, 'utf8');
  }

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'eip-repository-search-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('finds an exact literal match', async () => {
    await putFile('src/example.ts', 'const value = "needle";');

    const result = await searchRepository(root, 'needle');

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      path: 'src/example.ts',
      line: 1,
      column: 16,
      text: 'needle',
    });
    expect(result.complete).toBe(true);
  });

  it('matches without regard to case by default', async () => {
    await putFile('example.txt', 'Needle NEEDLE needle');

    const result = await searchRepository(root, 'needle');

    expect(result.matches).toHaveLength(3);
  });

  it('supports case-sensitive matching when requested', async () => {
    await putFile('example.txt', 'Needle needle');

    const result = await searchRepository(root, 'needle', {
      caseSensitive: true,
    });

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.index).toBe(7);
  });

  it('treats regular-expression metacharacters as literal text', async () => {
    await putFile('example.txt', 'a+b .* [x] foo?');

    for (const query of ['a+b', '.*', '[x]', 'foo?']) {
      const result = await searchRepository(root, query);
      expect(result.matches).toHaveLength(1);
      expect(result.matches[0]?.text).toBe(query);
    }
  });

  it('rejects an empty query', async () => {
    await expect(searchRepository(root, '')).rejects.toThrow(
      'must not be empty',
    );
  });

  it('rejects a whitespace-only query', async () => {
    await expect(searchRepository(root, '   \t')).rejects.toThrow(
      'must not be empty',
    );
  });

  it('rejects a query longer than the configured hard limit', async () => {
    await expect(searchRepository(root, 'x'.repeat(501))).rejects.toThrow(
      'no longer than 500',
    );
  });

  it('returns a successful empty result when nothing matches', async () => {
    await putFile('example.txt', 'nothing relevant here');

    const result = await searchRepository(root, 'needle');

    expect(result.matches).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(result.complete).toBe(true);
  });

  it('reports UTF-16 offsets correctly when an emoji precedes a match', async () => {
    await putFile('example.txt', '\uD83D\uDE00 needle');

    const result = await searchRepository(root, 'needle');

    expect(result.matches[0]).toMatchObject({
      index: 3,
      line: 1,
      column: 4,
    });
  });

  it('returns non-overlapping literal matches', async () => {
    await putFile('example.txt', 'banana');

    const result = await searchRepository(root, 'ana');

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]?.index).toBe(1);
  });

  it('calculates line and column correctly for CRLF text', async () => {
    await putFile('example.txt', 'first\r\n  needle here\r\nlast');

    const result = await searchRepository(root, 'needle');

    expect(result.matches[0]).toMatchObject({
      line: 2,
      column: 3,
      index: 9,
    });
  });

  it('marks results truncated only when another match exists beyond the limit', async () => {
    await putFile('example.txt', 'hit hit hit');

    const limited = await searchRepository(root, 'hit', {
      maxMatches: 2,
    });

    expect(limited.matches).toHaveLength(2);
    expect(limited.truncated).toBe(true);
    expect(limited.complete).toBe(false);

    await putFile('example.txt', 'hit hit');

    const exactLimit = await searchRepository(root, 'hit', {
      maxMatches: 2,
    });

    expect(exactLimit.matches).toHaveLength(2);
    expect(exactLimit.truncated).toBe(false);
    expect(exactLimit.complete).toBe(true);
  });

  it('returns matches in stable path and position order', async () => {
    await putFile('z-last.txt', 'hit hit');
    await putFile('a-first.txt', 'hit');
    await putFile('m-middle.txt', 'hit');

    const result = await searchRepository(root, 'hit');

    expect(result.matches.map((match) => match.path)).toEqual([
      'a-first.txt',
      'm-middle.txt',
      'z-last.txt',
      'z-last.txt',
    ]);
    expect(result.matches.map((match) => match.index)).toEqual([0, 0, 0, 4]);
  });

  it('supports file paths containing spaces', async () => {
    await putFile('src/my module/example file.ts', 'needle');

    const result = await searchRepository(root, 'needle');

    expect(result.matches[0]?.path).toBe('src/my module/example file.ts');
  });

  it('limits the search to a requested subdirectory', async () => {
    await putFile('src/inside.ts', 'needle');
    await putFile('docs/outside.md', 'needle');

    const result = await searchRepository(root, 'needle', {
      subdirectory: 'src',
    });

    expect(result.matches.map((match) => match.path)).toEqual([
      'src/inside.ts',
    ]);
  });

  it('rejects a subdirectory that escapes the repository root', async () => {
    await expect(
      searchRepository(root, 'needle', {
        subdirectory: '../outside',
      }),
    ).rejects.toThrow('within the repository root');
  });

  it('rejects an absolute subdirectory argument', async () => {
    await expect(
      searchRepository(root, 'needle', {
        subdirectory: path.resolve(root, 'src'),
      }),
    ).rejects.toThrow('relative path');
  });

  it('honors .gitignore rules', async () => {
    await putFile('.gitignore', 'ignored.txt\nignored-dir/\n');
    await putFile('visible.txt', 'needle');
    await putFile('ignored.txt', 'needle');
    await putFile('ignored-dir/secret.txt', 'needle');

    const result = await searchRepository(root, 'needle');

    expect(result.matches.map((match) => match.path)).toEqual(['visible.txt']);
  });

  it('skips files that exceed the per-file byte limit and reports incomplete coverage', async () => {
    await putFile('small.txt', 'hit');
    await putFile('large.txt', 'this file is larger than five bytes');

    const result = await searchRepository(root, 'hit', {
      maxFileBytes: 5,
    });

    expect(result.matches.map((match) => match.path)).toEqual(['small.txt']);
    expect(result.filesSkipped).toBe(1);
    expect(
      result.warnings.some((warning) => warning.includes('large.txt')),
    ).toBe(true);
    expect(result.complete).toBe(false);
  });

  it('reports files omitted when maxFiles is reached', async () => {
    await putFile('a.txt', 'hit');
    await putFile('b.txt', 'hit');
    await putFile('c.txt', 'hit');

    const result = await searchRepository(root, 'hit', {
      maxFiles: 2,
    });

    expect(result.filesSearched).toBe(2);
    expect(result.filesOmitted).toBe(1);
    expect(result.complete).toBe(false);
  });

  it('rejects invalid resource limits', async () => {
    await expect(
      searchRepository(root, 'hit', { maxMatches: 0 }),
    ).rejects.toThrow('maxMatches');

    await expect(
      searchRepository(root, 'hit', { maxFiles: 10_001 }),
    ).rejects.toThrow('maxFiles');

    await expect(
      searchRepository(root, 'hit', { maxFileBytes: 10 * 1_048_576 + 1 }),
    ).rejects.toThrow('maxFileBytes');
  });
});
