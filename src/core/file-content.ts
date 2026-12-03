import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import {
  inspectUnlinkedPath,
  isSameFilesystemEntry,
} from './repository-path.js';

const DEFAULT_MAX_BYTES = 1_048_576;
const MAX_FILE_BYTES = 10 * 1_048_576;
const DEFAULT_MAX_MATCHES = 1_000;
const DEFAULT_MAX_SEARCH_CHARS = 250_000;
const MAX_QUERY_LENGTH = 500;

export type FileContentStatus =
  'ok' | 'too-large' | 'binary' | 'invalid-encoding' | 'unreadable' | 'changed';

export type FileContentResult =
  | {
      status: 'ok';
      path: string;
      text: string;
      bytesRead: number;
    }
  | {
      status: Exclude<FileContentStatus, 'ok'>;
      path: string;
      bytesRead: number;
      message: string;
    };

export interface ReadTextFileOptions {
  maxBytes?: number;
  signal?: AbortSignal | undefined;
  repositoryRoot?: string;
}

type FileHandleReader = Pick<FileHandle, 'stat' | 'read' | 'close'>;

export interface ReadTextFileDependencies {
  openFile?: (filePath: string) => Promise<FileHandleReader>;
}

function isValidPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function failure(
  status: Exclude<FileContentStatus, 'ok'>,
  filePath: string,
  bytesRead: number,
  message: string,
): FileContentResult {
  return { status, path: filePath, bytesRead, message };
}

/**
 * Reads a bounded UTF-8 text file.
 *
 * This function detects NUL bytes and invalid UTF-8, but it cannot
 * determine whether valid text is a known application-specific format.
 */
export async function readTextFile(
  filePath: string,
  options: ReadTextFileOptions = {},
  dependencies: ReadTextFileDependencies = {},
): Promise<FileContentResult> {
  const { signal } = options;
  signal?.throwIfAborted();
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  if (!isValidPositiveInteger(maxBytes) || maxBytes > MAX_FILE_BYTES) {
    throw new RangeError(
      `maxBytes must be a positive safe integer no greater than ${MAX_FILE_BYTES}.`,
    );
  }

  const openFile =
    dependencies.openFile ?? (async (target: string) => open(target, 'r'));

  let handle: FileHandleReader;
  let totalBytesRead = 0;
  let selectedEntry:
    Awaited<ReturnType<typeof inspectUnlinkedPath>> | undefined;

  try {
    if (options.repositoryRoot !== undefined) {
      const relative = path.relative(options.repositoryRoot, filePath);
      if (
        !relative ||
        relative === '..' ||
        relative.startsWith(`..${path.sep}`) ||
        path.isAbsolute(relative)
      ) {
        return failure(
          'unreadable',
          filePath,
          0,
          'The selected file must be inside the repository root.',
        );
      }
      selectedEntry = await inspectUnlinkedPath(filePath);
      if (!selectedEntry.isFile()) {
        return failure(
          'unreadable',
          filePath,
          0,
          'The selected path is not a regular file.',
        );
      }
    }
    signal?.throwIfAborted();
    handle = await openFile(filePath);
  } catch (error) {
    signal?.throwIfAborted();
    return failure(
      'unreadable',
      filePath,
      totalBytesRead,
      `Could not read file: ${String(error)}`,
    );
  }

  try {
    signal?.throwIfAborted();
    const before = await handle.stat();
    signal?.throwIfAborted();

    if (selectedEntry && !isSameFilesystemEntry(selectedEntry, before)) {
      return failure(
        'changed',
        filePath,
        0,
        'The selected file changed before it could be read.',
      );
    }

    if (!before.isFile()) {
      return failure(
        'unreadable',
        filePath,
        0,
        'The selected path is not a regular file.',
      );
    }

    if (before.size > maxBytes) {
      return failure(
        'too-large',
        filePath,
        0,
        `File size ${before.size} exceeds the ${maxBytes}-byte limit.`,
      );
    }

    // Read at most maxBytes + 1 bytes so growth after the initial stat
    // cannot make this operation read an unbounded amount of data.
    const buffer = Buffer.alloc(maxBytes + 1);

    while (totalBytesRead < buffer.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(
        buffer,
        totalBytesRead,
        buffer.length - totalBytesRead,
        totalBytesRead,
      );

      if (bytesRead === 0) {
        break;
      }

      totalBytesRead += bytesRead;
    }
    signal?.throwIfAborted();

    if (totalBytesRead > maxBytes) {
      return failure(
        'too-large',
        filePath,
        totalBytesRead,
        `File grew beyond the ${maxBytes}-byte limit while being read.`,
      );
    }

    const after = await handle.stat();
    signal?.throwIfAborted();
    const currentEntry = selectedEntry
      ? await inspectUnlinkedPath(filePath)
      : undefined;
    signal?.throwIfAborted();

    if (
      (currentEntry &&
        (!isSameFilesystemEntry(currentEntry, after) ||
          currentEntry.size !== after.size ||
          currentEntry.mtimeMs !== after.mtimeMs ||
          currentEntry.ctimeMs !== after.ctimeMs)) ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      totalBytesRead !== after.size
    ) {
      return failure(
        'changed',
        filePath,
        totalBytesRead,
        'The file changed while it was being read; retry the operation.',
      );
    }

    const bytes = buffer.subarray(0, totalBytesRead);

    if (bytes.includes(0)) {
      return failure(
        'binary',
        filePath,
        totalBytesRead,
        'The file contains NUL bytes and is treated as binary.',
      );
    }

    let text: string;

    try {
      // fatal:true rejects malformed UTF-8 instead of silently replacing
      // invalid byte sequences with the Unicode replacement character.
      // The default BOM handling strips a leading UTF-8 BOM.
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return failure(
        'invalid-encoding',
        filePath,
        totalBytesRead,
        'The file is not valid UTF-8 text.',
      );
    }

    return {
      status: 'ok',
      path: filePath,
      text,
      bytesRead: totalBytesRead,
    };
  } catch (error) {
    signal?.throwIfAborted();
    return failure(
      'unreadable',
      filePath,
      totalBytesRead,
      `Could not read file: ${String(error)}`,
    );
  } finally {
    await handle.close().catch(() => undefined);
  }
}

