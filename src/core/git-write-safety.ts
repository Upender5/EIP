import { execFile } from 'node:child_process';
import { lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

export interface GitWriteContext {
  branch: string;
  head: string;
  index: string;
}

async function gitAncestor(root: string): Promise<string | undefined> {
  for (let directory = root; ; directory = path.dirname(directory)) {
    try {
      await lstat(path.join(directory, '.git'));
      return directory;
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'ENOENT'
      ))
        throw error;
    }
    if (directory === path.dirname(directory)) return undefined;
  }
}

const runGit = promisify(execFile);

async function gitExecutable(root: string): Promise<string> {
  const executable = process.platform === 'win32' ? 'git.exe' : 'git';
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidateDirectory = directory.replace(/^"(.*)"$/u, '$1');
    if (!path.isAbsolute(candidateDirectory)) continue;
    try {
      const candidate = await realpath(
        path.join(candidateDirectory, executable),
      );
      const relative = path.relative(root, candidate);
      const outside =
        path.isAbsolute(relative) ||
        relative === '..' ||
        relative.startsWith('..' + path.sep);
      if (outside && (await stat(candidate)).isFile()) return candidate;
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        ['ENOENT', 'ENOTDIR'].includes(String(error.code))
      ))
        throw error;
    }
  }
  throw new Error(
    'Git requires an absolute PATH installation outside the selected repository.',
  );
}

export async function gitWriteContext(
  root: string,
  file: string,
  signal?: AbortSignal,
): Promise<GitWriteContext | undefined> {
  const ancestor = await gitAncestor(root);
  if (!ancestor) return undefined;
  const executable = await gitExecutable(ancestor);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)),
  );
  const git = async (...args: string[]) =>
    (
      await runGit(
        executable,
        [
          '--no-optional-locks',
          '--literal-pathspecs',
          '-c',
          'core.fsmonitor=false',
          ...args,
        ],
        {
          cwd: root,
          env,
          signal,
          timeout: 5_000,
          maxBuffer: 16_384,
          windowsHide: true,
        },
      )
    ).stdout.trim();
  try {
    const branch = await git('symbolic-ref', '--quiet', '--short', 'HEAD');
    if (!branch || /[\r\n]/u.test(branch) || branch.includes('\0'))
      throw new Error('Invalid branch name.');
    const head = await git('rev-parse', '--verify', 'HEAD');
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head))
      throw new Error('Invalid Git commit.');
    const index = await git('ls-files', '--stage', '-z', '--', file);
    if (
      index
        .split('\0')
        .filter(Boolean)
        .some((entry) => !/^\d+ [a-f0-9]+ 0\t/u.test(entry))
    ) {
      throw new Error('Unmerged target.');
    }
    return { branch, head, index };
  } catch (error) {
    signal?.throwIfAborted();
    throw new Error(
      'Git safety requires a committed, attached branch and an unconflicted index.',
      { cause: error },
    );
  }
}

export function isProtectedBranch(branch: string): boolean {
  return /^(?:main|master|trunk|production|release)(?:\/|$)/iu.test(branch);
}
