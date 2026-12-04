# EIP technical decisions

## Accepted architecture

[ADR 0001](decisions/0001-initial-architecture.md) records the accepted local
Node.js and TypeScript CLI direction, initial toolchain, lightweight Qwen
through Ollama as the first model strategy, and approval boundaries. Cloud
providers, retrieval, multi-agent orchestration, and autonomous execution are
deferred by that decision. The ADR date and status are preserved.

[EIP Development Rules](../EIP-DEVELOPMENT-RULES.md) governs evidence,
testing, repository safety, milestones, and cost. The audit uses ₹0/month
where practical as the working cost constraint.

## Existing implementation choices

| Choice                                            | Evidence and consequence                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commander with ESM and strict TypeScript          | `package.json`, `tsconfig.json`, `src/cli.ts`, and `src/app.ts`. One command tree serves source and compiled launches.                                                    |
| Git is optional for the inspected directory       | `src/core/repository-path.ts` accepts ordinary directories. Its Git indicator is based on the presence of an entry named `.git`.                                          |
| Apply local ignore files and mandatory exclusions | `src/core/file-discovery.ts` uses `ignore` for root/nested patterns. Built-in exclusions take precedence over negation.                                                   |
| Return explicit partial-result information        | Discovery returns warnings. Search returns counts, warnings, and completeness. The CLI uses exit 1 for partial coverage.                                                  |
| Keep repository search literal                    | `src/core/repository-search.ts` escapes query metacharacters to avoid exposing arbitrary regex execution. The internal `searchText` helper exposes a separate regex mode. |
| Keep Ollama optional for diagnostics              | `src/core/diagnostics.ts` distinguishes required Node/npm/Git checks from optional Ollama CLI and service checks.                                                         |

## Open decisions for approval

1. Define the supported repository filesystem boundary, including root links,
   Windows reparse points, ignore failures, and paths that change during a scan.
2. Specify discovery and search budgets, cancellation, and the scope of Git
   ignore compatibility before promising behavior on large repositories.
3. Define supported Node and OS versions and the exit/error contract for
   automation before using the CLI as a dependency.
4. Record the data and model-output boundaries in an ADR before any inference
   workflow can include repository contents.

These decisions have no approval or implementation status beyond the existing
repository evidence. See the [roadmap](ROADMAP.md) for their proposed order.
