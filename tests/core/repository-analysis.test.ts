import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { analyzeRepository } from '../../src/core/repository-analysis.js';

describe('Stage 4 repository analysis', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip analysis café '));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function put(relative: string, content: string): Promise<void> {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }

  it('summarizes a mixed Node, Python, and Docker repository using the same inventory for search', async () => {
    await put('.gitignore', 'ignored/\n');
    await put('.env.local', 'needle');
    await put('ignored/example.js', 'needle');
    await put('Dockerfile', 'FROM scratch\n');
    await put('node/package.json', '{}');
    await put('node/src/index.js', 'needle');
    await put('python/main.py', 'needle');
    await put('python/pyproject.toml', '[project]\nname = "fixture"');

    const result = await analyzeRepository(root, { query: 'NEEDLE' });

    expect(result).toMatchObject({
      root,
      complete: true,
      warnings: [],
      files: [
        '.gitignore',
        'Dockerfile',
        'node/package.json',
        'node/src/index.js',
        'python/main.py',
        'python/pyproject.toml',
      ],
      structure: {
        fileCount: 6,
        rootFileCount: 2,
        topLevelDirectories: [
          { path: 'node', fileCount: 2 },
          { path: 'python', fileCount: 2 },
        ],
        extensions: [
          { extension: null, fileCount: 2 },
          { extension: '.js', fileCount: 1 },
          { extension: '.json', fileCount: 1 },
          { extension: '.py', fileCount: 1 },
          { extension: '.toml', fileCount: 1 },
        ],
      },
      signals: [
        { technology: 'Docker', manifest: 'Dockerfile', sourcePresent: null },
        {
          technology: 'Node.js',
          manifest: 'node/package.json',
          sourcePresent: true,
        },
        {
          technology: 'Python',
          manifest: 'python/pyproject.toml',
          sourcePresent: true,
        },
      ],
      search: {
        filesSearched: 6,
        matches: [
          { path: 'node/src/index.js', line: 1, column: 1, text: 'needle' },
          { path: 'python/main.py', line: 1, column: 1, text: 'needle' },
        ],
      },
    });
  });

  it('omits a directory with malformed ignore rules and attributes partial results by phase', async () => {
    await put('Dockerfile', 'FROM scratch\n');
    await put('docker-compose.yml', 'services: [');
    await put('binary.dat', 'needle\0');
    await put('nested/.gitignore', 'invalid\0');
    await put('nested/private.txt', 'needle');

    const result = await analyzeRepository(root, { query: 'needle' });

    expect(result.complete).toBe(false);
    expect(result.files).toEqual([
      'Dockerfile',
      'binary.dat',
      'docker-compose.yml',
    ]);
    expect(result.signals).toEqual([
      { technology: 'Docker', manifest: 'Dockerfile', sourcePresent: null },
    ]);
    expect(result.search).toMatchObject({
      matches: [],
      filesSearched: 3,
      filesSkipped: 1,
    });
    expect(result.warnings).toEqual([
      {
        phase: 'discovery',
        message: expect.stringContaining('nested/.gitignore'),
      },
      {
        phase: 'detection',
        message: expect.stringContaining('docker-compose.yml'),
      },
      { phase: 'search', message: expect.stringContaining('binary.dat') },
    ]);
  });

  it('returns a complete empty summary when search is omitted', async () => {
    expect(await analyzeRepository(root)).toEqual({
      root,
      files: [],
      structure: {
        fileCount: 0,
        rootFileCount: 0,
        topLevelDirectories: [],
        extensions: [],
      },
      signals: [],
      search: null,
      warnings: [],
      complete: true,
    });
  });

  it('propagates a discovery budget warning without duplicating it', async () => {
    await put('one.txt', '');
    await put('two.txt', '');

    const result = await analyzeRepository(root, {
      query: 'needle',
      maxEntries: 1,
    });

    expect(result.complete).toBe(false);
    expect(result.files).toEqual([]);
    expect(result.warnings).toEqual([
      {
        phase: 'discovery',
        message: expect.stringContaining('1-entry budget'),
      },
    ]);
  });
});
