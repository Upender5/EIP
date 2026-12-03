import { mkdtemp, mkdir, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  readTextFile,
  searchText,
  type ReadTextFileDependencies,
} from '../../src/core/file-content.js';

describe('readTextFile', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip-content-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function putFile(
    name: string,
    contents: string | Buffer,
  ): Promise<string> {
    const target = path.join(root, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, contents);
    return target;
  }

  it('rejects a different opened file before reading any of its contents', async () => {
    const selected = await putFile('selected.txt', 'selected');
    const replacement = await putFile('replacement.txt', 'fixture');

    const result = await readTextFile(
      selected,
      { repositoryRoot: root },
      {
        openFile: () => open(replacement, 'r'),
      },
    );

    expect(result).toMatchObject({ status: 'changed', bytesRead: 0 });
    expect(result).not.toHaveProperty('text');
  });

  it('reads an empty file', async () => {
    const target = await putFile('empty.txt', '');

    const result = await readTextFile(target);

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.text).toBe('');
      expect(result.bytesRead).toBe(0);
    }
  });

  it('reads a one-line file', async () => {
    const target = await putFile('one.txt', 'hello');

    const result = await readTextFile(target);

    expect(result).toMatchObject({
      status: 'ok',
      text: 'hello',
      bytesRead: 5,
    });
  });

  it('reads multiple lines', async () => {
    const target = await putFile('many.txt', 'first\nsecond\nthird');

    const result = await readTextFile(target);

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.text.split('\n')).toEqual(['first', 'second', 'third']);
    }
  });

  it('reads Unicode UTF-8 text', async () => {
    const target = await putFile('unicode.txt', 'Hello 世界 — café 😀');

    const result = await readTextFile(target);

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.text).toBe('Hello 世界 — café 😀');
    }
  });

  it('strips a UTF-8 byte-order mark', async () => {
    const target = await putFile(
      'bom.txt',
      Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('hello')]),
    );

    const result = await readTextFile(target);

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.text).toBe('hello');
    }
  });

  it('preserves LF line endings', async () => {
    const target = await putFile('lf.txt', 'one\ntwo\n');

    const result = await readTextFile(target);

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.text).toBe('one\ntwo\n');
    }
  });

  it('preserves CRLF line endings', async () => {
    const target = await putFile('crlf.txt', 'one\r\ntwo\r\n');

    const result = await readTextFile(target);

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.text).toBe('one\r\ntwo\r\n');
    }
  });

  it('reports invalid UTF-8 instead of silently replacing bytes', async () => {
    const target = await putFile('invalid.txt', Buffer.from([0xc3, 0x28]));

    const result = await readTextFile(target);

    expect(result.status).toBe('invalid-encoding');
  });

  it('detects NUL-containing binary content', async () => {
    const target = await putFile('binary.dat', Buffer.from([0x41, 0x00, 0x42]));

    const result = await readTextFile(target);

    expect(result.status).toBe('binary');
  });

  it('rejects a file larger than the configured limit', async () => {
    const target = await putFile('large.txt', '123456789');

    const result = await readTextFile(target, { maxBytes: 8 });

    expect(result.status).toBe('too-large');
  });

  it('accepts a file exactly at the configured byte limit', async () => {
    const target = await putFile('limit.txt', '12345678');

    const result = await readTextFile(target, { maxBytes: 8 });

    expect(result.status).toBe('ok');
  });

  it('reports a missing file as unreadable', async () => {
    const result = await readTextFile(path.join(root, 'missing.txt'));

    expect(result.status).toBe('unreadable');
  });

  it('C14 reports a denied file as unreadable', async () => {
    const denied = Object.assign(new Error('permission denied'), {
      code: 'EACCES',
    });
    const result = await readTextFile(
      'unreadable.txt',
      {},
      {
        openFile: async () => {
          throw denied;
        },
      },
    );

    expect(result).toMatchObject({
      status: 'unreadable',
      path: 'unreadable.txt',
      bytesRead: 0,
      message: expect.stringContaining('permission denied'),
    });
    expect(result).not.toHaveProperty('text');
  });

  it('rejects invalid byte-limit configuration', async () => {
    const target = await putFile('valid.txt', 'hello');

    await expect(readTextFile(target, { maxBytes: 0 })).rejects.toThrow(
      RangeError,
    );

    await expect(readTextFile(target, { maxBytes: -1 })).rejects.toThrow(
      RangeError,
    );
  });

  it('reports a file that changes during reading', async () => {
    const before = {
      isFile: () => true,
      size: 4,
      mtimeMs: 1,
      ctimeMs: 1,
    };
    const after = {
      isFile: () => true,
      size: 4,
      mtimeMs: 2,
      ctimeMs: 2,
    };

    const fakeHandle = {
      stat: vi.fn().mockResolvedValueOnce(before).mockResolvedValueOnce(after),
      read: vi.fn(
        async (
          buffer: Buffer,
          offset: number,
          length: number,
          position: number,
        ) => {
          const source = Buffer.from('test');
          const bytesRead = source.copy(
            buffer,
            offset,
            position,
            Math.min(source.length, position + length),
          );
          return { bytesRead, buffer };
        },
      ),
      close: vi.fn(async () => undefined),
    };

    const dependencies: ReadTextFileDependencies = {
      openFile: async () => fakeHandle as never,
    };

    const result = await readTextFile(
      path.join(root, 'changing.txt'),
      {},
      dependencies,
    );

    expect(result.status).toBe('changed');
    expect(fakeHandle.close).toHaveBeenCalledOnce();
  });
});

