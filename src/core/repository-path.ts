import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

export type RepositoryPathErrorCode =
  'EMPTY_PATH' | 'PATH_NOT_FOUND' | 'NOT_DIRECTORY' | 'PATH_NOT_READABLE';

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

interface PathDependencies {
  stat: (targetPath: string) => Promise<{ isDirectory(): boolean }>;
  readDirectory: (targetPath: string) => Promise<string[]>;
}

interface ResolveRepositoryPathOptions {
  cwd?: string;
  dependencies?: Partial<PathDependencies>;
}

const defaultDependencies: PathDependencies = {
  stat: async (targetPath) => stat(targetPath),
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
  const getStats = options.dependencies?.stat ?? defaultDependencies.stat;

  let rootStats: { isDirectory(): boolean };

  try {
    rootStats = await getStats(root);
  } catch (error) {
    throwPathError(error, root, 'stat');
  }

  if (!rootStats.isDirectory()) {
    throw new RepositoryPathError(
      'NOT_DIRECTORY',
      `The selected path is not a directory: ${root}`,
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
