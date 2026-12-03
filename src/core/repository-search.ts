import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

import {
  discoverFiles,
  type FileDiscoveryOptions,
  type FileDiscoveryResult,
} from './file-discovery.js';
import { readTextFile } from './file-content.js';

const DEFAULT_MAX_MATCHES = 1_000;
const MAX_MATCHES = 1_000;
const DEFAULT_MAX_FILES = 2_000;
const MAX_FILES = 10_000;
const DEFAULT_MAX_FILE_BYTES = 1_048_576;
const MAX_FILE_BYTES = 10 * 1_048_576;
const MAX_QUERY_LENGTH = 500;

export interface RepositorySearchOptions {
  signal?: AbortSignal | undefined;
  /** Search relative to this subdirectory, while keeping paths repository-relative. */
  subdirectory?: string;
  /** Defaults to false. */
  caseSensitive?: boolean;
  /** Maximum number of matches returned; additional matches set truncated=true. */
  maxMatches?: number;
  /** Maximum number of discovered candidate files to process. */
  maxFiles?: number;
  /** Maximum bytes read from any individual file. */
  maxFileBytes?: number;
  /** Optional custom reader for .gitignore files during discovery. */
  readIgnoreFile?: FileDiscoveryOptions['readIgnoreFile'];
  /** Optional custom directory reader during discovery. */
  readDirectory?: FileDiscoveryOptions['readDirectory'];
}

export interface RepositoryTextMatch {
  /** Repository-relative path, using forward slashes. */
  path: string;
  /** Zero-based UTF-16 string offset. */
  index: number;
  /** One-based line number. */
  line: number;
  /** One-based column number, measured in UTF-16 code units. */
  column: number;
  /** Exact text matched in the file. */
  text: string;
}

export interface RepositorySearchResult {
  root: string;
  query: string;
  matches: RepositoryTextMatch[];
  /** Number of files for which a read was attempted. */
  filesSearched: number;
  /** Number of files that could not be searched. */
  filesSkipped: number;
  /** Number of candidate files omitted because maxFiles was reached. */
  filesOmitted: number;
  /** True only when at least one additional match exists beyond maxMatches. */
  truncated: boolean;
  /** False when warnings, skipped files, omissions, or result truncation occurred. */
  complete: boolean;
  warnings: string[];
}

function isValidLimit(value: number, maximum: number): boolean {
  return Number.isSafeInteger(value) && value > 0 && value <= maximum;
}

