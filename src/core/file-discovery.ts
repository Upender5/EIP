import type { Dirent } from 'node:fs';
import { lstat, opendir } from 'node:fs/promises';
import path from 'node:path';
import ignore from 'ignore';

import { readTextFile } from './file-content.js';
import {
  inspectUnlinkedPath,
  isSameFilesystemEntry,
  resolveRepositoryDirectory,
} from './repository-path.js';

const MAX_DISCOVERY_ENTRIES = 50_000;

const DEFAULT_IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  '.eip-cache',
  '.ollama',
  '.aws',
  '.ssh',
  '.gnupg',
]);

const DEFAULT_IGNORED_FILES = new Set([
  '.env',
  '.npmrc',
  '.pypirc',
  '.netrc',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
]);

const ALLOWED_ENV_TEMPLATES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template',
  '.env.dist',
]);

const DEFAULT_IGNORED_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx']);

type IgnoreMatcher = ReturnType<typeof ignore>;

type IgnoreFileReader = (filePath: string) => Promise<string>;
type DirectoryEntryReader = (
  directoryPath: string,
  remainingEntries: number,
  signal?: AbortSignal,
) => Promise<Dirent[]>;

interface IgnoreLayer {
  basePath: string;
  matcher: IgnoreMatcher;
}

export interface FileDiscoveryResult {
  root: string;
  files: string[];
  warnings: string[];
}

export interface FileDiscoveryOptions {
  maxEntries?: number | undefined;
  signal?: AbortSignal | undefined;
  /** Omit a directory when its ignore rules cannot be loaded. */
  strictIgnoreFiles?: boolean;
  /**
   * Allows tests to simulate ignore-file read failures.
   * Production calls use the standard filesystem reader.
   */
  readIgnoreFile?: IgnoreFileReader;
  /**
   * Allows tests to simulate directory traversal permission errors.
   * Production calls use the standard filesystem directory reader.
   */
  readDirectory?: DirectoryEntryReader;
}

function comparePaths(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function isDefaultIgnoredFile(fileName: string): boolean {
  const normalized = fileName.toLowerCase();

  if (ALLOWED_ENV_TEMPLATES.has(normalized)) {
    return false;
  }

  if (DEFAULT_IGNORED_FILES.has(normalized) || normalized.startsWith('.env.')) {
    return true;
  }

  const extension = path.extname(normalized);
  return DEFAULT_IGNORED_EXTENSIONS.has(extension);
}

function isIgnored(
  relativePath: string,
  isDirectory: boolean,
  layers: IgnoreLayer[],
): boolean {
  let ignored = false;

  for (const layer of layers) {
    const localPath = layer.basePath
      ? relativePath.slice(layer.basePath.length + 1)
      : relativePath;

    const candidate = isDirectory ? `${localPath}/` : localPath;
    const result = layer.matcher.test(candidate);

    if (result.ignored) {
      ignored = true;
    } else if (result.unignored) {
      ignored = false;
    }
  }

  return ignored;
}

async function loadIgnoreLayer(
  absoluteDirectory: string,
  relativeDirectory: string,
  warnings: string[],
  readIgnoreFile: IgnoreFileReader,
  signal?: AbortSignal,
): Promise<IgnoreLayer | undefined> {
  const ignorePath = path.join(absoluteDirectory, '.gitignore');
  const relativeIgnorePath = relativeDirectory
    ? `${relativeDirectory}/.gitignore`
    : '.gitignore';

  let contents: string;

  try {
    contents = await readIgnoreFile(ignorePath);
  } catch (error) {
    signal?.throwIfAborted();
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined;

    if (code !== 'ENOENT') {
      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`Could not read ${relativeIgnorePath}: ${reason}`);
    }

    return undefined;
  }

  if (contents.includes('\0')) {
    warnings.push(
      `Could not parse ${relativeIgnorePath}: Ignore file contains NUL bytes.`,
    );
    return undefined;
  }

  const matcher = ignore();

  try {
    matcher.add(contents);
  } catch {
    warnings.push(`Could not parse ${relativeIgnorePath}.`);
    return undefined;
  }

  return { basePath: relativeDirectory, matcher };
}

