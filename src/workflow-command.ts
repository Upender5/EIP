import type { Command } from 'commander';

import {
  applyFileChange,
  approvalFor,
  loadFilePlan,
  planFileChange,
  planRollback,
  riskApprovalFor,
  type FileTaskPlan,
} from './core/file-workflow.js';
import { ollamaModelProvider } from './core/ollama.js';

interface PlanOptions {
  repo: string;
  file: string;
  text?: string;
  model?: string;
}

interface ApplyOptions {
  repo: string;
  plan: string;
  approve: string;
  approveRisk?: string;
  audit?: string;
}

function printPreview(plan: FileTaskPlan): void {
  console.log(
    JSON.stringify({
      ...plan,
      approval: approvalFor(plan),
      riskApproval: riskApprovalFor(plan),
      state: 'awaiting-approval',
      steps: ['review-preview', 'approve', 'replace-file', 'verify-bytes'],
    }),
  );
}

export function registerWorkflowCommand(
  program: Command,
  signal?: AbortSignal,
): void {
  const workflow = program
    .command('workflow')
    .description('Preview and apply approved local file changes');

  workflow
    .command('plan <requirement>')
    .description(
      'Print a structured task, exact text preview, and approval digest as JSON',
    )
    .requiredOption('--repo <path>', 'Repository to inspect')
    .requiredOption(
      '--file <relative-path>',
      'Existing target file inside the repository',
    )
    .option('--text <replacement>', 'Use the supplied replacement text')
    .option(
      '--model <tag>',
      'Ask the verified local model to draft the replacement',
    )
    .action(async (requirement: string, options: PlanOptions) => {
      if ((options.text === undefined) === (options.model === undefined)) {
        throw new Error(
          'Choose exactly one replacement source: --text or --model.',
        );
      }
      const replacement =
        options.text !== undefined
          ? { text: options.text }
          : { model: options.model ?? '', provider: ollamaModelProvider };
      const plan = await planFileChange({
        ...options,
        requirement,
        replacement,
        signal,
      });
      printPreview(plan);
    });

  workflow
    .command('rollback')
    .description('Preview an inverse change from the original plan')
    .requiredOption('--repo <path>', 'Original repository')
    .requiredOption('--plan <path>', 'Original saved JSON plan')
    .action(async (options: Pick<ApplyOptions, 'repo' | 'plan'>) => {
      const original = await loadFilePlan(options.plan, signal);
      printPreview(await planRollback(original, options.repo, signal));
    });

  workflow
    .command('apply')
    .description('Apply a reviewed plan and print the execution result as JSON')
    .requiredOption(
      '--repo <path>',
      'Repository explicitly selected for this execution',
    )
    .requiredOption('--plan <path>', 'Saved JSON plan')
    .requiredOption(
      '--approve <digest>',
      'Exact digest from the preview you approved',
    )
    .option(
      '--approve-risk <digest>',
      'Separate risk digest for source and configuration changes',
    )
    .option(
      '--audit <path>',
      'Write content-free events to a new local audit file',
    )
    .action(async (options: ApplyOptions) => {
      const plan = await loadFilePlan(options.plan, signal);
      const result = await applyFileChange(
        plan,
        options.approve,
        options.repo,
        signal,
        {
          ...(options.approveRisk !== undefined && {
            riskApproval: options.approveRisk,
          }),
          ...(options.audit !== undefined && { auditPath: options.audit }),
        },
      );
      console.log(JSON.stringify(result));
      if (result.error)
        process.exitCode =
          signal?.aborted && !result.completed.includes('applied') ? 130 : 1;
    });
}
