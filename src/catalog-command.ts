import { Command } from 'commander';

export function registerCatalogCommand(program: Command): void {
  const command = program
    .command('catalog')
    .description('Inspect the local engineering research catalog');
  command
    .command('list')
    .option('--kind <kind>', 'technology or pattern')
    .option('--json', 'emit JSON')
    .action(async (options: { kind?: string; json?: boolean }) => {
      const { catalog } = await import('./core/engineering-catalog.js');
      if (options.kind && !['technology', 'pattern'].includes(options.kind))
        throw new Error('Catalog kind must be technology or pattern.');
      const records = catalog
        .filter((r) => !options.kind || r.kind === options.kind)
        .map(({ id, name, kind, recordType, category, reviewStatus }) => ({
          id,
          name,
          kind,
          recordType,
          category,
          reviewStatus,
        }));
      console.log(
        options.json
          ? JSON.stringify(records, null, 2)
          : records
              .map(
                (r) =>
                  r.id +
                  '\t' +
                  r.name +
                  '\t' +
                  r.recordType +
                  '\t' +
                  r.reviewStatus,
              )
              .join('\n'),
      );
    });
  command
    .command('show <id>')
    .description('Show observations, scores and provenance')
    .option(
      '--release-line <line>',
      'release line for the lifecycle lookup, such as 24',
    )
    .option('--as-of <date>', 'assessment date in YYYY-MM-DD format')
    .option('--json', 'emit JSON')
    .action(
      async (
        id: string,
        options: { releaseLine?: string; asOf?: string; json?: boolean },
      ) => {
        const { catalog, assessLifecycle, scoreRecord, scoringModel } =
          await import('./core/engineering-catalog.js');
        const record = catalog.find((r) => r.id === id);
        if (!record) throw new Error('Unknown catalog ID: ' + id);
        const asOf = options.asOf ?? new Date().toISOString().slice(0, 10);
        const version = options.releaseLine ?? '';
        const result = {
          ...record,
          baselineScore: scoreRecord(record),
          scoringModel,
          lifecycleAssessment: {
            version: version || null,
            asOf,
            ...assessLifecycle(record, version, asOf),
          },
        };
        console.log(JSON.stringify(result, null, 2));
      },
    );
}
