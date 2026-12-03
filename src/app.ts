import { Command } from 'commander';

import { collectDiagnostics } from './core/diagnostics.js';
import { EIP_VERSION } from './core/version.js';
import { discoverFiles } from './core/file-discovery.js';
import { searchRepository } from './core/repository-search.js';
import { detectTechnologies } from './core/technology-detection.js';
import { analyzeRepository } from './core/repository-analysis.js';

interface OutputOptions {
  json?: boolean;
}

interface AnalyzeOptions extends OutputOptions {
  query?: string;
}

function printJsonResult(result: { complete: boolean }): void {
  console.log(JSON.stringify(result));
  if (!result.complete) process.exitCode = 1;
}

export function createProgram(signal?: AbortSignal): Command {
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

  program
    .command('scan [path]')
    .description('List repository files while respecting ignore rules')
    .option('--json', 'Print the result as JSON')
    .action(async (inputPath: string | undefined, options: OutputOptions) => {
      try {
        const result = await discoverFiles(inputPath ?? process.cwd(), {
          signal,
        });

        if (options.json) {
          printJsonResult({
            ...result,
            complete: result.warnings.length === 0,
          });
          return;
        }

        console.log(`\nRepository scan: ${result.root}\n`);

        if (result.files.length === 0) {
          console.log('No files found.');
        } else {
          for (const file of result.files) {
            console.log(`  ${file}`);
          }
        }

        console.log(`\nFiles discovered: ${result.files.length}`);

        if (result.warnings.length > 0) {
          console.warn('\nWarnings:');

          for (const warning of result.warnings) {
            console.warn(`  ${warning}`);
          }

          // A partial scan should be visible to scripts and automation.
          process.exitCode = 1;
        }
      } catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);

        console.error(`\nScan failed: ${message}`);
        process.exitCode = 1;
      }
    });

  program
    .command('search <query> [path]')
    .description('Search repository files for a text query')
    .option('--json', 'Print the result as JSON')
    .action(
      async (
        query: string,
        inputPath: string | undefined,
        options: OutputOptions,
      ) => {
        try {
          const result = await searchRepository(
            inputPath ?? process.cwd(),
            query,
            { signal },
          );

          if (options.json) {
            printJsonResult(result);
            return;
          }

          console.log(
            `\nSearch results for "${result.query}" in ${result.root}\n`,
          );

          if (result.matches.length === 0) {
            console.log('No matches found.');
          } else {
            for (const match of result.matches) {
              console.log(
                `${match.path}:${match.line}:${match.column} - ${match.text}`,
              );
            }
          }

          console.log(`\nFiles searched: ${result.filesSearched}`);

          if (!result.complete) {
            console.warn('\nWarning: Search is incomplete.');
            if (result.truncated)
              console.warn(' - Results were truncated (max matches reached).');
            if (result.filesOmitted > 0)
              console.warn(
                ` - ${result.filesOmitted} files were omitted (max files reached).`,
              );
            for (const warning of result.warnings) {
              console.warn(` - ${warning}`);
            }
            process.exitCode = 1;
          }
        } catch (error) {
          signal?.throwIfAborted();
          const message =
            error instanceof Error ? error.message : String(error);
          console.error(`\nSearch failed: ${message}`);
          process.exitCode = 1;
        }
      },
    );

  program
    .command('detect [path]')
    .description('Detect technologies from repository manifests')
    .option('--json', 'Print the result as JSON')
    .action(async (inputPath: string | undefined, options: OutputOptions) => {
      try {
        const result = await detectTechnologies(inputPath ?? process.cwd(), {
          signal,
        });

        if (options.json) {
          printJsonResult({
            ...result,
            complete: result.warnings.length === 0,
          });
          return;
        }

        console.log(`\nTechnology detection: ${JSON.stringify(result.root)}\n`);

        if (result.signals.length === 0) {
          console.log('No supported technology manifests found.');
        }
        for (const signal of result.signals) {
          const source =
            signal.sourcePresent === null
              ? ''
              : signal.sourcePresent
                ? ' (source files found)'
                : ' (no matching source files found)';
          console.log(
            `  ${signal.technology}: ${JSON.stringify(signal.manifest)}${source}`,
          );
        }

        if (result.warnings.length > 0) {
          console.warn('\nTechnology detection is incomplete:');
          for (const warning of result.warnings) {
            console.warn(`  ${JSON.stringify(warning)}`);
          }
          process.exitCode = 1;
        }
      } catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `\nTechnology detection failed: ${JSON.stringify(message)}`,
        );
        process.exitCode = 1;
      }
    });

  program
    .command('analyze [path]')
    .description(
      'Summarize repository structure, technologies, and optional text matches',
    )
    .option('--json', 'Print the result as JSON')
    .option('--query <text>', 'Find literal text in discovered files')
    .action(async (inputPath: string | undefined, options: AnalyzeOptions) => {
      try {
        const result = await analyzeRepository(inputPath ?? process.cwd(), {
          signal,
          ...(options.query === undefined ? {} : { query: options.query }),
        });
        if (options.json) {
          printJsonResult(result);
          return;
        }

        console.log(`\nRepository analysis: ${JSON.stringify(result.root)}\n`);
        console.log(`Files discovered: ${result.structure.fileCount}`);
        for (const directory of result.structure.topLevelDirectories) {
          console.log(
            `  ${JSON.stringify(directory.path)}: ${directory.fileCount} files`,
          );
        }
        console.log(`Technology signals: ${result.signals.length}`);
        for (const { technology, manifest } of result.signals) {
          console.log(`  ${technology}: ${JSON.stringify(manifest)}`);
        }
        if (result.search) {
          console.log(`Search matches: ${result.search.matches.length}`);
          for (const { path, line, column, text } of result.search.matches) {
            console.log(
              `  ${JSON.stringify(path)}:${line}:${column} - ${JSON.stringify(text)}`,
            );
          }
        }
        if (!result.complete) {
          console.warn('\nRepository analysis is incomplete:');
          for (const warning of result.warnings) {
            console.warn(
              `  ${warning.phase}: ${JSON.stringify(warning.message)}`,
            );
          }
          process.exitCode = 1;
        }
      } catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);
        console.error(
          `\nRepository analysis failed: ${JSON.stringify(message)}`,
        );
        process.exitCode = 1;
      }
    });

  return program;
}
