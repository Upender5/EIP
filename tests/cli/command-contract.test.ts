import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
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
    {
      label: 'analyze',
      args: ['analyze', '--help'],
      usage: 'Usage: eip analyze',
      detail: '--query <text>',
    },
    {
      label: 'ask',
      args: ['ask', '--help'],
      usage: 'Usage: eip ask',
      detail: '--max-tokens <count>',
    },
    {
      label: 'GitHub integration',
      args: ['github', '--help'],
      usage: 'Usage: eip github',
      detail: 'plan-branch',
    },
    {
      label: 'engineering catalog',
      args: ['catalog', '--help'],
      usage: 'Usage: eip catalog',
      detail: '--help',
    },
    {
      label: 'project knowledge',
      args: ['knowledge', '--help'],
      usage: 'Usage: eip knowledge',
      detail: 'recall',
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
    { args: ['ask', 'hello'], message: "required option '--model <tag>'" },
    {
      args: ['ask', 'hello', '--model', 'qwen3.5:2b', '--stream', '--json'],
      message: 'Use either --stream or --json.',
    },
    {
      args: ['ask', 'hello', '--model', 'qwen3.5:2b', '--max-tokens', '1e2'],
      message: 'integer from 1 to 256',
    },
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

  describe('Stage 4 inspection root policy', () => {
    let link: string;

    beforeAll(async () => {
      link = path.join(root, 'linked-root');
      await symlink(
        root,
        link,
        process.platform === 'win32' ? 'junction' : 'dir',
      );
    });

    it.each([
      { command: 'scan', args: ['scan'] },
      { command: 'search', args: ['search', 'café'] },
      { command: 'detect', args: ['detect'] },
      { command: 'analyze', args: ['analyze'] },
    ])('rejects a linked $command root before producing JSON', ({ args }) => {
      const result = runCli(...args, link, '--json');

      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(
        'The selected repository root is a symbolic link or junction',
      );
      expect(result.stderr).toContain('Select the target directory directly.');
    });
  });
  it('reports unified JSON with structure, manifest evidence, and literal match locations', () => {
    const result = runCli('analyze', '--query', 'CAFÉ', '--json');

    expect(result.status).toBe(0);
    expect(result.stderr).toBe('');
    expect(JSON.parse(result.stdout)).toMatchObject({
      root,
      files: ['entry.ts', 'package.json'],
      structure: { fileCount: 2, rootFileCount: 2 },
      signals: [{ technology: 'Node.js', manifest: 'package.json' }],
      search: {
        matches: [{ path: 'entry.ts', line: 1, column: 18, text: 'café' }],
      },
      warnings: [],
      complete: true,
    });
  });
});
