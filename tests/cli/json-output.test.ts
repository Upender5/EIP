import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

describe('G2 and G3 repository command JSON output', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip JSON café '));
    await writeFile(path.join(root, 'package.json'), '{}');
    await writeFile(path.join(root, 'éxample.js'), 'const message = "café";\n');
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function runCli(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      [
        '--unhandled-rejections=strict',
        '--import',
        'tsx',
        'src/cli.ts',
        ...args,
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );
    if (result.error) throw result.error;
    return result;
  }

  function readJson(exitCode: number, ...args: string[]): unknown {
    const result = runCli(...args);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(exitCode);
    return JSON.parse(result.stdout);
  }

  it('outputs a single JSON object with repository-relative paths on scan', () => {
    expect(readJson(0, 'scan', root, '--json')).toEqual({
      root,
      files: ['package.json', 'éxample.js'],
      warnings: [],
      complete: true,
    });
  });

  it('outputs matching text, location, and counts as JSON on search', () => {
    expect(readJson(0, 'search', 'café', '--json', root)).toMatchObject({
      root,
      query: 'café',
      matches: [{ path: 'éxample.js', line: 1, column: 18, text: 'café' }],
      filesSearched: 2,
      warnings: [],
      complete: true,
    });
  });

  it('outputs manifest evidence as JSON on detect', () => {
    expect(readJson(0, 'detect', root, '--json')).toEqual({
      root,
      signals: [
        {
          technology: 'Node.js',
          manifest: 'package.json',
          sourcePresent: true,
        },
      ],
      warnings: [],
      complete: true,
    });
  });

  it('keeps discovered files in JSON when scan cannot read an ignore file', async () => {
    await mkdir(path.join(root, '.gitignore'));

    expect(readJson(1, 'scan', root, '--json')).toEqual({
      root,
      files: ['package.json', 'éxample.js'],
      warnings: [expect.stringMatching(/Could not read .*\.gitignore/)],
      complete: false,
    });
  });

  it('keeps successful matches in JSON and counts an unsearchable file', async () => {
    await writeFile(path.join(root, 'binary.dat'), 'café\0');

    expect(readJson(1, 'search', 'café', root, '--json')).toMatchObject({
      root,
      query: 'café',
      matches: [{ path: 'éxample.js', line: 1, column: 18, text: 'café' }],
      filesSearched: 3,
      filesSkipped: 1,
      warnings: [expect.stringContaining('binary.dat')],
      complete: false,
    });
  });

  it('keeps valid technology signals in JSON when a manifest is malformed', async () => {
    await writeFile(path.join(root, 'docker-compose.yml'), 'services: [');

    expect(readJson(1, 'detect', root, '--json')).toEqual({
      root,
      signals: [
        {
          technology: 'Node.js',
          manifest: 'package.json',
          sourcePresent: true,
        },
      ],
      warnings: ['docker-compose.yml: Expected a valid YAML object.'],
      complete: false,
    });
  });

  it.each([
    { command: 'scan', args: ['scan'], error: 'Scan failed' },
    { command: 'search', args: ['search', 'café'], error: 'Search failed' },
    {
      command: 'detect',
      args: ['detect'],
      error: 'Technology detection failed',
    },
  ])(
    'reports a fatal $command error to stderr with empty stdout',
    ({ args, error }) => {
      const result = runCli(...args, path.join(root, 'missing'), '--json');

      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(error);
    },
  );

  // This case runs three sequential CLI processes, each capped at 10 seconds.
  it('E13 keeps recognized credential files and malformed manifest contents out of output', async () => {
    const marker = 'FIXTURE_PRIVATE_MARKER';
    const manifestMarker = 'FIXTURE_MANIFEST_MARKER';
    await mkdir(path.join(root, '.AWS'));
    await mkdir(path.join(root, '.ssh'));
    await writeFile(path.join(root, '.AWS', 'credentials'), marker);
    await writeFile(path.join(root, '.ssh', 'config'), marker);
    await writeFile(path.join(root, '.env.local'), marker);
    await writeFile(path.join(root, 'client.pem'), marker);
    await writeFile(
      path.join(root, 'docker-compose.yml'),
      `services: [${manifestMarker}`,
    );
    await writeFile(path.join(root, '.gitignore'), '!.AWS/\n!.ssh/\n');

    const scan = runCli('scan', root);
    const search = runCli('search', 'fixture_private_marker', root, '--json');
    const detect = runCli('detect', root);

    expect(scan.status).toBe(0);
    expect(scan.stdout).toContain('éxample.js');
    expect(scan.stdout + scan.stderr).not.toContain(marker);
    for (const protectedPath of ['.AWS', '.ssh', '.env.local', 'client.pem']) {
      expect(scan.stdout).not.toContain(protectedPath);
    }
    expect(search.status).toBe(0);
    expect(JSON.parse(search.stdout)).toMatchObject({
      matches: [],
    });
    expect(search.stdout + search.stderr).not.toContain(marker);
    expect(detect.status).toBe(1);
    expect(detect.stderr).toContain('Expected a valid YAML object');
    expect(detect.stdout + detect.stderr).not.toContain(manifestMarker);
  }, 35_000);

  it('H5 and H8 report an interrupt without a partial JSON object or rejected-promise stack', () => {
    const preload = `
      import fs from 'node:fs/promises';
      import { syncBuiltinESMExports } from 'node:module';
      const root = process.argv[1];
      const opendir = fs.opendir;
      fs.opendir = async (...args) => {
        process.emit('SIGINT');
        return opendir(...args);
      };
      syncBuiltinESMExports();
      process.argv = [process.execPath, 'src/cli.ts', 'scan', root, '--json'];
      await import('./src/cli.ts');
    `;
    const result = spawnSync(
      process.execPath,
      [
        '--unhandled-rejections=strict',
        '--import',
        'tsx',
        '--input-type=module',
        '--eval',
        preload,
        '--',
        root,
      ],
      { encoding: 'utf8', timeout: 10_000 },
    );

    if (result.error) throw result.error;
    expect(result.status).toBe(130);
    expect(result.stdout).toBe('');
    expect(result.stderr.trim()).toBe('Repository operation cancelled.');
  });
});
