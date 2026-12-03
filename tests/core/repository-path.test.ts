/// <reference types="node" />

import { mkdtemp, mkdir, rm, symlink, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveRepositoryPath } from '../../src/core/repository-path.js';

describe('resolveRepositoryPath', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await mkdtemp(path.join(tmpdir(), 'eip-path-tests-'));
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('accepts an existing Git repository', async () => {
    await mkdir(path.join(tempRoot, '.git'));

    const result = await resolveRepositoryPath(tempRoot);

    expect(result).toEqual({
      root: tempRoot,
      isGitRepository: true,
    });
  });

  it('accepts an ordinary directory without Git', async () => {
    const result = await resolveRepositoryPath(tempRoot);

    expect(result).toEqual({
      root: tempRoot,
      isGitRepository: false,
    });
  });

  it('resolves a relative path against the supplied working directory', async () => {
    const project = path.join(tempRoot, 'relative-project');
    await mkdir(project);

    const result = await resolveRepositoryPath('relative-project', {
      cwd: tempRoot,
    });

    expect(result.root).toBe(project);
    expect(path.isAbsolute(result.root)).toBe(true);
  });

  it('accepts an absolute path containing spaces', async () => {
    const project = path.join(tempRoot, 'project with spaces');
    await mkdir(project);

    const result = await resolveRepositoryPath(project);

    expect(result.root).toBe(project);
  });

  it('uses the supplied working directory when the path is omitted', async () => {
    const result = await resolveRepositoryPath(undefined, {
      cwd: tempRoot,
    });

    expect(result.root).toBe(tempRoot);
  });

  it.each(['', '   ', '\t'])(
    'rejects an explicitly empty path (%j)',
    async (inputPath) => {
      await expect(resolveRepositoryPath(inputPath)).rejects.toMatchObject({
        name: 'RepositoryPathError',
        code: 'EMPTY_PATH',
      });
    },
  );

  it('rejects a path that does not exist', async () => {
    const missingPath = path.join(tempRoot, 'missing-project');

    await expect(resolveRepositoryPath(missingPath)).rejects.toMatchObject({
      name: 'RepositoryPathError',
      code: 'PATH_NOT_FOUND',
    });
  });

  it('rejects a regular file instead of a directory', async () => {
    const filePath = path.join(tempRoot, 'notes.txt');
    await writeFile(filePath, 'test');

    await expect(resolveRepositoryPath(filePath)).rejects.toMatchObject({
      name: 'RepositoryPathError',
      code: 'NOT_DIRECTORY',
    });
  });

  it('rejects a linked root before reading the target directory', async () => {
    const target = path.join(tempRoot, 'target');
    const link = path.join(tempRoot, 'linked-root');
    await mkdir(target);
    await symlink(
      target,
      link,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const readDirectory = vi.fn(async () => []);

    await expect(
      resolveRepositoryPath('linked-root', {
        cwd: tempRoot,
        dependencies: { readDirectory },
      }),
    ).rejects.toMatchObject({
      name: 'RepositoryPathError',
      code: 'LINKED_ROOT',
    });
    expect(readDirectory).not.toHaveBeenCalled();
    await expect(resolveRepositoryPath(target)).resolves.toMatchObject({
      root: target,
    });
  });

  it('rejects a root under a linked parent directory', async () => {
    const target = path.join(tempRoot, 'target');
    const child = path.join(target, 'child');
    const link = path.join(tempRoot, 'linked-parent');
    await mkdir(child, { recursive: true });
    await symlink(
      target,
      link,
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    await expect(
      resolveRepositoryPath(path.join(link, 'child')),
    ).rejects.toMatchObject({
      code: 'LINKED_ROOT',
    });
    await expect(resolveRepositoryPath(child)).resolves.toMatchObject({
      root: child,
    });
  });

  it('reports a directory access error consistently', async () => {
    const accessDenied = Object.assign(new Error('Access denied'), {
      code: 'EACCES',
    });

    const readDirectory = vi.fn(async () => {
      throw accessDenied;
    });

    await expect(
      resolveRepositoryPath(tempRoot, {
        dependencies: { readDirectory },
      }),
    ).rejects.toMatchObject({
      name: 'RepositoryPathError',
      code: 'PATH_NOT_READABLE',
    });

    expect(readDirectory).toHaveBeenCalledWith(tempRoot);
  });

  it('preserves Unicode characters in paths', async () => {
    const project = path.join(tempRoot, '工程-éip-🚀');
    await mkdir(project);

    const result = await resolveRepositoryPath(project);

    expect(result.root).toBe(project);
    expect(result.isGitRepository).toBe(false);
  });

  it('detects the repository when the current directory is its root', async () => {
    await mkdir(path.join(tempRoot, '.git'));

    const result = await resolveRepositoryPath(undefined, {
      cwd: tempRoot,
    });

    expect(result.root).toBe(tempRoot);
    expect(result.isGitRepository).toBe(true);
  });

  it('uses a selected nested directory as the root, not its Git parent', async () => {
    const nested = path.join(tempRoot, 'packages', 'component');
    await mkdir(path.join(tempRoot, '.git'));
    await mkdir(nested, { recursive: true });

    const result = await resolveRepositoryPath(nested);

    expect(result.root).toBe(nested);
    expect(result.isGitRepository).toBe(false);
  });
});
