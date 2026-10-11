import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type DiagnosticStatus = 'pass' | 'fail' | 'warn';

export interface DiagnosticResult {
  name: string;
  status: DiagnosticStatus;
  details: string;
  required: boolean;
}

interface DiagnosticDependencies {
  nodeVersion: string;
  runCommand: (command: string, args: string[]) => Promise<string>;
  checkOllamaService: () => Promise<boolean>;
}

async function runCommand(command: string, args: string[]): Promise<string> {
  const isWindowsCommandScript =
    process.platform === 'win32' && command.endsWith('.cmd');

  const executable = isWindowsCommandScript
    ? (process.env.ComSpec ?? 'cmd.exe')
    : command;

  const executableArgs = isWindowsCommandScript
    ? ['/d', '/s', '/c', [command, ...args].join(' ')]
    : args;

  const result = await execFileAsync(executable, executableArgs, {
    timeout: 5000,
    windowsHide: true,
  });

  return result.stdout.trim();
}

async function checkOllamaService(): Promise<boolean> {
  try {
    const response = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: AbortSignal.timeout(2000),
    });

    return response.ok;
  } catch {
    return false;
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
    runCommand,
    checkOllamaService,
    ...overrides,
  };

  const results: DiagnosticResult[] = [];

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

  const commands = [
    {
      name: 'npm',
      command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
      args: ['--version'],
    },
    { name: 'Git', command: 'git', args: ['--version'] },
  ];

  for (const item of commands) {
    try {
      const version = await dependencies.runCommand(item.command, item.args);

      results.push({
        name: item.name,
        status: 'pass',
        details: version || 'Command completed without version output.',
        required: true,
      });
    } catch (error) {
      results.push({
        name: item.name,
        status: 'fail',
        details:
          error instanceof Error ? error.message : 'Unknown command error.',
        required: true,
      });
    }
  }

  let ollamaAvailable = false;

  try {
    const version = await dependencies.runCommand('ollama', ['--version']);

    ollamaAvailable = true;

    results.push({
      name: 'Ollama CLI',
      status: 'pass',
      details: version || 'Command completed without version output.',
      required: false,
    });
  } catch (error) {
    results.push({
      name: 'Ollama CLI',
      status: 'warn',
      details:
        error instanceof Error ? error.message : 'Ollama CLI unavailable.',
      required: false,
    });
  }

  if (ollamaAvailable) {
    try {
      const serviceAvailable = await dependencies.checkOllamaService();

      results.push({
        name: 'Ollama service',
        status: serviceAvailable ? 'pass' : 'warn',
        details: serviceAvailable
          ? 'Local API responded successfully.'
          : 'Local API did not respond successfully at 127.0.0.1:11434.',
        required: false,
      });
    } catch (error) {
      results.push({
        name: 'Ollama service',
        status: 'warn',
        details:
          error instanceof Error
            ? error.message
            : 'Could not check the local service.',
        required: false,
      });
    }
  } else {
    results.push({
      name: 'Ollama service',
      status: 'warn',
      details: 'Not checked because the Ollama CLI is unavailable.',
      required: false,
    });
  }

  return results;
}
