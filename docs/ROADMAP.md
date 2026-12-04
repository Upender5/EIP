# EIP roadmap

This document preserves the original audit roadmap. See the
[current handoff](PROJECT_HANDOFF.md) and the
[controlled validation results](decisions/0009-controlled-validation.md)
for the Stage 1–11 foundation.

## Original proposal

Proposed on 2026-11-30 for approval. The audit milestone was read-only
repository scan and literal text search hardening on `feat/file-discovery`.
Keep development local and target ₹0/month wherever practical.

## Prioritized next ten tasks

| Order | Task                                                                                | Acceptance criterion                                                                                                                                                                                                 |
| ----- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Review the existing discovery/search working-tree changes and approve the baseline. | Review the four-file diff and confirm filesystem scope, ignore behavior and partial-result expectations. Record the merge decision.                                                                                  |
| 2     | Harden the repository read boundary.                                                | Define root, symlink/junction, ignore failure and concurrent-change behavior. Verify Windows cases, protected paths, and terminal output handling with benign fixtures.                                              |
| 3     | Resolve the dev-tool dependency advisory.                                           | Review the npm fix plan. Update the lockfile in a focused change and verify both dependency audit scopes and the quality gate.                                                                                       |
| 4     | Fix repository search positions and Windows subdirectory matching.                  | Add regression coverage for one-based positions at leading LF and case-insensitive directory resolution. Preserve ordering and UTF-16 offsets.                                                                       |
| 5     | Add end-to-end CLI coverage and CI.                                                 | Run the quality gate and compiled CLI tests on Windows first. Exercise npm dispatch, ignore warnings, exit codes, and links where permissions allow. Add another OS once support is defined.                         |
| 6     | Correct doctor readiness reporting.                                                 | Show CLI availability, detected version, and service reachability distinctly. Test realistic offline output and document PATH troubleshooting.                                                                       |
| 7     | Bound discovery and search work.                                                    | Define budgets and cancellation. Limit ignore reads and traversal, and verify memory, elapsed time, and honest completeness on large fixtures.                                                                       |
| 8     | Establish reproducible startup and release checks.                                  | Document setup and supported versions, align Node typings, define the exit contract, and verify a lockfile-based build and CLI smoke in a fresh checkout.                                                            |
| 9     | Specify and implement a read-only repository inventory.                             | Define the minimum structured schema and verify deterministic results on representative fixtures with explicit partial coverage.                                                                                     |
| 10    | Validate one local Ollama workflow.                                                 | After read-only acceptance, verify a lightweight model with a bounded request using synthetic input. Require validated output, explicit data handling, no billable dependencies, and no repository-write capability. |

## Milestone gates

- **CLI foundation** has working development commands, version handling,
  diagnostics and an end-to-end local quality gate.
- **Read-only repository inspection** has implemented scan and literal search.
  Close when the working-tree changes are reviewed, the read boundary is
  defined and tested, results remain bounded and accurate, and Windows CI
  verifies the CLI contract.
- **Repository inventory and local model validation** follows read-only
  acceptance. Inventory should be deterministic and the model workflow must
  handle data locally with bounded calls and validated results.
- **Human-approved change workflows** follow demonstrated read-only
  reliability. The development rules and ADR govern subsequent execution,
  review, and publication capabilities.
