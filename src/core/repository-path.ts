import type { Stats } from 'node:fs';
import { lstat, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

export type RepositoryPathErrorCode =
  | 'EMPTY_PATH'
  | 'PATH_NOT_FOUND'
  | 'NOT_DIRECTORY'
  | 'PATH_NOT_READABLE'
  | 'LINKED_ROOT';

export class RepositoryPathError extends Error {
  constructor(
    public readonly code: RepositoryPathErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RepositoryPathError';
  }
}

export interface RepositoryPathResult {
  root: string;
  isGitRepository: boolean;
}

type RootMetadata = Pick<Stats, 'isDirectory' | 'isSymbolicLink'>;

interface PathDependencies {
  lstat: (targetPath: string) => Promise<RootMetadata>;
  readDirectory: (targetPath: string) => Promise<string[]>;
}

interface ResolveRepositoryPathOptions {
  cwd?: string;
  dependencies?: Partial<PathDependencies>;
}

const defaultDependencies: PathDependencies = {
  lstat: async (targetPath) => lstat(targetPath),
  readDirectory: async (targetPath) => readdir(targetPath),
};

function getErrorCode(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
  ) {
    return error.code;
  }

  return undefined;
}

function throwPathError(
  error: unknown,
  targetPath: string,
  operation: 'stat' | 'read',
): never {
  const code = getErrorCode(error);

  if (code === 'ENOENT' || code === 'ENOTDIR') {
    throw new RepositoryPathError(
      'PATH_NOT_FOUND',
      `Path does not exist or cannot be resolved: ${targetPath}`,
    );
  }

  if (code === 'EACCES' || code === 'EPERM') {
    throw new RepositoryPathError(
      'PATH_NOT_READABLE',
      `Permission denied while accessing: ${targetPath}`,
    );
  }

  if (operation === 'read') {
    throw new RepositoryPathError(
      'PATH_NOT_READABLE',
      `Could not read directory: ${targetPath}`,
    );
  }

  throw error;
}

export async function inspectUnlinkedPath(targetPath: string): Promise<Stats> {
  const entry = await lstat(targetPath);
  if (
    entry.isSymbolicLink() ||
    path.relative(targetPath, await realpath(targetPath)) !== ''
  ) {
    throw new Error(
      'The path or one of its parent directories is a symbolic link or junction.',
    );
  }
  return entry;
}

export function isSameFilesystemEntry(
  first: Pick<Stats, 'dev' | 'ino'>,
  second: Pick<Stats, 'dev' | 'ino'>,
): boolean {
  return first.dev === second.dev && first.ino === second.ino;
}

export async function resolveRepositoryDirectory(
  inputPath?: string,
  options: ResolveRepositoryPathOptions = {},
): Promise<string> {
  if (inputPath !== undefined && inputPath.trim().length === 0) {
    throw new RepositoryPathError(
      'EMPTY_PATH',
      'The repository path must not be empty.',
    );
  }

  const cwd = options.cwd ?? process.cwd();
  const root = path.resolve(cwd, inputPath ?? '.');
  const getStats = options.dependencies?.lstat ?? defaultDependencies.lstat;

  let rootStats: RootMetadata;

  try {
    rootStats = await getStats(root);
  } catch (error) {
    throwPathError(error, root, 'stat');
  }

  if (rootStats.isSymbolicLink()) {
    throw new RepositoryPathError(
      'LINKED_ROOT',
      `The selected repository root is a symbolic link or junction: ${root}. Select the target directory directly.`,
    );
  }

  if (!rootStats.isDirectory()) {
    throw new RepositoryPathError(
      'NOT_DIRECTORY',
      `The selected path is not a directory: ${root}`,
    );
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await realpath(root);
  } catch (error) {
    throwPathError(error, root, 'stat');
  }
  if (path.relative(root, canonicalRoot) !== '') {
    throw new RepositoryPathError(
      'LINKED_ROOT',
      `The selected repository root passes through a symbolic link or junction: ${root}. Select the target directory directly.`,
    );
  }

  return root;
}

export async function resolveRepositoryPath(
  inputPath?: string,
  options: ResolveRepositoryPathOptions = {},
): Promise<RepositoryPathResult> {
  const root = await resolveRepositoryDirectory(inputPath, options);
  const readDirectory =
    options.dependencies?.readDirectory ?? defaultDependencies.readDirectory;
  let entries: string[];

  try {
    entries = await readDirectory(root);
  } catch (error) {
    throwPathError(error, root, 'read');
  }

  return {
    root,
    isGitRepository: entries.includes('.git'),
  };
}
