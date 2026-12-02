import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { machine, release } from 'node:os';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  collectDiagnostics,
  type DiagnosticResult,
} from '../../src/core/diagnostics.js';

function fixtures() {
  const versions = new Map([
    ['npm', '11.18.0'],
    ['npm.cmd', '11.18.0'],
    ['git', 'git version 2.54.0'],
    ['gh', 'gh version 2.86.0'],
    ['docker', 'Docker version 29.0.0'],
    ['ollama', 'ollama version 0.40.19'],
  ]);

  return {
    nodeVersion: 'v24.16.0',
    workspaceDirectory: 'fixture-workspace',
    temporaryDirectory: 'fixture-tmp',
    runCommand: vi.fn<
      (command: string, args: string[], timeoutMs: number) => Promise<string>
    >(async (command, args) => {
      if (command === 'docker' && args[0] === '--host') return '29.0.0';
      const version = versions.get(command);
      if (version === undefined)
        throw new Error(`Unexpected command: ${command}`);
      return version;
    }),
    fetchOllamaInventory: vi.fn<() => Promise<unknown>>().mockResolvedValue({
      models: [
        { name: 'z-model:latest' },
        { name: 'a-model:latest' },
        { name: 'a-model:latest' },
      ],
    }),
    checkDirectory: vi
      .fn<(directory: string, mode: number) => Promise<void>>()
      .mockResolvedValue(undefined),
  };
}

function find(
  results: DiagnosticResult[],
  name: string,
): DiagnosticResult | undefined {
  return results.find((result) => result.name === name);
}