export type SearchMode = 'literal' | 'regex';

export interface TextMatch {
  /** Zero-based offset in the original JavaScript string. */
  index: number;
  /** One-based line number. */
  line: number;
  /** One-based UTF-16 column, consistent with JavaScript string offsets. */
  column: number;
  /** Exact text matched. */
  match: string;
}

export interface SearchTextOptions {
  mode?: SearchMode;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  multiline?: boolean;
  maxMatches?: number;
  maxSearchChars?: number;
}

export type SearchTextResult =
  | {
      status: 'ok';
      matches: TextMatch[];
      truncated: boolean;
    }
  | {
      status: 'invalid-query' | 'unsafe-regex' | 'input-too-large';
      matches: [];
      truncated: false;
      message: string;
    };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A conservative guard for common catastrophic-backtracking patterns.
 * This is a heuristic, not a proof that an arbitrary regex is safe.
 */
function looksRiskyRegex(pattern: string): boolean {
  const quantifiedGroup = /\([^)]*[+*{][^)]*\)[+*{]/;
  const quantifiedAlternation = /\([^)]*\|[^)]*\)[+*{]/;

  return quantifiedGroup.test(pattern) || quantifiedAlternation.test(pattern);
}

function findLineAndColumn(
  lineStarts: number[],
  index: number,
): { line: number; column: number } {
  let low = 0;
  let high = lineStarts.length - 1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const start = lineStarts[middle];

    if (start === undefined) {
      break;
    }

    if (start <= index) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  const lineIndex = Math.max(0, high);
  const lineStart = lineStarts[lineIndex] ?? 0;

  return {
    line: lineIndex + 1,
    column: index - lineStart + 1,
  };
}

function getLineStarts(text: string): number[] {
  const starts = [0];

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') {
      starts.push(index + 1);
    }
  }

  return starts;
}

function invalidSearch(
  status: 'invalid-query' | 'unsafe-regex' | 'input-too-large',
  message: string,
): SearchTextResult {
  return { status, matches: [], truncated: false, message };
}

/**
 * Searches decoded text using literal substring or regular-expression mode.
 *
 * Literal matches are non-overlapping. Match positions use one-based lines
 * and UTF-16 columns. The regex guard reduces common risks but cannot
 * guarantee that every JavaScript regular expression is computationally safe.
 */
export function searchText(
  text: string,
  query: string,
  options: SearchTextOptions = {},
): SearchTextResult {
  const mode = options.mode ?? 'literal';
  const caseSensitive = options.caseSensitive ?? false;
  const wholeWord = options.wholeWord ?? false;
  const multiline = options.multiline ?? false;
  const maxMatches = options.maxMatches ?? DEFAULT_MAX_MATCHES;
  const maxSearchChars = options.maxSearchChars ?? DEFAULT_MAX_SEARCH_CHARS;

  if (
    !isValidPositiveInteger(maxMatches) ||
    !isValidPositiveInteger(maxSearchChars)
  ) {
    throw new RangeError(
      'maxMatches and maxSearchChars must be positive safe integers.',
    );
  }

  if (text.length > maxSearchChars) {
    return invalidSearch(
      'input-too-large',
      `Text length exceeds the ${maxSearchChars}-character search limit.`,
    );
  }

  if (
    query.trim().length === 0 ||
    query.length > MAX_QUERY_LENGTH ||
    (mode !== 'literal' && mode !== 'regex')
  ) {
    return invalidSearch(
      'invalid-query',
      `Query must contain 1-${MAX_QUERY_LENGTH} characters and use a supported mode.`,
    );
  }

  if (mode === 'regex' && wholeWord) {
    return invalidSearch(
      'invalid-query',
      'wholeWord is available only in literal mode.',
    );
  }

  if (mode === 'regex' && looksRiskyRegex(query)) {
    return invalidSearch(
      'unsafe-regex',
      'This regex matches a pattern rejected by the conservative safety guard.',
    );
  }

  let pattern = mode === 'literal' ? escapeRegExp(query) : query;

  if (mode === 'literal' && wholeWord) {
    pattern = `(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`;
  }

  let expression: RegExp;

  try {
    const flags = `gu${caseSensitive ? '' : 'i'}${multiline ? 'm' : ''}`;
    expression = new RegExp(pattern, flags);
  } catch (error) {
    return invalidSearch(
      'invalid-query',
      `Invalid regular expression: ${String(error)}`,
    );
  }

  const lineStarts = getLineStarts(text);
  const matches: TextMatch[] = [];
  let truncated = false;
  let match: RegExpExecArray | null;

  while ((match = expression.exec(text)) !== null) {
    if (matches.length >= maxMatches) {
      truncated = true;
      break;
    }

    const index = match.index;
    const location = findLineAndColumn(lineStarts, index);

    matches.push({
      index,
      line: location.line,
      column: location.column,
      match: match[0],
    });

    // JavaScript does not advance lastIndex after an empty match.
    // Advance one Unicode code point to prevent an infinite loop.
    if (match[0].length === 0) {
      const nextCodePoint = text.codePointAt(expression.lastIndex);

      expression.lastIndex +=
        nextCodePoint !== undefined && nextCodePoint > 0xffff ? 2 : 1;
    }
  }

  return { status: 'ok', matches, truncated };
}
