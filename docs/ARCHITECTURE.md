# EIP architecture

EIP 0.1.0 is a private, local-first Node.js 24+ TypeScript ESM CLI. Its current
execution paths are environment diagnostics and read-only filesystem
inspection. The accepted design is recorded in
[ADR 0001](decisions/0001-initial-architecture.md).

## Runtime components

| Component                          | Responsibility                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/cli.ts`                       | Executable entry point that constructs the Commander program and invokes async argument parsing.                                                                 |
| `src/app.ts`                       | Registers `doctor`, `scan`, `search`, and `detect`, prints results, and sets failure exit codes. Commander supplies help and version handling.                   |
| `src/core/version.ts`              | Supplies the hard-coded CLI version, also declared in `package.json`.                                                                                            |
| `src/core/diagnostics.ts`          | Checks the Node major version, executes fixed npm/Git/Ollama version probes, and checks Ollama at the loopback `/api/tags` endpoint when its executable runs.    |
| `src/core/repository-path.ts`      | Resolves the selected directory, checks readability, and reports whether the directory entries include `.git`. Ordinary directories are supported.               |
| `src/core/file-discovery.ts`       | Walks regular files, applies built-in exclusions and root/nested `.gitignore` layers, skips discovered symlinks, and returns sorted relative paths and warnings. |
| `src/core/file-content.ts`         | Reads bounded UTF-8 through an open handle, checks for file changes, and exports a standalone text matcher.                                                      |
| `src/core/repository-search.ts`    | Composes discovery and bounded reads with a separate literal matcher. Reports UTF-16 positions, skipped files, omissions, truncation, and completeness.          |
| `src/core/technology-detection.ts` | Recognizes manifests from discovered paths, validates structured formats with bounded reads, and records source-file evidence.                                   |

## Execution and boundaries

- `doctor` calls fixed local commands with five-second timeouts. On Windows
  npm runs through `cmd.exe` or `ComSpec`. The Ollama HTTP probe uses a
  two-second timeout. The probe checks HTTP success and does not validate a
  model inventory or exercise inference.
- `scan` resolves the selected directory and lists files within its entry budget.
  It prints relative paths. Recoverable traversal and ignore errors become
  warnings. Root errors fail the command.
- `search` discovers files before applying an optional internal subdirectory
  filter and read budgets. It matches escaped literal text case-insensitively
  by default. It prints exact matched text, with one-based line/column
  positions. A complete empty result exits 0. Incomplete results exit 1.
- Scan and search use the local filesystem. They do not invoke target
  repository scripts, use Git commands, call a model, or persist an index.
  The chosen directory is the root, including when it is inside a Git repo.
- `detect` uses the same local discovery and ignore rules. It reads JSON and
  JSONC manifests up to 4 MiB and YAML up to 256 KiB. It checks syntax and the
  top-level shape without evaluating project commands or expanding YAML aliases.
  For the remaining manifest types it uses filenames as signals. Source evidence
  is based on matching extensions under each manifest's directory.

## Limits

- Discovery reads directories serially within a 50,000-entry budget and
  reads up to 1 MiB per ignore file. It omits a directory that exceeds the
  remaining budget and reports partial coverage. The budget bounds entries
  independently of filesystem latency. Search caps candidate reads after
  discovery at 2,000 by default, individual reads at 1 MiB, and returned
  matches at 1,000. Once results are truncated, later files are still checked
  for readability. Match positions advance through each file in order.
- Ignore handling uses the selected tree's `.gitignore` files. Git index
  state, global excludes, `.git/info/exclude`, and ancestors outside the
  selected root are outside this implementation. Unsupported encodings and
  binary files make search incomplete.
- Built-in exclusions cover recognized credential locations and filename
  patterns. The caller-selected root uses `stat`, and file metadata checks
  and opens happen separately. Robust containment for mutable or untrusted
  trees and general content redaction remain open.
- The repository commands support JSON and cooperative Ctrl+C cancellation.
  A canceled command exits 130. The separate text helper's regex safety
  check is heuristic.

## Development and deferred capabilities

Strict TypeScript builds `src/` into ignored `dist/` with declarations and
source maps. Tests have their own type-check configuration. ESLint, Prettier,
Vitest, and the build run under the npm quality gate.

Model inference, repository indexing, persistent state, write workflows,
approval enforcement, execution isolation, GitHub API integration, and
deployment have no runtime implementation in the audited checkout.
