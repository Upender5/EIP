import path from 'node:path';

import { discoverFiles, type FileDiscoveryOptions } from './file-discovery.js';
import {
  searchDiscoveredFiles,
  validateRepositorySearchQuery,
  type RepositorySearchResult,
} from './repository-search.js';
import {
  detectDiscoveredTechnologies,
  type TechnologySignal,
} from './technology-detection.js';

export interface RepositoryAnalysisOptions {
  query?: string;
  signal?: AbortSignal | undefined;
  maxEntries?: FileDiscoveryOptions['maxEntries'];
}

export interface RepositoryAnalysisWarning {
  phase: 'discovery' | 'detection' | 'search';
  message: string;
}

export interface RepositoryAnalysisResult {
  root: string;
  files: string[];
  structure: {
    fileCount: number;
    rootFileCount: number;
    topLevelDirectories: { path: string; fileCount: number }[];
    extensions: { extension: string | null; fileCount: number }[];
  };
  signals: TechnologySignal[];
  search: Omit<RepositorySearchResult, 'root' | 'warnings' | 'complete'> | null;
  warnings: RepositoryAnalysisWarning[];
  complete: boolean;
}

function summarizeStructure(
  files: string[],
): RepositoryAnalysisResult['structure'] {
  const directories = new Map<string, number>();
  const extensions = new Map<string, number>();
  let rootFileCount = 0;

  for (const file of files) {
    const separator = file.indexOf('/');
    if (separator === -1) {
      rootFileCount += 1;
    } else {
      const directory = file.slice(0, separator);
      directories.set(directory, (directories.get(directory) ?? 0) + 1);
    }

    const extension = path.posix.extname(file).toLowerCase();
    extensions.set(extension, (extensions.get(extension) ?? 0) + 1);
  }

  return {
    fileCount: files.length,
    rootFileCount,
    topLevelDirectories: [...directories.keys()].sort().map((directory) => ({
      path: directory,
      fileCount: directories.get(directory) ?? 0,
    })),
    extensions: [...extensions.keys()].sort().map((extension) => ({
      extension: extension || null,
      fileCount: extensions.get(extension) ?? 0,
    })),
  };
}

export async function analyzeRepository(
  inputPath: string,
  options: RepositoryAnalysisOptions = {},
): Promise<RepositoryAnalysisResult> {
  const { query, signal, maxEntries } = options;
  signal?.throwIfAborted();
  if (query !== undefined) validateRepositorySearchQuery(query);

  const discovery = await discoverFiles(inputPath, {
    signal,
    maxEntries,
    strictIgnoreFiles: true,
  });
  // Attribute discovery warnings once. Later phases use the same file list.
  const inventory = { ...discovery, warnings: [] };
  const detection = await detectDiscoveredTechnologies(inventory, signal);
  const warnings: RepositoryAnalysisWarning[] = [
    ...discovery.warnings.map((message) => ({
      phase: 'discovery' as const,
      message,
    })),
    ...detection.warnings.map((message) => ({
      phase: 'detection' as const,
      message,
    })),
  ];

  let search: RepositoryAnalysisResult['search'] = null;
  if (query !== undefined) {
    const result = await searchDiscoveredFiles(inventory, query, { signal });
    search = {
      query: result.query,
      matches: result.matches,
      filesSearched: result.filesSearched,
      filesSkipped: result.filesSkipped,
      filesOmitted: result.filesOmitted,
      truncated: result.truncated,
    };
    warnings.push(
      ...result.warnings.map((message) => ({
        phase: 'search' as const,
        message,
      })),
    );
    if (result.filesOmitted > 0) {
      warnings.push({
        phase: 'search',
        message: `${result.filesOmitted} files were omitted at the search file limit.`,
      });
    }
    if (result.truncated) {
      warnings.push({
        phase: 'search',
        message: 'Search results reached the match limit.',
      });
    }
  }
  signal?.throwIfAborted();

  return {
    root: discovery.root,
    files: discovery.files,
    structure: summarizeStructure(discovery.files),
    signals: detection.signals,
    search,
    warnings,
    complete: warnings.length === 0,
  };
}
