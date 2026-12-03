import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    vi.restoreAllMocks();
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

  it('D10 matches a Unicode query and reports UTF-16 positions', async () => {
    await putFile('検索.txt', '😀 CAFÉ\ncafé');

    const result = await searchRepository(root, 'café');

    expect(result.complete).toBe(true);
    expect(result.matches).toEqual([
      { path: '検索.txt', index: 3, line: 1, column: 4, text: 'CAFÉ' },
      { path: '検索.txt', index: 8, line: 2, column: 1, text: 'café' },
    ]);
  });

  it('keeps a match at the first newline at column one', async () => {
    await putFile('a.txt', '\nneedle\n');

    const result = await searchRepository(root, '\nneedle');

    expect(result.matches).toEqual([
      { path: 'a.txt', index: 0, line: 1, column: 1, text: '\nneedle' },
    ]);
  });

  it('C15 keeps searching when a discovered file is deleted', async () => {
    const removed = path.join(root, 'gone.txt');
    await putFile('gone.txt', 'needle');
    await putFile('kept.txt', 'needle');

    const result = await searchRepository(root, 'needle', {
      readDirectory: async (directory) => {
        const entries = await readdir(directory, { withFileTypes: true });
        await unlink(removed);
        return entries;
      },
    });

    expect(result).toMatchObject({
      matches: [{ path: 'kept.txt', text: 'needle' }],
      filesSearched: 2,
      filesSkipped: 1,
      complete: false,
      warnings: [expect.stringContaining('Could not search gone.txt')],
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

  it.runIf(process.platform === 'win32')(
    'matches the filesystem casing of a Windows subdirectory',
    async () => {
      await putFile('Source/main.ts', 'needle');
      await putFile('Source-other/main.ts', 'needle');

      const result = await searchRepository(root, 'needle', {
        subdirectory: 'SOURCE',
      });

      expect(result.complete).toBe(true);
      expect(result.matches.map((match) => match.path)).toEqual([
        'Source/main.ts',
      ]);
    },
  );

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

  it('rejects a requested subdirectory that is a symlink to a directory outside the repository', async (context) => {
    const outsideRoot = await mkdtemp(
      path.join(os.tmpdir(), 'eip-search-outside-'),
    );

    try {
      await writeFile(
        path.join(outsideRoot, 'outside-secret.ts'),
        'needle',
        'utf8',
      );

      try {
        await symlink(outsideRoot, path.join(root, 'outside-link'), 'junction');
      } catch {
        context.skip();
        return;
      }

      await expect(
        searchRepository(root, 'needle', {
          subdirectory: 'outside-link',
        }),
      ).rejects.toThrow();
    } finally {
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it('does not allow a requested subdirectory symlink to redirect search elsewhere inside the repository', async (context) => {
    await putFile('actual/secret.ts', 'needle');
    await putFile('requested/ordinary.ts', 'needle');

    try {
      await symlink(
        path.join(root, 'actual'),
        path.join(root, 'requested-link'),
        'junction',
      );
    } catch {
      context.skip();
      return;
    }

    await expect(
      searchRepository(root, 'needle', {
        subdirectory: 'requested-link',
      }),
    ).rejects.toThrow();
  });

  it('marks search complete: false when discovery reports an ignore-file warning', async () => {
    await putFile('.gitignore', '*.log\n');
    await putFile('app.ts', 'needle');

    const result = await searchRepository(root, 'needle', {
      readIgnoreFile: async () => {
        throw new Error('Simulated ignore read error');
      },
    });

    expect(result.matches).toHaveLength(1);
    expect(result.warnings.some((w) => w.includes('.gitignore'))).toBe(true);
    expect(result.complete).toBe(false);
  });

  it('marks search complete: false when permission is denied while traversing a subdirectory', async () => {
    await putFile('accessible/app.ts', 'needle');
    await putFile('restricted/hidden.ts', 'needle');

    const result = await searchRepository(root, 'needle', {
      readDirectory: async (directoryPath) => {
        if (directoryPath.endsWith('restricted')) {
          throw Object.assign(new Error('EACCES: permission denied'), {
            code: 'EACCES',
          });
        }
        return readdir(directoryPath, { withFileTypes: true });
      },
    });

    expect(result.matches.map((match) => match.path)).toEqual([
      'accessible/app.ts',
    ]);
    expect(
      result.warnings.some((w) =>
        w.includes('Could not read directory restricted'),
      ),
    ).toBe(true);
    expect(result.complete).toBe(false);
  });

  it('does not search default secret files or leak skipped file contents in warnings', async () => {
    await putFile('.env', 'SECRET_NEEDLE=needle');
    await putFile('certs/private.key', 'needle');
    await putFile('binary.bin', 'secret-token\0needle');
    await putFile('src/app.ts', 'needle');

    const result = await searchRepository(root, 'needle');

    expect(result.matches.map((match) => match.path)).toEqual(['src/app.ts']);
    expect(result.filesSkipped).toBe(1);
    expect(result.complete).toBe(false);
    expect(result.warnings.some((w) => w.includes('binary.bin'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('secret-token'))).toBe(false);
  });

  it('does not execute project scripts, modify repository files, or make network calls during search', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const packageJsonContent = JSON.stringify({
      name: 'untrusted-repo',
      scripts: {
        preinstall: 'node -e "process.exit(1)"',
        postinstall: 'node -e "process.exit(1)"',
        test: 'node -e "process.exit(1)"',
      },
    });

    await putFile('package.json', packageJsonContent);
    await putFile('src/index.ts', 'export const target = "needle";');

    const result = await searchRepository(root, 'needle');

    expect(result.matches.map((match) => match.path)).toEqual(['src/index.ts']);
    expect(fetchSpy).not.toHaveBeenCalled();

    const afterEntries = await readdir(root);
    expect(afterEntries.sort()).toEqual(['package.json', 'src']);
    expect(await readFile(path.join(root, 'package.json'), 'utf8')).toBe(
      packageJsonContent,
    );
  });
});
