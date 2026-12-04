import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--with-model'))
  throw new Error('Usage: node scripts/validate-controlled.mjs [--with-model]');
const withModel = args.includes('--with-model');
const model = 'qwen3.5:2b';
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
await readFile(cli);

const temp = await realpath(tmpdir());
const sandbox = await mkdtemp(path.join(temp, 'eip-stage11-'));
const repo = path.join(sandbox, 'fixture café');
const source = 'greet.mjs';
const target = path.join(repo, source);
const original = 'export function greet(name) { return "Hello " + name; }\n';
const replacement =
  'export function greet(name) { return "Welcome " + name; }\n';
const requirement =
  'In greet(name), replace "Hello " with "Welcome ". Preserve the export, signature, and name handling.';
const modelRequirement =
  requirement + ' Output the entire .mjs file with no Markdown.';
const fixtureTest = `import assert from 'node:assert/strict';
import test from 'node:test';
import { greet } from './greet.mjs';
test('keeps the selected greeting and preserves names', () => {
  const greeting = process.env.EIP_FIXTURE_GREETING;
  assert.equal(greet('Asha'), greeting + ' Asha');
  assert.equal(greet('Zoë'), greeting + ' Zoë');
  assert.equal(greet(''), greeting + ' ');
});
`;
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(?:GIT_|NODE_OPTIONS$|GITHUB_TOKEN$|GH_TOKEN$)/iu.test(name),
  ),
);

function run(command, argv, { exit = 0, timeout = 20_000, extraEnv } = {}) {
  const result = spawnSync(command, argv, {
    cwd: repo,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    maxBuffer: 2 ** 20,
    env: { ...env, ...extraEnv },
  });
  if (result.error) throw result.error;
  assert.equal(
    result.status,
    exit,
    `${command} ${argv.slice(0, 2).join(' ')}: ${result.stderr.slice(0, 240)}`,
  );
  return result.stdout;
}

function git(...argv) {
  return run(
    'git',
    [
      '-c',
      'core.hooksPath=' + path.join(sandbox, 'no-hooks'),
      '-c',
      'core.autocrlf=false',
      '-c',
      'user.name=EIP Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...argv,
    ],
    {
      extraEnv: {
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: path.join(sandbox, 'absent-config'),
      },
    },
  );
}

function eip(argv, options) {
  return JSON.parse(run(process.execPath, [cli, ...argv], options));
}

function cliTest(greeting, exit = 0) {
  const report = run(
    process.execPath,
    ['--test', '--test-reporter=tap', 'greet.test.mjs'],
    { exit, extraEnv: { EIP_FIXTURE_GREETING: greeting } },
  );
  assert.match(
    report,
    exit
      ? /not ok .*keeps the selected greeting/u
      : /ok .*keeps the selected greeting/u,
  );
}

function plan(text = replacement) {
  return eip([
    'workflow',
    'plan',
    requirement,
    '--repo',
    repo,
    '--file',
    source,
    '--text',
    text,
  ]);
}

async function save(name, data) {
  const file = path.join(sandbox, name + '.json');
  await writeFile(file, JSON.stringify(data), { flag: 'wx' });
  return file;
}

function apply(
  file,
  preview,
  { exit = 0, approve = preview.approval, risk = true, audit } = {},
) {
  return eip(
    [
      'workflow',
      'apply',
      '--repo',
      repo,
      '--plan',
      file,
      '--approve',
      approve,
      ...(risk ? ['--approve-risk', preview.riskApproval] : []),
      ...(audit ? ['--audit', audit] : []),
    ],
    { exit },
  );
}

function passed(id, evidence) {
  console.log(`PASS ${id} ${evidence}`);
}

