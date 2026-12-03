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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  applyFileChange,
  approvalFor,
  loadFilePlan,
  planFileChange,
} from '../../src/core/file-workflow.js';
import type { ModelProvider } from '../../src/core/model-provider.js';

describe('approved single-file workflow', () => {
  let workspace: string;
  let repo: string;
  let target: string;

  beforeEach(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), 'eip workflow '));
    repo = path.join(workspace, 'repo');
    target = path.join(repo, 'note.md');
    await mkdir(repo);
    await writeFile(target, '\uFEFFbefore\r\n');
  });

  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  function plan(file = 'note.md', replacement = { text: 'after\r\n' }) {
    return planFileChange({
      repo,
      file,
      requirement: 'Update the note',
      replacement,
    });
  }

  it('previews exact text, applies a saved and approved plan, then verifies it', async () => {
    const draft = await plan();
    expect(draft.task).toEqual({
      operation: 'replace-text',
      requirement: 'Update the note',
      file: 'note.md',
    });
    expect(draft.before).toBe('\uFEFFbefore\r\n');
    expect(await readFile(target, 'utf8')).toBe(draft.before);
    const filename = path.join(workspace, 'plan.json');
    await writeFile(
      filename,
      '\uFEFF' + JSON.stringify({ ...draft, approval: approvalFor(draft) }),
    );
    const saved = await loadFilePlan(filename);
    const receipt = await applyFileChange(saved, approvalFor(draft), repo);
    expect(receipt.error).toBeUndefined();
    expect(receipt.completed).toEqual([
      'approved',
      'precondition-checked',
      'applied',
      'verified',
    ]);
    expect(await readFile(target, 'utf8')).toBe('after\r\n');
    expect(await readdir(repo)).toEqual(['note.md']);
    expect(
      (await applyFileChange(saved, approvalFor(draft), repo)).error,
    ).toMatch(/differs from the preview/u);
  });

  it('rejects a missing, incorrect, or stale approval before editing', async () => {
    const draft = await plan();
    const approval = approvalFor(draft);
    for (const value of ['', 'wrong']) {
      expect(await applyFileChange(draft, value, repo)).toMatchObject({
        completed: [],
        error: expect.stringContaining('Approval'),
      });
    }
    expect(
      await applyFileChange({ ...draft, after: 'tampered' }, approval, repo),
    ).toMatchObject({
      completed: [],
      error: expect.stringContaining('Approval'),
    });
    expect(await readFile(target, 'utf8')).toBe(draft.before);
  });

  it('rejects the wrong root, a stale file, and a competing writer', async () => {
    const draft = await plan();
    const approval = approvalFor(draft);
    expect((await applyFileChange(draft, approval, workspace)).error).toContain(
      'does not match',
    );
    const lock = path.join(repo, '.eip-workflow-lock');
    await mkdir(lock);
    expect((await applyFileChange(draft, approval, repo)).error).toContain(
      'write lock',
    );
    await rm(lock, { recursive: true });
    await writeFile(target, 'other edit');
    expect(await applyFileChange(draft, approval, repo)).toMatchObject({
      completed: ['approved'],
      error: expect.stringContaining('differs from the preview'),
    });
    expect(await readFile(target, 'utf8')).toBe('other edit');
  });

  it('permits only one of two approved writers for the same physical target', async () => {
    const first = await plan('note.md', { text: 'first' });
    const second = await planFileChange({
      repo: workspace,
      file: 'repo/note.md',
      requirement: 'Update from the parent directory',
      replacement: { text: 'second' },
    });
    const results = await Promise.all([
      applyFileChange(first, approvalFor(first), repo),
      applyFileChange(second, approvalFor(second), workspace),
    ]);
    const winners = results.filter((result) =>
      result.completed.includes('verified'),
    );
    expect(winners).toHaveLength(1);
    expect(await readFile(target, 'utf8')).toBe(
      winners[0]?.approval === approvalFor(first) ? 'first' : 'second',
    );
  });

  it('rejects ignored files, path escape, hard links, and linked directories', async () => {
    await writeFile(path.join(repo, '.env'), 'PRIVATE_TEST_VALUE');
    await writeFile(path.join(repo, '.gitignore'), 'ignored.md\n');
    await writeFile(path.join(repo, 'ignored.md'), 'PRIVATE_TEST_VALUE');
    await link(target, path.join(repo, 'alias.md'));
    await symlink(
      workspace,
      path.join(repo, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    for (const file of [
      '../outside.md',
      'note.md:alternate',
      'note.md.',
      path.join(repo, 'note.md'),
    ]) {
      await expect(plan(file)).rejects.toThrow('repository-relative');
    }
    for (const file of ['.env', 'ignored.md', 'linked/repo/note.md']) {
      await expect(plan(file)).rejects.toThrow('visible regular file');
    }
    await expect(plan('alias.md')).rejects.toThrow('hard-link');
  });

  it('rejects an invalid plan and a pre-apply cancellation', async () => {
    const filename = path.join(workspace, 'bad.json');
    await writeFile(filename, '{"version":2}');
    await expect(loadFilePlan(filename)).rejects.toThrow('Invalid single-file');
    const draft = await plan();
    const signal = AbortSignal.abort();
    const receipt = await applyFileChange(
      draft,
      approvalFor(draft),
      repo,
      signal,
    );
    expect(receipt.completed).toEqual(['approved']);
    expect(receipt.error).toContain('cancelled');
    expect(await readFile(target, 'utf8')).toBe(draft.before);
  });

  it('rejects oversized input and non-text bytes before a file is edited', async () => {
    await expect(plan('note.md', { text: 'é'.repeat(2049) })).rejects.toThrow(
      '4,096',
    );
    await writeFile(target, Buffer.from([0, 255]));
    await expect(plan()).rejects.toThrow('unreadable, unsupported, or changed');
  });

  it('accepts a local model draft only as complete JSON text and leaves the file unchanged', async () => {
    const response = {
      model: 'local',
      text: '{"replacement":"local draft\\n"}',
      finishReason: 'stop' as const,
      usage: { promptTokens: 42, outputTokens: 5, loadMs: 0, totalMs: 1 },
    };
    const generate = vi
      .fn<ModelProvider['generate']>()
      .mockResolvedValue(response);
    const request = {
      repo,
      file: 'note.md',
      requirement: 'Update the note',
      replacement: {
        model: 'local',
        provider: { listModels: vi.fn(), generate },
      },
    };
    const draft = await planFileChange(request);
    expect(draft.after).toBe('local draft\n');
    expect(await readFile(target, 'utf8')).toBe(draft.before);
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        responseSchema: expect.objectContaining({ required: ['replacement'] }),
      }),
    );
    generate.mockResolvedValueOnce({ ...response, text: '{"text":"fake"}' });
    await expect(planFileChange(request)).rejects.toThrow(
      'exactly one replacement string',
    );
    generate.mockResolvedValueOnce({ ...response, finishReason: 'length' });
    await expect(planFileChange(request)).rejects.toThrow('truncated');
  });
});
