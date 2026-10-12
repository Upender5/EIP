import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import ignore from 'ignore';

import { resolveRepositoryPath } from './repository-path.js';

const DEFAULT_IGNORED_DIRECTORIES = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  '.eip-cache',
  '.ollama',
]);

type IgnoreMatcher = ReturnType<typeof ignore>;

type IgnoreFileReader = (filePath: string) => Promise<string>;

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
  /** * Allows tests to simulate ignore-file read failures. * Production calls use the standard filesystem reader. */
  readIgnoreFile?: IgnoreFileReader;
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}

function comparePaths(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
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
): Promise<IgnoreLayer | undefined> {
  const ignorePath = path.join(absoluteDirectory, '.gitignore');

  let contents: string;

  try {
    contents = await readIgnoreFile(ignorePath);
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined;

    if (code !== 'ENOENT') {
      warnings.push(
        `Could not read ${toPosixPath(
          path.relative(process.cwd(), ignorePath),
        )}: ${String(error)}`,
      );
    }

    return undefined;
  }

  const matcher = ignore();

  try {
    matcher.add(contents);
  } catch (error) {
    warnings.push(
      `Could not parse ${relativeDirectory ? `${relativeDirectory}/` : ''}.gitignore: ${String(error)}`,
    );
    return undefined;
  }

  return { basePath: relativeDirectory, matcher };
}

export async function discoverFiles(
  inputPath: string,
  options: FileDiscoveryOptions = {},
): Promise<FileDiscoveryResult> {
  const { root } = await resolveRepositoryPath(inputPath);
  const readIgnoreFile = options.readIgnoreFile ?? defaultReadIgnoreFile;

  const files: string[] = [];
  const warnings: string[] = [];

  async function visit(
    absoluteDirectory: string,
    relativeDirectory: string,
    inheritedLayers: IgnoreLayer[],
  ): Promise<void> {
    const localLayer = await loadIgnoreLayer(
      absoluteDirectory,
      relativeDirectory,
      warnings,
      readIgnoreFile,
    );

    const layers = localLayer
      ? [...inheritedLayers, localLayer]
      : inheritedLayers;

    let entries;

    try {
      entries = await readdir(absoluteDirectory, {
        withFileTypes: true,
      });
    } catch (error) {
      if (relativeDirectory === '') {
        throw error;
      }

      warnings.push(
        `Could not read directory ${relativeDirectory}: ${String(error)}`,
      );
      return;
    }

    entries.sort((left, right) => comparePaths(left.name, right.name));

    for (const entry of entries) {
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
        if (DEFAULT_IGNORED_DIRECTORIES.has(entry.name)) {
          continue;
        }

        if (isIgnored(relativePath, true, layers)) {
          continue;
        }

        await visit(absolutePath, relativePath, layers);
        continue;
      }

      if (entry.isFile() && !isIgnored(relativePath, false, layers)) {
        files.push(relativePath);
      }
    }
  }

  await visit(root, '', []);

  files.sort(comparePaths);
  warnings.sort(comparePaths);

  return { root, files, warnings };
}

const defaultReadIgnoreFile: IgnoreFileReader = async (filePath) =>
  readFile(filePath, 'utf8');