function compareStrings(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Searches discovered text files using literal matching.
 *
 * Regex queries are intentionally not exposed here: arbitrary regular
 * expressions can consume unbounded CPU time. Literal queries are escaped
 * before being passed to RegExp, so metacharacters are treated as text.
 */
export async function searchRepository(
  repositoryPath: string,
  query: string,
  options: RepositorySearchOptions = {},
): Promise<RepositorySearchResult> {
  const discoveryOptions: FileDiscoveryOptions = { signal: options.signal };
  if (options.readIgnoreFile !== undefined) {
    discoveryOptions.readIgnoreFile = options.readIgnoreFile;
  }
  if (options.readDirectory !== undefined) {
    discoveryOptions.readDirectory = options.readDirectory;
  }
  return searchFiles(query, options, () =>
    discoverFiles(repositoryPath, discoveryOptions),
  );
}

export function searchDiscoveredFiles(
  discovery: FileDiscoveryResult,
  query: string,
  options: RepositorySearchOptions = {},
): Promise<RepositorySearchResult> {
  return searchFiles(query, options, async () => discovery);
}

export function validateRepositorySearchQuery(query: string): void {
  if (query.trim().length === 0) {
    throw new TypeError(
      'The search query must not be empty or whitespace-only.',
    );
  }

  if (query.length > MAX_QUERY_LENGTH) {
    throw new RangeError(
      `The search query must be no longer than ${MAX_QUERY_LENGTH} characters.`,
    );
  }
}

async function searchFiles(
  query: string,
  options: RepositorySearchOptions,
  getDiscovery: () => Promise<FileDiscoveryResult>,
): Promise<RepositorySearchResult> {
  const { signal } = options;
  signal?.throwIfAborted();
  validateRepositorySearchQuery(query);

  const maxMatches = options.maxMatches ?? DEFAULT_MAX_MATCHES;
  if (!isValidLimit(maxMatches, MAX_MATCHES)) {
    throw new RangeError(
      `maxMatches must be an integer from 1 to ${MAX_MATCHES}.`,
    );
  }

  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  if (!isValidLimit(maxFiles, MAX_FILES)) {
    throw new RangeError(`maxFiles must be an integer from 1 to ${MAX_FILES}.`);
  }

  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  if (!isValidLimit(maxFileBytes, MAX_FILE_BYTES)) {
    throw new RangeError(
      `maxFileBytes must be an integer from 1 to ${MAX_FILE_BYTES}.`,
    );
  }

  const discovery = await getDiscovery();
  const root = discovery.root;
  let prefix = '';

  if (options.subdirectory !== undefined) {
    if (
      options.subdirectory.trim().length === 0 ||
      path.isAbsolute(options.subdirectory)
    ) {
      throw new RangeError('subdirectory must be a non-empty relative path.');
    }

    const target = path.resolve(root, options.subdirectory);
    const relativeTarget = path.relative(root, target);

    if (
      relativeTarget === '..' ||
      relativeTarget.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativeTarget)
    ) {
      throw new RangeError(
        'subdirectory must resolve within the repository root.',
      );
    }

    const segments = relativeTarget.split(path.sep);
    let currentPath = root;

    for (const segment of segments) {
      signal?.throwIfAborted();
      currentPath = path.join(currentPath, segment);
      const segmentStats = await lstat(currentPath);

      if (segmentStats.isSymbolicLink()) {
        throw new TypeError(
          'Searching a symbolic-link subdirectory is not allowed.',
        );
      }
    }

    const targetStats = await lstat(target);

    if (!targetStats.isDirectory()) {
      throw new TypeError('subdirectory must point to an existing directory.');
    }

    const canonicalTarget = await realpath(target);
    if (path.relative(target, canonicalTarget) !== '') {
      throw new TypeError(
        'Searching a symbolic-link subdirectory is not allowed.',
      );
    }
    prefix = path.relative(root, canonicalTarget).split(path.sep).join('/');
  }

  const candidates = discovery.files.filter((filePath) => {
    if (!prefix) return true;
    return filePath.startsWith(`${prefix}/`);
  });

  candidates.sort(compareStrings);

  const filesToSearch = candidates.slice(0, maxFiles);
  const filesOmitted = candidates.length - filesToSearch.length;
  const escapedQuery = escapeRegularExpression(query);
  const matcher = new RegExp(
    escapedQuery,
    options.caseSensitive === true ? 'gu' : 'giu',
  );

  const matches: RepositoryTextMatch[] = [];
  const warnings = [...discovery.warnings];
  let filesSearched = 0;
  let filesSkipped = 0;
  let truncated = false;

  for (const relativePath of filesToSearch) {
    signal?.throwIfAborted();
    filesSearched += 1;

    const absolutePath = path.join(root, ...relativePath.split('/'));

    const content = await readTextFile(absolutePath, {
      maxBytes: maxFileBytes,
      signal,
      repositoryRoot: root,
    });

    if (content.status !== 'ok') {
      filesSkipped += 1;
      warnings.push(`Could not search ${relativePath}: ${content.message}`);
      continue;
    }
    if (truncated) continue;

    matcher.lastIndex = 0;
    let found: RegExpExecArray | null;
    let line = 1;
    let lineStart = 0;
    let nextBreak = content.text.indexOf('\n');

    while ((found = matcher.exec(content.text)) !== null) {
      if (matches.length >= maxMatches) {
        truncated = true;
        break;
      }

      while (nextBreak !== -1 && nextBreak < found.index) {
        line += 1;
        lineStart = nextBreak + 1;
        nextBreak = content.text.indexOf('\n', lineStart);
      }
      matches.push({
        path: relativePath,
        index: found.index,
        line,
        column: found.index - lineStart + 1,
        text: found[0],
      });
    }
  }
  signal?.throwIfAborted();

  warnings.sort(compareStrings);

  return {
    root,
    query,
    matches,
    filesSearched,
    filesSkipped,
    filesOmitted,
    truncated,
    complete:
      warnings.length === 0 &&
      filesSkipped === 0 &&
      filesOmitted === 0 &&
      !truncated,
    warnings,
  };
}
