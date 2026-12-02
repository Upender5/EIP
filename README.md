# EIP

Engineering Intelligence Platform.

EIP is a software engineering agent intended to help analyze, plan, implement, test, review, and maintain software projects.

## Current Status

Version: 0.1.0

Current milestone:

- TypeScript project
- CLI foundation
- Automated tests
- ESLint
- Prettier
- Git repository

AI capabilities are intentionally not enabled yet.

## Long-Term Vision

EIP will eventually provide:

1. Repository understanding
2. Architecture analysis
3. Task planning
4. Code generation and modification
5. Automated testing
6. Error diagnosis and repair
7. Security review
8. Git and GitHub integration
9. Project memory
10. Multi-agent workflows
11. Deployment assistance
12. Human approval controls

## Development Principle

AI-generated changes must be reviewable, testable, reversible, and explainable.

## Technology Direction

Initial implementation:

- Node.js
- TypeScript
- Git
- GitHub
- Ollama
- Docker

Future components may include:

- LangGraph
- PostgreSQL
- pgvector
- Redis
- AWS
- additional model providers

## CLI usage

Run the CLI from TypeScript during development, or build it first to run the
compiled entry point.

```powershell
npm.cmd run dev -- doctor
npm.cmd run build
node dist/cli.js --help
```

The package also exposes the `eip` executable when linked with `npm link`.
Run `eip` or `eip --help` to list the commands. Run
`eip <command> --help` for its arguments and options, or `eip --version`
to print the version.

| Command                              | Input                                                                                 | Output                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `eip doctor`                         | Uses the current environment and working directory.                                   | Human-readable tool, model, and directory checks.                           |
| `eip scan [path] [--json]`           | Uses the selected directory or the current directory.                                 | Repository-relative files and discovery warnings.                           |
| `eip search <query> [path] [--json]` | Takes a nonblank literal query and an optional directory. Search is case-insensitive. | Matches with paths, one-based line and column, search counts, and warnings. |
| `eip detect [path] [--json]`         | Uses the selected directory or the current directory.                                 | Manifest evidence, matching source-file indicators, and warnings.           |

Inspection paths can point to an ordinary directory. Omitted paths use the
current directory, and relative paths resolve from it. Quote paths and
queries containing spaces.
Inspection defaults to human-readable output. Doctor resolves external
tools through the local environment and uses the working and temporary
directories for its access checks.

| Exit code | Meaning                                                                                                    |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `0`       | Success, including help, version, a complete search with no matches, and optional doctor warnings.         |
| `1`       | Invalid command or input, fatal operation error, incomplete inspection, or a failed required doctor check. |
| `130`     | Repository inspection canceled with Ctrl+C.                                                                |

Command and fatal inspection errors go to stderr. For JSON inspection, any
usable partial results and warnings are included in the result on stdout.

Doctor reports the operating system name, platform, release, and machine
architecture alongside the required tool checks. The operating system line
is informational.

### Verify diagnostics in VS Code

Open the EIP folder in VS Code and choose **Terminal > New Terminal**. In a
PowerShell terminal, run the diagnostics tests and then check your machine.

```powershell
Set-Location -LiteralPath 'E:\eip-workspace\eip'
npm.cmd test -- tests/core/diagnostics.test.ts
npm.cmd run dev -- doctor
$LASTEXITCODE
```

Node.js 24+, npm, Git, and a readable working directory are required. GitHub
CLI, Docker CLI and its local engine, Ollama and its installed local models,
and temporary directory access are optional. Warnings for optional checks
still allow exit `0`. A failed required check exits `1`.

Doctor checks Docker on the default local socket and lists models through
Ollama's loopback API. It reports missing tools, failures, and timeouts
without starting services or downloading models. Directory checks open the
directory and query access without creating files. This is an access probe,
so it does not guarantee a later write succeeds.

## Detect repository technologies

Run from the EIP workspace. Pass the target repository as the second argument,
or omit it to inspect the current directory.

```powershell
npm.cmd run dev -- detect .
npm.cmd test -- tests/core/technology-detection.test.ts
npm.cmd run build
node dist/cli.js detect .
```

`detect` reports repository-relative manifest paths for Node.js, npm, TypeScript,
Python, Rust, Go, Maven, Gradle, Docker, Docker Compose, and GitHub Actions.
For language and build manifests, it reports whether matching source
extensions are present under the manifest's directory.

Detection respects the scan ignore rules and runs without executing project code.
JSON, JSONC, and YAML manifests are checked for syntax and an object or mapping
root. The other recognized filenames provide presence signals. A clean result,
including an empty result, exits `0`. Unreadable or invalid manifests print
warnings without displaying the manifest contents. Other valid signals remain
visible, and a partial result or invalid path exits `1`.
