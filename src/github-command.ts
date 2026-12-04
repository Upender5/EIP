import type { Command } from 'commander';
import { GithubClient, planBranch } from './core/stage8-github.js';

export function registerGithubCommand(program: Command, signal?: AbortSignal) {
  const github = program
    .command('github')
    .description('Inspect a GitHub resource or create an approved branch');
  const client = () => new GithubClient(process.env.GITHUB_TOKEN, signal);
  const print = (result: unknown) => console.log(JSON.stringify(result));
  github
    .command('auth')
    .description('Show the authenticated GitHub login')
    .action(async () => print(await client().auth()));
  github
    .command('repo <owner/repo>')
    .description('Read repository metadata')
    .action(async (repo: string) => print(await client().repo(repo)));
  github
    .command('branch <owner/repo> <name>')
    .description('Read a branch and its commit')
    .action(async (repo: string, name: string) =>
      print(await client().branch(repo, name)),
    );
  for (const type of ['branches', 'issues', 'pulls'] as const) {
    github
      .command(type + ' <owner/repo>')
      .description('Read bounded ' + type + ' metadata')
      .option('--limit <count>', 'Maximum results (1–100)', '20')
      .action(async (repo: string, options: { limit: string }) =>
        print(await client().list(repo, type, Number(options.limit))),
      );
  }
  github
    .command('plan-branch <owner/repo> <name> <commit-sha>')
    .description('Preview the exact GitHub request and approval digest')
    .action((repo: string, name: string, commit: string) =>
      print(planBranch(repo, name, commit)),
    );
  github
    .command('create-branch <owner/repo> <name> <commit-sha>')
    .description('Create the approved GitHub branch')
    .requiredOption(
      '--approve <digest>',
      'Digest from the reviewed plan-branch preview',
    )
    .action(
      async (
        repo: string,
        name: string,
        commit: string,
        options: { approve: string },
      ) =>
        print(await client().createBranch(repo, name, commit, options.approve)),
    );
}