describe('collectDiagnostics', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reports the host, required versions, optional tools, model names, and directory access', async () => {
    const dependencies = fixtures();
    const results = await collectDiagnostics(dependencies);

    expect(results).toHaveLength(12);
    expect(results.every((result) => result.status === 'pass')).toBe(true);
    const operatingSystem = find(results, 'Operating system');
    expect(operatingSystem).toMatchObject({ required: false });
    expect(operatingSystem?.details).toContain(`(${process.platform})`);
    expect(operatingSystem?.details).toContain(`release ${release()}`);
    expect(operatingSystem?.details).toContain(`architecture ${machine()}`);
    expect(find(results, 'GitHub CLI')).toMatchObject({
      details: 'gh version 2.86.0',
      required: false,
    });
    expect(find(results, 'Docker CLI')?.details).toBe('Docker version 29.0.0');
    expect(find(results, 'Docker engine')?.details).toBe('29.0.0');
    expect(find(results, 'Ollama models')?.details).toBe(
      '"a-model:latest", "z-model:latest"',
    );
    expect(dependencies.runCommand).toHaveBeenCalledWith(
      'gh',
      ['--version'],
      5000,
    );
    expect(dependencies.runCommand).toHaveBeenCalledWith(
      'docker',
      [
        '--host',
        process.platform === 'win32'
          ? 'npipe:////./pipe/docker_engine'
          : 'unix:///var/run/docker.sock',
        'version',
        '--format',
        '{{.Server.Version}}',
      ],
      5000,
    );
    expect(dependencies.checkDirectory).toHaveBeenCalledWith(
      'fixture-workspace',
      constants.R_OK,
    );
    expect(dependencies.checkDirectory).toHaveBeenCalledWith(
      'fixture-tmp',
      constants.R_OK | constants.W_OK,
    );
  });

  it('distinguishes a missing required tool from missing optional tools', async () => {
    const dependencies = fixtures();
    dependencies.runCommand.mockImplementation(async (command) => {
      if (command === 'git') return 'git version 2.54.0';
      throw Object.assign(new Error('not found'), { code: 'ENOENT' });
    });
    const results = await collectDiagnostics(dependencies);

    expect(find(results, 'npm')).toMatchObject({
      status: 'fail',
      required: true,
    });
    expect(find(results, 'GitHub CLI')).toMatchObject({
      status: 'warn',
      required: false,
      details: 'gh was not found on PATH.',
    });
    expect(find(results, 'Docker CLI')?.status).toBe('warn');
    expect(find(results, 'Docker engine')?.details).toBe(
      'Engine check requires the Docker CLI.',
    );
    expect(find(results, 'Ollama CLI')?.status).toBe('warn');
    expect(find(results, 'Ollama models')?.status).toBe('pass');
    expect(
      dependencies.runCommand.mock.calls.filter(
        ([command]) => command === 'docker',
      ),
    ).toHaveLength(1);
  });

  it('keeps the Docker CLI pass when the local engine is offline', async () => {
    const dependencies = fixtures();
    dependencies.runCommand.mockImplementation(async (_command, args) => {
      if (args[0] === '--host') throw new Error('Local engine unavailable');
      return 'available';
    });
    const results = await collectDiagnostics(dependencies);

    expect(find(results, 'Docker CLI')?.status).toBe('pass');
    expect(find(results, 'Docker engine')).toMatchObject({
      status: 'warn',
      details: 'Local engine unavailable',
      required: false,
    });
  });

  it('fails a required probe on command failure and warns on an empty optional version', async () => {
    const dependencies = fixtures();
    dependencies.runCommand.mockImplementation(async (command) => {
      if (command === 'git') throw new Error('git exited with code 2');
      return command === 'gh' ? '' : 'available';
    });
    const results = await collectDiagnostics(dependencies);

    expect(find(results, 'Git')).toMatchObject({
      status: 'fail',
      details: 'git exited with code 2',
    });
    expect(find(results, 'GitHub CLI')).toMatchObject({
      status: 'warn',
      details: 'Command returned no version information.',
    });
  });

  it('reports a timed-out child process as a warning for an optional command', async () => {
    const dependencies = fixtures();
    const execute = promisify(execFile);
    dependencies.runCommand.mockImplementation(
      async (command, args, timeoutMs) => {
        if (command === 'gh' && args[0] === '--version') {
          await execute(
            process.execPath,
            ['-e', 'setInterval(() => {}, 1000)'],
            { timeout: timeoutMs },
          );
        }
        return 'available';
      },
    );
    const results = await collectDiagnostics(dependencies);

    expect(find(results, 'GitHub CLI')).toMatchObject({
      status: 'warn',
      details: 'Command timed out after 5 seconds.',
    });
    expect(find(results, 'Git')?.status).toBe('pass');
  }, 10_000);

  it('warns when the Ollama service is unavailable', async () => {
    const dependencies = fixtures();
    dependencies.fetchOllamaInventory.mockRejectedValue(
      new Error('connection refused'),
    );
    const results = await collectDiagnostics(dependencies);

    expect(find(results, 'Ollama service')).toMatchObject({
      status: 'warn',
      required: false,
      details: expect.stringContaining('connection refused'),
    });
    expect(find(results, 'Ollama models')?.status).toBe('warn');
  });

  it.each([
    { inventory: { models: [] }, message: 'No local models are installed.' },
    {
      inventory: { models: [{ name: 42 }] },
      message: 'Local Ollama API returned an invalid model entry.',
    },
    {
      inventory: { unexpected: [] },
      message: 'Local Ollama API returned an invalid model list.',
    },
  ])(
    'reports incomplete model inventory as an optional warning',
    async ({ inventory, message }) => {
      const dependencies = fixtures();
      dependencies.fetchOllamaInventory.mockResolvedValue(inventory);
      const results = await collectDiagnostics(dependencies);

      expect(find(results, 'Ollama service')?.status).toBe('pass');
      expect(find(results, 'Ollama models')).toMatchObject({
        status: 'warn',
        required: false,
        details: message,
      });
    },
  );

  it('requests the local Ollama tags endpoint with redirects disabled', async () => {
    const { runCommand, checkDirectory } = fixtures();
    const http = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        Response.json({ models: [{ name: 'local-model:latest' }] }),
      );
    const results = await collectDiagnostics({ runCommand, checkDirectory });

    expect(http).toHaveBeenCalledWith('http://127.0.0.1:11434/api/tags', {
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    expect(find(results, 'Ollama models')?.details).toBe(
      '"local-model:latest"',
    );
  });

  it('warns if the Ollama request reaches its deadline', async () => {
    const { runCommand, checkDirectory } = fixtures();
    const deadline = AbortSignal.abort(
      new DOMException('Timed out', 'TimeoutError'),
    );
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      init?.signal?.throwIfAborted();
      throw new Error('Expected the timeout signal');
    });
    const results = await collectDiagnostics({ runCommand, checkDirectory });

    expect(timeout).toHaveBeenCalledWith(2000);
    expect(find(results, 'Ollama service')).toMatchObject({
      status: 'warn',
      details: 'Local Ollama API timed out after 2 seconds.',
    });
  });

  it.each([
    {
      response: new Response(null, { status: 503 }),
      message: 'returned HTTP 503',
    },
    {
      response: new Response('FIXTURE_PRIVATE_VALUE'),
      message: 'returned invalid JSON',
    },
  ])(
    'warns on a failed Ollama HTTP response without echoing its body',
    async ({ response, message }) => {
      const { runCommand, checkDirectory } = fixtures();
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
      const results = await collectDiagnostics({ runCommand, checkDirectory });

      expect(find(results, 'Ollama service')).toMatchObject({
        status: 'warn',
        details: expect.stringContaining(message),
      });
      expect(find(results, 'Ollama service')?.details).not.toContain(
        'FIXTURE_PRIVATE_VALUE',
      );
      expect(find(results, 'Ollama models')?.status).toBe('warn');
    },
  );

  it('fails the working directory probe and warns for temporary directory access failures', async () => {
    const dependencies = fixtures();
    dependencies.checkDirectory.mockRejectedValue(
      Object.assign(new Error('Permission denied'), { code: 'EACCES' }),
    );
    const results = await collectDiagnostics(dependencies);

    expect(find(results, 'Working directory')).toMatchObject({
      status: 'fail',
      required: true,
      details: expect.stringContaining(
        'read access failed for fixture-workspace',
      ),
    });
    expect(find(results, 'Temporary directory')).toMatchObject({
      status: 'warn',
      required: false,
      details: expect.stringContaining(
        'read/write access failed for fixture-tmp',
      ),
    });
  });

  it('fails when the Node.js major version is below 24', async () => {
    const results = await collectDiagnostics({
      ...fixtures(),
      nodeVersion: 'v20.19.0',
    });

    expect(find(results, 'Node.js')).toMatchObject({
      status: 'fail',
      required: true,
    });
  });
});
