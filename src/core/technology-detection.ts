import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { parseTree, type ParseError } from 'jsonc-parser';
import { isMap, parseDocument } from 'yaml';

import { readTextFile } from './file-content.js';
import { discoverFiles } from './file-discovery.js';

type ManifestSyntax = 'json' | 'jsonc' | 'yaml';

interface ManifestRule {
  readonly technology: string;
  readonly syntax?: ManifestSyntax;
  readonly sourceExtensions?: readonly string[];
}

const TYPESCRIPT_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'];
const NODE_EXTENSIONS = [
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  ...TYPESCRIPT_EXTENSIONS,
];
const PYTHON_EXTENSIONS = ['.py', '.pyw'];
const JVM_EXTENSIONS = ['.java', '.kt', '.groovy', '.scala'];
const COMPOSE_RULE: ManifestRule = {
  technology: 'Docker Compose',
  syntax: 'yaml',
};
const GRADLE_RULE: ManifestRule = {
  technology: 'Gradle',
  sourceExtensions: JVM_EXTENSIONS,
};
const WORKFLOW_RULE: ManifestRule = {
  technology: 'GitHub Actions',
  syntax: 'yaml',
};

const MANIFEST_RULES = new Map<string, ManifestRule>([
  [
    'package.json',
    {
      technology: 'Node.js',
      syntax: 'json',
      sourceExtensions: NODE_EXTENSIONS,
    },
  ],
  [
    'package-lock.json',
    { technology: 'npm', syntax: 'json', sourceExtensions: NODE_EXTENSIONS },
  ],
  [
    'tsconfig.json',
    {
      technology: 'TypeScript',
      syntax: 'jsonc',
      sourceExtensions: TYPESCRIPT_EXTENSIONS,
    },
  ],
  [
    'pyproject.toml',
    { technology: 'Python', sourceExtensions: PYTHON_EXTENSIONS },
  ],
  [
    'requirements.txt',
    { technology: 'Python', sourceExtensions: PYTHON_EXTENSIONS },
  ],
  ['Cargo.toml', { technology: 'Rust', sourceExtensions: ['.rs'] }],
  ['go.mod', { technology: 'Go', sourceExtensions: ['.go'] }],
  ['pom.xml', { technology: 'Maven', sourceExtensions: JVM_EXTENSIONS }],
  ['build.gradle', GRADLE_RULE],
  ['build.gradle.kts', GRADLE_RULE],
  ['Dockerfile', { technology: 'Docker' }],
  ['compose.yaml', COMPOSE_RULE],
  ['compose.yml', COMPOSE_RULE],
  ['docker-compose.yaml', COMPOSE_RULE],
  ['docker-compose.yml', COMPOSE_RULE],
]);

const SOURCE_EXTENSIONS = new Set(
  [...MANIFEST_RULES.values()].flatMap((rule) => rule.sourceExtensions ?? []),
);

export interface TechnologySignal {
  technology: string;
  manifest: string;
  /** null when the manifest does not imply a source language. */
  sourcePresent: boolean | null;
}

export interface TechnologyDetectionResult {
  root: string;
  signals: TechnologySignal[];
  warnings: string[];
}

function identifyManifest(relativePath: string): ManifestRule | undefined {
  if (/^\.github\/workflows\/[^/]+\.ya?ml$/u.test(relativePath)) {
    return WORKFLOW_RULE;
  }

  return MANIFEST_RULES.get(path.posix.basename(relativePath));
}

function hasValidManifestSyntax(text: string, syntax: ManifestSyntax): boolean {
  try {
    switch (syntax) {
      case 'json': {
        const value: unknown = JSON.parse(text);
        return (
          typeof value === 'object' && value !== null && !Array.isArray(value)
        );
      }
      case 'jsonc': {
        const errors: ParseError[] = [];
        const tree = parseTree(text, errors, { allowTrailingComma: true });
        return errors.length === 0 && tree?.type === 'object';
      }
      case 'yaml': {
        const document = parseDocument(text);
        return document.errors.length === 0 && isMap(document.contents);
      }
    }
  } catch {
    return false;
  }
}

async function validateManifest(
  canonicalRoot: string,
  manifest: string,
  syntax: ManifestSyntax,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const candidate = path.join(canonicalRoot, manifest);
  let resolved: string;
  try {
    if (!(await lstat(candidate)).isFile()) {
      return 'Manifest is not a regular file.';
    }
    resolved = await realpath(candidate);
  } catch {
    signal?.throwIfAborted();
    return 'Manifest could not be accessed.';
  }

  const relative = path.relative(canonicalRoot, resolved);
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return 'Manifest resolves outside the selected directory.';
  }

  const maxBytes = syntax === 'yaml' ? 256 * 1024 : 4 * 1024 * 1024;
  const content = await readTextFile(resolved, { maxBytes, signal });
  if (content.status !== 'ok') {
    return `Manifest could not be read (${content.status}).`;
  }

  if (!hasValidManifestSyntax(content.text, syntax)) {
    return `Expected a valid ${syntax.toUpperCase()} object.`;
  }

  return undefined;
}

function indexSourceDirectories(files: string[]): Map<string, Set<string>> {
  const directoriesByExtension = new Map<string, Set<string>>();
  for (const file of files) {
    const normalized = file.toLowerCase();
    const extension = path.posix.extname(normalized);
    if (
      !SOURCE_EXTENSIONS.has(extension) ||
      /\.d\.(?:ts|mts|cts)$/u.test(normalized)
    ) {
      continue;
    }

    const directories =
      directoriesByExtension.get(extension) ?? new Set<string>();
    directoriesByExtension.set(extension, directories);

    // A source file is evidence for its containing directory and each ancestor.
    let directory = path.posix.dirname(file);
    while (!directories.has(directory)) {
      directories.add(directory);
      if (directory === '.') break;
      directory = path.posix.dirname(directory);
    }
  }

  return directoriesByExtension;
}

export async function detectTechnologies(
  inputPath: string,
  options: { signal?: AbortSignal | undefined } = {},
): Promise<TechnologyDetectionResult> {
  const { signal } = options;
  const {
    root,
    files,
    warnings: discoveryWarnings,
  } = await discoverFiles(inputPath, { signal });
  const canonicalRoot = await realpath(root);
  signal?.throwIfAborted();
  const sourceDirectories = indexSourceDirectories(files);
  const signals: TechnologySignal[] = [];
  const warnings = [...discoveryWarnings];

  for (const manifest of files) {
    signal?.throwIfAborted();
    const rule = identifyManifest(manifest);
    if (!rule) continue;

    if (rule.syntax) {
      const warning = await validateManifest(
        canonicalRoot,
        manifest,
        rule.syntax,
        signal,
      );
      if (warning) {
        warnings.push(`${manifest}: ${warning}`);
        continue;
      }
    }

    signals.push({
      technology: rule.technology,
      manifest,
      sourcePresent: rule.sourceExtensions
        ? rule.sourceExtensions.some((extension) =>
            sourceDirectories.get(extension)?.has(path.posix.dirname(manifest)),
          )
        : null,
    });
  }
  signal?.throwIfAborted();

  return { root, signals, warnings: warnings.sort() };
}
