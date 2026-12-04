import { spawnSync } from 'node:child_process';
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import type { describeRun } from '../../src/core/orchestration.js';
import { openRunState } from '../../src/core/orchestration-state.js';

const entry = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
const loader = import.meta.resolve('tsx');

it('S9-8 runs the complete CLI workflow, surfaces findings, and protects saved state', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'eip orchestration café '));
  try {
    const repo = path.join(temp, 'repo');
    const otherRepo = path.join(temp, 'other');
    const state = path.join(temp, 'review.json');
    await Promise.all([mkdir(repo), mkdir(otherRepo)]);
    const fixture = 'export const broken = ;\n';
    await writeFile(path.join(repo, 'index.ts'), fixture);
    await writeFile(
      path.join(repo, 'package.json'),
      JSON.stringify({
        scripts: {
          test: "node -e \"require('node:fs').writeFileSync('unexpected','yes')\"",
        },
      }),
    );
    const invoke = (args: string[], workspace = repo, statePath = state) => {
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          loader,
          entry,
          'orchestrate',
          ...args,
          '--repo',
          workspace,
          '--state',
          statePath,
        ],
        {
          cwd: repo,
          encoding: 'utf8',
          timeout: 15_000,
        },
      );
      if (result.error) throw result.error;
      return result;
    };
    const parse = (result: ReturnType<typeof invoke>) => {
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      return JSON.parse(result.stdout) as ReturnType<typeof describeRun>;
    };
    const start = ['start', 'Improve the CLI output'];
    const stateStore = await openRunState(repo, state);
    await stateStore.locked(async () => {
      await expect(stateStore.locked(async () => {})).rejects.toThrow(/locked/);
    });
    const nested = invoke(start, repo, path.join(repo, 'review.json'));
    expect(nested.status).toBe(1);
    expect(nested.stderr).toContain('outside the project');

    const preview = parse(invoke(start));
    expect(preview.tasks.map(({ id }) => id)).toEqual([
      'research',
      'product',
      'architecture',
      'development',
      'qa',
    ]);
    expect(preview.tasks.every(({ state }) => state === 'succeeded')).toBe(
      true,
    );
    expect(preview.tasks.at(-1)?.output).toMatchObject({
      needsAttention: true,
      summary: expect.stringContaining('1 findings'),
    });
    expect(preview.status).toBe('awaiting-approval');
    expect(parse(invoke(['status']))).toEqual(preview);
    const interruptedFile = path.join(temp, 'interrupted.json');
    const interrupted = structuredClone(preview.tasks);
    const qa = interrupted.at(-1)!;
    qa.state = 'running';
    qa.output = null;
    const interruptedStore = await openRunState(repo, interruptedFile);
    await interruptedStore.save({
      ...(await stateStore.read()),
      tasks: interrupted,
    });
    const resumed = parse(invoke(['resume'], repo, interruptedFile));
    expect(resumed.status).toBe('awaiting-approval');
    expect(resumed.tasks.slice(0, -1)).toEqual(preview.tasks.slice(0, -1));
    expect(resumed.tasks.at(-1)?.attempts).toBe(2);
    expect(
      parse(
        invoke(
          ['reject', '--digest', resumed.approval!],
          repo,
          interruptedFile,
        ),
      ).status,
    ).toBe('rejected');

    const badState = path.join(temp, 'corrupt.json');
    await writeFile(badState, '{ "marker": invalid-value }');
    const corrupt = invoke(['status'], repo, badState);
    expect(corrupt.status).toBe(1);
    expect(corrupt.stderr).toContain('Expected valid UTF-8 JSON');
    expect(corrupt.stderr).not.toContain('invalid-value');
    const hardLink = path.join(temp, 'hardlinked.json');
    await link(badState, hardLink);
    await expect((await openRunState(repo, hardLink)).read()).rejects.toThrow(
      /unlinked/,
    );
    const linked = path.join(temp, 'linked');
    await symlink(
      temp,
      linked,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(
      openRunState(repo, path.join(linked, 'run.json')),
    ).rejects.toThrow(/link or junction/);
    expect(invoke(start).stderr).toContain('already exists');
    expect(invoke(['status'], otherRepo).stderr).toContain('another project');
    const invalid = invoke(['approve', '--digest', 'wrong']);
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).toContain('Approval must match');
    expect(
      parse(invoke(['approve', '--digest', preview.approval!])).status,
    ).toBe('approved');
    expect(invoke(['resume']).stderr).toContain('final decision');
    expect((await readdir(repo)).sort()).toEqual(['index.ts', 'package.json']);
    expect(await readFile(path.join(repo, 'index.ts'), 'utf8')).toBe(fixture);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 60_000);
