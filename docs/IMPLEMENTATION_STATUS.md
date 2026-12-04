# EIP implementation status

Audit date 2026-11-30. Scope is the working tree on
`feat/file-discovery` at `98e2129`, including four pre-existing local edits.
Status refers to this checkout. See [the handoff](PROJECT_HANDOFF.md) for
branch and host details.

## Implemented

| Capability                       | Evidence and verification                                                                                                                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EIP 0.1.0 CLI, help, version     | Commander application and package bin. Source and compiled runs printed help and version 0.1.0. The installed shim returned 0.1.0.                                                                                                                                  |
| Environment doctor               | Node 24+, npm, Git, Ollama executable, and conditional loopback service check. Source, compiled, and linked runs detected Node/npm/Git and exited 0 with an optional Ollama service warning.                                                                        |
| Directory selection              | Resolves relative or absolute paths, defaults CLI calls to cwd, accepts non-Git directories, reports missing paths, non-directories and read failures. Git detection is an internal metadata flag.                                                                  |
| Read-only scan                   | Recursion, deterministic ordering, hidden files unless excluded, layered ignore and negation, mandatory common output and credential exclusions, discovery of regular files and skipping of enumerated links. Source and compiled scans of `src` found eight files. |
| Bounded UTF-8 reading            | Byte limits, BOM handling, binary and malformed UTF-8 detection, file-change checks, typed outcomes, and handle cleanup. Exercised in the core tests.                                                                                                               |
| Standalone text matcher          | Literal and regex modes, case sensitivity, literal whole-word search, multiline anchors, positions, query/text bounds, and truncation. Internal export covered by tests.                                                                                            |
| Read-only repository text search | Escaped literal matching with non-overlapping results and path/line/UTF-16 column output. API supports case sensitivity, subdirectory and limits. Source and compiled search returned three expected hits and exited 0 for a complete no-match result.              |
| Quality tooling                  | Strict source and test type checks, ESLint, Prettier, Vitest and TypeScript build. The complete gate passed with six test files, 102 passes and two skips.                                                                                                          |

## Partial and broken behavior

| Finding                          | Evidence and impact                                                                                                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ollama readiness reporting       | Observed. Offline Ollama 0.40.19 emits an unavailable-service warning and exits 0. Doctor prints this under a passing CLI check. The service check warns correctly. There is no version parser, model check, or inference smoke.                                                     |
| Historical Windows npm ENOENT    | Absent on this host in source, compiled and linked smoke runs. HEAD includes `e883408` and dispatches `npm.cmd` via the Windows command interpreter. Mocked tests do not exercise actual Windows dispatch or PATH edge cases.                                                        |
| Search position edge case        | Static review of `createMatch` found that a match at offset zero beginning with LF can be reported at column zero. The position contract is one-based.                                                                                                                               |
| Windows search subdirectory case | Static review. Validation can resolve alternate-case spellings on case-insensitive volumes, followed by a case-sensitive prefix comparison that can omit valid files. The normal CLI supplies a root path, so this affects the internal subdirectory option.                         |
| Incomplete input safety          | Static review. An unreadable or malformed ignore file generates a warning and discovery continues without that rule layer. Root, ignore-file, and file-open paths lack a robust containment guarantee for link and mutation cases. Credentials under unlisted names can be searched. |
| Candidate work remains unbounded | Static review. Scan and search walk the full tree and read ignore files before candidate caps apply. Search materializes paths and scans files serially.                                                                                                                             |
| Limited CLI contract             | Static review. Several core controls are internal only. Text output merges operational errors, partial coverage and generic failures into exit 1. Diagnostic strings, file paths, and match text have no common terminal escaping or redaction policy.                               |

## Security, dependencies, and error handling

- Positive controls include fixed diagnostic commands and timeouts, loopback
  HTTP, bounded regular-file reads, typed content outcomes, escaped repository
  search literals, default credential filters, and explicit partial-result
  signaling. The standalone regex guard is heuristic and has no isolation.
- The scan/search application does not execute target code or send repository
  content over the network. Probe executables are resolved through the local
  environment. Raw errors may reveal local paths and the CLI prints exact
  matching source. Handle-close failures are suppressed. The read exception
  path can discard the count of bytes already read.
- Lockfile version 3 records versions, resolved artifacts and integrity
  metadata. Direct production dependencies are Commander 15.0.0 and
  ignore 7.0.12. The installed direct dependency tree matched the lockfile.
  Node 26 type declarations are installed while the stated runtime floor is
  Node 24. Align or verify the supported API surface.
- `npm audit` exited 1 with nine moderate package findings in the development
  toolchain. They trace to one
  [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249)
  for the installed minimatch 10.2.6 through ESLint and typescript-eslint.
  The registry report marks a fix available. The production-only audit
  exited 0 with zero registry findings.

## Stage 3 Category F

The checkout now includes `eip detect [path]` and 24 tests covering all 16
technology detection scenarios. Invalid structured manifests produce warnings
while valid detections remain available. A recognized manifest can be
reported without matching source files.

The runtime uses `jsonc-parser` for TypeScript configuration and `yaml` for
Compose files and GitHub Actions workflows. Tests also cover ignored files,
the YAML read limit, missing paths, and CLI exit behavior.

## Repository checklist follow-up

- Categories C and D cover denied reads, files removed during search, and
  Unicode literals. The leading-newline column issue from the audit is fixed.
- Category E verifies output exclusion for recognized credential locations
  and generic parse warnings. File-link exclusion passed with simulated
  metadata. The two native file-symlink cases require a host that can create
  file symlinks. Windows returned `EPERM` on this host.
- Categories G and H cover complete and partial JSON, Unicode paths,
  disappearing directories, cooperative cancellation, strict rejection
  handling, and the discovery entry budget. This updates the audit-era
  findings about unbounded discovery and CLI output.

## Missing or deferred

- No comprehensive repository inventory, language or symbol indexing, dependency
  graph, architecture analysis, or persistent project memory.
- No Ollama inference or model adapter, validated model output, prompt
  processing, task planning, or code generation.
- No approved write path, execution sandbox, Git/GitHub automation, audit
  trail for sensitive actions, or deployment integration.
- No checked-in CI workflow, release/package smoke gate, stable JSON output,
  cross-platform support matrix, or documented startup acceptance criteria
  before this audit. The private package and local npm shim are adequate for
  developer use.
