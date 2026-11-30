import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { detectTechnologies } from '../../src/core/technology-detection.js';

const WORKFLOW =
  'on: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps: []\n';
const COMPOSE = 'services:\n  web:\n    image: nginx\n';

describe('Stage 3 Category F technology detection', () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'eip detection-'));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function put(relativePath: string, content: string): Promise<void> {
    const destination = path.join(root, relativePath);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, content);
  }

  const recognized = [
    ['F1', 'package.json', '{"name":"example"}', 'Node.js', 'src/index.js'],
    [
      'F2',
      'package-lock.json',
      '{"lockfileVersion":3}',
      'npm',
      'src/index.mjs',
    ],
    [
      'F3',
      'tsconfig.json',
      '{// JSONC\n"compilerOptions": {},\n}',
      'TypeScript',
      'src/index.ts',
    ],
    [
      'F4',
      'pyproject.toml',
      '[project]\nname = "example"',
      'Python',
      'src/main.py',
    ],
    ['F5', 'requirements.txt', 'requests==2.32.5\n', 'Python', 'app.py'],
    ['F6', 'Cargo.toml', '[package]\nname = "example"', 'Rust', 'src/main.rs'],
    ['F7', 'go.mod', 'module example.com/demo', 'Go', 'main.go'],
    ['F8', 'pom.xml', '<project />', 'Maven', 'src/main/java/App.java'],
    [
      'F9',
      'build.gradle',
      "plugins { id 'java' }",
      'Gradle',
      'src/main/java/App.java',
    ],
    ['F10', 'Dockerfile', 'FROM scratch\n', 'Docker', null],
    ['F11', 'docker-compose.yml', COMPOSE, 'Docker Compose', null],
    ['F12', '.github/workflows/ci.yml', WORKFLOW, 'GitHub Actions', null],
  ] as const;

  it.each(recognized)(
    '%s recognizes %s',
    async (_id, manifest, contents, technology, source) => {
      await put(manifest, contents);
      if (source) await put(source, '');

      const result = await detectTechnologies(root);

      expect(result.signals).toEqual([
        { technology, manifest, sourcePresent: source ? true : null },
      ]);
      expect(result.warnings).toEqual([]);
    },
  );

  it('F13 reports mixed, nested ecosystems in deterministic manifest order', async () => {
    await put('frontend/package.json', '{}');
    await put('frontend/index.js', '');
    await put('backend/pyproject.toml', '[project]\nname = "backend"');
    await put('backend/app.py', '');
    await put('platform/build.gradle.kts', '');
    await put('platform/App.kt', '');
    await put('compose.yaml', COMPOSE);

    const result = await detectTechnologies(root);

    expect(result.signals).toEqual([
      {
        technology: 'Python',
        manifest: 'backend/pyproject.toml',
        sourcePresent: true,
      },
      {
        technology: 'Docker Compose',
        manifest: 'compose.yaml',
        sourcePresent: null,
      },
      {
        technology: 'Node.js',
        manifest: 'frontend/package.json',
        sourcePresent: true,
      },
      {
        technology: 'Gradle',
        manifest: 'platform/build.gradle.kts',
        sourcePresent: true,
      },
    ]);
    expect(await detectTechnologies(root)).toEqual(result);
  });

  it.each([
    ['package.json', '{"name":"private-fixture",', 'JSON'],
    ['package-lock.json', '[]', 'JSON'],
    ['tsconfig.json', '{ "compilerOptions": , }', 'JSONC'],
    ['docker-compose.yml', 'services: [private-fixture\n', 'YAML'],
    ['.github/workflows/ci.yml', '- private-fixture\n', 'YAML'],
  ])(
    'F14 warns about malformed syntax or wrong shape in %s',
    async (manifest, contents, syntax) => {
      await put(manifest, contents);
      await put('go.mod', 'module example.com/demo');

      const result = await detectTechnologies(root);

      expect(result.signals).toEqual([
        { technology: 'Go', manifest: 'go.mod', sourcePresent: false },
      ]);
      expect(result.warnings).toEqual([
        `${manifest}: Expected a valid ${syntax} object.`,
      ]);
      expect(result.warnings.join(' ')).not.toContain('private-fixture');
    },
  );

  it('F15 reports manifest-only projects without counting neighboring or declaration files', async () => {
    await put('service/package.json', '{}');
    await put('service/tsconfig.json', '{}');
    await put('service/types.d.ts', '');
    await put('service-other/index.js', '');

    const result = await detectTechnologies(root);

    expect(result.signals).toEqual([
      {
        technology: 'Node.js',
        manifest: 'service/package.json',
        sourcePresent: false,
      },
      {
        technology: 'TypeScript',
        manifest: 'service/tsconfig.json',
        sourcePresent: false,
      },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('F16 ignores unknown names, wrong workflow locations, and directories named like manifests', async () => {
    await put('project.conf', 'unknown');
    await put('package.json.backup', '{}');
    await put('package.json/README.md', '');
    await put('app.ts', '');
    await put('.github/settings.yml', WORKFLOW);
    await put('.github/workflows/nested/ci.yml', WORKFLOW);

    const result = await detectTechnologies(root);

    expect(result.signals).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('respects ignore rules and skips oversized YAML while reporting recognized files', async () => {
    await put('.gitignore', 'private/\n');
    await put('private/package.json', '{}');
    await put('docker-compose.yaml', '#'.repeat(256 * 1024 + 1));
    await put('Dockerfile', 'FROM scratch');

    const result = await detectTechnologies(root);

    expect(result.signals).toEqual([
      { technology: 'Docker', manifest: 'Dockerfile', sourcePresent: null },
    ]);
    expect(result.warnings).toEqual([
      'docker-compose.yaml: Manifest could not be read (too-large).',
    ]);
  });

  function runDetect(inputPath: string) {
    return spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', 'detect', inputPath],
      {
        encoding: 'utf8',
        timeout: 10_000,
      },
    );
  }

  it('detects through the CLI without executing package scripts or creating files', async () => {
    await put(
      'package.json',
      JSON.stringify({
        scripts: {
          preinstall: 'node write-marker.cjs',
          postinstall: 'node write-marker.cjs',
          test: 'node write-marker.cjs',
        },
      }),
    );
    await put(
      'write-marker.cjs',
      "require('node:fs').writeFileSync('marker.txt', 'executed');",
    );
    const before = await readdir(root);

    const result = runDetect(root);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      'Node.js: "package.json" (source files found)',
    );
    expect(result.stderr).toBe('');
    expect(await readdir(root)).toEqual(before);
  });

  it('returns a partial-result failure from the CLI while printing valid detections', async () => {
    await put('package.json', '{');
    await put('Dockerfile', 'FROM scratch');

    const result = runDetect(root);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain('Docker: "Dockerfile"');
    expect(result.stdout).not.toContain('Node.js');
    expect(result.stderr).toContain(
      'package.json: Expected a valid JSON object.',
    );
  });

  it('reports a clean no-match result and rejects an invalid root', async () => {
    const empty = runDetect(root);
    const missing = runDetect(path.join(root, 'missing'));

    expect(empty.status).toBe(0);
    expect(empty.stdout).toContain('No supported technology manifests found.');
    expect(empty.stderr).toBe('');
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('Technology detection failed');
  });
});