export async function discoverFiles(
  inputPath: string,
  options: FileDiscoveryOptions = {},
): Promise<FileDiscoveryResult> {
  const { signal } = options;
  const maxEntries = options.maxEntries ?? MAX_DISCOVERY_ENTRIES;
  if (
    !Number.isSafeInteger(maxEntries) ||
    maxEntries < 1 ||
    maxEntries > MAX_DISCOVERY_ENTRIES
  ) {
    throw new RangeError(
      `maxEntries must be an integer from 1 to ${MAX_DISCOVERY_ENTRIES}.`,
    );
  }
  signal?.throwIfAborted();
  const root = await resolveRepositoryDirectory(inputPath);
  const readIgnoreFile =
    options.readIgnoreFile ??
    ((filePath) => defaultReadIgnoreFile(filePath, signal));
  const readDirectory = options.readDirectory ?? defaultReadDirectory;

  const files: string[] = [];
  const warnings: string[] = [];
  let remainingEntries = maxEntries;
  let budgetExhausted = false;

  async function visit(
    absoluteDirectory: string,
    relativeDirectory: string,
    inheritedLayers: IgnoreLayer[],
  ): Promise<void> {
    signal?.throwIfAborted();
    if (budgetExhausted) return;

    let entries: Dirent[];

    try {
      entries = await readDirectory(
        absoluteDirectory,
        remainingEntries,
        signal,
      );
    } catch (error) {
      signal?.throwIfAborted();
      if (relativeDirectory === '') {
        throw error;
      }

      const reason = error instanceof Error ? error.message : String(error);
      warnings.push(`Could not read directory ${relativeDirectory}: ${reason}`);
      return;
    }
    signal?.throwIfAborted();

    if (entries.length > remainingEntries) {
      budgetExhausted = true;
      return;
    }
    remainingEntries -= entries.length;

    const warningCount = warnings.length;
    const localLayer = await loadIgnoreLayer(
      absoluteDirectory,
      relativeDirectory,
      warnings,
      readIgnoreFile,
      signal,
    );
    if (options.strictIgnoreFiles && warnings.length > warningCount) return;
    const layers = localLayer
      ? [...inheritedLayers, localLayer]
      : inheritedLayers;

    entries.sort((left, right) => comparePaths(left.name, right.name));

    for (const entry of entries) {
      signal?.throwIfAborted();
      const absolutePath = path.join(absoluteDirectory, entry.name);
      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${entry.name}`
        : entry.name;

      // Never follow symbolic links, whether they point to files or directories.
      if (entry.isSymbolicLink()) {
        continue;
      }

      if (entry.isDirectory()) {
        // Default exclusions cannot be overridden by .gitignore negation.
        if (DEFAULT_IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) {
          continue;
        }

        if (isIgnored(relativePath, true, layers)) {
          continue;
        }

        await visit(absolutePath, relativePath, layers);
        continue;
      }

      if (entry.isFile()) {
        // Default secret exclusions cannot be overridden by .gitignore negation.
        if (isDefaultIgnoredFile(entry.name)) {
          continue;
        }

        if (!isIgnored(relativePath, false, layers)) {
          files.push(relativePath);
        }
      }
    }
  }

  await visit(root, '', []);
  signal?.throwIfAborted();
  if (budgetExhausted) {
    warnings.push(`Discovery exceeded the ${maxEntries}-entry budget.`);
  }

  files.sort(comparePaths);
  warnings.sort(comparePaths);

  return { root, files, warnings };
}

async function defaultReadIgnoreFile(
  filePath: string,
  signal?: AbortSignal,
): Promise<string> {
  signal?.throwIfAborted();
  if (!(await lstat(filePath)).isFile()) {
    throw new Error('Ignore path is not a regular file.');
  }
  const content = await readTextFile(filePath, {
    maxBytes: 1_048_576,
    signal,
    repositoryRoot: path.dirname(filePath),
  });
  if (content.status === 'ok') return content.text;
  // Keep the existing NUL-specific diagnostic for ignore rules.
  if (content.status === 'binary') return '\0';
  throw new Error(`Ignore file could not be read (${content.status}).`);
}

const defaultReadDirectory: DirectoryEntryReader = async (
  directoryPath,
  remainingEntries,
  signal,
) => {
  const selected = await inspectUnlinkedPath(directoryPath);
  if (!selected.isDirectory())
    throw new Error('The selected path is not a directory.');
  const entries: Dirent[] = [];
  const directory = await opendir(directoryPath);
  for await (const entry of directory) {
    signal?.throwIfAborted();
    entries.push(entry);
    // The additional entry establishes overflow without keeping the directory.
    if (entries.length > remainingEntries) break;
  }
  const current = await inspectUnlinkedPath(directoryPath);
  if (!isSameFilesystemEntry(selected, current)) {
    throw new Error('The selected directory changed while it was being read.');
  }
  return entries;
};
