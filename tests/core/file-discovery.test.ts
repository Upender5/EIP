import {
  mkdtemp,
  mkdir,
  readdir,
  rm,
  rmdir,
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

  it('does not allow .gitignore negation rules to expose default excluded directories or secret files', async () => {
    await putFile(
      '.gitignore',
      '!.git/**\n!node_modules/**\n!dist/**\n!.env\n!*.pem\n!*.key\n',
    );
    await putFile('.git/config', 'secret-git-config');
    await putFile('node_modules/pkg/index.js', 'module.exports = {};');
    await putFile('dist/bundle.js', 'console.log(1);');
    await putFile('.env', 'API_KEY=secret');
    await putFile('.env.local', 'LOCAL_SECRET=123');
    await putFile('config/.env.production', 'PROD_SECRET=456');
    await putFile('certs/server.pem', 'PRIVATE KEY');
    await putFile('certs/private.key', 'PRIVATE KEY');
    await putFile('id_rsa', 'SSH PRIVATE KEY');
    await putFile('.npmrc', '//registry.npmjs.org/:_authToken=secret');
    await putFile('.env.example', 'API_KEY=example');
    await putFile('src/main.ts', 'export const ok = true;');

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['.env.example', '.gitignore', 'src/main.ts']);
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

  it('warns when a root .gitignore cannot be read and continues discovery', async () => {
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

  it('warns with relative path when a nested .gitignore fails to read and does not leak contents', async () => {
    await putFile('src/.gitignore', 'SECRET_TOKEN=super-secret-value\n*.tmp\n');
    await putFile('src/main.ts', 'const secret = "do-not-leak";');

    const result = await discoverFiles(root, {
      readIgnoreFile: async (filePath) => {
        if (filePath.endsWith(path.join('src', '.gitignore'))) {
          throw new Error('EACCES: permission denied');
        }
        return readFile(filePath, 'utf8');
      },
    });

    expect(result.files).toContain('src/main.ts');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('src/.gitignore');
    expect(result.warnings[0]).toContain('EACCES');
    expect(result.warnings[0]).not.toContain('super-secret-value');
    expect(result.warnings[0]).not.toContain('do-not-leak');
  });

  it('warns and continues when a .gitignore file is malformed with NUL bytes', async () => {
    await putFile('.gitignore', '*.log\0SECRET_VALUE\n');
    await putFile('main.ts');
    await putFile('debug.log');

    const result = await discoverFiles(root);

    expect(result.files).toContain('main.ts');
    expect(result.files).toContain('debug.log');
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('Could not parse .gitignore');
    expect(result.warnings[0]).not.toContain('SECRET_VALUE');
  });

  it('handles unusual .gitignore syntax safely without crashing', async () => {
    await putFile(
      '.gitignore',
      '   \n# comment\n!unmatched-negation\n\\!escaped.txt\n',
    );
    await putFile('main.ts');

    const result = await discoverFiles(root);

    expect(result.files).toContain('main.ts');
    expect(result.warnings).toEqual([]);
  });

  it('does not emit warnings when no .gitignore files exist', async () => {
    await putFile('src/index.ts');

    const result = await discoverFiles(root);

    expect(result.files).toEqual(['src/index.ts']);
    expect(result.warnings).toEqual([]);
  });

  it('warns and continues when permission is denied while traversing a subdirectory', async () => {
    await putFile('accessible/file.ts', 'export const ok = 1;');
    await putFile('restricted/secret.ts', 'export const hidden = 2;');

    const result = await discoverFiles(root, {
      readDirectory: async (directoryPath) => {
        if (directoryPath.endsWith('restricted')) {
          const error = Object.assign(
            new Error('EACCES: permission denied, scandir'),
            { code: 'EACCES' },
          );
          throw error;
        }
        return readdir(directoryPath, { withFileTypes: true });
      },
    });

    expect(result.files).toEqual(['accessible/file.ts']);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('Could not read directory restricted');
    expect(result.warnings[0]).toContain('EACCES');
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

  it('H3 keeps known files and stops reading oversized directories at the entry budget', async () => {
    await putFile('a.txt');
    for (let index = 0; index < 256; index += 1) {
      await putFile(`large/${index}.txt`);
    }

    const result = await discoverFiles(root, { maxEntries: 3 });
    expect(result).toEqual({
      root,
      files: ['a.txt'],
      warnings: ['Discovery exceeded the 3-entry budget.'],
    });

    const full = await discoverFiles(root, { maxEntries: 258 });
    expect(full.files).toHaveLength(257);
    expect(full.warnings).toEqual([]);
  });

  it('H6 keeps scanning when a listed directory disappears', async () => {
    const directory = path.join(root, 'removed');
    await mkdir(directory);
    await putFile('survivor.txt');

    const result = await discoverFiles(root, {
      readDirectory: async (target) => {
        const entries = await readdir(target, { withFileTypes: true });
        if (target === root) await rmdir(directory);
        return entries;
      },
    });

    expect(result.files).toEqual(['survivor.txt']);
    expect(result.warnings).toEqual([
      expect.stringContaining('Could not read directory removed'),
    ]);
  });

  it('H5 stops before visiting descendants after cancellation', async () => {
    await putFile('later/a.txt');
    const controller = new AbortController();
    const visited: string[] = [];

    await expect(
      discoverFiles(root, {
        signal: controller.signal,
        readDirectory: async (directory) => {
          visited.push(directory);
          const entries = await readdir(directory, { withFileTypes: true });
          controller.abort();
          return entries;
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(visited).toEqual([root]);
  });

  it('E1/E2 ignores file-links even if directory metadata also identifies a regular file', async () => {
    const link = 'linked.txt';
    await putFile(link);
    await putFile('ordinary.txt');

    const result = await discoverFiles(root, {
      readDirectory: async (directory) => {
        const entries = await readdir(directory, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name === link) entry.isSymbolicLink = () => true;
        }
        return entries;
      },
    });

    expect(result.files).toEqual(['ordinary.txt']);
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

  it('does not discover a symlink to a file inside the repository', async (context) => {
    await putFile('target.ts', 'target content');
    await putFile('ordinary.ts', 'ordinary content');

    try {
      await symlink(
        path.join(root, 'target.ts'),
        path.join(root, 'linked.ts'),
        'file',
      );
    } catch {
      context.skip();
      return;
    }

    const result = await discoverFiles(root);

    expect(result.files).toContain('target.ts');
    expect(result.files).toContain('ordinary.ts');
    expect(result.files).not.toContain('linked.ts');
  });

  it('does not discover a symlink to a file outside the repository', async (context) => {
    const outsideRoot = await mkdtemp(
      path.join(tmpdir(), 'eip-discovery-outside-'),
    );

    try {
      const outsideFile = path.join(outsideRoot, 'outside-secret.ts');
      await writeFile(outsideFile, 'outside content', 'utf8');
      await putFile('ordinary.ts', 'ordinary content');

      try {
        await symlink(
          outsideFile,
          path.join(root, 'linked-outside.ts'),
          'file',
        );
      } catch {
        context.skip();
        return;
      }

      const result = await discoverFiles(root);

      expect(result.files).toContain('ordinary.ts');
      expect(result.files).not.toContain('linked-outside.ts');
    } finally {
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it('does not traverse a symlink to a directory inside the repository', async (context) => {
    await putFile('target/inside.ts', 'inside content');
    await putFile('ordinary.ts', 'ordinary content');

    try {
      await symlink(
        path.join(root, 'target'),
        path.join(root, 'linked-directory'),
        'junction',
      );
    } catch {
      context.skip();
      return;
    }

    const result = await discoverFiles(root);

    expect(result.files).toContain('target/inside.ts');
    expect(result.files).toContain('ordinary.ts');
    expect(
      result.files.some((file) => file.startsWith('linked-directory/')),
    ).toBe(false);
  });

  it('does not traverse a symlink to a directory outside the repository', async (context) => {
    const outsideRoot = await mkdtemp(
      path.join(tmpdir(), 'eip-discovery-outside-'),
    );

    try {
      await writeFile(
        path.join(outsideRoot, 'outside-secret.ts'),
        'outside content',
        'utf8',
      );
      await putFile('ordinary.ts', 'ordinary content');

      try {
        await symlink(
          outsideRoot,
          path.join(root, 'linked-outside-directory'),
          'junction',
        );
      } catch {
        context.skip();
        return;
      }

      const result = await discoverFiles(root);

      expect(result.files).toContain('ordinary.ts');
      expect(
        result.files.some((file) =>
          file.startsWith('linked-outside-directory/'),
        ),
      ).toBe(false);
    } finally {
      await rm(outsideRoot, { recursive: true, force: true });
    }
  });

  it('does not follow a directory symlink that points back to the repository root', async (context) => {
    await putFile('loop/ordinary.ts', 'ordinary content');

    try {
      await symlink(root, path.join(root, 'loop', 'back-to-root'), 'junction');
    } catch {
      context.skip();
      return;
    }

    const result = await discoverFiles(root);

    expect(result.files).toContain('loop/ordinary.ts');
    expect(result.files.some((file) => file.includes('back-to-root'))).toBe(
      false,
    );
  });
});
