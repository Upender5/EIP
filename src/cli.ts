#!/usr/bin/env node

import { createProgram } from './app.js';

const controller = new AbortController();
const interrupt = () => controller.abort();
const repositoryCommands = new Set(['scan', 'search', 'detect']);
const program = createProgram(controller.signal);

program.hook('preAction', (_program, command) => {
  if (repositoryCommands.has(command.name())) process.once('SIGINT', interrupt);
});

try {
  await program.parseAsync(process.argv);
} catch (error) {
  if (controller.signal.aborted) {
    console.error('Repository operation cancelled.');
    process.exitCode = 130;
  } else {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`EIP failed: ${message}`);
    process.exitCode = 1;
  }
} finally {
  process.removeListener('SIGINT', interrupt);
}
