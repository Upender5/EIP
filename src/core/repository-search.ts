import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { discoverFiles } from './file-discovery.js';
import { readTextFile } from './file-content.js';

const DEFAULT_MAX_MATCHES = 1_000;
const MAX_MATCHES = 1_000;
const DEFAULT_MAX_FILES = 2_000;
const MAX_FILES = 10_000;
const DEFAULT_MAX_FILE_BYTES = 1_048_576;
const MAX_FILE_BYTES = 10 * 1_048_576;
const MAX_QUERY_LENGTH = 500;

export interface RepositorySearchOptions {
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

function createMatch(
  filePath: string,
  text: string,
  index: number,
  matchText: string,
): RepositoryTextMatch {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  let line = 1;

  for (let cursor = 0; cursor < index; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) {
      line += 1;
    }
  }

  return {
    path: filePath,
    index,
    line,
    column: index - lineStart + 1,
    text: matchText,
  };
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

  const discovery = await discoverFiles(repositoryPath);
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

    const targetStats = await lstat(target);

    if (targetStats.isSymbolicLink()) {
      throw new TypeError(
        'Searching a symbolic-link subdirectory is not allowed.',
      );
    }

    if (!targetStats.isDirectory()) {
      throw new TypeError('subdirectory must point to an existing directory.');
    }

    prefix = relativeTarget.split(path.sep).join('/');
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
    filesSearched += 1;

    const absolutePath = path.join(root, ...relativePath.split('/'));
    const content = await readTextFile(absolutePath, {
      maxBytes: maxFileBytes,
    });

    if (content.status !== 'ok') {
      filesSkipped += 1;
      warnings.push(`Could not search ${relativePath}: ${content.message}`);
      continue;
    }

    matcher.lastIndex = 0;
    let found: RegExpExecArray | null;

    while ((found = matcher.exec(content.text)) !== null) {
      if (matches.length >= maxMatches) {
        truncated = true;
        break;
      }

      matches.push(
        createMatch(relativePath, content.text, found.index, found[0]),
      );
    }
  }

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
