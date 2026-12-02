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

# Run directly from TypeScript source

npm run dev -- doctor

# Build and run the compiled CLI

npm run build
npm start -- doctor

# Run the linked executable, after configuring "bin" and running npm link

eip doctor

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

## Read results as JSON

Pass `--json` to `scan`, `search`, or `detect` for scripts and pipelines.
Each command writes one JSON object to stdout. Use the compiled CLI or run
the development command with npm's `--silent` flag to keep stdout parseable.

```powershell
npm.cmd run --silent dev -- scan src --json | ConvertFrom-Json
npm.cmd run --silent dev -- search collectDiagnostics src --json | ConvertFrom-Json
node dist/cli.js detect . --json | ConvertFrom-Json
```

Each result includes `root`, `complete`, and `warnings`. It also includes
`files` for scan, `matches` and search counts for search, or `signals` for
detection. A partial result keeps the usable results and warnings in the
same JSON object, sets `complete: false`, and exits `1`. Failures before a
result is available write the error to stderr and exit `1`.

## Repository inspection limits

`scan`, `search`, and `detect` share a 50,000-directory-entry discovery
budget. Discovery processes folders in deterministic order. If a directory
cannot fit in the remaining budget, it is omitted and traversal stops
opening additional directories. Results already collected remain available
with a warning and exit `1`. Ignore files have a 1 MiB read limit.

Press Ctrl+C to cancel repository inspection. The CLI stops after the
current filesystem operation, reports cancellation on stderr, and exits
`130`. The entry budget limits work independently of filesystem latency.

Default discovery exclusions include common credential filenames and the
`.aws`, `.ssh`, and `.gnupg` directories. These rules protect recognized
credential locations even if an ignore file tries to include them. Literal
search displays matches in other searchable files, so keep secrets out of
ordinary source and config files and use ignore rules for project-specific
credential locations.