try {
  await mkdir(repo);
  git('init', '--template=', '-b', 'main');
  await writeFile(target, original);
  await writeFile(path.join(repo, 'greet.test.mjs'), fixtureTest);
  await writeFile(
    path.join(repo, 'package.json'),
    '{"name":"eip-greeting-fixture","private":true,"type":"module"}\n',
  );
  await writeFile(path.join(repo, '.gitignore'), 'scratch/\n');
  await mkdir(path.join(repo, 'scratch'));
  await writeFile(path.join(repo, 'scratch', 'hidden.txt'), 'Hello ignored');
  git('add', '--', source, 'greet.test.mjs', 'package.json', '.gitignore');
  git('commit', '-m', 'Controlled baseline');
  assert.equal(git('remote').trim(), '');
  assert.equal(git('status', '--porcelain').trim(), '');
  const baseline = git('rev-parse', 'HEAD').trim();
  passed('S11-1', 'isolated Git baseline with no remote and no dependencies');

  const analyze = ['analyze', repo, '--query', 'Hello ', '--json'];
  const analysis = eip(analyze);
  assert.equal(analysis.complete, true);
  assert.ok(analysis.files.includes(source));
  assert.ok(
    analysis.search.matches.some(
      (item) => item.path === source && item.line === 1,
    ),
  );
  assert.ok(
    analysis.files.every(
      (file) => !file.startsWith('scratch/') && !file.startsWith('.git/'),
    ),
  );
  const detection = eip(['detect', repo, '--json']);
  assert.equal(detection.complete, true);
  assert.ok(
    detection.signals.some(
      ({ technology, manifest }) =>
        technology === 'Node.js' && manifest === 'package.json',
    ),
  );
  const invalidManifest = path.join(repo, 'docker-compose.yml');
  await writeFile(invalidManifest, 'services: [\n');
  const incomplete = eip(analyze, { exit: 1 });
  assert.equal(incomplete.complete, false);
  assert.ok(
    incomplete.signals.some(({ technology }) => technology === 'Node.js'),
  );
  assert.ok(
    incomplete.warnings.some((item) =>
      item.message.includes('docker-compose.yml'),
    ),
  );
  assert.equal(eip(['detect', repo, '--json'], { exit: 1 }).complete, false);
  await unlink(invalidManifest);
  passed(
    'S11-2',
    'file and literal-search evidence, ignore rules and partial results',
  );
  passed('S11-3', 'Node.js detection survives a malformed manifest');

  const state = path.join(sandbox, 'run.json');
  const report = eip([
    'orchestrate',
    'start',
    requirement,
    '--repo',
    repo,
    '--state',
    state,
  ]);
  assert.equal(report.status, 'awaiting-approval');
  assert.equal(report.objective, requirement);
  assert.deepEqual(
    report.tasks.map((item) => item.id),
    ['research', 'product', 'architecture', 'development', 'qa'],
  );
  assert.ok(report.tasks.every((item) => item.state === 'succeeded'));
  assert.ok(
    report.tasks
      .find((item) => item.id === 'product')
      .output.summary.includes(requirement),
  );
  assert.match(report.tasks[0].output.summary, /Node\.js/u);
  passed(
    'S11-4',
    'requirement captured exactly through the engineering workflow',
  );

  const protectedPreview = plan();
  const protectedFile = await save('protected', protectedPreview);
  assert.match(
    apply(protectedFile, protectedPreview, {
      exit: 1,
      audit: path.join(sandbox, 'protected.jsonl'),
    }).error,
    /protected/iu,
  );
  assert.equal(await readFile(target, 'utf8'), original);
  git('switch', '-c', 'fixture-review');
  assert.match(
    apply(protectedFile, protectedPreview, {
      exit: 1,
      audit: path.join(sandbox, 'branch.jsonl'),
    }).error,
    /differs from the preview/iu,
  );

  if (withModel) {
    const proposal = eip(
      [
        'workflow',
        'plan',
        modelRequirement,
        '--repo',
        repo,
        '--file',
        source,
        '--model',
        model,
      ],
      {
        timeout: 105_000,
      },
    );
    assert.equal(proposal.task.requirement, modelRequirement);
    assert.equal(proposal.before, original);
    assert.match(
      proposal.after.trim(),
      /^export function greet\(name\)\s*\{\s*return\s+(["'])Welcome \1\s*\+\s*name;?\s*\};?$/u,
    );
    assert.equal(await readFile(target, 'utf8'), original);
    passed(
      'S11-4 model',
      `${model} understood the edit and produced a reviewed-format draft; fixture bytes unchanged`,
    );
  }

  const outdated = plan();
  const outdatedFile = await save('outdated', outdated);
  const outOfBand = original + '// independent change\n';
  await writeFile(target, outOfBand);
  git('add', '--', source);
  await writeFile(target, original);
  assert.match(
    apply(outdatedFile, outdated, {
      exit: 1,
      audit: path.join(sandbox, 'index.jsonl'),
    }).error,
    /Git branch, commit, or index differs from the preview/iu,
  );
  assert.equal(await readFile(target, 'utf8'), original);
  git('restore', '--staged', '--', source);
  await writeFile(target, outOfBand);
  assert.match(
    apply(outdatedFile, outdated, {
      exit: 1,
      audit: path.join(sandbox, 'stale.jsonl'),
    }).error,
    /file differs from the preview/iu,
  );
  assert.equal(await readFile(target, 'utf8'), outOfBand);
  await writeFile(target, original);

  cliTest('Hello');
  cliTest('Welcome', 1);
  const preview = plan();
  const planFile = await save('change', preview);
  assert.equal(preview.task.requirement, requirement);
  assert.equal(preview.before, original);
  assert.equal(preview.after, replacement);
  assert.equal(await readFile(target, 'utf8'), original);
  assert.match(
    apply(planFile, preview, { exit: 1, approve: 'wrong' }).error,
    /approval/iu,
  );
  assert.match(
    apply(planFile, preview, { exit: 1, risk: false }).error,
    /risk approval/iu,
  );
  assert.equal(await readFile(target, 'utf8'), original);
  const audit = path.join(sandbox, 'apply.jsonl');
  const applied = apply(planFile, preview, { audit });
  assert.deepEqual(applied.completed, [
    'approved',
    'precondition-checked',
    'applied',
    'verified',
  ]);
  assert.equal(await readFile(target, 'utf8'), replacement);
  assert.equal(git('diff', '--name-only').trim(), source);
  const events = await readFile(audit, 'utf8');
  assert.match(events, /authorized-write/u);
  assert.match(events, /verified/u);
  assert.ok(!events.includes('export function'));
  passed(
    'S11-5',
    'exact source plan applied with both approvals and a content-free audit',
  );
  cliTest('Welcome');
  passed(
    'S11-6',
    'tests detect the wrong greeting and pass for the approved change',
  );
  passed(
    'S11-8',
    'protected branch, changed branch or index, wrong digest and missing risk approval rejected',
  );

  const fake = 'ghp_' + 'X'.repeat(36);
  const credentialFile = path.join(repo, 'secret-fixture.txt');
  await writeFile(credentialFile, fake);
  const quality = eip(['quality', repo], { exit: 1 });
  assert.ok(
    quality.findings.some(
      ({ rule, path: file }) =>
        rule === 'possible-secret' && file === 'secret-fixture.txt',
    ),
  );
  assert.ok(!JSON.stringify(quality).includes(fake));
  await unlink(credentialFile);
  const clean = eip(['quality', repo]);
  assert.equal(clean.complete, true);
  assert.deepEqual(clean.findings, []);
  passed(
    'S11-7',
    'synthetic secret detected without disclosure; clean static review after removal',
  );

  assert.match(
    apply(planFile, preview, {
      exit: 1,
      audit: path.join(sandbox, 'replay.jsonl'),
    }).error,
    /file differs from the preview/iu,
  );
  const inverse = eip([
    'workflow',
    'rollback',
    '--repo',
    repo,
    '--plan',
    planFile,
  ]);
  const inverseFile = await save('inverse', inverse);
  assert.notEqual(inverse.approval, preview.approval);
  assert.match(
    apply(inverseFile, inverse, { exit: 1, approve: preview.approval }).error,
    /approval/iu,
  );
  assert.ok(
    apply(inverseFile, inverse, {
      audit: path.join(sandbox, 'rollback.jsonl'),
    }).completed.includes('verified'),
  );
  assert.equal(await readFile(target, 'utf8'), original);
  cliTest('Hello');
  assert.equal(git('status', '--porcelain').trim(), '');
  assert.equal(git('rev-parse', 'HEAD').trim(), baseline);
  passed(
    'S11-9',
    'independent edit preserved, replay refused, rollback restored bytes and Git state',
  );
  console.log(
    'Controlled validation complete. Important repositories still require owner sign-off.',
  );
} finally {
  if (
    path.dirname(sandbox) === temp &&
    path.basename(sandbox).startsWith('eip-stage11-')
  )
    await rm(sandbox, { recursive: true, force: true });
}
