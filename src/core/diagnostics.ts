import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, opendir } from 'node:fs/promises';
import { machine, release, tmpdir, type as osType } from 'node:os';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const COMMAND_TIMEOUT_MS = 5_000;
const OLLAMA_TIMEOUT_MS = 2_000;
const OLLAMA_TAGS_URL = 'http://127.0.0.1:11434/api/tags';

export type DiagnosticStatus = 'pass' | 'fail' | 'warn';

export interface DiagnosticResult {
  name: string;
  status: DiagnosticStatus;
  details: string;
  required: boolean;
}

interface DiagnosticDependencies {
  nodeVersion: string;
  workspaceDirectory: string;
  temporaryDirectory: string;
  runCommand: (
    command: string,
    args: string[],
    timeoutMs: number,
  ) => Promise<string>;
  fetchOllamaInventory: () => Promise<unknown>;
  checkDirectory: (directory: string, mode: number) => Promise<void>;
}

async function runCommand(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<string> {
  const isWindowsCommandScript =
    process.platform === 'win32' && command === 'npm.cmd';

  const executable = isWindowsCommandScript
    ? (process.env.ComSpec ?? 'cmd.exe')
    : command;

  const executableArgs = isWindowsCommandScript
    ? ['/d', '/s', '/c', [command, ...args].join(' ')]
    : args;

  const result = await execFileAsync(executable, executableArgs, {
    timeout: timeoutMs,
    windowsHide: true,
    env:
      command === 'docker' && args[0] === '--host'
        ? { ...process.env, DOCKER_CONTEXT: '', DOCKER_HOST: '' }
        : undefined,
  });

  return result.stdout.trim();
}

async function fetchOllamaInventory(): Promise<unknown> {
  const response = await fetch(OLLAMA_TAGS_URL, {
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error(`Local Ollama API returned HTTP ${response.status}.`);
  }
  try {
    const inventory: unknown = await response.json();
    return inventory;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error('Local Ollama API returned invalid JSON.', {
        cause: error,
      });
    }
    throw error;
  }
}

function parseModelNames(inventory: unknown): string[] {
  if (
    typeof inventory !== 'object' ||
    inventory === null ||
    !('models' in inventory) ||
    !Array.isArray(inventory.models)
  ) {
    throw new Error('Local Ollama API returned an invalid model list.');
  }

  const names = new Set<string>();
  for (const model of inventory.models as unknown[]) {
    if (
      typeof model !== 'object' ||
      model === null ||
      !('name' in model) ||
      typeof model.name !== 'string' ||
      !model.name.trim()
    ) {
      throw new Error('Local Ollama API returned an invalid model entry.');
    }
    names.add(model.name);
  }
  return [...names].sort();
}

async function checkDirectory(directory: string, mode: number): Promise<void> {
  const handle = await opendir(directory);
  await handle.close();
  await access(directory, mode);
}

async function check(
  name: string,
  required: boolean,
  test: () => Promise<string>,
): Promise<DiagnosticResult> {
  try {
    return { name, required, status: 'pass', details: await test() };
  } catch (error) {
    return {
      name,
      required,
      status: required ? 'fail' : 'warn',
      details:
        error instanceof Error ? error.message : 'Unknown diagnostic error.',
    };
  }
}

function getNodeMajorVersion(version: string): number {
  const match = /^v?(\d+)/.exec(version);

  return match?.[1] === undefined ? 0 : Number(match[1]);
}

export async function collectDiagnostics(
  overrides: Partial<DiagnosticDependencies> = {},
): Promise<DiagnosticResult[]> {
  const dependencies: DiagnosticDependencies = {
    nodeVersion: process.version,
    workspaceDirectory: process.cwd(),
    temporaryDirectory: tmpdir(),
    runCommand,
    fetchOllamaInventory,
    checkDirectory,
    ...overrides,
  };

  const platform = process.platform;
  const system = platform === 'win32' ? 'Windows' : osType();
  const results: DiagnosticResult[] = [
    {
      name: 'Operating system',
      status: 'pass',
      details: `${system} (${platform}), release ${release()}, architecture ${machine()}.`,
      required: false,
    },
  ];

  const nodeVersion = dependencies.nodeVersion;
  const nodeSupported = getNodeMajorVersion(nodeVersion) >= 24;

  results.push({
    name: 'Node.js',
    status: nodeSupported ? 'pass' : 'fail',
    details: nodeSupported
      ? `Detected ${nodeVersion}; requirement is >=24.`
      : `Detected ${nodeVersion}; EIP requires Node.js >=24.`,
    required: true,
  });

  function version(
    name: string,
    command: string,
    required = false,
    args = ['--version'],
  ): Promise<DiagnosticResult> {
    return check(name, required, async () => {
      let output: string;
      try {
        output = await dependencies.runCommand(
          command,
          args,
          COMMAND_TIMEOUT_MS,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          'killed' in error &&
          error.killed === true
        ) {
          throw new Error(
            `Command timed out after ${COMMAND_TIMEOUT_MS / 1000} seconds.`,
            { cause: error },
          );
        }
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === 'ENOENT'
        ) {
          throw new Error(`${command} was not found on PATH.`, {
            cause: error,
          });
        }
        throw error;
      }
      if (!output.trim())
        throw new Error('Command returned no version information.');
      return output;
    });
  }

  results.push(
    await version('npm', platform === 'win32' ? 'npm.cmd' : 'npm', true),
  );
  results.push(await version('Git', 'git', true));
  results.push(await version('GitHub CLI', 'gh'));

  const docker = await version('Docker CLI', 'docker');
  results.push(docker);
  const dockerSocket =
    platform === 'win32'
      ? 'npipe:////./pipe/docker_engine'
      : 'unix:///var/run/docker.sock';
  results.push(
    docker.status === 'pass'
      ? await version('Docker engine', 'docker', false, [
          '--host',
          dockerSocket,
          'version',
          '--format',
          '{{.Server.Version}}',
        ])
      : {
          name: 'Docker engine',
          required: false,
          status: 'warn',
          details: 'Engine check requires the Docker CLI.',
        },
  );

  results.push(await version('Ollama CLI', 'ollama'));
  let inventory: unknown;
  const service = await check('Ollama service', false, async () => {
    try {
      inventory = await dependencies.fetchOllamaInventory();
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error(
          `Local Ollama API timed out after ${OLLAMA_TIMEOUT_MS / 1000} seconds.`,
          { cause: error },
        );
      }
      const message =
        error instanceof Error ? error.message : 'Unknown request error.';
      throw new Error(
        `Local Ollama API did not respond successfully at 127.0.0.1:11434. ${message}`,
        { cause: error },
      );
    }
    return 'Local API responded successfully.';
  });
  results.push(service);
  results.push(
    await check('Ollama models', false, async () => {
      if (service.status !== 'pass')
        throw new Error('Model list requires a reachable local Ollama API.');
      const names = parseModelNames(inventory);
      if (names.length === 0) throw new Error('No local models are installed.');
      return names.map((name) => JSON.stringify(name)).join(', ');
    }),
  );

  for (const { name, directory, mode, required, permission } of [
    {
      name: 'Working directory',
      directory: dependencies.workspaceDirectory,
      mode: constants.R_OK,
      required: true,
      permission: 'read',
    },
    {
      name: 'Temporary directory',
      directory: dependencies.temporaryDirectory,
      mode: constants.R_OK | constants.W_OK,
      required: false,
      permission: 'read/write',
    },
  ]) {
    results.push(
      await check(name, required, async () => {
        try {
          await dependencies.checkDirectory(directory, mode);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'Unknown access error.';
          throw new Error(
            `${permission} access failed for ${directory}. ${message}`,
            { cause: error },
          );
        }
        return `${directory} (${permission} access)`;
      }),
    );
  }

  return results;
}
