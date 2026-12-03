import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const entryPoint = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
const loader = import.meta.resolve('tsx');
const question = 'Scan my repo and give me details';

const fakeOllama = `
globalThis.fetch = async (url, options) => {
  if (url === 'http://127.0.0.1:11434/api/tags') {
    return Response.json({ models: [{
      name: 'qwen3.5:2b',
      digest: '0689d44085e06d165161a8a9a1731344278cfb5aade63a3c3dbdb48ab54b130a',
    }] });
  }
  if (url !== 'http://127.0.0.1:11434/api/chat') throw new Error('unexpected endpoint');
  const request = JSON.parse(options.body);
  const content = request.messages[0].content;
  if (content.includes('PRIVATE_TEST_CONTENT') || Buffer.byteLength(content) > 1024) {
    throw new Error('unsafe fixture prompt');
  }
  const line = content.split('\\n').find(line => line.startsWith('Evidence: '));
  const evidence = line && JSON.parse(line.slice('Evidence: '.length));
  const text = evidence
    ? 'Files: ' + evidence.fileCount + '. ' + evidence.technologies.map(item => item.manifest).join(', ')
    : 'Plain prompt: ' + content;
  return Response.json({
    model: request.model, message: {role: 'assistant', content: text},
    done: true, done_reason: 'stop', prompt_eval_count: 50, eval_count: 10,
    load_duration: 0, total_duration: 1000000,
  });
};
`;
const preload =
  'data:text/javascript;base64,' + Buffer.from(fakeOllama).toString('base64');

describe('repository-aware ask', () => {
  let workspace: string;
  let nodeRepo: string;
  let pythonRepo: string;
  let partialRepo: string;

  beforeAll(async () => {
    workspace = await mkdtemp(path.join(tmpdir(), 'eip ask '));
    nodeRepo = path.join(workspace, 'node project');
    pythonRepo = path.join(workspace, 'python project');
    partialRepo = path.join(workspace, 'partial');
    await Promise.all([mkdir(nodeRepo), mkdir(pythonRepo), mkdir(partialRepo)]);
    await Promise.all([
      writeFile(path.join(nodeRepo, 'package.json'), '{}'),
      writeFile(path.join(nodeRepo, 'café.js'), '// PRIVATE_TEST_CONTENT'),
      writeFile(path.join(nodeRepo, '.env'), 'PRIVATE_TEST_CONTENT'),
      writeFile(
        path.join(pythonRepo, 'pyproject.toml'),
        '[project]\nname = "demo"\n',
      ),
      writeFile(path.join(pythonRepo, 'main.py'), 'print(1)\n'),
      writeFile(
        path.join(partialRepo, 'package.json'),
        '{PRIVATE_TEST_CONTENT',
      ),
      writeFile(path.join(partialRepo, 'Dockerfile'), 'FROM scratch\n'),
    ]);
    for (let index = 0; index < 8; index += 1) {
      await writeFile(
        path.join(partialRepo, String(index) + 'é'.repeat(70) + '.txt'),
        '',
      );
    }
  });

  afterAll(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  function run(cwd: string, prompt: string, ...args: string[]) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        preload,
        '--import',
        loader,
        entryPoint,
        'ask',
        prompt,
        '--model',
        'qwen3.5:2b',
        '--json',
        ...args,
      ],
      { cwd, encoding: 'utf8', timeout: 12_000 },
    );
    if (result.error) throw result.error;
    return result;
  }

  it('returns different evidence for the same question against two actual directories', () => {
    const node = run(nodeRepo, question);
    const python = run(nodeRepo, question, '--repo', pythonRepo);
    expect(node.status).toBe(0);
    expect(python.status).toBe(0);
    expect(JSON.parse(node.stdout)).toMatchObject({
      text: 'Files: 2. package.json',
      repository: {
        root: nodeRepo,
        complete: true,
        contextLimited: false,
        files: ['café.js', 'package.json'],
        technologies: [expect.objectContaining({ manifest: 'package.json' })],
      },
    });
    expect(JSON.parse(python.stdout)).toMatchObject({
      text: 'Files: 2. pyproject.toml',
      repository: {
        root: pythonRepo,
        complete: true,
        technologies: [expect.objectContaining({ manifest: 'pyproject.toml' })],
      },
    });
  }, 20_000);

  it('keeps an ordinary ask prompt on the existing path', () => {
    const result = run(nodeRepo, 'What is a manifest?');
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      text: 'Plain prompt: What is a manifest?',
    });
    expect(JSON.parse(result.stdout)).not.toHaveProperty('repository');
  });

  it('fails an invalid path without producing an answer', () => {
    const result = run(
      nodeRepo,
      question,
      '--repo',
      path.join(workspace, 'missing'),
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('missing');
  });

  it('returns partial evidence and flags the prompt sample while exiting 1', () => {
    const result = run(partialRepo, question);
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toMatchObject({
      text: 'Files: 10. Dockerfile',
      repository: {
        complete: false,
        contextLimited: true,
        warningCount: 1,
        technologies: [expect.objectContaining({ manifest: 'Dockerfile' })],
      },
    });
    expect(result.stdout).not.toContain('PRIVATE_TEST_CONTENT');
  });
});
