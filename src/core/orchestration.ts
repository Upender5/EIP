import { createHash, randomUUID } from 'node:crypto';

export const MAX_ATTEMPTS = 3;
export const MAX_STATE_BYTES = 65_536;
const MAX_MESSAGE_BYTES = 4096;
const TASK_TIMEOUT_MS = 30_000;

export interface TaskDefinition {
  id: string;
  dependencies: readonly string[];
  permission: 'none' | 'inspect' | 'review';
}

export const engineeringGraph = [
  { id: 'research', dependencies: [], permission: 'inspect' },
  { id: 'product', dependencies: ['research'], permission: 'none' },
  {
    id: 'architecture',
    dependencies: ['research', 'product'],
    permission: 'none',
  },
  {
    id: 'development',
    dependencies: ['product', 'architecture'],
    permission: 'none',
  },
  { id: 'qa', dependencies: ['research', 'development'], permission: 'review' },
] as const satisfies readonly TaskDefinition[];

type TaskId = (typeof engineeringGraph)[number]['id'];
type Failure = 'worker-failed' | 'invalid-output' | 'timed-out' | 'cancelled';

export interface WorkerOutput {
  schema: 1;
  task: TaskId;
  summary: string;
  needsAttention: boolean;
}

export interface WorkerInput {
  schema: 1;
  task: TaskId;
  objective: string;
  prerequisites: readonly Readonly<WorkerOutput>[];
}

type Worker = (input: WorkerInput) => WorkerOutput | Promise<WorkerOutput>;
export type WorkerRegistry = Record<TaskId, Worker>;
export type WorkerFactory = (
  permission: TaskDefinition['permission'],
  signal: AbortSignal,
) => WorkerRegistry;

interface ExecutionTask {
  id: TaskId;
  attempts: number;
  durationMs: number;
  state: 'pending' | 'running' | 'failed' | 'succeeded';
  output: WorkerOutput | null;
  failure: Failure | null;
}

export interface EngineeringRun {
  schema: 1;
  id: string;
  objective: string;
  root: string;
  identity: string;
  tasks: ExecutionTask[];
  decision: 'approved' | 'rejected' | null;
}

export function orderTasks<T extends TaskDefinition>(tasks: readonly T[]): T[] {
  if (tasks.length < 1 || tasks.length > 20)
    throw new Error('Invalid task count.');
  const byId = new Map(tasks.map((task) => [task.id, task]));
  if (byId.size !== tasks.length) throw new Error('Duplicate task ID.');
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: T[] = [];
  function visit(task: T) {
    if (visited.has(task.id)) return;
    if (visiting.has(task.id)) throw new Error('Circular task dependency.');
    visiting.add(task.id);
    if (new Set(task.dependencies).size !== task.dependencies.length)
      throw new Error('Duplicate task dependency.');
    for (const id of task.dependencies) {
      const dependency = byId.get(id);
      if (!dependency) throw new Error('Unknown task dependency.');
      visit(dependency);
    }
    visiting.delete(task.id);
    visited.add(task.id);
    ordered.push(task);
  }
  for (const task of tasks) visit(task);
  return ordered;
}

const workflow = orderTasks(engineeringGraph);

function validateObjective(value: unknown): asserts value is string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    /\p{Cc}/u.test(value) ||
    Buffer.byteLength(value) > 1024
  )
    throw new Error('Enter a single-line objective of up to 1024 UTF-8 bytes.');
}

export function newRun(
  objective: string,
  root: string,
  identity: string,
): EngineeringRun {
  validateObjective(objective);
  return {
    schema: 1,
    id: randomUUID(),
    objective: objective.trim(),
    root,
    identity,
    tasks: workflow.map(({ id }) => ({
      id,
      attempts: 0,
      durationMs: 0,
      state: 'pending',
      output: null,
      failure: null,
    })),
    decision: null,
  };
}

function validOutput(value: unknown, id: TaskId): value is WorkerOutput {
  if (value === null || typeof value !== 'object') return false;
  const result = value as Partial<WorkerOutput>;
  return (
    Object.keys(value).length === 4 &&
    result.schema === 1 &&
    result.task === id &&
    typeof result.summary === 'string' &&
    result.summary.trim().length > 0 &&
    Buffer.byteLength(result.summary) <= MAX_MESSAGE_BYTES &&
    typeof result.needsAttention === 'boolean'
  );
}