describe('searchText', () => {
  it('finds a literal substring', () => {
    const result = searchText('engineering intelligence', 'intelligence');

    expect(result).toMatchObject({
      status: 'ok',
      truncated: false,
      matches: [{ index: 12, line: 1, column: 13, match: 'intelligence' }],
    });
  });

  it('finds repeated literal matches', () => {
    const result = searchText('cat cat cat', 'cat');

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches.map((match) => match.column)).toEqual([1, 5, 9]);
    }
  });

  it('supports case-insensitive literal search', () => {
    const result = searchText('Error ERROR error', 'error', {
      caseSensitive: false,
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches).toHaveLength(3);
    }
  });

  it('supports whole-word literal search', () => {
    const result = searchText('cat catalog bobcat cat', 'cat', {
      wholeWord: true,
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches.map((match) => match.column)).toEqual([1, 20]);
    }
  });

  it('finds multiple matches on one line', () => {
    const result = searchText('x=1; x=2; x=3', 'x=');

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches.map((match) => match.column)).toEqual([1, 6, 11]);
    }
  });

  it('reports one-based line and column across lines', () => {
    const result = searchText('first\n  target\nlast', 'target');

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches[0]).toMatchObject({
        line: 2,
        column: 3,
      });
    }
  });

  it('finds a match on the final line', () => {
    const result = searchText('one\ntwo\nfinal', 'final');

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches[0]).toMatchObject({
        line: 3,
        column: 1,
      });
    }
  });

  it('supports regex mode', () => {
    const result = searchText('id=12 id=345 id=x', 'id=\\d+', {
      mode: 'regex',
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches.map((match) => match.match)).toEqual([
        'id=12',
        'id=345',
      ]);
    }
  });

  it('reports invalid regular expressions', () => {
    const result = searchText('some text', '(', { mode: 'regex' });

    expect(result.status).toBe('invalid-query');
  });

  it('rejects common risky nested-quantifier regex patterns', () => {
    const result = searchText('aaaaaaaa!', '(a+)+$', { mode: 'regex' });

    expect(result.status).toBe('unsafe-regex');
  });

  it('supports multiline regex anchors when requested', () => {
    const result = searchText('first\nsecond\nthird', '^second$', {
      mode: 'regex',
      multiline: true,
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches[0]).toMatchObject({
        line: 2,
        column: 1,
        match: 'second',
      });
    }
  });

  it('handles zero-width regex matches without looping forever', () => {
    const result = searchText('abc', '(?=.)', {
      mode: 'regex',
      maxMatches: 10,
    });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches).toHaveLength(3);
      expect(result.matches.map((match) => match.index)).toEqual([0, 1, 2]);
    }
  });

  it('reports when the match count is truncated', () => {
    const result = searchText('x x x x', 'x', { maxMatches: 2 });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches).toHaveLength(2);
      expect(result.truncated).toBe(true);
    }
  });

  it('does not mark results truncated when all matches fit', () => {
    const result = searchText('x x', 'x', { maxMatches: 2 });

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.truncated).toBe(false);
    }
  });

  it('handles a very long line', () => {
    const text = `${'a'.repeat(50_000)}TARGET`;
    const result = searchText(text, 'TARGET');

    expect(result.status).toBe('ok');
    if (result.status === 'ok') {
      expect(result.matches[0]).toMatchObject({
        line: 1,
        column: 50_001,
      });
    }
  });

  it('limits large search inputs', () => {
    const result = searchText('a'.repeat(101), 'a', {
      maxSearchChars: 100,
    });

    expect(result.status).toBe('input-too-large');
  });

  it('rejects empty queries', () => {
    const result = searchText('some text', '');

    expect(result.status).toBe('invalid-query');
  });

  it('rejects whole-word mode for regex queries', () => {
    const result = searchText('some text', 'some', {
      mode: 'regex',
      wholeWord: true,
    });

    expect(result.status).toBe('invalid-query');
  });

  it('rejects invalid match limits', () => {
    expect(() => searchText('text', 'text', { maxMatches: 0 })).toThrow(
      RangeError,
    );
  });
});
