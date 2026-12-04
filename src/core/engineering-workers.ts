import { analyzeRepository } from './repository-analysis.js';
import { reviewRepository } from './quality-review.js';
import type {
  WorkerFactory,
  WorkerInput,
  WorkerOutput,
} from './orchestration.js';

function response(
  input: WorkerInput,
  summary: string,
  needsAttention = false,
): WorkerOutput {
  return { schema: 1, task: input.task, summary, needsAttention };
}

export function engineeringWorkers(
  root: string,
  checkRoot: () => Promise<void>,
): WorkerFactory {
  return (permission, signal) => ({
    async research(input) {
      if (permission !== 'inspect')
        throw new Error('Repository inspection denied.');
      await checkRoot();
      const analysis = await analyzeRepository(root, {
        signal,
        maxEntries: 2000,
      });
      await checkRoot();
      const technologies = [
        ...new Set(analysis.signals.map((signal) => signal.technology)),
      ].sort();
      return response(
        input,
        `Observed ${analysis.structure.fileCount} files and ${analysis.warnings.length} warnings. Technology signals: ${technologies.join(', ') || 'none'}.`,
        !analysis.complete,
      );
    },
    product(input) {
      const incomplete = input.prerequisites.some(
        (result) => result.needsAttention,
      );
      return response(
        input,
        `Objective: ${input.objective}\nAcceptance: demonstrate the requested behavior and preserve existing CLI contracts. Confirm measurable requirements, exclusions and trade-offs with the owner.${incomplete ? ' Resolve repository evidence gaps before implementation.' : ''}`,
        incomplete,
      );
    },
    architecture(input) {
      const evidence = input.prerequisites.find(
        (result) => result.task === 'research',
      );
      return response(
        input,
        `Use existing project boundaries where possible. Trace the requested behavior from the entry point through inputs, outputs and failure handling. Validate integration assumptions against repository evidence. ${evidence?.summary ?? ''}`,
        input.prerequisites.some((result) => result.needsAttention),
      );
    },
    development(input) {
      return response(
        input,
        'Development handoff: identify the smallest affected feature, prepare a reviewed file plan, and cover success and failure cases. Record test commands and exit codes separately. A file change requires its own workflow plan and approval.',
        input.prerequisites.some((result) => result.needsAttention),
      );
    },
    async qa(input) {
      if (permission !== 'review') throw new Error('Repository review denied.');
      await checkRoot();
      const report = await reviewRepository(root, { signal, maxEntries: 2000 });
      await checkRoot();
      return response(
        input,
        `Static review found ${report.findings.length} findings. Complete within static review scope: ${report.complete}. Dependency advisory coverage requires a separate snapshot. Run project tests separately and attach the result before approving any code change.`,
        !report.complete ||
          report.findings.length > 0 ||
          input.prerequisites.some((result) => result.needsAttention),
      );
    },
  });
}