function validTask(value: unknown, id: TaskId): value is ExecutionTask {
  if (!value || typeof value !== 'object') return false;
  const task = value as ExecutionTask;
  if (
    task.id !== id ||
    !Number.isInteger(task.attempts) ||
    task.attempts < 0 ||
    task.attempts > MAX_ATTEMPTS ||
    !Number.isSafeInteger(task.durationMs) ||
    task.durationMs < 0
  )
    return false;
  if (task.state === 'pending')
    return (
      task.attempts === 0 &&
      task.durationMs === 0 &&
      task.output === null &&
      task.failure === null
    );
  if (task.attempts === 0) return false;
  if (task.state === 'succeeded')
    return task.failure === null && validOutput(task.output, id);
  if (task.output !== null) return false;
  return task.state === 'running'
    ? task.failure === null
    : task.state === 'failed' &&
        ['worker-failed', 'invalid-output', 'timed-out', 'cancelled'].includes(
          task.failure ?? '',
        );
}

export function validateRun(value: unknown): EngineeringRun {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid orchestration state.');
  const run = value as EngineeringRun;
  validateObjective(run.objective);
  if (
    run.schema !== 1 ||
    typeof run.id !== 'string' ||
    !/^[0-9a-f-]{36}$/u.test(run.id) ||
    typeof run.root !== 'string' ||
    typeof run.identity !== 'string' ||
    !Array.isArray(run.tasks) ||
    run.tasks.length !== engineeringGraph.length ||
    !workflow.every(({ id }, index) => validTask(run.tasks[index], id)) ||
    ![null, 'approved', 'rejected'].includes(run.decision)
  )
    throw new Error('Invalid orchestration state.');
  const firstIncomplete = run.tasks.findIndex(
    (task) => task.state !== 'succeeded',
  );
  if (
    firstIncomplete >= 0 &&
    (run.decision !== null ||
      run.tasks
        .slice(firstIncomplete + 1)
        .some((task) => task.state !== 'pending'))
  )
    throw new Error('Inconsistent orchestration state.');
  return run;
}

export function describeRun(run: EngineeringRun) {
  const active = run.tasks.find((task) => task.state !== 'succeeded');
  const status =
    run.decision ??
    (active?.state === 'pending'
      ? 'pending'
      : (active?.state ?? 'awaiting-approval'));
  return {
    ...run,
    status,
    approval:
      status === 'awaiting-approval'
        ? createHash('sha256').update(JSON.stringify(run)).digest('hex')
        : null,
  };
}

export async function executeRun(
  run: EngineeringRun,
  workers: WorkerFactory,
  save: (run: EngineeringRun) => Promise<void>,
  options: { signal?: AbortSignal | undefined; timeoutMs?: number } = {},
) {
  if (run.decision !== null)
    throw new Error('This run already has a final decision.');
  for (const [index, task] of run.tasks.entries()) {
    if (task.state === 'succeeded') continue;
    if (task.attempts >= MAX_ATTEMPTS) {
      if (task.state === 'running') {
        task.state = 'failed';
        task.failure = 'cancelled';
        await save(run);
      }
      return;
    }
    options.signal?.throwIfAborted();
    const definition = workflow[index]!;
    const prerequisites = definition.dependencies.map((id) => {
      const output = run.tasks.find((step) => step.id === id)?.output;
      if (!output) throw new Error('Task dependency has no completed output.');
      return Object.freeze({ ...output });
    });
    task.attempts++;
    task.state = 'running';
    task.failure = null;
    await save(run);
    const timeoutMs = options.timeoutMs ?? TASK_TIMEOUT_MS;
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
    const started = performance.now();
    try {
      signal.throwIfAborted();
      const output = await workers(definition.permission, signal)[task.id]({
        schema: 1,
        task: task.id,
        objective: run.objective,
        prerequisites: Object.freeze(prerequisites),
      });
      signal.throwIfAborted();
      if (performance.now() - started >= timeoutMs) {
        task.state = 'failed';
        task.failure = 'timed-out';
      } else if (validOutput(output, task.id)) {
        task.output = { ...output };
        task.state = 'succeeded';
      } else {
        task.state = 'failed';
        task.failure = 'invalid-output';
      }
    } catch {
      task.state = 'failed';
      task.failure = options.signal?.aborted
        ? 'cancelled'
        : timeout.aborted || performance.now() - started >= timeoutMs
          ? 'timed-out'
          : 'worker-failed';
    }
    task.durationMs += Math.round(performance.now() - started);
    await save(run);
    if (task.state === 'failed') return;
  }
}

export function decideRun(
  run: EngineeringRun,
  decision: 'approved' | 'rejected',
  digest: string,
) {
  const preview = describeRun(run);
  if (!preview.approval || digest !== preview.approval)
    throw new Error(
      'Approval must match the completed run awaiting a decision.',
    );
  run.decision = decision;
}
