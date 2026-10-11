import { Command } from 'commander';

import { collectDiagnostics } from './core/diagnostics.js';
import { EIP_VERSION } from './core/version.js';

export function createProgram(): Command {
  const program = new Command()
    .name('eip')
    .description('Engineering Intelligence Platform')
    .version(EIP_VERSION);

  program
    .command('doctor')
    .description('Check EIP development environment and dependencies')
    .action(async () => {
      console.log('\nEngineering Intelligence Platform — Doctor\n');

      const results = await collectDiagnostics();

      for (const result of results) {
        const icon =
          result.status === 'pass' ? '✔' : result.status === 'fail' ? '✖' : '⚠';

        console.log(`${icon} ${result.name}: ${result.details}`);
      }

      const hasRequiredFailure = results.some(
        (result) => result.required && result.status === 'fail',
      );

      console.log(
        hasRequiredFailure
          ? '\nDiagnostics completed with errors.'
          : '\nDiagnostics completed.',
      );

      if (hasRequiredFailure) {
        process.exitCode = 1;
      }
    });

  return program;
}
