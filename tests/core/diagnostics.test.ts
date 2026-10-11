import { describe, expect, it, vi } from 'vitest';

import { collectDiagnostics } from '../../src/core/diagnostics.js';

describe('collectDiagnostics', () => {
  it('reports passing checks when required tools and Ollama are available', async () => {
    const runCommand = vi.fn(async (command: string) => {
      if (command === 'npm' || command === 'npm.cmd') {
        return '11.18.0';
      }

      if (command === 'git') {
        return 'git version 2.54.0';
      }

      if (command === 'ollama') {
        return 'ollama version 0.40.2';
      }

      throw new Error(`Unexpected command: ${command}`);
    });

    const results = await collectDiagnostics({
      nodeVersion: 'v24.16.0',
      runCommand,
      checkOllamaService: vi.fn().mockResolvedValue(true),
    });

    expect(results.every((result) => result.status === 'pass')).toBe(true);
    expect(results).toHaveLength(5);
  });

  it('fails a required check when a required command is unavailable', async () => {
    const runCommand = vi.fn(async (command: string) => {
      if (command === 'npm') {
        throw new Error('npm was not found');
      }

      if (command === 'git') {
        return 'git version 2.54.0';
      }

      throw new Error('Ollama was not found');
    });

    const results = await collectDiagnostics({
      nodeVersion: 'v24.16.0',
      runCommand,
      checkOllamaService: vi.fn(),
    });

    expect(results.find((result) => result.name === 'npm')).toMatchObject({
      status: 'fail',
      required: true,
    });

    expect(results.find((result) => result.name === 'Ollama CLI')?.status).toBe(
      'warn',
    );
  });

  it('warns when the Ollama service is unavailable', async () => {
    const runCommand = vi.fn(async (command: string) => {
      if (command === 'npm') {
        return '11.18.0';
      }

      if (command === 'git') {
        return 'git version 2.54.0';
      }

      if (command === 'ollama') {
        return 'ollama version 0.40.2';
      }

      throw new Error(`Unexpected command: ${command}`);
    });

    const results = await collectDiagnostics({
      nodeVersion: 'v24.16.0',
      runCommand,
      checkOllamaService: vi.fn().mockResolvedValue(false),
    });

    expect(
      results.find((result) => result.name === 'Ollama service'),
    ).toMatchObject({
      status: 'warn',
      required: false,
    });
  });

  it('fails when the Node.js major version is below 24', async () => {
    const results = await collectDiagnostics({
      nodeVersion: 'v20.19.0',
      runCommand: vi.fn().mockResolvedValue('available'),
      checkOllamaService: vi.fn().mockResolvedValue(true),
    });

    expect(results.find((result) => result.name === 'Node.js')).toMatchObject({
      status: 'fail',
      required: true,
    });
  });
});
