import { Command } from 'commander';
import { EIP_VERSION } from './core/version.js';

export function createProgram(): Command {
  return new Command()
    .name('eip')
    .description('Engineering Intelligence Platform')
    .version(EIP_VERSION);
}
