import {
  mkdtemp,
  mkdir,
  rm,
  symlink,
  writeFile,
  readFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { discoverFiles } from '../../src/core/file-discovery.js';

describe('discoverFiles', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip-discovery-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function putFile(
    relativePath: string,
    contents = 'test',
  ): Promise<void> {
    const target = path.join(root, relativePath);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
  }

  it('returns no files for an empty directory', async () => {
    const result = await discoverFiles(root);

    expect(result.files).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('discovers a single file', async () => {
    await putFile('main.ts');

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['main.ts']);
  });

  it('discovers files recursively in nested directories', async () => {
    await putFile('src/main.ts');
    await putFile('src/core/parser.ts');
    await putFile('README.md');

    const result = await discoverFiles(root);

    expect(result.files).toEqual([
      'README.md',
      'src/core/parser.ts',
      'src/main.ts',
    ]);
  });

  it('discovers a large directory tree without duplicates', async () => {
    for (let directory = 0; directory < 10; directory += 1) {
      for (let file = 0; file < 20; file += 1) {
        await putFile(
          `group-${directory}/module-${file}.ts`,
          `export const value = ${file};`,
        );
      }
    }

    const result = await discoverFiles(root);

    expect(result.files).toHaveLength(200);
    expect(new Set(result.files).size).toBe(200);
    expect(result.warnings).toEqual([]);
  });

  it('includes hidden files unless ignored', async () => {
    await putFile('.env.example');
    await putFile('.config/settings.json');
    await putFile('visible.ts');

    const result = await discoverFiles(root);

    expect(result.files).toEqual([
      '.config/settings.json',
      '.env.example',
      'visible.ts',
    ]);
  });

  it('includes files without extensions', async () => {
    await putFile('Dockerfile');
    await putFile('LICENSE');
    await putFile('src/Makefile');

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['Dockerfile', 'LICENSE', 'src/Makefile']);
  });

  it('preserves multiple extensions and case variants', async () => {
    await putFile('app.ts');
    await putFile('app.test.ts');
    await putFile('app.js');
    await putFile('README.MD');

    const result = await discoverFiles(root);

    expect(result.files).toEqual([
      'README.MD',
      'app.js',
      'app.test.ts',
      'app.ts',
    ]);
  });

  it('excludes the configured default directories at every depth', async () => {
    await putFile('main.ts');

    const ignoredDirectories = [
      '.git',
      'node_modules',
      'dist',
      'coverage',
      '.eip-cache',
      '.ollama',
      'src/node_modules',
      'src/dist',
    ];

    for (const directory of ignoredDirectories) {
      await putFile(`${directory}/should-not-appear.ts`);
    }

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['main.ts']);
  });

  it('applies nested .gitignore rules relative to their directory', async () => {
    await putFile('.gitignore', '*.log');
    await putFile('root.log');
    await putFile('src/.gitignore', '*.tmp');
    await putFile('src/debug.log');
    await putFile('src/cache.tmp');
    await putFile('src/main.ts');

    const result = await discoverFiles(root);

    expect(result.files).toEqual([
      '.gitignore',
      'src/.gitignore',
      'src/main.ts',
    ]);
  });

  it('supports negated patterns in .gitignore', async () => {
    await putFile('.gitignore', '*.log\n!important.log\n');
    await putFile('debug.log');
    await putFile('important.log');
    await putFile('main.ts');

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['.gitignore', 'important.log', 'main.ts']);
  });

  it('warns about a malformed ignore file and continues discovery', async () => {
    await putFile('.gitignore', '*.log\n');
    await putFile('main.ts');
    await putFile('debug.log');

    const result = await discoverFiles(root, {
      readIgnoreFile: async (filePath) => {
        if (path.basename(filePath) === '.gitignore') {
          throw new Error('Simulated read failure');
        }
        return readFile(filePath, 'utf8');
      },
    });

    expect(result.files).toContain('main.ts');
    expect(result.files).toContain('debug.log');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('.gitignore');
    expect(result.warnings[0]).toContain('Simulated read failure');
  });

  it('reloads ignore rules between scans', async () => {
    await putFile('.gitignore', '*.ts\n');
    await putFile('main.ts');
    await putFile('notes.js');

    const first = await discoverFiles(root);

    expect(first.files).toEqual(['.gitignore', 'notes.js']);

    await writeFile(path.join(root, '.gitignore'), '*.js\n');

    const second = await discoverFiles(root);

    expect(second.files).toEqual(['.gitignore', 'main.ts']);
  });

  it('does not traverse an ignored directory containing a symlink', async (context) => {
    await putFile('.gitignore', 'ignored/\n');
    await putFile('outside/secret.ts');
    await putFile('ignored/ordinary.ts');

    try {
      await symlink(
        path.join(root, 'outside'),
        path.join(root, 'ignored', 'linked-outside'),
        'junction',
      );
    } catch {
      context.skip();
      return;
    }

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['.gitignore', 'outside/secret.ts']);
    expect(result.files.some((file) => file.includes('linked-outside'))).toBe(
      false,
    );
  });

  it('returns deterministic sorted results across repeated scans', async () => {
    await putFile('z.ts');
    await putFile('a.ts');
    await putFile('src/c.ts');
    await putFile('src/b.ts');

    const first = await discoverFiles(root);
    const second = await discoverFiles(root);
    const third = await discoverFiles(root);

    expect(first.files).toEqual(['a.ts', 'src/b.ts', 'src/c.ts', 'z.ts']);
    expect(second.files).toEqual(first.files);
    expect(third.files).toEqual(first.files);
  });
});
