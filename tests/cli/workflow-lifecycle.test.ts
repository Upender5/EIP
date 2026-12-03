import { spawnSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const entryPoint = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
const loader = import.meta.resolve('tsx');
const fileName = 'release notes.md';

describe('CLI workflow lifecycle', () => {
  let workspace: string;
  let repo: string;
  let target: string;
  let planPath: string;

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), 'eip workflow CLI '));
    repo = path.join(workspace, 'test repository');
    target = path.join(repo, fileName);
    planPath = path.join(workspace, 'reviewed plan.json');
    await mkdir(repo);
    await writeFile(target, 'Before\r\n');
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  function run(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      [
        '--unhandled-rejections=strict',
        '--import',
        loader,
        entryPoint,
        'workflow',
        ...args,
      ],
      { cwd: workspace, encoding: 'utf8', timeout: 12_000 },
    );
    if (result.error) throw result.error;
    return result;
  }

  async function preview() {
    const result = run(
      'plan',
      'Update release notes',
      '--repo',
      repo,
      '--file',
      fileName,
      '--text',
      'After',
    );
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    const plan = JSON.parse(result.stdout) as {
      approval: string;
      before: string;
      after: string;
      state: string;
    };
    expect(plan).toMatchObject({
      before: 'Before\r\n',
      after: 'After',
      state: 'awaiting-approval',
    });
    expect(plan.approval).toMatch(/^[a-f0-9]{64}$/u);
    expect(await readFile(target, 'utf8')).toBe(plan.before);
    await writeFile(planPath, result.stdout);
    return plan;
  }

  function apply(...approvalArgs: string[]) {
    return run('apply', '--repo', repo, '--plan', planPath, ...approvalArgs);
  }

  it('requires approval and returns a verified receipt for the reviewed bytes', async () => {
    const plan = await preview();
    const missingApproval = apply();
    expect(missingApproval.status).toBe(1);
    expect(missingApproval.stderr).toContain('--approve');
    expect(missingApproval.stdout).toBe('');
    expect(await readFile(target, 'utf8')).toBe(plan.before);

    const approved = apply('--approve', plan.approval);
    expect(approved.stderr).toBe('');
    expect(approved.status).toBe(0);
    expect(JSON.parse(approved.stdout)).toEqual({
      approval: plan.approval,
      file: fileName,
      completed: ['approved', 'precondition-checked', 'applied', 'verified'],
    });
    expect(await readFile(target, 'utf8')).toBe(plan.after);
    expect(await readdir(repo)).toEqual([fileName]);
  }, 40_000);

  it('returns an incomplete receipt on a stale preview and leaves the newer edit intact', async () => {
    const plan = await preview();
    await writeFile(target, 'Newer edit');

    const stale = apply('--approve', plan.approval);
    expect(stale.status).toBe(1);
    expect(JSON.parse(stale.stdout)).toMatchObject({
      completed: ['approved'],
      error: expect.stringContaining('differs from the preview'),
    });
    expect(await readFile(target, 'utf8')).toBe('Newer edit');
    expect(await readdir(repo)).toEqual([fileName]);
  }, 30_000);
});
