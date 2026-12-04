import path from 'node:path';

import { readTextFile } from './file-content.js';
import { discoverFiles } from './file-discovery.js';

interface ReviewFinding {
  rule: string;
  path: string;
  line: number;
}

const MAX_FILES = 500;
const MAX_BYTES = 256 * 1024;
const MAX_FINDINGS = 1_000;
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/iu;
const TEXT_FILE =
  /\.(?:jsonc?|ya?ml|toml|ini|conf|properties|xml|py|rb|go|rs|sh|ps1|md|txt|sql)$/iu;
const SECRET_PATTERNS = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/u,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16})\b/u,
  /\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password)\s*[:=]\s*["'][^"'\s]{12,}["']/iu,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function secretLines(text: string): number[] {
  const lines: number[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    if (SECRET_PATTERNS.some((pattern) => pattern.test(line)))
      lines.push(index + 1);
  }
  return lines;
}

interface Advisory {
  id: string;
  package: string;
  version: string;
}

async function readAdvisories(
  filename: string,
  signal?: AbortSignal,
): Promise<Advisory[]> {
  const source = path.resolve(filename);
  const file = await readTextFile(source, {
    maxBytes: 1_048_576,
    repositoryRoot: path.dirname(source),
    signal,
  });
  if (file.status !== 'ok')
    throw new Error('Could not read the local advisory snapshot.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.text) as unknown;
  } catch (error) {
    throw new Error('The advisory snapshot must be valid JSON.', {
      cause: error,
    });
  }
  if (!Array.isArray(parsed))
    throw new Error('Expected an array of local npm advisories.');
  return (parsed as unknown[]).map((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== 'string' ||
      !/^[a-z0-9][a-z0-9_-]{0,79}$/iu.test(entry.id) ||
      typeof entry.package !== 'string' ||
      !entry.package.trim() ||
      typeof entry.version !== 'string' ||
      !entry.version.trim()
    )
      throw new Error(
        'Each advisory needs a safe id, package, and exact affected version.',
      );
    return { id: entry.id, package: entry.package, version: entry.version };
  });
}

export async function reviewRepository(
  root: string,
  options: {
    advisories?: string;
    signal?: AbortSignal | undefined;
    maxEntries?: number;
  } = {},
) {
  const { signal } = options;
  const ts = await import('typescript');
  const advisories =
    options.advisories === undefined
      ? undefined
      : await readAdvisories(options.advisories, signal);
  const discovery = await discoverFiles(root, {
    signal,
    maxEntries: options.maxEntries,
    strictIgnoreFiles: true,
  });
  const candidates = discovery.files.filter(
    (file) => CODE_FILE.test(file) || TEXT_FILE.test(file),
  );
  const findings: ReviewFinding[] = [];
  const advisoryIndex = new Map<string, string[]>();
  for (const advisory of advisories ?? []) {
    const key = JSON.stringify([advisory.package, advisory.version]);
    const ids = advisoryIndex.get(key) ?? [];
    ids.push(advisory.id);
    advisoryIndex.set(key, ids);
  }
  let skipped = 0;
  let locks = 0;
  let dependencies = 0;
  let truncated = false;
  for (const file of candidates.slice(0, MAX_FILES)) {
    signal?.throwIfAborted();
    const data = await readTextFile(path.join(discovery.root, file), {
      repositoryRoot: discovery.root,
      maxBytes: MAX_BYTES,
      signal,
    });
    if (data.status !== 'ok') {
      skipped++;
      continue;
    }
    const reportPath = secretLines(file).length > 0 ? '[redacted path]' : file;
    const add = (rule: string, line = 1) => {
      if (findings.length < MAX_FINDINGS)
        findings.push({ rule, path: reportPath, line });
      else truncated = true;
    };
    for (const line of secretLines(data.text)) add('possible-secret', line);
    if (CODE_FILE.test(file)) {
      const source = ts.createSourceFile(
        file,
        data.text,
        ts.ScriptTarget.Latest,
        false,
      );
      let diagnostics: readonly import('typescript').Diagnostic[] = [];
      try {
        // Declaration files need a synthetic implementation filename for syntax-only diagnostics.
        const fileName = file.replace(/\.d\.(?=[cm]?ts$)/iu, '.');
        diagnostics =
          ts.transpileModule(data.text, { fileName, reportDiagnostics: true })
            .diagnostics ?? [];
      } catch {
        add('source-analysis-unavailable');
        skipped++;
      }
      for (const diagnostic of diagnostics.filter(
        (item) => item.category === ts.DiagnosticCategory.Error,
      )) {
        add(
          'syntax-error',
          source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1,
        );
      }
      const visit = (node: import('typescript').Node): void => {
        if (
          (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
          ts.isIdentifier(node.expression) &&
          ['eval', 'Function'].includes(node.expression.text)
        ) {
          add(
            'dynamic-code-execution',
            source.getLineAndCharacterOfPosition(node.getStart(source)).line +
              1,
          );
        }
        if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
          if (
            node.name.text === 'rejectUnauthorized' &&
            node.initializer.kind === ts.SyntaxKind.FalseKeyword
          ) {
            add(
              'tls-verification-disabled',
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
                1,
            );
          }
          if (
            node.name.text === 'shell' &&
            node.initializer.kind === ts.SyntaxKind.TrueKeyword
          ) {
            add(
              'shell-execution-option',
              source.getLineAndCharacterOfPosition(node.getStart(source)).line +
                1,
            );
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    if (path.posix.basename(file) === 'package-lock.json') {
      let lock: unknown;
      try {
        lock = JSON.parse(data.text) as unknown;
      } catch {
        add('invalid-npm-lock');
        continue;
      }
      if (!isRecord(lock) || !isRecord(lock.packages)) {
        add('unsupported-npm-lock');
        continue;
      }
      locks++;
      for (const [location, entry] of Object.entries(lock.packages)) {
        if (!location.includes('node_modules/') || !isRecord(entry)) continue;
        dependencies++;
        const packageName =
          typeof entry.name === 'string'
            ? entry.name
            : location.slice(
                location.lastIndexOf('node_modules/') + 'node_modules/'.length,
              );
        if (entry.hasInstallScript === true) add('dependency-install-script');
        if (
          typeof entry.resolved !== 'string' ||
          !entry.resolved.startsWith('https://') ||
          typeof entry.integrity !== 'string' ||
          !/^sha(?:256|384|512)-/u.test(entry.integrity)
        )
          add('unverified-dependency-source');
        if (typeof entry.version === 'string') {
          for (const id of advisoryIndex.get(
            JSON.stringify([packageName, entry.version]),
          ) ?? []) {
            add('advisory:' + id);
          }
        }
      }
    }
  }
  return {
    root: discovery.root,
    complete:
      discovery.warnings.length === 0 &&
      skipped === 0 &&
      candidates.length <= MAX_FILES &&
      !truncated,
    filesReviewed: Math.min(candidates.length, MAX_FILES) - skipped,
    filesSkipped: skipped + Math.max(0, candidates.length - MAX_FILES),
    discoveryWarnings: discovery.warnings.length,
    advisoryCoverage:
      advisories && locks > 0 ? 'supplied-npm-snapshot' : 'unavailable',
    dependenciesReviewed: dependencies,
    findings,
    truncated,
  };
}
