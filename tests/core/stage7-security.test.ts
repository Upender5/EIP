import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  applyFileChange,
  approvalFor,
  planFileChange,
  planRollback,
  riskApprovalFor,
} from '../../src/core/file-workflow.js';
import { reviewRepository } from '../../src/core/quality-review.js';

describe('Stage 7 local security boundaries', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip safety '));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  const source = 'export const reviewed = true;\n';
  const next = 'export const reviewed = false;\n';

  function git(...args: string[]): void {
    execFileSync(
      'git',
      [
        '-c',
        'core.hooksPath=' + path.join(root, 'unused-hooks'),
        '-c',
        'user.name=EIP Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: root, stdio: 'pipe', windowsHide: true, timeout: 8_000 },
    );
  }

  it('reports syntax, risky code, and possible secrets without printing excerpts', async () => {
    const fakeCredential = 'ghp_' + 'X'.repeat(36);
    await writeFile(
      path.join(root, 'example.ts'),
      "const broken: number = ;\neval('sample');\n",
    );
    await writeFile(
      path.join(root, 'client.js'),
      'const options = { rejectUnauthorized: false, shell: true };',
    );
    await writeFile(path.join(root, 'credentials.txt'), fakeCredential);
    const result = await reviewRepository(root);
    expect(result.complete).toBe(true);
    expect(result.findings).toEqual(
      expect.arrayContaining([
        { rule: 'syntax-error', path: 'example.ts', line: 1 },
        { rule: 'dynamic-code-execution', path: 'example.ts', line: 2 },
        { rule: 'possible-secret', path: 'credentials.txt', line: 1 },
        { rule: 'tls-verification-disabled', path: 'client.js', line: 1 },
        { rule: 'shell-execution-option', path: 'client.js', line: 1 },
      ]),
    );
    expect(JSON.stringify(result)).not.toContain(fakeCredential);
    expect(JSON.stringify(result)).not.toContain('sample');
    await expect(
      planFileChange({
        repo: root,
        file: 'credentials.txt',
        requirement: 'Change the note',
        replacement: { text: 'new text' },
      }),
    ).rejects.toThrow('possible secret');
  });

  it('matches exact locked versions against local advisory data and flags risky metadata', async () => {
    await writeFile(
      path.join(root, 'package-lock.json'),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          '': { name: 'fixture' },
          'node_modules/example': {
            version: '1.2.3',
            resolved: 'file:example',
            hasInstallScript: true,
          },
          'node_modules/second/node_modules/example': {
            version: '1.2.4',
            resolved: 'https://example.invalid/artifact',
            integrity: 'sha512-test',
          },
        },
      }),
    );
    const snapshot = path.join(root, 'snapshot.json');
    await writeFile(
      snapshot,
      JSON.stringify([
        { id: 'fixture-1', package: 'example', version: '1.2.3' },
      ]),
    );
    expect((await reviewRepository(root)).advisoryCoverage).toBe('unavailable');
    const result = await reviewRepository(root, { advisories: snapshot });
    expect(result.advisoryCoverage).toBe('supplied-npm-snapshot');
    expect(result.dependenciesReviewed).toBe(2);
    expect(result.findings.map((finding) => finding.rule)).toEqual([
      'dependency-install-script',
      'unverified-dependency-source',
      'advisory:fixture-1',
    ]);
  });

  it('binds approval to Git branch and index and blocks protected branch writes', async () => {
    const file = 'work.md';
    const target = path.join(root, file);
    const plan = () =>
      planFileChange({
        repo: root,
        file,
        requirement: 'Update the note',
        replacement: { text: 'Approved next text' },
      });
    git('init', '--template=', '-b', 'main');
    await writeFile(target, 'before');
    git('add', '--', file);
    git('commit', '-m', 'Fixture');
    // A repository file with the Git executable name cannot become the executable.
    const shadow = path.join(
      root,
      process.platform === 'win32' ? 'git.exe' : 'git',
    );
    await writeFile(shadow, 'fixture, not an executable');
    const originalPath = process.env.PATH ?? '';
    vi.stubEnv('PATH', root + path.delimiter + originalPath);
    const mainPlan = await plan();
    expect(
      (await applyFileChange(mainPlan, approvalFor(mainPlan), root)).error,
    ).toContain('protected');
    vi.stubEnv('PATH', originalPath);
    await unlink(shadow);
    git('switch', '-c', 'fixture-review');
    expect(
      (await applyFileChange(mainPlan, approvalFor(mainPlan), root)).error,
    ).toContain('differs from the preview');
    const branchPlan = await plan();
    await writeFile(target, 'staged edit');
    git('add', '--', file);
    await writeFile(target, 'before');
    expect(
      (await applyFileChange(branchPlan, approvalFor(branchPlan), root)).error,
    ).toContain('differs from the preview');
    expect(await readFile(target, 'utf8')).toBe('before');
    const fresh = await plan();
    expect(
      (await applyFileChange(fresh, approvalFor(fresh), root)).completed,
    ).toContain('verified');
    expect(await readFile(target, 'utf8')).toBe('Approved next text');
  }, 20_000);

  it('requires separate source approval and a new audit file, then offers reviewed recovery', async () => {
    const file = 'work.ts';
    const target = path.join(root, file);
    const auditPath = path.join(root, 'audit.jsonl');
    await writeFile(target, source);
    const plan = await planFileChange({
      repo: root,
      file,
      requirement: 'Change the reviewed field',
      replacement: { text: next },
    });
    const riskApproval = riskApprovalFor(plan);
    expect(riskApproval).toBeDefined();
    const approval = approvalFor(plan);
    expect((await applyFileChange(plan, approval, root)).error).toContain(
      'risk approval',
    );
    expect(await readFile(target, 'utf8')).toBe(source);
    expect(
      (
        await applyFileChange(plan, approval, root, undefined, {
          riskApproval: riskApproval ?? '',
          auditPath,
        })
      ).completed,
    ).toContain('verified');
    const audit = await readFile(auditPath, 'utf8');
    expect(audit).toContain('authorized-write');
    expect(audit).toContain('verified');
    expect(audit).toContain(approval);
    expect(audit).not.toContain('export const');
    const rollback = await planRollback(plan, root);
    expect(rollback.before).toBe(next);
    expect(rollback.after).toBe(source);
    expect(await readFile(target, 'utf8')).toBe(next);
    expect(
      (
        await applyFileChange(
          rollback,
          approvalFor(rollback),
          root,
          undefined,
          {
            riskApproval: riskApprovalFor(rollback) ?? '',
            auditPath: path.join(root, 'rollback.jsonl'),
          },
        )
      ).completed,
    ).toContain('verified');
    expect(await readFile(target, 'utf8')).toBe(source);
    await writeFile(target, 'newer work');
    await expect(planRollback(plan, root)).rejects.toThrow('file has changed');
  });
});
