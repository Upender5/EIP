import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EIP_VERSION } from '../../src/core/version.js';

const entryPoint = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
const loader = import.meta.resolve('tsx');

describe('Stage 2 CLI command contract', () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip CLI café '));
    await writeFile(path.join(root, 'package.json'), '{}');
    await writeFile(path.join(root, 'entry.ts'), 'const message = "café";\n');
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function runCli(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      [
        '--unhandled-rejections=strict',
        '--import',
        loader,
        entryPoint,
        ...args,
      ],
      { cwd: root, encoding: 'utf8', timeout: 10_000 },
    );
    if (result.error) throw result.error;
    return result;
  }

  it.each([
    {
      label: 'bare command',
      args: [],
      usage: 'Usage: eip [options] [command]',
      detail: 'Commands:',
    },
    {
      label: 'root --help',
      args: ['--help'],
      usage: 'Usage: eip [options] [command]',
      detail: 'Commands:',
    },
    {
      label: 'doctor',
      args: ['doctor', '--help'],
      usage: 'Usage: eip doctor',
      detail: 'development environment',
    },
    {
      label: 'scan',
      args: ['scan', '--help'],
      usage: 'Usage: eip scan',
      detail: '--json',
    },
    {
      label: 'search',
      args: ['search', '--help'],
      usage: 'Usage: eip search',
      detail: '<query>',
    },
    {
      label: 'detect',
      args: ['detect', '--help'],
      usage: 'Usage: eip detect',
      detail: '--json',
    },
  ])('prints $label help to stdout with exit 0', ({ args, usage, detail }) => {
    const result = runCli(...args);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain(usage);
    expect(result.stdout).toContain(detail);
  });

  it.each(['-V', '--version'])('prints the version with %s', (flag) => {
    const result = runCli(flag);

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout.trim()).toBe(EIP_VERSION);
  });

  it.each([
    { args: ['no-such-command'], message: "unknown command 'no-such-command'" },
    { args: ['scan', '--unknown'], message: "unknown option '--unknown'" },
    { args: ['search'], message: "missing required argument 'query'" },
    {
      args: ['search', '   '],
      message: 'The search query must not be empty or whitespace-only.',
    },
  ])('reports CLI input errors to stderr with exit 1', ({ args, message }) => {
    const result = runCli(...args);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(message);
  });

  it.each([
    { args: ['scan'], expected: ['Repository scan:', 'entry.ts'] },
    {
      args: ['search', 'CAFÉ'],
      expected: ['Search results for', 'entry.ts:1:18 - café'],
    },
    {
      args: ['detect'],
      expected: ['Technology detection:', 'Node.js: "package.json"'],
    },
  ])(
    'uses the working directory and human-readable output by default for $args.0',
    ({ args, expected }) => {
      const result = runCli(...args);

      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      for (const text of expected) expect(result.stdout).toContain(text);
    },
  );

  it('treats a complete search with no matches as success', () => {
    const result = runCli('search', 'not-in-fixture', '.');

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('No matches found.');
  });
});
