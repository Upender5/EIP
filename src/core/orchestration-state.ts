import { randomUUID } from 'node:crypto';
import { mkdir, open, rename, rmdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_STATE_BYTES,
  validateRun,
  type EngineeringRun,
} from './orchestration.js';
import {
  inspectUnlinkedPath,
  resolveRepositoryDirectory,
} from './repository-path.js';

function code(error: unknown) {
  return error && typeof error === 'object' && 'code' in error
    ? error.code
    : undefined;
}

function within(parent: string, child: string) {
  const relative = path.relative(parent, child);
  return (
    !relative ||
    (relative !== '..' &&
      !relative.startsWith('..' + path.sep) &&
      !path.isAbsolute(relative))
  );
}

export async function openRunState(workspace: string, target: string) {
  const root = await resolveRepositoryDirectory(workspace);
  const file = path.resolve(target);
  const folder = path.dirname(file);
  if (
    !/^[a-z0-9][a-z0-9_-]{0,63}\.json$/i.test(path.basename(file)) ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])\.json$/i.test(path.basename(file))
  )
    throw new Error(
      'Choose a simple JSON state filename, such as engineering-run.json.',
    );
  if (within(root, file) || !(await inspectUnlinkedPath(folder)).isDirectory())
    throw new Error(
      'Select an existing, unlinked state directory outside the project.',
    );
  async function identity() {
    const stats = await inspectUnlinkedPath(root);
    if (!stats.isDirectory()) throw new Error('Project root is unavailable.');
    return JSON.stringify([stats.dev, stats.ino]);
  }
  const originalIdentity = await identity();
  async function checkRoot() {
    if ((await identity()) !== originalIdentity)
      throw new Error('Project directory changed identity.');
  }
  async function read() {
    const { readLocalJson } = await import('./project-knowledge.js');
    const run = validateRun(await readLocalJson(file, MAX_STATE_BYTES));
    if (
      path.relative(run.root, root) !== '' ||
      run.identity !== originalIdentity
    )
      throw new Error('Run state belongs to another project directory.');
    await checkRoot();
    return run;
  }
  async function exists() {
    try {
      const stats = await inspectUnlinkedPath(file);
      if (!stats.isFile() || stats.nlink !== 1)
        throw new Error('Expected a regular, unlinked state file.');
      return true;
    } catch (error) {
      if (code(error) === 'ENOENT') return false;
      throw error;
    }
  }
  async function save(run: EngineeringRun) {
    const payload = JSON.stringify(run);
    if (Buffer.byteLength(payload) > MAX_STATE_BYTES)
      throw new Error('Run state exceeds the size limit.');
    const temp = path.join(folder, `.eip-run-${randomUUID()}.tmp`);
    const handle = await open(temp, 'wx', 0o600);
    let published = false;
    try {
      try {
        await handle.writeFile(payload, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await exists();
      await rename(temp, file);
      published = true;
    } finally {
      if (!published) await unlink(temp);
    }
  }
  async function locked<T>(action: () => Promise<T>): Promise<T> {
    const lock = file + '.lock';
    try {
      await mkdir(lock, { mode: 0o700 });
    } catch (error) {
      if (code(error) === 'EEXIST')
        throw new Error(
          'Run state is locked by another execution or a previous interrupted process.',
          { cause: error },
        );
      throw error;
    }
    try {
      return await action();
    } finally {
      await rmdir(lock);
    }
  }
  return { root, originalIdentity, read, exists, save, locked, checkRoot };
}
