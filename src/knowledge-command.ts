import path from 'node:path';
import type { Command } from 'commander';

const loadKnowledge = () => import('./core/project-knowledge.js');

export function registerKnowledgeCommand(
  program: Command,
  signal?: AbortSignal,
): void {
  const command = program
    .command('knowledge')
    .description('Inspect engineering research and local project decisions');
  command
    .command('questionnaire')
    .description('Print the requirements template as JSON')
    .action(async () => {
      const { questionnaire } = await loadKnowledge();
      console.log(JSON.stringify(questionnaire, null, 2));
    });
  command
    .command('remember <note>')
    .description(
      'Persist an attributed note in per-user storage for the selected project',
    )
    .requiredOption('--repo <path>', 'Local project directory')
    .requiredOption('--source <citation>', 'Evidence attribution')
    .action(async (note: string, options: { repo: string; source: string }) => {
      const { remember } = await loadKnowledge();
      console.log(
        JSON.stringify(await remember(options.repo, note, options.source)),
      );
    });
  command
    .command('recall <query>')
    .description('Search attributed project notes by matching words')
    .requiredOption('--repo <path>', 'Local project directory')
    .option('--limit <count>', 'Maximum results (1–20)', '5')
    .action(async (query: string, options: { repo: string; limit: string }) => {
      const { recall } = await loadKnowledge();
      console.log(
        JSON.stringify(
          await recall(options.repo, query, Number(options.limit), signal),
        ),
      );
    });
  for (const name of ['recommend', 'document']) {
    command
      .command(name)
      .description(
        name === 'recommend'
          ? 'Compare candidate baselines using questionnaire JSON'
          : 'Generate a Markdown engineering decision record',
      )
      .requiredOption('--repo <path>', 'Local project directory')
      .requiredOption(
        '--requirements <path>',
        'Completed local JSON questionnaire',
      )
      .action(async (options: { repo: string; requirements: string }) => {
        const { engineeringReport, readLocalJson, renderDecision } =
          await loadKnowledge();
        const report = await engineeringReport(
          options.repo,
          await readLocalJson(path.resolve(options.requirements)),
          signal,
        );
        console.log(
          name === 'document' ? renderDecision(report) : JSON.stringify(report),
        );
      });
  }
}
