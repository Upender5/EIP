import type { Command } from 'commander';

interface StateOptions {
  repo: string;
  state: string;
}

export function registerOrchestrateCommand(
  program: Command,
  signal?: AbortSignal,
): void {
  const command = program
    .command('orchestrate')
    .description('Run and review a local engineering workflow');
  function stateOptions(subcommand: Command) {
    return subcommand
      .requiredOption('--repo <path>', 'Selected local project directory')
      .requiredOption(
        '--state <path>',
        'Local JSON state file outside the project',
      );
  }
  async function run(options: StateOptions, objective?: string) {
    const { executeRun, newRun, describeRun } =
      await import('./core/orchestration.js');
    const { openRunState } = await import('./core/orchestration-state.js');
    const { engineeringWorkers } =
      await import('./core/engineering-workers.js');
    const store = await openRunState(options.repo, options.state);
    const result = await store.locked(async () => {
      let state;
      if (objective !== undefined) {
        if (await store.exists())
          throw new Error(
            'Run state already exists. Use resume or select a new state file.',
          );
        state = newRun(objective, store.root, store.originalIdentity);
        await store.save(state);
      } else {
        state = await store.read();
      }
      await executeRun(
        state,
        engineeringWorkers(store.root, store.checkRoot),
        store.save,
        { signal },
      );
      return describeRun(state);
    });
    console.log(JSON.stringify(result));
    if (signal?.aborted) process.exitCode = 130;
    else if (result.status === 'failed') process.exitCode = 1;
  }
  stateOptions(
    command
      .command('start <objective>')
      .description('Create a local run and work up to human review'),
  ).action(async (objective: string, options: StateOptions) =>
    run(options, objective),
  );
  stateOptions(
    command
      .command('resume')
      .description('Resume a run with its remaining attempts'),
  ).action(async (options: StateOptions) => run(options));
  stateOptions(
    command
      .command('status')
      .description('Inspect saved tasks, results and approval'),
  ).action(async (options: StateOptions) => {
    const { describeRun } = await import('./core/orchestration.js');
    const { openRunState } = await import('./core/orchestration-state.js');
    const store = await openRunState(options.repo, options.state);
    console.log(JSON.stringify(describeRun(await store.read())));
  });
  for (const [verb, decision] of [
    ['approve', 'approved'],
    ['reject', 'rejected'],
  ] as const) {
    stateOptions(
      command
        .command(verb)
        .description(`Record the human decision as ${decision}`),
    )
      .requiredOption(
        '--digest <digest>',
        'Digest of the exact completed review',
      )
      .action(async (options: StateOptions & { digest: string }) => {
        const { decideRun, describeRun } =
          await import('./core/orchestration.js');
        const { openRunState } = await import('./core/orchestration-state.js');
        const store = await openRunState(options.repo, options.state);
        await store.locked(async () => {
          signal?.throwIfAborted();
          const state = await store.read();
          decideRun(state, decision, options.digest);
          await store.save(state);
          console.log(JSON.stringify(describeRun(state)));
        });
      });
  }
}
