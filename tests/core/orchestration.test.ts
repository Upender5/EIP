import { setTimeout } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import {
  decideRun,
  describeRun,
  engineeringGraph,
  executeRun,
  newRun,
  orderTasks,
  validateRun,
  type WorkerFactory,
  type WorkerInput,
} from '../../src/core/orchestration.js';

const runState = () => newRun('Improve the local CLI', '/repo', '[1,2]');
const output = (input: WorkerInput) => ({
  schema: 1 as const,
  task: input.task,
  summary: input.task,
  needsAttention: false,
});
const workers: WorkerFactory = () => ({
  research: output,
  product: output,
  architecture: output,
  development: output,
  qa: output,
});

describe('Stage 9 orchestration engine', () => {
  it('S9-1/2 orders prerequisites and rejects duplicate, unknown and cyclic dependencies', () => {
    const a = { id: 'a', dependencies: [], permission: 'none' } as const;
    const b = { ...a, id: 'b', dependencies: ['a'] };
    expect(orderTasks([b, a])).toEqual([a, b]);
    expect(() => orderTasks([a, a])).toThrow(/Duplicate task ID/);
    expect(() => orderTasks([b])).toThrow(/Unknown/);
    expect(() => orderTasks([a, { ...b, dependencies: ['a', 'a'] }])).toThrow(
      /Duplicate task dependency/,
    );
    expect(() => orderTasks([{ ...a, dependencies: ['b'] }, b])).toThrow(
      /Circular/,
    );
    expect(() => newRun('  ', '/repo', 'id')).toThrow(/objective/);
    expect(() => newRun('🚀'.repeat(257), '/repo', 'id')).toThrow(/objective/);
  });

  it('S9-3/5/6 persists each transition and delegates only declared inputs and permissions', async () => {
    const run = runState();
    const saves: string[] = [];
    const received: {
      id: string;
      dependencyIds: string[];
      permission: string;
    }[] = [];
    await executeRun(
      run,
      (permission) => {
        const collect = (input: WorkerInput) => {
          expect(input.schema).toBe(1);
          expect(Object.isFrozen(input.prerequisites)).toBe(true);
          expect(input.prerequisites.every(Object.isFrozen)).toBe(true);
          received.push({
            id: input.task,
            permission,
            dependencyIds: input.prerequisites.map(({ task }) => task),
          });
          return output(input);
        };
        return {
          research: collect,
          product: collect,
          architecture: collect,
          development: collect,
          qa: collect,
        };
      },
      async (state) => {
        saves.push(describeRun(validateRun(structuredClone(state))).status);
      },
    );
    expect(received).toEqual(
      engineeringGraph.map(({ id, dependencies, permission }) => ({
        id,
        dependencyIds: dependencies,
        permission,
      })),
    );
    expect(saves).toEqual([
      'running',
      'pending',
      'running',
      'pending',
      'running',
      'pending',
      'running',
      'pending',
      'running',
      'awaiting-approval',
    ]);
    expect(() => validateRun({ ...run, tasks: run.tasks.slice(1) })).toThrow(
      /Invalid/,
    );
  });

  it('S9-4 retries only failed or interrupted work and enforces the attempt budget', async () => {
    const run = runState();
    const pause = vi.fn(async () => {});
    const first = vi.fn(output);
    const broken = vi.fn(() => {
      throw new Error('private details');
    });
    const faulty: WorkerFactory = (permission, signal) => ({
      ...workers(permission, signal),
      research: first,
      product: broken,
    });
    await executeRun(run, faulty, pause);
    expect(run.tasks[1]).toMatchObject({
      failure: 'worker-failed',
      attempts: 1,
    });
    expect(run.tasks[2]).toMatchObject({ state: 'pending' });
    const persisted = validateRun(JSON.parse(JSON.stringify(run)));
    await executeRun(persisted, workers, pause);
    expect(describeRun(persisted).status).toBe('awaiting-approval');
    expect(persisted.tasks[0]?.attempts).toBe(1);
    expect(persisted.tasks[1]?.attempts).toBe(2);
    for (let i = 0; i < 4; i++) await executeRun(run, faulty, pause);
    expect(first).toHaveBeenCalledTimes(1);
    expect(broken).toHaveBeenCalledTimes(3);
    const interrupted = validateRun({
      ...runState(),
      tasks: runState().tasks.map((task) =>
        task.id === 'research'
          ? { ...task, state: 'running', attempts: 1 }
          : task,
      ),
    });
    await executeRun(interrupted, workers, pause);
    expect(interrupted.tasks[0]?.attempts).toBe(2);
  });

  it('S9-7 rejects invalid and oversized output, cooperatively cancels, and times out', async () => {
    const save = async () => {};
    for (const mutation of [
      { schema: 2 },
      { task: 'qa' },
      { summary: 'x'.repeat(4097) },
    ]) {
      const run = runState();
      await executeRun(
        run,
        (permission, signal) => ({
          ...workers(permission, signal),
          research: (input) =>
            ({ ...output(input), ...mutation }) as ReturnType<typeof output>,
        }),
        save,
      );
      expect(run.tasks[0]?.failure).toBe('invalid-output');
    }
    const timedOut = runState();
    const slowWorker: WorkerFactory = (permission, signal) => ({
      ...workers(permission, signal),
      async research(input) {
        await setTimeout(200, undefined, { signal });
        return output(input);
      },
    });
    await executeRun(timedOut, slowWorker, save, { timeoutMs: 5 });
    expect(timedOut.tasks[0]?.failure).toBe('timed-out');
    const controller = new AbortController();
    const cancelled = runState();
    await executeRun(
      cancelled,
      (permission, signal) => ({
        ...workers(permission, signal),
        research(input) {
          controller.abort();
          return output(input);
        },
      }),
      save,
      { signal: controller.signal },
    );
    expect(cancelled.tasks[0]?.failure).toBe('cancelled');
    expect(cancelled.tasks[1]?.attempts).toBe(0);
  });

  it('S9-7 binds human approval to the saved run and prevents a second decision', async () => {
    const run = runState();
    const other = runState();
    expect(() => decideRun(run, 'approved', '')).toThrow(/Approval/);
    for (const state of [run, other])
      await executeRun(state, workers, async () => {});
    const digest = describeRun(run).approval!;
    expect(() => decideRun(other, 'approved', digest)).toThrow(/Approval/);
    decideRun(run, 'rejected', digest);
    expect(describeRun(run)).toMatchObject({
      status: 'rejected',
      approval: null,
    });
    expect(() => decideRun(run, 'approved', digest)).toThrow(/Approval/);
    await expect(executeRun(run, workers, async () => {})).rejects.toThrow(
      /final decision/,
    );
  });
});
